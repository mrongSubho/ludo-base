-- ============================================================================
-- Migration: 202612020005_fix_lobby_create_and_invites.sql
-- Description:
--   1. Fix lobby_create & clan_war_get_or_create_match INSERT INTO public.matches
--      removing non-existent `validation_token` column (roomSecret is stored in
--      metadata jsonb) and setting `room_owner`.
--   2. Expire stale/orphaned legacy pending game_invites rows (missing match_id,
--      missing expires_at, past expires_at, or older than 5 minutes).
-- ============================================================================

BEGIN;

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
  v_mode text := CASE WHEN p_game_mode IN ('classic', 'power', 'quick') THEN p_game_mode ELSE NULL END;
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

  -- Reject if host already holds a non-terminal active/joining/forming seat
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
  v_mode_code := CASE v_mode WHEN 'power' THEN 1 WHEN 'quick' THEN 2 ELSE 0 END;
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
    'matchShape', v_shape,
    'gameMode', v_mode,
    'entryFee', v_entry_fee,
    'joinPolicy', v_policy,
    'roomSecret', v_secret,
    'seatColor', v_colors[1],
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

REVOKE ALL ON FUNCTION public.lobby_create(text, text, text, text, numeric, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_create(text, text, text, text, numeric, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.clan_war_get_or_create_match(
  p_actor text,
  p_fixture_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := lower(trim(COALESCE(p_actor, '')));
  v_fixture public.clan_war_fixtures%rowtype;
  v_match public.matches%rowtype;
  v_in_a boolean;
  v_in_b boolean;
  v_allowed text[];
  v_colors text[];
  v_slot_index int;
  v_idx int;
  v_room_code text;
  v_secret text;
  v_match_id uuid;
  v_other_active record;
BEGIN
  IF v_actor = '' OR p_fixture_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('clan_fixture:' || p_fixture_id::text));

  SELECT * INTO v_fixture
    FROM public.clan_war_fixtures
   WHERE id = p_fixture_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FIXTURE_NOT_FOUND');
  END IF;

  IF v_fixture.status IN ('completed', 'walkover', 'mutual_void') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FIXTURE_ALREADY_RESOLVED');
  END IF;

  SELECT
    EXISTS (SELECT 1 FROM unnest(v_fixture.clan_a_seats) w WHERE lower(w) = v_actor),
    EXISTS (SELECT 1 FROM unnest(v_fixture.clan_b_seats) w WHERE lower(w) = v_actor)
  INTO v_in_a, v_in_b;

  IF NOT v_in_a AND NOT v_in_b THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_FIXTURE_PLAYER');
  END IF;

  SELECT COALESCE(array_agg(lower(w)), ARRAY[]::text[])
    INTO v_allowed
    FROM (
      SELECT unnest(v_fixture.clan_a_seats) AS w
      UNION ALL
      SELECT unnest(v_fixture.clan_b_seats) AS w
    ) t;

  v_colors := public.lobby_shape_colors(v_fixture.game_shape);

  v_slot_index := NULL;
  IF v_fixture.game_shape = '1v1' THEN
    v_slot_index := CASE WHEN v_in_a THEN 0 ELSE 1 END;
  ELSE
    IF v_in_a THEN
      FOR v_idx IN 1..COALESCE(array_length(v_fixture.clan_a_seats, 1), 0) LOOP
        IF lower(v_fixture.clan_a_seats[v_idx]) = v_actor THEN
          v_slot_index := v_idx - 1;
          EXIT;
        END IF;
      END LOOP;
    ELSE
      FOR v_idx IN 1..COALESCE(array_length(v_fixture.clan_b_seats, 1), 0) LOOP
        IF lower(v_fixture.clan_b_seats[v_idx]) = v_actor THEN
          v_slot_index := 2 + (v_idx - 1);
          EXIT;
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF v_fixture.match_id IS NOT NULL AND v_fixture.match_id ~* '^[0-9a-f-]{36}$' THEN
    SELECT * INTO v_match
      FROM public.matches
     WHERE id = v_fixture.match_id::uuid
     FOR UPDATE;
    IF FOUND AND v_match.lifecycle_status IN ('forming', 'reserved', 'joining', 'active') THEN
      IF v_match.lifecycle_status = 'forming' AND NOT EXISTS (
        SELECT 1 FROM public.match_seats
         WHERE match_id = v_match.id AND lower(wallet_address) = v_actor
           AND seat_status IN ('reserved', 'joined', 'joining', 'active')
      ) THEN
        SELECT s.match_id, m.room_code INTO v_other_active
          FROM public.match_seats s
          JOIN public.matches m ON m.id = s.match_id
         WHERE lower(s.wallet_address) = v_actor
           AND s.seat_kind = 'human'
           AND s.seat_status IN ('reserved', 'joined', 'joining', 'active')
           AND m.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
           AND m.id <> v_match.id
         LIMIT 1;
        IF FOUND THEN
          RETURN jsonb_build_object(
            'ok', false,
            'error', 'PLAYER_ALREADY_IN_MATCH',
            'activeMatchId', v_other_active.match_id,
            'activeRoomCode', v_other_active.room_code
          );
        END IF;

        INSERT INTO public.players (wallet_address)
        VALUES (v_actor)
        ON CONFLICT (wallet_address) DO NOTHING;

        INSERT INTO public.match_seats (
          match_id, seat_index, color, wallet_address, seat_kind, seat_status, ready, joined_at
        )
        VALUES (
          v_match.id, v_slot_index, v_colors[v_slot_index + 1], v_actor, 'human', 'joined', true, now()
        )
        ON CONFLICT (match_id, color) DO UPDATE
          SET wallet_address = EXCLUDED.wallet_address,
              seat_index = EXCLUDED.seat_index,
              seat_status = 'joined',
              ready = true,
              joined_at = now();

        UPDATE public.matches m
           SET participants = COALESCE(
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
      END IF;

      RETURN jsonb_build_object(
        'ok', true,
        'matchId', v_match.id,
        'roomCode', v_match.room_code,
        'lifecycleStatus', v_match.lifecycle_status,
        'seatColor', v_colors[v_slot_index + 1],
        'slotIndex', v_slot_index,
        'lobbyState', public.lobby_build_state(v_match.id, true)
      );
    END IF;
  END IF;

  SELECT s.match_id, m.room_code INTO v_other_active
    FROM public.match_seats s
    JOIN public.matches m ON m.id = s.match_id
   WHERE lower(s.wallet_address) = v_actor
     AND s.seat_kind = 'human'
     AND s.seat_status IN ('reserved', 'joined', 'joining', 'active')
     AND m.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'PLAYER_ALREADY_IN_MATCH',
      'activeMatchId', v_other_active.match_id,
      'activeRoomCode', v_other_active.room_code
    );
  END IF;

  INSERT INTO public.players (wallet_address)
  VALUES (v_actor)
  ON CONFLICT (wallet_address) DO NOTHING;

  v_room_code := 'CW-' || upper(substr(replace(v_fixture.id::text, '-', ''), 1, 8));
  IF EXISTS (SELECT 1 FROM public.matches WHERE room_code = v_room_code) THEN
    v_room_code := 'CW-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  END IF;
  v_secret := substr(encode(sha256((gen_random_uuid()::text || clock_timestamp()::text)::bytea), 'hex'), 1, 32);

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
    v_actor,
    'classic',
    0,
    v_fixture.game_shape,
    ARRAY[v_actor],
    (v_actor ~* '^0x[a-f0-9]{40}$'),
    'clan_war',
    'clan_war',
    0,
    false,
    'forming',
    now() + interval '45 minutes',
    jsonb_build_object(
      'hostWallet', v_actor,
      'roomSecret', v_secret,
      'roomSecretHash', encode(sha256(v_secret::bytea), 'hex'),
      'fixtureId', v_fixture.id,
      'warId', v_fixture.war_id,
      'allowedWallets', to_jsonb(v_allowed)
    )
  )
  RETURNING id INTO v_match_id;

  INSERT INTO public.match_seats (
    match_id, seat_index, color, wallet_address, seat_kind, seat_status, ready, joined_at, ready_at
  )
  VALUES (
    v_match_id, v_slot_index, v_colors[v_slot_index + 1], v_actor, 'human', 'joined', true, now(), now()
  );

  UPDATE public.clan_war_fixtures
     SET match_id = v_match_id::text
   WHERE id = v_fixture.id;

  RETURN jsonb_build_object(
    'ok', true,
    'matchId', v_match_id,
    'roomCode', v_room_code,
    'lifecycleStatus', 'forming',
    'seatColor', v_colors[v_slot_index + 1],
    'slotIndex', v_slot_index,
    'lobbyState', public.lobby_build_state(v_match_id, true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.clan_war_get_or_create_match(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clan_war_get_or_create_match(text, uuid) TO service_role;

-- Expire legacy / orphaned pending game_invites rows (including offline pre-S3 rows)
UPDATE public.game_invites
   SET status = 'expired'
 WHERE status = 'pending'
   AND (
     match_id IS NULL
     OR expires_at IS NULL
     OR expires_at <= now()
     OR created_at < now() - interval '5 minutes'
   );

COMMIT;
