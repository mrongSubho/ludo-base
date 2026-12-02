-- ============================================================================
-- Migration: 202612020006_realtime_latency_and_teamup_settings.sql
-- Description:
--   1. Deduplicate live_chat (sender_id, room_code) and add partial unique
--      index + single-write transactional RPC `live_chat_upsert_room_announce`.
--   2. Add TeamUp privacy controls (`allowInspect`, `allowBetting`, `join_policy`)
--      via `lobby_update_privacy_settings` RPC and surface them in `lobby_build_state`.
--   3. Fold caller stale-ticket cleanup atomically into `mm_join_queue` and
--      `mm_join_hybrid` (preserving exact A1 signatures).
-- ============================================================================

BEGIN;

-- ── 1. live_chat single-write transactional room announcement upsert ─────────

WITH ranked AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY sender_id, room_code
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM public.live_chat
  WHERE room_code IS NOT NULL
)
DELETE FROM public.live_chat lc
USING ranked r
WHERE lc.id = r.id
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS live_chat_sender_room_uidx
  ON public.live_chat (sender_id, room_code)
  WHERE room_code IS NOT NULL;

CREATE OR REPLACE FUNCTION public.live_chat_upsert_room_announce(
  p_sender text,
  p_room_code text,
  p_content text,
  p_room_open boolean DEFAULT true,
  p_country text DEFAULT 'XX'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sender text := lower(trim(COALESCE(p_sender, '')));
  v_room text := upper(trim(COALESCE(p_room_code, '')));
  v_content text := trim(COALESCE(p_content, ''));
  v_country text := upper(left(COALESCE(NULLIF(trim(p_country), ''), 'XX'), 2));
  v_username text;
  v_avatar text;
  v_row public.live_chat%rowtype;
BEGIN
  IF v_sender = '' OR v_room = '' OR v_content = '' THEN
    RAISE EXCEPTION 'INVALID_ANNOUNCE_PARAMS' USING ERRCODE = 'P0001';
  END IF;

  SELECT p.username, p.avatar_url
    INTO v_username, v_avatar
    FROM public.players p
   WHERE lower(p.wallet_address) = v_sender
   LIMIT 1;

  IF v_username IS NULL OR left(v_username, 2) = '0x' THEN
    IF v_sender LIKE 'guest_%' THEN
      v_username := 'Guest ' || upper(right(v_sender, 4));
    ELSE
      v_username := 'User ' || upper(left(v_sender, 6));
    END IF;
  END IF;

  INSERT INTO public.live_chat (
    sender_id, username, avatar_url, content, country, room_code, room_open, created_at
  )
  VALUES (
    v_sender, v_username, v_avatar, v_content, v_country, v_room, COALESCE(p_room_open, true), now()
  )
  ON CONFLICT (sender_id, room_code) WHERE room_code IS NOT NULL
  DO UPDATE SET
    username = EXCLUDED.username,
    avatar_url = EXCLUDED.avatar_url,
    content = EXCLUDED.content,
    country = EXCLUDED.country,
    room_open = EXCLUDED.room_open,
    created_at = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'sender_id', v_row.sender_id,
    'username', v_row.username,
    'avatar_url', v_row.avatar_url,
    'content', v_row.content,
    'country', v_row.country,
    'created_at', v_row.created_at,
    'room_code', v_row.room_code,
    'room_open', v_row.room_open
  );
END;
$$;

REVOKE ALL ON FUNCTION public.live_chat_upsert_room_announce(text, text, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_chat_upsert_room_announce(text, text, text, boolean, text) TO service_role;

-- ── 2. Surface allowInspect & allowBetting in lobby_build_state ──────────────

CREATE OR REPLACE FUNCTION public.lobby_build_state(
  p_match_id uuid,
  p_include_secret boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match public.matches%rowtype;
  v_colors text[];
  v_roles text[];
  v_host text;
  v_slots jsonb := '[]'::jsonb;
  v_status text;
  v_idx int;
  v_total int;
  v_color text;
  v_role text;
  v_seat record;
  v_slot jsonb;
  v_allow_inspect boolean;
  v_allow_betting boolean;
BEGIN
  SELECT * INTO v_match
    FROM public.matches
   WHERE id = p_match_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_colors := public.lobby_shape_colors(COALESCE(v_match.match_shape, '4P'));
  v_roles := public.lobby_shape_roles(COALESCE(v_match.match_shape, '4P'));
  v_total := array_length(v_colors, 1);
  v_host := COALESCE(
    NULLIF(lower(trim(v_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_match.participants[1], '')))
  );
  v_allow_inspect := COALESCE((v_match.metadata->>'allowInspect')::boolean, true);
  v_allow_betting := COALESCE((v_match.metadata->>'allowBetting')::boolean, true);

  FOR v_idx IN 1..v_total LOOP
    v_color := v_colors[v_idx];
    v_role := v_roles[v_idx];

    SELECT
      ms.wallet_address,
      ms.seat_kind,
      ms.seat_status,
      ms.ready,
      ms.joined_at,
      p.username,
      p.avatar_url,
      p.coins
    INTO v_seat
    FROM public.match_seats ms
    LEFT JOIN public.players p ON lower(p.wallet_address) = lower(ms.wallet_address)
    WHERE ms.match_id = v_match.id
      AND ms.seat_index = (v_idx - 1)
      AND ms.seat_status IN ('invited', 'reserved', 'joined', 'joining', 'active')
    LIMIT 1;

    IF FOUND AND v_seat.wallet_address IS NOT NULL THEN
      v_slot := jsonb_build_object(
        'slotIndex', v_idx - 1,
        'role', CASE WHEN lower(v_seat.wallet_address) = v_host THEN 'host' ELSE v_role END,
        'color', v_color,
        'status', 'joined',
        'playerId', lower(v_seat.wallet_address),
        'playerName', COALESCE(v_seat.username, 'Player'),
        'playerAvatar', v_seat.avatar_url,
        'ready', COALESCE(v_seat.ready, false),
        'playerCoins', v_seat.coins
      );
    ELSE
      v_slot := jsonb_build_object(
        'slotIndex', v_idx - 1,
        'role', v_role,
        'color', v_color,
        'status', 'empty',
        'ready', false
      );
    END IF;

    v_slots := v_slots || jsonb_build_array(v_slot);
  END LOOP;

  v_status := CASE v_match.lifecycle_status
    WHEN 'forming' THEN
      CASE
        WHEN EXISTS (
          SELECT 1 FROM public.matchmaking_queue mq
           WHERE mq.room_code = v_match.room_code
             AND mq.status = 'searching'
             AND mq.expires_at > now()
        ) THEN 'quickmatch'
        ELSE 'forming'
      END
    WHEN 'reserved' THEN 'starting'
    WHEN 'joining' THEN 'starting'
    WHEN 'active' THEN 'playing'
    ELSE 'playing'
  END;

  RETURN jsonb_build_object(
    'matchId', v_match.id,
    'roomCode', v_match.room_code,
    'hostId', v_host,
    'matchType', COALESCE(v_match.match_shape, '4P'),
    'gameMode', COALESCE(v_match.game_mode, 'power'),
    'entryFee', COALESCE(v_match.entry_fee, 0),
    'joinPolicy', COALESCE(v_match.join_policy, 'invite'),
    'allowInspect', v_allow_inspect,
    'allowBetting', v_allow_betting,
    'origin', COALESCE(v_match.origin, 'invite'),
    'lifecycleStatus', v_match.lifecycle_status,
    'joinDeadlineAt', v_match.join_deadline_at,
    'expiresAt', v_match.expires_at,
    'version', v_match.version,
    'slots', v_slots,
    'status', v_status,
    'createdAt', FLOOR(EXTRACT(EPOCH FROM v_match.created_at) * 1000)::bigint
  ) || CASE
    WHEN p_include_secret AND (v_match.metadata ? 'roomSecret')
      THEN jsonb_build_object('roomSecret', v_match.metadata->>'roomSecret')
    ELSE '{}'::jsonb
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_build_state(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_build_state(uuid, boolean) TO service_role;

-- ── 3. Dedicated lobby_update_privacy_settings RPC (preserves lobby_update_options A1) ──

CREATE OR REPLACE FUNCTION public.lobby_update_privacy_settings(
  p_actor text,
  p_match_id uuid,
  p_join_policy text DEFAULT NULL,
  p_allow_inspect boolean DEFAULT NULL,
  p_allow_betting boolean DEFAULT NULL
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
  v_policy text;
  v_meta jsonb;
BEGIN
  IF v_actor = '' OR p_match_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_PARAMS');
  END IF;

  SELECT * INTO v_match
    FROM public.matches
   WHERE id = p_match_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_NOT_FOUND');
  END IF;

  IF v_match.lifecycle_status <> 'forming' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_NOT_FORMING');
  END IF;

  v_host := COALESCE(
    NULLIF(lower(trim(v_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_match.participants[1], '')))
  );

  IF v_actor <> v_host THEN
    RETURN jsonb_build_object('ok', false, 'error', 'HOST_ONLY');
  END IF;

  IF p_join_policy IS NOT NULL AND p_join_policy NOT IN ('open', 'invite') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_JOIN_POLICY');
  END IF;

  v_policy := COALESCE(p_join_policy, v_match.join_policy, 'invite');
  v_meta := COALESCE(v_match.metadata, '{}'::jsonb);

  IF p_allow_inspect IS NOT NULL THEN
    v_meta := v_meta || jsonb_build_object('allowInspect', p_allow_inspect);
  END IF;
  IF p_allow_betting IS NOT NULL THEN
    v_meta := v_meta || jsonb_build_object('allowBetting', p_allow_betting);
  END IF;

  UPDATE public.matches
     SET join_policy = v_policy,
         metadata = v_meta,
         version = version + 1
   WHERE id = p_match_id;

  RETURN jsonb_build_object(
    'ok', true,
    'lobbyState', public.lobby_build_state(p_match_id, false)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_update_privacy_settings(text, uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_update_privacy_settings(text, uuid, text, boolean, boolean) TO service_role;

-- ── 4. Fold atomic stale-ticket cleanup into mm_join_queue (exact A1 signature) ──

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

  -- Fold stale-ticket cleanup atomically into the join transaction so clients
  -- do not need a blocking pre-join /api/matchmaking/cancel round-trip.
  UPDATE public.matchmaking_queue
     SET status = 'expired',
         cancelled_at = COALESCE(cancelled_at, now())
   WHERE player_id = v_player
     AND status IN ('searching', 'reserved')
     AND expires_at <= now();

  -- Check if caller already holds a non-terminal active match seat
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

  -- Check existing matched/joining/reserved ticket for caller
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

  -- Enforce strict paid/free isolation and exact pot-stake parity on paid tables
  IF v_wager = 0 THEN
    -- Release any stale quickmatch vault reservation when switching to a free search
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
    -- Verify caller holds a reserved or available ArenaVault stake for v_wager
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
  v_mode_code := CASE p_game_mode WHEN 'power' THEN 1 WHEN 'quick' THEN 2 ELSE 0 END;

  WITH candidates AS (
    SELECT q2.id, q2.player_id
      FROM public.matchmaking_queue q2
     WHERE q2.game_mode = p_game_mode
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
      v_room, p_game_mode, v_mode_code, p_match_type, v_participants,
      'joining', 'quickmatch', 'matchmaking', v_wager, p_ranked, v_deadline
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
       SET game_mode = p_game_mode,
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
        v_player, p_game_mode, p_match_type, v_wager, v_eff_min, v_eff_max,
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

  -- Upsert searching ticket
  UPDATE public.matchmaking_queue
     SET game_mode = p_game_mode,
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
      v_player, p_game_mode, p_match_type, v_wager, v_eff_min, v_eff_max,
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

-- ── 5. Fold atomic stale-ticket cleanup into mm_join_hybrid (exact A1 signature) ──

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

  IF p_game_mode NOT IN ('classic', 'power', 'quick') OR p_match_type NOT IN ('1v1', '2v2', '4P') THEN
    RAISE EXCEPTION 'INVALID_QUEUE_PARAMS' USING ERRCODE = 'P0001';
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

  -- Fold stale-ticket cleanup atomically into the hybrid join transaction.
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
  v_mode_code := CASE p_game_mode WHEN 'power' THEN 1 WHEN 'quick' THEN 2 ELSE 0 END;

  UPDATE public.matchmaking_queue
     SET game_mode = p_game_mode,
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
      v_player, p_game_mode, p_match_type, v_wager, v_eff_min, v_eff_max,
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
       AND q2.game_mode = p_game_mode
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

    -- S3: Reuse forming lobby row if one already owns this room_code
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
         SET game_mode = p_game_mode,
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
        p_game_mode, v_mode_code, p_match_type, v_participants, v_room,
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

COMMIT;
