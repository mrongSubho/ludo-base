-- ============================================================================
-- Migration: 202612070001_enable_ctf_mode.sql
-- Description:
--   Enable 'ctf' (Capture the Flag, game_mode_code = 4) across transactional
--   matchmaking and lobby RPCs for 1v1, 2v2, and 4P (free & paid CHIPS pools),
--   while preserving the ('snakes', '2v2') guard.
-- ============================================================================

BEGIN;

-- ── 1. Update join_matchmaking(6) ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.join_matchmaking(
  p_player_id text,
  p_game_mode text,
  p_match_type text,
  p_wager numeric default 0,
  p_wager_min numeric default null,
  p_wager_max numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player text := lower(trim(p_player_id));
  v_mode text := CASE WHEN p_game_mode = 'quick' THEN 'quicky' ELSE p_game_mode END;
  v_eff_min numeric;
  v_eff_max numeric;
  q uuid;
  m uuid;
  room text;
  slots_needed int;
  opponents_needed int;
  opponents_found record;
  matched_player_ids text[];
  matched_ticket_ids uuid[];
  v_mode_code smallint;
begin
  IF v_mode = 'snakes' AND p_match_type = '2v2' THEN
    RAISE EXCEPTION 'SNAKES_2V2_NOT_SUPPORTED' USING ERRCODE = 'P0001';
  END IF;

  slots_needed := case when p_match_type in ('2v2', '4P') then 4 else 2 end;
  opponents_needed := slots_needed - 1;
  v_mode_code := case v_mode when 'power' then 1 when 'quicky' then 2 when 'snakes' then 3 when 'ctf' then 4 else 0 end;

  IF COALESCE(p_wager, 0) = 0 THEN
    v_eff_min := 0;
    v_eff_max := 0;
  ELSE
    v_eff_min := GREATEST(1, COALESCE(p_wager_min, p_wager));
    v_eff_max := GREATEST(v_eff_min, COALESCE(p_wager_max, p_wager));
  END IF;

  with candidates as (
    select q2.id, q2.player_id
    from public.matchmaking_queue q2
    where q2.game_mode = v_mode
      and q2.match_type = p_match_type
      and q2.status = 'searching'
      and q2.expires_at > now()
      and lower(q2.player_id) <> v_player
      and ((COALESCE(p_wager, 0) = 0 AND q2.wager = 0) OR (COALESCE(p_wager, 0) > 0 AND q2.wager > 0))
      and q2.wager >= v_eff_min
      and q2.wager <= v_eff_max
      and COALESCE(p_wager, 0) >= COALESCE(q2.wager_min, q2.wager)
      and COALESCE(p_wager, 0) <= COALESCE(q2.wager_max, q2.wager)
      and not exists (
        select 1
          from public.match_seats s
          join public.matches mx on mx.id = s.match_id
         where s.wallet_address = lower(q2.player_id)
           and s.seat_kind = 'human'
           and s.seat_status in ('reserved', 'joining', 'joined', 'active')
           and mx.lifecycle_status in ('forming', 'reserved', 'joining', 'active')
      )
    order by q2.created_at asc
    limit opponents_needed
    for update skip locked
  )
  select
    coalesce(array_agg(player_id), array[]::text[]) as player_ids,
    coalesce(array_agg(id), array[]::uuid[]) as ticket_ids
  into opponents_found
  from candidates;

  if cardinality(opponents_found.player_ids) = opponents_needed then
    room := 'QM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    matched_player_ids := array_prepend(v_player, opponents_found.player_ids);
    matched_ticket_ids := opponents_found.ticket_ids;

    insert into public.matches(
      room_code, game_mode, game_mode_code, match_shape, participants,
      lifecycle_status, origin, join_policy, entry_fee, join_deadline_at
    )
    values (
      room, v_mode, v_mode_code, p_match_type, matched_player_ids,
      'joining', 'arena', 'matchmaking', COALESCE(p_wager, 0), now() + interval '30 seconds'
    )
    returning id into m;

    perform public.assign_match_seats(m, p_match_type, matched_player_ids);
    update public.match_seats set seat_status = 'joining' where match_id = m;

    update public.matchmaking_queue
      set status = 'matched', match_id = m, room_code = room, join_deadline_at = now() + interval '30 seconds'
      where id = any(matched_ticket_ids);

    update public.matchmaking_queue
      set
        game_mode = v_mode,
        match_type = p_match_type,
        wager = COALESCE(p_wager, 0),
        wager_min = v_eff_min,
        wager_max = v_eff_max,
        status = 'matched',
        match_id = m,
        room_code = room,
        join_deadline_at = now() + interval '30 seconds',
        expires_at = now() + interval '10 minutes'
      where player_id = v_player
        and status = 'searching'
      returning id into q;

    if q is null then
      insert into public.matchmaking_queue(
        player_id, game_mode, match_type, wager, wager_min, wager_max,
        status, match_id, room_code, join_deadline_at, expires_at
      )
      values (
        v_player, v_mode, p_match_type, COALESCE(p_wager, 0), v_eff_min, v_eff_max,
        'matched', m, room, now() + interval '30 seconds', now() + interval '10 minutes'
      )
      returning id into q;
    end if;

    return jsonb_build_object(
      'status', 'matched',
      'match_id', m,
      'room_code', room,
      'match_shape', p_match_type,
      'participants', matched_player_ids,
      'ticket_id', q
    );
  end if;

  update public.matchmaking_queue
    set
      game_mode = v_mode,
      match_type = p_match_type,
      wager = COALESCE(p_wager, 0),
      wager_min = v_eff_min,
      wager_max = v_eff_max,
      expires_at = now() + interval '30 seconds'
    where player_id = v_player
      and status = 'searching'
    returning id into q;

  if q is null then
    insert into public.matchmaking_queue(player_id, game_mode, match_type, wager, wager_min, wager_max, status, expires_at)
      values (v_player, v_mode, p_match_type, COALESCE(p_wager, 0), v_eff_min, v_eff_max, 'searching', now() + interval '30 seconds')
      returning id into q;
  end if;

  return jsonb_build_object('status', 'searching', 'ticket_id', q);
end;
$$;

REVOKE ALL ON FUNCTION public.join_matchmaking(text, text, text, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_matchmaking(text, text, text, numeric, numeric, numeric) TO service_role;

-- ── 2. Update join_matchmaking_hybrid(9) ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.join_matchmaking_hybrid(
  p_player_id text,
  p_game_mode text,
  p_match_type text,
  p_wager numeric default 0,
  p_wager_min numeric default null,
  p_wager_max numeric default null,
  p_room_code text default null,
  p_slots_needed int default null,
  p_party_wallets text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player text := lower(trim(p_player_id));
  v_mode text := CASE WHEN p_game_mode = 'quick' THEN 'quicky' ELSE p_game_mode END;
  v_eff_min numeric;
  v_eff_max numeric;
  v_ticket_id uuid;
  v_total_seats int;
  v_opponents_needed int;
  v_opponents_found record;
  v_party text[];
  v_participants text[];
  v_match_id uuid;
  v_mode_code smallint;
begin
  if p_room_code is null or length(trim(p_room_code)) = 0 then
    return jsonb_build_object('error', 'Hybrid join requires a host room_code');
  end if;

  IF v_mode = 'snakes' AND p_match_type = '2v2' THEN
    RAISE EXCEPTION 'SNAKES_2V2_NOT_SUPPORTED' USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(p_wager, 0) = 0 THEN
    v_eff_min := 0;
    v_eff_max := 0;
  ELSE
    v_eff_min := GREATEST(1, COALESCE(p_wager_min, p_wager));
    v_eff_max := GREATEST(v_eff_min, COALESCE(p_wager_max, p_wager));
  END IF;

  select coalesce(array_agg(w ORDER BY ord), array[]::text[])
  into v_party
  from (
    select w, min(ord) as ord
    from (
      select lower(trim(x)) as w, row_number() over () as ord
      from unnest(coalesce(p_party_wallets, array[]::text[]) || array[v_player]) as x
      where x is not null and length(trim(x)) > 0
    ) raw
    group by w
  ) dedup;

  v_total_seats := case when p_match_type in ('2v2', '4P') then 4 else 2 end;
  v_opponents_needed := greatest(
    1,
    least(v_total_seats - 1, coalesce(p_slots_needed, v_total_seats - cardinality(v_party)))
  );
  v_mode_code := case v_mode when 'power' then 1 when 'quicky' then 2 when 'snakes' then 3 when 'ctf' then 4 else 0 end;

  update public.matchmaking_queue
  set
    game_mode = v_mode,
    match_type = p_match_type,
    wager = COALESCE(p_wager, 0),
    wager_min = v_eff_min,
    wager_max = v_eff_max,
    room_code = trim(p_room_code),
    expires_at = now() + interval '30 seconds'
  where player_id = v_player
    and status = 'searching'
  returning id into v_ticket_id;

  if v_ticket_id is null then
    insert into public.matchmaking_queue (
      player_id, game_mode, match_type, wager, wager_min, wager_max, room_code, status, expires_at
    )
    values (
      v_player, v_mode, p_match_type, COALESCE(p_wager, 0), v_eff_min, v_eff_max,
      trim(p_room_code), 'searching', now() + interval '30 seconds'
    )
    returning id into v_ticket_id;
  end if;

  with candidates as (
    select q2.id, q2.player_id
    from public.matchmaking_queue q2
    where q2.status = 'searching'
      and q2.expires_at > now()
      and not (lower(q2.player_id) = any(v_party))
      and q2.game_mode = v_mode
      and q2.match_type = p_match_type
      and (q2.room_code is null or length(trim(q2.room_code)) = 0)
      and ((COALESCE(p_wager, 0) = 0 AND q2.wager = 0) OR (COALESCE(p_wager, 0) > 0 AND q2.wager > 0))
      and q2.wager >= v_eff_min
      and q2.wager <= v_eff_max
      and COALESCE(p_wager, 0) >= COALESCE(q2.wager_min, q2.wager)
      and COALESCE(p_wager, 0) <= COALESCE(q2.wager_max, q2.wager)
      and not exists (
        select 1
          from public.match_seats s
          join public.matches mx on mx.id = s.match_id
         where s.wallet_address = lower(q2.player_id)
           and s.seat_kind = 'human'
           and s.seat_status in ('reserved', 'joining', 'joined', 'active')
           and mx.lifecycle_status in ('forming', 'reserved', 'joining', 'active')
      )
    order by q2.created_at asc
    limit v_opponents_needed
    for update skip locked
  )
  select
    coalesce(array_agg(player_id), array[]::text[]) as player_ids,
    coalesce(array_agg(id), array[]::uuid[]) as ticket_ids
  into v_opponents_found
  from candidates;

  if cardinality(v_opponents_found.player_ids) = v_opponents_needed then
    v_participants := v_party || v_opponents_found.player_ids;

    insert into public.matches (
      game_mode, game_mode_code, match_shape, participants, room_code,
      lifecycle_status, origin, join_policy, entry_fee, join_deadline_at
    )
    values (
      v_mode, v_mode_code, p_match_type, v_participants, trim(p_room_code),
      'joining', 'hybrid', 'matchmaking', COALESCE(p_wager, 0), now() + interval '30 seconds'
    )
    returning id into v_match_id;

    perform public.assign_match_seats(v_match_id, p_match_type, v_participants);
    update public.match_seats set seat_status = 'joining' where match_id = v_match_id;

    update public.matchmaking_queue
    set status = 'matched', match_id = v_match_id, room_code = trim(p_room_code),
        join_deadline_at = now() + interval '30 seconds', expires_at = now() + interval '10 minutes'
    where id = any(v_opponents_found.ticket_ids) or id = v_ticket_id;

    return jsonb_build_object(
      'status', 'matched',
      'ticket_id', v_ticket_id,
      'match_id', v_match_id,
      'room_code', trim(p_room_code),
      'match_shape', p_match_type,
      'participants', v_participants,
      'guest_id', v_opponents_found.player_ids[1]
    );
  end if;

  return jsonb_build_object('status', 'searching', 'ticket_id', v_ticket_id);
end;
$$;

REVOKE ALL ON FUNCTION public.join_matchmaking_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_matchmaking_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[]) TO service_role;

-- ── 3. Update mm_join_queue(8) ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.mm_join_queue(
  p_player_id text,
  p_game_mode text,
  p_match_type text,
  p_wager numeric default 0,
  p_wager_min numeric default null,
  p_wager_max numeric default null,
  p_ranked boolean default false,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player text := lower(trim(p_player_id));
  v_mode text := CASE WHEN p_game_mode = 'quick' THEN 'quicky' ELSE p_game_mode END;
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_wager numeric := GREATEST(0, COALESCE(p_wager, 0));
  v_eff_min numeric;
  v_eff_max numeric;
  v_existing_idem jsonb;
  v_active_seat record;
  v_active_ticket public.matchmaking_queue%rowtype;
  v_slots_needed int;
  v_opponents_needed int;
  v_opponents_found record;
  v_participants text[];
  v_ticket_ids uuid[];
  v_match_id uuid;
  v_room text;
  v_ticket_id uuid;
  v_seat_color text;
  v_deadline timestamptz;
  v_mode_code smallint;
  v_stake_keys text[];
  v_commit_res jsonb;
  v_result jsonb;
begin
  IF v_mode NOT IN ('classic', 'power', 'quicky', 'snakes', 'ctf') OR p_match_type NOT IN ('1v1', '2v2', '4P') THEN
    RAISE EXCEPTION 'INVALID_QUEUE_PARAMS' USING ERRCODE = 'P0001';
  END IF;
  IF v_mode = 'snakes' AND p_match_type = '2v2' THEN
    RAISE EXCEPTION 'SNAKES_2V2_NOT_SUPPORTED' USING ERRCODE = 'P0001';
  END IF;

  perform pg_advisory_xact_lock(hashtext('mm_wallet:' || v_player));

  IF v_idem IS NOT NULL THEN
    SELECT response_body INTO v_existing_idem
      FROM public.idempotency_keys
     WHERE scope = 'mm:join'
       AND actor_wallet = v_player
       AND idempotency_key = v_idem
       AND expires_at > now();
    IF v_existing_idem IS NOT NULL THEN
      RETURN v_existing_idem || jsonb_build_object('idempotent', true);
    END IF;
  END IF;

  UPDATE public.matchmaking_queue
     SET status = 'expired',
         cancelled_at = COALESCE(cancelled_at, now())
   WHERE player_id = v_player
     AND status IN ('searching', 'reserved')
     AND expires_at <= now();

  SELECT s.match_id, s.color, m.room_code, m.lifecycle_status, m.match_shape, m.join_deadline_at
    INTO v_active_seat
    FROM public.match_seats s
    JOIN public.matches m ON m.id = s.match_id
   WHERE s.wallet_address = v_player
     AND s.seat_kind = 'human'
     AND s.seat_status IN ('reserved', 'joining', 'joined', 'active')
     AND m.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
   ORDER BY s.assigned_at DESC
   LIMIT 1;

  IF FOUND THEN
    v_result := jsonb_build_object(
      'status', 'matched',
      'already_in_match', true,
      'match_id', v_active_seat.match_id,
      'room_code', v_active_seat.room_code,
      'match_shape', COALESCE(v_active_seat.match_shape, p_match_type),
      'seat_color', v_active_seat.color,
      'lifecycle_status', v_active_seat.lifecycle_status,
      'join_deadline_at', v_active_seat.join_deadline_at
    );
    IF v_idem IS NOT NULL THEN
      INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
      VALUES ('mm:join', v_player, v_idem, 200, v_result, v_active_seat.match_id::text)
      ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
    END IF;
    RETURN v_result;
  END IF;

  SELECT * INTO v_active_ticket
    FROM public.matchmaking_queue
   WHERE player_id = v_player
     AND status IN ('reserved', 'matched', 'joining')
     AND expires_at > now()
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF FOUND AND v_active_ticket.match_id IS NOT NULL THEN
    SELECT s.color, m.lifecycle_status, m.join_deadline_at, m.match_shape
      INTO v_active_seat
      FROM public.matches m
      LEFT JOIN public.match_seats s
        ON s.match_id = m.id AND s.wallet_address = v_player
     WHERE m.id = v_active_ticket.match_id;

    v_result := jsonb_build_object(
      'status', v_active_ticket.status,
      'ticket_id', v_active_ticket.id,
      'match_id', v_active_ticket.match_id,
      'room_code', v_active_ticket.room_code,
      'match_shape', COALESCE(v_active_seat.match_shape, v_active_ticket.match_type),
      'seat_color', v_active_seat.color,
      'lifecycle_status', COALESCE(v_active_seat.lifecycle_status, 'joining'),
      'join_deadline_at', COALESCE(v_active_seat.join_deadline_at, v_active_ticket.join_deadline_at),
      'version', v_active_ticket.version
    );
    IF v_idem IS NOT NULL THEN
      INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
      VALUES ('mm:join', v_player, v_idem, 200, v_result, v_active_ticket.match_id::text)
      ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
    END IF;
    RETURN v_result;
  END IF;

  IF v_wager = 0 THEN
    IF EXISTS (
      SELECT 1
        FROM public.arena_match_stakes st
       WHERE st.wallet_address = v_player
         AND st.match_key = ('qm:' || v_player)
         AND st.status = 'reserved'
    ) THEN
      PERFORM public.arena_vault_release(v_player, 'qm:' || v_player);
    END IF;
    v_eff_min := 0;
    v_eff_max := 0;
  ELSE
    IF NOT EXISTS (
      SELECT 1
        FROM public.arena_match_stakes st
       WHERE st.wallet_address = v_player
         AND st.match_key = ('qm:' || v_player)
         AND st.status = 'reserved'
         AND st.amount >= v_wager
    ) THEN
      PERFORM public.arena_vault_reserve(v_player, 'qm:' || v_player, v_wager);
    END IF;
    v_eff_min := v_wager;
    v_eff_max := v_wager;
  END IF;

  v_slots_needed := CASE WHEN p_match_type IN ('2v2', '4P') THEN 4 ELSE 2 END;
  v_opponents_needed := v_slots_needed - 1;
  v_mode_code := CASE v_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;

  WITH candidates AS (
    SELECT q2.id, q2.player_id
      FROM public.matchmaking_queue q2
     WHERE q2.game_mode = v_mode
       AND q2.match_type = p_match_type
       AND q2.ranked = p_ranked
       AND q2.status = 'searching'
       AND q2.expires_at > now()
       AND lower(q2.player_id) <> v_player
       AND ((v_wager = 0 AND q2.wager = 0) OR (v_wager > 0 AND q2.wager = v_wager))
       AND q2.wager >= v_eff_min
       AND q2.wager <= v_eff_max
       AND v_wager >= COALESCE(q2.wager_min, q2.wager)
       AND v_wager <= COALESCE(q2.wager_max, q2.wager)
       AND (
         v_wager = 0 OR EXISTS (
           SELECT 1
             FROM public.arena_match_stakes st
            WHERE st.wallet_address = lower(q2.player_id)
              AND st.match_key = ('qm:' || lower(q2.player_id))
              AND st.status = 'reserved'
              AND st.amount >= q2.wager
         )
       )
       AND NOT EXISTS (
         SELECT 1
           FROM public.match_seats s
           JOIN public.matches mx ON mx.id = s.match_id
          WHERE s.wallet_address = lower(q2.player_id)
            AND s.seat_kind = 'human'
            AND s.seat_status IN ('reserved', 'joining', 'joined', 'active')
            AND mx.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
       )
     ORDER BY q2.created_at ASC
     LIMIT v_opponents_needed
     FOR UPDATE OF q2 SKIP LOCKED
  )
  SELECT
    COALESCE(array_agg(lower(player_id)), ARRAY[]::text[]) AS player_ids,
    COALESCE(array_agg(id), ARRAY[]::uuid[]) AS ticket_ids
  INTO v_opponents_found
  FROM candidates;

  IF cardinality(v_opponents_found.player_ids) = v_opponents_needed THEN
    v_room := 'QM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    v_participants := array_prepend(v_player, v_opponents_found.player_ids);
    v_ticket_ids := v_opponents_found.ticket_ids;
    v_deadline := now() + interval '30 seconds';

    INSERT INTO public.matches (
      room_code, game_mode, game_mode_code, match_shape, participants,
      lifecycle_status, origin, join_policy, entry_fee, ranked, join_deadline_at
    )
    VALUES (
      v_room, v_mode, v_mode_code, p_match_type, v_participants,
      'joining', 'arena', 'matchmaking', v_wager, p_ranked, v_deadline
    )
    RETURNING id INTO v_match_id;

    PERFORM public.assign_match_seats(v_match_id, p_match_type, v_participants);
    UPDATE public.match_seats
       SET seat_status = 'joining'
     WHERE match_id = v_match_id;

    SELECT color INTO v_seat_color
      FROM public.match_seats
     WHERE match_id = v_match_id AND wallet_address = v_player
     LIMIT 1;

    UPDATE public.matchmaking_queue
       SET status = 'matched',
           match_id = v_match_id,
           room_code = v_room,
           join_deadline_at = v_deadline,
           expires_at = now() + interval '10 minutes'
     WHERE id = ANY(v_ticket_ids);

    UPDATE public.matchmaking_queue
       SET game_mode = v_mode,
           match_type = p_match_type,
           wager = v_wager,
           wager_min = v_eff_min,
           wager_max = v_eff_max,
           ranked = p_ranked,
           status = 'matched',
           match_id = v_match_id,
           room_code = v_room,
           join_deadline_at = v_deadline,
           expires_at = now() + interval '10 minutes',
           idempotency_key = COALESCE(v_idem, idempotency_key)
     WHERE player_id = v_player
       AND status = 'searching'
     RETURNING id INTO v_ticket_id;

    IF v_ticket_id IS NULL THEN
      INSERT INTO public.matchmaking_queue (
        player_id, game_mode, match_type, wager, wager_min, wager_max,
        ranked, status, match_id, room_code, join_deadline_at, expires_at, idempotency_key
      )
      VALUES (
        v_player, v_mode, p_match_type, v_wager, v_eff_min, v_eff_max,
        p_ranked, 'matched', v_match_id, v_room, v_deadline, now() + interval '10 minutes', v_idem
      )
      RETURNING id INTO v_ticket_id;
    END IF;

    IF v_wager > 0 THEN
      SELECT array_agg('qm:' || p) INTO v_stake_keys FROM unnest(v_participants) AS p;
      v_commit_res := public.arena_vault_commit_match(v_stake_keys, v_match_id::text);
      IF COALESCE((v_commit_res->>'committed')::int, 0) < cardinality(v_participants) THEN
        RAISE EXCEPTION 'VAULT_COMMIT_INCOMPLETE' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    INSERT INTO public.match_outbox (match_id, operation_type, dedup_key, payload)
    VALUES (
      v_match_id,
      'match_found_hint',
      'match_found_hint:' || v_match_id::text,
      jsonb_build_object('match_id', v_match_id, 'room_code', v_room, 'participants', v_participants)
    )
    ON CONFLICT (dedup_key) DO NOTHING;

    v_result := jsonb_build_object(
      'status', 'matched',
      'match_id', v_match_id,
      'room_code', v_room,
      'match_shape', p_match_type,
      'seat_color', v_seat_color,
      'lifecycle_status', 'joining',
      'join_deadline_at', v_deadline,
      'participants', v_participants,
      'ticket_id', v_ticket_id,
      'effective_wager_min', v_eff_min,
      'effective_wager_max', v_eff_max
    );

    IF v_idem IS NOT NULL THEN
      INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
      VALUES ('mm:join', v_player, v_idem, 200, v_result, v_match_id::text)
      ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
    END IF;

    RETURN v_result;
  END IF;

  UPDATE public.matchmaking_queue
     SET game_mode = v_mode,
         match_type = p_match_type,
         wager = v_wager,
         wager_min = v_eff_min,
         wager_max = v_eff_max,
         ranked = p_ranked,
         expires_at = now() + interval '30 seconds',
         idempotency_key = COALESCE(v_idem, idempotency_key)
   WHERE player_id = v_player
     AND status = 'searching'
   RETURNING id INTO v_ticket_id;

  IF v_ticket_id IS NULL THEN
    INSERT INTO public.matchmaking_queue (
      player_id, game_mode, match_type, wager, wager_min, wager_max,
      ranked, status, expires_at, idempotency_key
    )
    VALUES (
      v_player, v_mode, p_match_type, v_wager, v_eff_min, v_eff_max,
      p_ranked, 'searching', now() + interval '30 seconds', v_idem
    )
    RETURNING id INTO v_ticket_id;
  END IF;

  v_result := jsonb_build_object(
    'status', 'searching',
    'ticket_id', v_ticket_id,
    'effective_wager_min', v_eff_min,
    'effective_wager_max', v_eff_max
  );

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('mm:join', v_player, v_idem, 200, v_result, v_ticket_id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_join_queue(text, text, text, numeric, numeric, numeric, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_join_queue(text, text, text, numeric, numeric, numeric, boolean, text) TO service_role;

-- ── 4. Update mm_join_hybrid(11) ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.mm_join_hybrid(
  p_player_id text,
  p_game_mode text,
  p_match_type text,
  p_wager numeric DEFAULT 0,
  p_wager_min numeric DEFAULT NULL,
  p_wager_max numeric DEFAULT NULL,
  p_room_code text DEFAULT NULL,
  p_slots_needed int DEFAULT NULL,
  p_party_wallets text[] DEFAULT NULL,
  p_ranked boolean DEFAULT false,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_player text := lower(trim(p_player_id));
  v_mode text := CASE WHEN p_game_mode = 'quick' THEN 'quicky' ELSE p_game_mode END;
  v_room text := NULLIF(trim(COALESCE(p_room_code, '')), '');
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_wager numeric := GREATEST(0, COALESCE(p_wager, 0));
  v_eff_min numeric;
  v_eff_max numeric;
  v_existing_idem jsonb;
  v_ticket_id uuid;
  v_total_seats int;
  v_opponents_needed int;
  v_opponents_found record;
  v_party text[];
  v_participants text[];
  v_match_id uuid;
  v_forming_match public.matches%rowtype;
  v_seat_color text;
  v_deadline timestamptz;
  v_mode_code smallint;
  v_stake_keys text[];
  v_commit_res jsonb;
  v_result jsonb;
BEGIN
  IF v_room IS NULL THEN
    RAISE EXCEPTION 'HYBRID_REQUIRES_ROOM_CODE' USING ERRCODE = 'P0001';
  END IF;

  IF v_mode NOT IN ('classic', 'power', 'quicky', 'snakes', 'ctf') OR p_match_type NOT IN ('1v1', '2v2', '4P') THEN
    RAISE EXCEPTION 'INVALID_QUEUE_PARAMS' USING ERRCODE = 'P0001';
  END IF;
  IF v_mode = 'snakes' AND p_match_type = '2v2' THEN
    RAISE EXCEPTION 'SNAKES_2V2_NOT_SUPPORTED' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mm_wallet:' || v_player));

  IF v_idem IS NOT NULL THEN
    SELECT response_body INTO v_existing_idem
      FROM public.idempotency_keys
     WHERE scope = 'mm:hybrid'
       AND actor_wallet = v_player
       AND idempotency_key = v_idem
       AND expires_at > now();
    IF v_existing_idem IS NOT NULL THEN
      RETURN v_existing_idem || jsonb_build_object('idempotent', true);
    END IF;
  END IF;

  UPDATE public.matchmaking_queue
     SET status = 'expired',
         cancelled_at = COALESCE(cancelled_at, now())
   WHERE player_id = v_player
     AND status IN ('searching', 'reserved')
     AND expires_at <= now();

  IF (p_wager = 0) <> (v_wager = 0)
     OR (v_wager = 0 AND (COALESCE(p_wager_min, 0) > 0 OR COALESCE(p_wager_max, 0) > 0))
     OR (v_wager > 0 AND p_wager_min IS NOT NULL AND p_wager_min <= 0) THEN
    RAISE EXCEPTION 'WAGER_ISOLATION_VIOLATION' USING ERRCODE = 'P0001';
  END IF;

  IF v_wager = 0 THEN
    v_eff_min := 0;
    v_eff_max := 0;
  ELSE
    v_eff_min := v_wager;
    v_eff_max := v_wager;
  END IF;

  SELECT COALESCE(array_agg(w ORDER BY ord), ARRAY[]::text[])
    INTO v_party
    FROM (
      SELECT w, min(ord) AS ord
        FROM (
          SELECT lower(trim(x)) AS w, row_number() OVER () AS ord
            FROM unnest(COALESCE(p_party_wallets, ARRAY[]::text[]) || ARRAY[v_player]) AS x
           WHERE x IS NOT NULL AND length(trim(x)) > 0
        ) raw
       GROUP BY w
    ) dedup;

  v_total_seats := CASE WHEN p_match_type IN ('2v2', '4P') THEN 4 ELSE 2 END;
  v_opponents_needed := GREATEST(
    1,
    LEAST(v_total_seats - 1, COALESCE(p_slots_needed, v_total_seats - cardinality(v_party)))
  );
  v_mode_code := CASE v_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;

  UPDATE public.matchmaking_queue
     SET game_mode = v_mode,
         match_type = p_match_type,
         wager = v_wager,
         wager_min = v_eff_min,
         wager_max = v_eff_max,
         ranked = p_ranked,
         room_code = v_room,
         expires_at = now() + interval '30 seconds',
         idempotency_key = COALESCE(v_idem, idempotency_key)
   WHERE player_id = v_player
     AND status = 'searching'
   RETURNING id INTO v_ticket_id;

  IF v_ticket_id IS NULL THEN
    INSERT INTO public.matchmaking_queue (
      player_id, game_mode, match_type, wager, wager_min, wager_max,
      ranked, room_code, status, expires_at, idempotency_key
    )
    VALUES (
      v_player, v_mode, p_match_type, v_wager, v_eff_min, v_eff_max,
      p_ranked, v_room, 'searching', now() + interval '30 seconds', v_idem
    )
    RETURNING id INTO v_ticket_id;
  END IF;

  WITH candidates AS (
    SELECT q2.id, q2.player_id
      FROM public.matchmaking_queue q2
     WHERE q2.status = 'searching'
       AND q2.expires_at > now()
       AND NOT (lower(q2.player_id) = ANY(v_party))
       AND q2.game_mode = v_mode
       AND q2.match_type = p_match_type
       AND q2.ranked = p_ranked
       AND (q2.room_code IS NULL OR length(trim(q2.room_code)) = 0)
       AND ((v_wager = 0 AND q2.wager = 0) OR (v_wager > 0 AND q2.wager = v_wager))
       AND q2.wager >= v_eff_min
       AND q2.wager <= v_eff_max
       AND v_wager >= COALESCE(q2.wager_min, q2.wager)
       AND v_wager <= COALESCE(q2.wager_max, q2.wager)
       AND (
         v_wager = 0 OR EXISTS (
           SELECT 1
             FROM public.arena_match_stakes st
            WHERE st.wallet_address = lower(q2.player_id)
              AND st.match_key = ('qm:' || lower(q2.player_id))
              AND st.status = 'reserved'
              AND st.amount >= q2.wager
         )
       )
       AND NOT EXISTS (
         SELECT 1
           FROM public.match_seats s
           JOIN public.matches mx ON mx.id = s.match_id
          WHERE lower(s.wallet_address) = lower(q2.player_id)
            AND s.seat_kind = 'human'
            AND s.seat_status IN ('reserved', 'joining', 'joined', 'active')
            AND mx.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
       )
     ORDER BY q2.created_at ASC
     LIMIT v_opponents_needed
     FOR UPDATE OF q2 SKIP LOCKED
  )
  SELECT
    COALESCE(array_agg(lower(player_id)), ARRAY[]::text[]) AS player_ids,
    COALESCE(array_agg(id), ARRAY[]::uuid[]) AS ticket_ids
  INTO v_opponents_found
  FROM candidates;

  IF cardinality(v_opponents_found.player_ids) = v_opponents_needed THEN
    v_participants := v_party || v_opponents_found.player_ids;
    v_deadline := now() + interval '5 minutes';

    SELECT * INTO v_forming_match
      FROM public.matches
     WHERE upper(room_code) = upper(v_room)
       AND lifecycle_status = 'forming'
     FOR UPDATE;

    IF FOUND THEN
      v_match_id := v_forming_match.id;
      DELETE FROM public.match_seats WHERE match_id = v_match_id;
      UPDATE public.game_invites
         SET status = 'expired'
       WHERE match_id = v_match_id
         AND status = 'pending';
      UPDATE public.matches
         SET game_mode = v_mode,
             game_mode_code = v_mode_code,
             match_shape = p_match_type,
             participants = v_participants,
             lifecycle_status = 'joining',
             origin = 'hybrid',
             join_policy = 'matchmaking',
             entry_fee = v_wager,
             ranked = p_ranked,
             join_deadline_at = v_deadline,
             started_at = COALESCE(started_at, now()),
             version = version + 1
       WHERE id = v_match_id;
    ELSE
      INSERT INTO public.matches (
        game_mode, game_mode_code, match_shape, participants, room_code,
        lifecycle_status, origin, join_policy, entry_fee, ranked, join_deadline_at, started_at
      )
      VALUES (
        v_mode, v_mode_code, p_match_type, v_participants, v_room,
        'joining', 'hybrid', 'matchmaking', v_wager, p_ranked, v_deadline, now()
      )
      RETURNING id INTO v_match_id;
    END IF;

    PERFORM public.assign_match_seats(v_match_id, p_match_type, v_participants);
    UPDATE public.match_seats
       SET seat_status = 'joining'
     WHERE match_id = v_match_id;

    SELECT color INTO v_seat_color
      FROM public.match_seats
     WHERE match_id = v_match_id AND lower(wallet_address) = v_player
     LIMIT 1;

    UPDATE public.matchmaking_queue
       SET status = 'matched',
           match_id = v_match_id,
           room_code = v_room,
           join_deadline_at = v_deadline,
           expires_at = now() + interval '10 minutes'
     WHERE id = ANY(v_opponents_found.ticket_ids) OR id = v_ticket_id;

    IF v_wager > 0 THEN
      SELECT array_agg(k) INTO v_stake_keys
        FROM (
          SELECT 'room:' || v_room AS k
          UNION ALL
          SELECT 'qm:' || p FROM unnest(v_participants) AS p
        ) ks;
      v_commit_res := public.arena_vault_commit_match(v_stake_keys, v_match_id::text);
      IF COALESCE((v_commit_res->>'committed')::int, 0) < cardinality(v_participants) THEN
        RAISE EXCEPTION 'VAULT_COMMIT_INCOMPLETE' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    INSERT INTO public.match_outbox (match_id, operation_type, dedup_key, payload)
    VALUES (
      v_match_id,
      'match_found_hint',
      'match_found_hint:' || v_match_id::text,
      jsonb_build_object('match_id', v_match_id, 'room_code', v_room, 'participants', v_participants)
    )
    ON CONFLICT (dedup_key) DO NOTHING;

    v_result := jsonb_build_object(
      'status', 'matched',
      'ticket_id', v_ticket_id,
      'match_id', v_match_id,
      'room_code', v_room,
      'match_shape', p_match_type,
      'seat_color', v_seat_color,
      'lifecycle_status', 'joining',
      'join_deadline_at', v_deadline,
      'participants', v_participants,
      'guest_id', v_opponents_found.player_ids[1]
    );

    IF v_idem IS NOT NULL THEN
      INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
      VALUES ('mm:hybrid', v_player, v_idem, 200, v_result, v_match_id::text)
      ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
    END IF;

    RETURN v_result;
  END IF;

  v_result := jsonb_build_object(
    'status', 'searching',
    'ticket_id', v_ticket_id,
    'effective_wager_min', v_eff_min,
    'effective_wager_max', v_eff_max
  );
  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('mm:hybrid', v_player, v_idem, 200, v_result, v_ticket_id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_join_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[], boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_join_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[], boolean, text) TO service_role;

-- ── 5. Update mm_backfill_bots(7) ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.mm_backfill_bots(
  p_player_id text,
  p_game_mode text,
  p_match_type text,
  p_party_wallets text[] default null,
  p_bot_difficulty text default 'pro',
  p_room_code text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player text := lower(trim(p_player_id));
  v_mode text := CASE WHEN p_game_mode = 'quick' THEN 'quicky' ELSE p_game_mode END;
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_existing_idem jsonb;
  v_seat_colors text[];
  v_total_seats int;
  v_humans text[];
  v_bot_count int;
  v_bots text[] := ARRAY[]::text[];
  v_participants text[];
  v_room text;
  v_mode_code smallint;
  v_match_id uuid;
  v_seats_json jsonb := '[]'::jsonb;
  v_i int;
  v_color text;
  v_kind text;
  v_result jsonb;
begin
  IF v_mode = 'snakes' AND p_match_type = '2v2' THEN
    RAISE EXCEPTION 'SNAKES_2V2_NOT_SUPPORTED' USING ERRCODE = 'P0001';
  END IF;

  perform pg_advisory_xact_lock(hashtext('mm_wallet:' || v_player));

  IF v_idem IS NOT NULL THEN
    SELECT response_body INTO v_existing_idem
      FROM public.idempotency_keys
     WHERE scope = 'mm:backfill'
       AND actor_wallet = v_player
       AND idempotency_key = v_idem
       AND expires_at > now();
    IF v_existing_idem IS NOT NULL THEN
      RETURN v_existing_idem || jsonb_build_object('idempotent', true);
    END IF;
  END IF;

  IF p_match_type = '1v1' THEN
    v_seat_colors := ARRAY['green', 'yellow'];
  ELSE
    v_seat_colors := ARRAY['green', 'red', 'yellow', 'blue'];
  END IF;
  v_total_seats := cardinality(v_seat_colors);

  SELECT COALESCE(array_agg(w ORDER BY ord), ARRAY[v_player])
    INTO v_humans
    FROM (
      SELECT w, min(ord) AS ord
        FROM (
          SELECT v_player AS w, 0 AS ord
          UNION ALL
          SELECT lower(trim(x)) AS w, row_number() OVER () AS ord
            FROM unnest(COALESCE(p_party_wallets, ARRAY[]::text[])) AS x
           WHERE x ~* '^0x[0-9a-f]{40}$' AND lower(trim(x)) <> v_player
        ) raw
       GROUP BY w
       LIMIT GREATEST(1, v_total_seats - 1)
    ) dedup;

  IF EXISTS (
    SELECT 1
      FROM public.arena_match_stakes
     WHERE status IN ('reserved', 'committed')
       AND (
         wallet_address = ANY(v_humans)
         OR (p_room_code IS NOT NULL AND match_key = ('room:' || trim(p_room_code)))
       )
  ) THEN
    RAISE EXCEPTION 'BOT_BACKFILL_FREE_ONLY' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.matchmaking_queue
     SET status = 'cancelled'
   WHERE player_id = v_player
     AND status IN ('searching', 'reserved');

  v_bot_count := GREATEST(1, v_total_seats - cardinality(v_humans));
  FOR v_i IN 1..v_bot_count LOOP
    v_bots := array_append(v_bots, 'bot:' || v_i::text);
  END LOOP;
  v_participants := v_humans || v_bots;
  v_room := 'AI-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_mode_code := CASE v_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;

  INSERT INTO public.matches (
    room_code, game_mode, game_mode_code, match_shape, participants,
    host_proven, room_owner, lifecycle_status, origin, join_policy, entry_fee, ranked, metadata
  )
  VALUES (
    v_room, v_mode, v_mode_code, p_match_type, v_participants,
    false, v_player, 'active', 'bot_backfill', 'matchmaking', 0, false,
    jsonb_build_object('botBackfill', true, 'unranked', true, 'botDifficulty', p_bot_difficulty)
  )
  RETURNING id INTO v_match_id;

  FOR v_i IN 1..cardinality(v_participants) LOOP
    v_color := v_seat_colors[v_i];
    v_kind := CASE WHEN v_i <= cardinality(v_humans) THEN 'human' ELSE 'bot' END;

    INSERT INTO public.match_seats (match_id, color, wallet_address, seat_index, seat_kind, seat_status, ready)
    VALUES (v_match_id, v_color, v_participants[v_i], v_i - 1, v_kind, 'active', true);

    v_seats_json := v_seats_json || jsonb_build_object(
      'color', v_color,
      'walletAddress', v_participants[v_i],
      'seatIndex', v_i - 1,
      'seatKind', v_kind
    );
  END LOOP;

  v_result := jsonb_build_object(
    'status', 'matched',
    'matchId', v_match_id,
    'roomCode', v_room,
    'gameMode', v_mode,
    'matchType', p_match_type,
    'seats', v_seats_json,
    'botCount', v_bot_count,
    'unranked', true
  );

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('mm:backfill', v_player, v_idem, 200, v_result, v_match_id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.mm_backfill_bots(text, text, text, text[], text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_backfill_bots(text, text, text, text[], text, text, text) TO service_role;

-- ── 6. Update lobby_create(7) & lobby_update_options(7) ─────────────────────

CREATE OR REPLACE FUNCTION public.lobby_create(
  p_host text,
  p_room_code text DEFAULT NULL,
  p_match_shape text DEFAULT '2v2',
  p_game_mode text DEFAULT 'power',
  p_entry_fee numeric DEFAULT 0,
  p_join_policy text DEFAULT 'invite',
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_host text := lower(trim(COALESCE(p_host, '')));
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_existing_idem jsonb;
  v_active_seat record;
  v_room_code text;
  v_secret text;
  v_entry_fee numeric := GREATEST(0, COALESCE(p_entry_fee, 0));
  v_shape text := CASE WHEN p_match_shape IN ('1v1', '2v2', '4P') THEN p_match_shape ELSE NULL END;
  v_raw_mode text := CASE WHEN p_game_mode = 'quick' THEN 'quicky' ELSE p_game_mode END;
  v_mode text := CASE WHEN v_raw_mode IN ('classic', 'power', 'quicky', 'snakes', 'ctf') THEN v_raw_mode ELSE NULL END;
  v_policy text := CASE WHEN p_join_policy IN ('open', 'invite') THEN p_join_policy ELSE 'invite' END;
  v_mode_code smallint;
  v_colors text[];
  v_match_id uuid;
  v_lobby_state jsonb;
  v_result jsonb;
BEGIN
  IF v_host = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_HOST');
  END IF;
  IF v_shape IS NULL OR v_mode IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_LOBBY_CONFIG');
  END IF;
  IF v_mode = 'snakes' AND v_shape = '2v2' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SNAKES_2V2_NOT_SUPPORTED');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lobby_wallet:' || v_host));

  IF v_idem IS NOT NULL THEN
    SELECT response_body INTO v_existing_idem
      FROM public.idempotency_keys
     WHERE scope = 'lobby:create'
       AND actor_wallet = v_host
       AND idempotency_key = v_idem
       AND expires_at > now();
    IF v_existing_idem IS NOT NULL THEN
      RETURN v_existing_idem || jsonb_build_object('idempotent', true);
    END IF;
  END IF;

  SELECT s.match_id, m.room_code, m.lifecycle_status
    INTO v_active_seat
    FROM public.match_seats s
    JOIN public.matches m ON m.id = s.match_id
   WHERE lower(s.wallet_address) = v_host
     AND s.seat_kind = 'human'
     AND s.seat_status IN ('reserved', 'joining', 'joined', 'active')
     AND m.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
   LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'PLAYER_ALREADY_IN_MATCH',
      'activeMatchId', v_active_seat.match_id,
      'activeRoomCode', v_active_seat.room_code,
      'activeLifecycleStatus', v_active_seat.lifecycle_status
    );
  END IF;

  INSERT INTO public.players (wallet_address)
  VALUES (v_host)
  ON CONFLICT (wallet_address) DO NOTHING;

  v_room_code := COALESCE(
    NULLIF(upper(regexp_replace(COALESCE(p_room_code, ''), '[^A-Za-z0-9_-]', '', 'g')), ''),
    'RM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))
  );
  v_secret := substr(encode(sha256((gen_random_uuid()::text || clock_timestamp()::text)::bytea), 'hex'), 1, 32);
  v_mode_code := CASE v_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;
  v_colors := public.lobby_shape_colors(v_shape);

  IF v_entry_fee > 0 THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.arena_match_stakes st
       WHERE st.wallet_address = v_host
         AND st.match_key = ('room:' || v_room_code)
         AND st.status = 'reserved'
         AND st.amount >= v_entry_fee
    ) THEN
      PERFORM public.arena_vault_reserve(v_host, 'room:' || v_room_code, v_entry_fee);
    END IF;
  END IF;

  INSERT INTO public.matches (
    room_code,
    room_owner,
    game_mode,
    game_mode_code,
    match_shape,
    participants,
    host_proven,
    origin,
    join_policy,
    entry_fee,
    ranked,
    lifecycle_status,
    expires_at,
    metadata
  )
  VALUES (
    v_room_code,
    v_host,
    v_mode,
    v_mode_code,
    v_shape,
    ARRAY[v_host],
    (v_host ~* '^0x[a-f0-9]{40}$'),
    CASE WHEN v_policy = 'open' THEN 'open' ELSE 'invite' END,
    v_policy,
    v_entry_fee,
    false,
    'forming',
    now() + interval '30 minutes',
    jsonb_build_object(
      'hostWallet', v_host,
      'roomSecret', v_secret,
      'roomSecretHash', encode(sha256(v_secret::bytea), 'hex'),
      'kickedWallets', '[]'::jsonb
    )
  )
  RETURNING id INTO v_match_id;

  INSERT INTO public.match_seats (
    match_id,
    seat_index,
    color,
    wallet_address,
    seat_kind,
    seat_status,
    ready,
    joined_at,
    ready_at
  )
  VALUES (
    v_match_id,
    0,
    v_colors[1],
    v_host,
    'human',
    'joined',
    true,
    now(),
    now()
  );

  v_lobby_state := public.lobby_build_state(v_match_id, true);
  v_result := jsonb_build_object(
    'ok', true,
    'matchId', v_match_id,
    'roomCode', v_room_code,
    'roomSecret', v_secret,
    'lobbyState', v_lobby_state
  );

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('lobby:create', v_host, v_idem, 200, v_result, v_match_id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_create(text, text, text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_create(text, text, text, text, numeric, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.lobby_update_options(
  p_actor text,
  p_match_id uuid,
  p_swap_from int DEFAULT NULL,
  p_swap_to int DEFAULT NULL,
  p_entry_fee numeric DEFAULT NULL,
  p_game_mode text DEFAULT NULL,
  p_join_policy text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := lower(trim(COALESCE(p_actor, '')));
  v_match public.matches%rowtype;
  v_host text;
  v_colors text[];
  v_total int;
  v_seat_a public.match_seats%rowtype;
  v_seat_b public.match_seats%rowtype;
  v_has_a boolean;
  v_has_b boolean;
  v_other_humans int;
  v_next_fee numeric;
  v_raw_mode text := CASE WHEN p_game_mode = 'quick' THEN 'quicky' ELSE p_game_mode END;
  v_next_mode text;
  v_next_mode_code smallint;
  v_next_policy text;
  v_stake_row record;
BEGIN
  IF v_actor = '' OR p_match_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  END IF;

  SELECT * INTO v_match
    FROM public.matches
   WHERE id = p_match_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_NOT_FOUND');
  END IF;

  IF v_match.lifecycle_status <> 'forming' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_ALREADY_STARTED');
  END IF;

  v_host := COALESCE(
    NULLIF(lower(trim(v_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_match.participants[1], '')))
  );
  IF v_actor <> v_host THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ONLY_HOST_CAN_EDIT');
  END IF;

  v_colors := public.lobby_shape_colors(COALESCE(v_match.match_shape, '4P'));
  v_total := array_length(v_colors, 1);

  IF p_swap_from IS NOT NULL AND p_swap_to IS NOT NULL AND p_swap_from <> p_swap_to THEN
    IF p_swap_from < 0 OR p_swap_from >= v_total OR p_swap_to < 0 OR p_swap_to >= v_total THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_SWAP_SLOT');
    END IF;

    SELECT * INTO v_seat_a
      FROM public.match_seats
     WHERE match_id = v_match.id
       AND seat_index = p_swap_from
       AND seat_status IN ('reserved', 'joined', 'joining', 'active')
     FOR UPDATE;
    v_has_a := FOUND;

    SELECT * INTO v_seat_b
      FROM public.match_seats
     WHERE match_id = v_match.id
       AND seat_index = p_swap_to
       AND seat_status IN ('reserved', 'joined', 'joining', 'active')
     FOR UPDATE;
    v_has_b := FOUND;

    IF v_has_a OR v_has_b THEN
      DELETE FROM public.match_seats
       WHERE match_id = v_match.id
         AND seat_index IN (p_swap_from, p_swap_to);

      IF v_has_a THEN
        INSERT INTO public.match_seats (
          match_id, seat_index, color, wallet_address, seat_kind, seat_status, ready, joined_at, ready_at, invite_id
        ) VALUES (
          v_match.id, p_swap_to, v_colors[p_swap_to + 1], v_seat_a.wallet_address,
          v_seat_a.seat_kind, v_seat_a.seat_status, v_seat_a.ready, v_seat_a.joined_at, v_seat_a.ready_at, v_seat_a.invite_id
        );
      END IF;

      IF v_has_b THEN
        INSERT INTO public.match_seats (
          match_id, seat_index, color, wallet_address, seat_kind, seat_status, ready, joined_at, ready_at, invite_id
        ) VALUES (
          v_match.id, p_swap_from, v_colors[p_swap_from + 1], v_seat_b.wallet_address,
          v_seat_b.seat_kind, v_seat_b.seat_status, v_seat_b.ready, v_seat_b.joined_at, v_seat_b.ready_at, v_seat_b.invite_id
        );
      END IF;
    END IF;
  END IF;

  v_next_fee := v_match.entry_fee;
  IF p_entry_fee IS NOT NULL AND p_entry_fee >= 0 AND p_entry_fee <> v_match.entry_fee THEN
    SELECT count(*) INTO v_other_humans
      FROM public.match_seats
     WHERE match_id = v_match.id
       AND lower(wallet_address) <> v_host
       AND seat_status IN ('reserved', 'joined', 'joining', 'active');

    IF p_entry_fee > v_match.entry_fee AND v_other_humans > 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CANNOT_RAISE_FEE_WITH_GUESTS');
    END IF;

    IF p_entry_fee = 0 THEN
      FOR v_stake_row IN
        SELECT wallet_address
          FROM public.arena_match_stakes
         WHERE match_key = ('room:' || v_match.room_code)
           AND status = 'reserved'
      LOOP
        PERFORM public.arena_vault_release(v_stake_row.wallet_address, 'room:' || v_match.room_code);
      END LOOP;
    ELSE
      FOR v_stake_row IN
        SELECT lower(wallet_address) AS wallet_address
          FROM public.match_seats
         WHERE match_id = v_match.id
           AND seat_kind = 'human'
           AND seat_status IN ('reserved', 'joined', 'joining', 'active')
      LOOP
        PERFORM public.arena_vault_release(v_stake_row.wallet_address, 'room:' || v_match.room_code);
        PERFORM public.arena_vault_reserve(v_stake_row.wallet_address, 'room:' || v_match.room_code, p_entry_fee);
      END LOOP;
    END IF;
    v_next_fee := p_entry_fee;
  END IF;

  v_next_mode := CASE
    WHEN v_raw_mode IN ('classic', 'power', 'quicky', 'snakes', 'ctf') THEN v_raw_mode
    ELSE v_match.game_mode
  END;
  IF v_next_mode = 'snakes' AND COALESCE(v_match.match_shape, '4P') = '2v2' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SNAKES_2V2_NOT_SUPPORTED');
  END IF;
  v_next_mode_code := CASE v_next_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;
  v_next_policy := CASE
    WHEN p_join_policy IN ('open', 'invite') AND v_match.join_policy <> 'clan_war' THEN p_join_policy
    ELSE v_match.join_policy
  END;

  UPDATE public.matches m
     SET entry_fee = v_next_fee,
         game_mode = v_next_mode,
         game_mode_code = v_next_mode_code,
         join_policy = v_next_policy,
         participants = COALESCE(
           (
             SELECT array_agg(lower(ms.wallet_address) ORDER BY ms.seat_index)
               FROM public.match_seats ms
              WHERE ms.match_id = m.id
                AND ms.seat_status IN ('reserved', 'joined', 'joining', 'active')
           ),
           ARRAY[]::text[]
         ),
         version = m.version + 1
   WHERE m.id = v_match.id;

  RETURN jsonb_build_object(
    'ok', true,
    'matchId', v_match.id,
    'lobbyState', public.lobby_build_state(v_match.id, true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_update_options(text, uuid, int, int, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_update_options(text, uuid, int, int, numeric, text, text) TO service_role;

COMMIT;
