-- S3: Unified Server-Owned TeamUp Lobby & Clan War Formation RPCs
-- Consolidates custom/invite/open lobbies and clan war fixtures into `matches` (`lifecycle_status = 'forming'`)
-- + `match_seats` (`seat_status = 'joined'`) so every online lobby is durable and server-authoritative.

BEGIN;

-- ── 1. Canonical slot ordering helpers (mirrors lib/gameLogic.ts LOBBY_COLORS / LOBBY_ROLES) ──

CREATE OR REPLACE FUNCTION public.lobby_shape_colors(p_match_shape text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_match_shape
    WHEN '1v1' THEN ARRAY['green', 'yellow']::text[]
    WHEN '2v2' THEN ARRAY['green', 'blue', 'red', 'yellow']::text[]
    ELSE ARRAY['green', 'red', 'yellow', 'blue']::text[]
  END;
$$;

CREATE OR REPLACE FUNCTION public.lobby_shape_roles(p_match_shape text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_match_shape
    WHEN '1v1' THEN ARRAY['host', 'opponent']::text[]
    WHEN '2v2' THEN ARRAY['host', 'teammate', 'opponent', 'opponent']::text[]
    ELSE ARRAY['host', 'opponent', 'opponent', 'opponent']::text[]
  END;
$$;

REVOKE ALL ON FUNCTION public.lobby_shape_colors(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_shape_colors(text) TO service_role;
REVOKE ALL ON FUNCTION public.lobby_shape_roles(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_shape_roles(text) TO service_role;

-- ── 2. Canonical LobbyState projection from Postgres ────────────────────────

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

REVOKE ALL ON FUNCTION public.lobby_build_state(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_build_state(uuid, boolean) TO service_role;

-- ── 3. Transactional lobby_create ───────────────────────────────────────────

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
    validation_token,
    expires_at,
    metadata
  )
  VALUES (
    v_room_code,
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
    encode(sha256(v_secret::bytea), 'hex'),
    now() + interval '30 minutes',
    jsonb_build_object(
      'hostWallet', v_host,
      'roomSecret', v_secret,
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

-- ── 4. Transactional lobby_join ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.lobby_join(
  p_player text,
  p_match_id uuid DEFAULT NULL,
  p_room_code text DEFAULT NULL,
  p_secret text DEFAULT NULL,
  p_desired_slot int DEFAULT NULL,
  p_invite_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_player text := lower(trim(COALESCE(p_player, '')));
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_existing_idem jsonb;
  v_match public.matches%rowtype;
  v_colors text[];
  v_total int;
  v_existing_seat record;
  v_other_active record;
  v_invite record;
  v_secret text := NULLIF(trim(COALESCE(p_secret, '')), '');
  v_expected_secret text;
  v_target_slot int := NULL;
  v_idx int;
  v_slot_taken boolean;
  v_result jsonb;
  v_stake record;
BEGIN
  IF v_player = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_PLAYER');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lobby_wallet:' || v_player));

  IF v_idem IS NOT NULL THEN
    SELECT response_body INTO v_existing_idem
      FROM public.idempotency_keys
     WHERE scope = 'lobby:join'
       AND actor_wallet = v_player
       AND idempotency_key = v_idem
       AND expires_at > now();
    IF v_existing_idem IS NOT NULL THEN
      RETURN v_existing_idem || jsonb_build_object('idempotent', true);
    END IF;
  END IF;

  IF p_match_id IS NOT NULL THEN
    SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  ELSIF p_room_code IS NOT NULL AND length(trim(p_room_code)) > 0 THEN
    SELECT * INTO v_match
      FROM public.matches
     WHERE upper(room_code) = upper(trim(p_room_code))
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_NOT_FOUND');
  END IF;

  IF v_match.lifecycle_status IN ('joining', 'active', 'reserved') THEN
    SELECT seat_index, color INTO v_existing_seat
      FROM public.match_seats
     WHERE match_id = v_match.id
       AND lower(wallet_address) = v_player
       AND seat_status IN ('reserved', 'joining', 'joined', 'active')
     LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', true,
        'alreadyStarted', true,
        'matchId', v_match.id,
        'roomCode', v_match.room_code,
        'seatColor', v_existing_seat.color,
        'slotIndex', v_existing_seat.seat_index,
        'lifecycleStatus', v_match.lifecycle_status,
        'joinDeadlineAt', v_match.join_deadline_at,
        'lobbyState', public.lobby_build_state(v_match.id, true)
      );
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_ALREADY_STARTED');
  END IF;

  IF v_match.lifecycle_status <> 'forming' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_CLOSED');
  END IF;

  -- Expire stale forming lobby lazily
  IF v_match.expires_at IS NOT NULL AND v_match.expires_at <= now() THEN
    FOR v_stake IN
      SELECT wallet_address
        FROM public.arena_match_stakes
       WHERE match_key = ('room:' || v_match.room_code)
         AND status = 'reserved'
    LOOP
      PERFORM public.arena_vault_release(v_stake.wallet_address, 'room:' || v_match.room_code);
    END LOOP;

    UPDATE public.match_seats
       SET seat_status = 'expired',
           left_at = COALESCE(left_at, now())
     WHERE match_id = v_match.id
       AND seat_status IN ('invited', 'reserved', 'joined');

    UPDATE public.game_invites
       SET status = 'expired'
     WHERE match_id = v_match.id
       AND status = 'pending';

    UPDATE public.matches
       SET lifecycle_status = 'expired'
     WHERE id = v_match.id;

    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_EXPIRED');
  END IF;

  -- Already seated idempotently?
  SELECT seat_index, color INTO v_existing_seat
    FROM public.match_seats
   WHERE match_id = v_match.id
     AND lower(wallet_address) = v_player
     AND seat_status IN ('reserved', 'joining', 'joined', 'active')
   LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'alreadySeated', true,
      'matchId', v_match.id,
      'roomCode', v_match.room_code,
      'seatColor', v_existing_seat.color,
      'slotIndex', v_existing_seat.seat_index,
      'roomSecret', v_match.metadata->>'roomSecret',
      'lobbyState', public.lobby_build_state(v_match.id, true)
    );
  END IF;

  -- Ensure player does not hold an active seat in another match
  SELECT s.match_id, m.room_code, m.lifecycle_status
    INTO v_other_active
    FROM public.match_seats s
    JOIN public.matches m ON m.id = s.match_id
   WHERE lower(s.wallet_address) = v_player
     AND s.seat_kind = 'human'
     AND s.seat_status IN ('reserved', 'joining', 'joined', 'active')
     AND m.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
     AND m.id <> v_match.id
   LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'PLAYER_ALREADY_IN_MATCH',
      'activeMatchId', v_other_active.match_id,
      'activeRoomCode', v_other_active.room_code,
      'activeLifecycleStatus', v_other_active.lifecycle_status
    );
  END IF;

  -- Reject players previously kicked from this forming lobby (unless host re-invited)
  SELECT * INTO v_invite
    FROM public.game_invites
   WHERE match_id = v_match.id
     AND lower(guest_address) = v_player
     AND status = 'pending'
     AND (expires_at IS NULL OR expires_at > now())
   ORDER BY created_at DESC
   LIMIT 1;

  IF (v_match.metadata->'kickedWallets') ? v_player AND NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_KICKED');
  END IF;

  -- Enforce join_policy
  v_expected_secret := v_match.metadata->>'roomSecret';
  IF v_match.join_policy = 'matchmaking' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'MATCHMAKING_ONLY');
  ELSIF v_match.join_policy = 'clan_war' THEN
    IF NOT ((v_match.metadata->'allowedWallets') ? v_player) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED_CLAN_WAR');
    END IF;
  ELSIF v_match.join_policy = 'invite' THEN
    IF NOT FOUND AND (v_expected_secret IS NULL OR v_secret IS DISTINCT FROM v_expected_secret) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVITE_REQUIRED');
    END IF;
  END IF;

  v_colors := public.lobby_shape_colors(COALESCE(v_match.match_shape, '4P'));
  v_total := array_length(v_colors, 1);

  -- Pick requested slot if open, else first open slot
  IF p_desired_slot IS NOT NULL AND p_desired_slot >= 0 AND p_desired_slot < v_total THEN
    SELECT EXISTS (
      SELECT 1 FROM public.match_seats
       WHERE match_id = v_match.id
         AND seat_index = p_desired_slot
         AND seat_status IN ('reserved', 'joined', 'joining', 'active')
    ) INTO v_slot_taken;
    IF NOT v_slot_taken THEN
      v_target_slot := p_desired_slot;
    END IF;
  END IF;

  IF v_target_slot IS NULL THEN
    FOR v_idx IN 0..(v_total - 1) LOOP
      SELECT EXISTS (
        SELECT 1 FROM public.match_seats
         WHERE match_id = v_match.id
           AND seat_index = v_idx
           AND seat_status IN ('reserved', 'joined', 'joining', 'active')
      ) INTO v_slot_taken;
      IF NOT v_slot_taken THEN
        v_target_slot := v_idx;
        EXIT;
      END IF;
    END LOOP;
  END IF;

  IF v_target_slot IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_FULL');
  END IF;

  INSERT INTO public.players (wallet_address)
  VALUES (v_player)
  ON CONFLICT (wallet_address) DO NOTHING;

  -- Check/reserve ArenaVault stake BEFORE claiming seat when entry_fee > 0
  IF COALESCE(v_match.entry_fee, 0) > 0 THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.arena_match_stakes st
       WHERE st.wallet_address = v_player
         AND st.match_key = ('room:' || v_match.room_code)
         AND st.status = 'reserved'
         AND st.amount >= v_match.entry_fee
    ) THEN
      PERFORM public.arena_vault_reserve(v_player, 'room:' || v_match.room_code, v_match.entry_fee);
    END IF;
  END IF;

  -- Clear any historical non-active row at the same color or player before insert
  DELETE FROM public.match_seats
   WHERE match_id = v_match.id
     AND (color = v_colors[v_target_slot + 1] OR lower(wallet_address) = v_player)
     AND seat_status NOT IN ('reserved', 'joined', 'joining', 'active');

  INSERT INTO public.match_seats (
    match_id,
    seat_index,
    color,
    wallet_address,
    seat_kind,
    seat_status,
    ready,
    joined_at,
    invite_id
  )
  VALUES (
    v_match.id,
    v_target_slot,
    v_colors[v_target_slot + 1],
    v_player,
    'human',
    'joined',
    false,
    now(),
    COALESCE(p_invite_id, v_invite.id)
  );

  IF v_invite.id IS NOT NULL OR p_invite_id IS NOT NULL THEN
    UPDATE public.game_invites
       SET status = 'accepted'
     WHERE id = COALESCE(p_invite_id, v_invite.id)
       AND status = 'pending';
  END IF;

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

  v_result := jsonb_build_object(
    'ok', true,
    'matchId', v_match.id,
    'roomCode', v_match.room_code,
    'seatColor', v_colors[v_target_slot + 1],
    'slotIndex', v_target_slot,
    'roomSecret', v_expected_secret,
    'lobbyState', public.lobby_build_state(v_match.id, true)
  );

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('lobby:join', v_player, v_idem, 200, v_result, v_match.id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_join(text, uuid, text, text, int, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_join(text, uuid, text, text, int, uuid, text) TO service_role;

-- ── 5. Transactional lobby_leave ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.lobby_leave(
  p_player text,
  p_match_id uuid,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_player text := lower(trim(COALESCE(p_player, '')));
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_existing_idem jsonb;
  v_match public.matches%rowtype;
  v_host text;
  v_is_host boolean;
  v_remaining int;
  v_stake record;
  v_result jsonb;
BEGIN
  IF v_player = '' OR p_match_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('lobby_wallet:' || v_player));

  IF v_idem IS NOT NULL THEN
    SELECT response_body INTO v_existing_idem
      FROM public.idempotency_keys
     WHERE scope = 'lobby:leave'
       AND actor_wallet = v_player
       AND idempotency_key = v_idem
       AND expires_at > now();
    IF v_existing_idem IS NOT NULL THEN
      RETURN v_existing_idem || jsonb_build_object('idempotent', true);
    END IF;
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'alreadyClosed', true, 'matchId', p_match_id);
  END IF;

  v_host := COALESCE(
    NULLIF(lower(trim(v_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_match.participants[1], '')))
  );
  v_is_host := (v_player = v_host AND v_match.origin <> 'clan_war');

  IF v_match.lifecycle_status = 'forming' THEN
    IF v_is_host THEN
      -- Host closing a forming lobby aborts the lobby & refunds all reserved stakes
      FOR v_stake IN
        SELECT wallet_address
          FROM public.arena_match_stakes
         WHERE match_key = ('room:' || v_match.room_code)
           AND status = 'reserved'
      LOOP
        PERFORM public.arena_vault_release(v_stake.wallet_address, 'room:' || v_match.room_code);
      END LOOP;

      UPDATE public.matchmaking_queue
         SET status = 'cancelled'
       WHERE room_code = v_match.room_code
         AND status = 'searching';

      UPDATE public.game_invites
         SET status = 'expired'
       WHERE match_id = v_match.id
         AND status = 'pending';

      UPDATE public.match_seats
         SET seat_status = 'left',
             left_at = now()
       WHERE match_id = v_match.id
         AND seat_status IN ('invited', 'reserved', 'joined');

      UPDATE public.matches
         SET lifecycle_status = 'aborted',
             aborted_at = now(),
             abort_reason = 'host_left'
       WHERE id = v_match.id;

      v_result := jsonb_build_object(
        'ok', true,
        'matchId', v_match.id,
        'closed', true,
        'lifecycleStatus', 'aborted'
      );
    ELSE
      -- Guest (or clan war member) vacating forming lobby frees their slot cleanly
      DELETE FROM public.match_seats
       WHERE match_id = v_match.id
         AND lower(wallet_address) = v_player;

      IF COALESCE(v_match.entry_fee, 0) > 0 THEN
        PERFORM public.arena_vault_release(v_player, 'room:' || v_match.room_code);
      END IF;

      SELECT count(*) INTO v_remaining
        FROM public.match_seats
       WHERE match_id = v_match.id
         AND seat_kind = 'human'
         AND seat_status IN ('reserved', 'joined', 'joining', 'active');

      IF v_remaining = 0 THEN
        UPDATE public.matchmaking_queue
           SET status = 'cancelled'
         WHERE room_code = v_match.room_code
           AND status = 'searching';

        UPDATE public.game_invites
           SET status = 'expired'
         WHERE match_id = v_match.id
           AND status = 'pending';

        UPDATE public.matches
           SET lifecycle_status = 'aborted',
               aborted_at = now(),
               abort_reason = 'all_left',
               participants = ARRAY[]::text[]
         WHERE id = v_match.id;

        v_result := jsonb_build_object(
          'ok', true,
          'matchId', v_match.id,
          'closed', true,
          'lifecycleStatus', 'aborted'
        );
      ELSE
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

        v_result := jsonb_build_object(
          'ok', true,
          'matchId', v_match.id,
          'closed', false,
          'lifecycleStatus', 'forming',
          'lobbyState', public.lobby_build_state(v_match.id, true)
        );
      END IF;
    END IF;
  ELSE
    -- Rejoin "Exit Match" / abandoning reserved/joining/active seat on HTTP side
    UPDATE public.match_seats
       SET seat_status = 'left',
           left_at = COALESCE(left_at, now())
     WHERE match_id = v_match.id
       AND lower(wallet_address) = v_player
       AND seat_status IN ('reserved', 'joined', 'joining', 'active');

    v_result := jsonb_build_object(
      'ok', true,
      'matchId', v_match.id,
      'closed', false,
      'lifecycleStatus', v_match.lifecycle_status
    );
  END IF;

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('lobby:leave', v_player, v_idem, 200, v_result, p_match_id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_leave(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_leave(text, uuid, text) TO service_role;

-- ── 6. Transactional lobby_kick ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.lobby_kick(
  p_actor text,
  p_match_id uuid,
  p_slot_index int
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
  v_target public.match_seats%rowtype;
  v_kicked jsonb;
BEGIN
  IF v_actor = '' OR p_match_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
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
    RETURN jsonb_build_object('ok', false, 'error', 'ONLY_HOST_CAN_KICK');
  END IF;

  SELECT * INTO v_target
    FROM public.match_seats
   WHERE match_id = v_match.id
     AND seat_index = p_slot_index
     AND seat_status IN ('reserved', 'joined', 'joining', 'active')
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SEAT_EMPTY');
  END IF;
  IF lower(v_target.wallet_address) = v_host THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CANNOT_KICK_HOST');
  END IF;

  DELETE FROM public.match_seats
   WHERE match_id = v_match.id
     AND seat_index = p_slot_index;

  IF COALESCE(v_match.entry_fee, 0) > 0 THEN
    PERFORM public.arena_vault_release(lower(v_target.wallet_address), 'room:' || v_match.room_code);
  END IF;

  UPDATE public.game_invites
     SET status = 'expired'
   WHERE match_id = v_match.id
     AND lower(guest_address) = lower(v_target.wallet_address)
     AND status = 'pending';

  v_kicked := COALESCE(v_match.metadata->'kickedWallets', '[]'::jsonb);
  IF NOT (v_kicked ? lower(v_target.wallet_address)) THEN
    v_kicked := v_kicked || jsonb_build_array(lower(v_target.wallet_address));
  END IF;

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
         metadata = jsonb_set(COALESCE(m.metadata, '{}'::jsonb), '{kickedWallets}', v_kicked, true),
         version = m.version + 1
   WHERE m.id = v_match.id;

  RETURN jsonb_build_object(
    'ok', true,
    'matchId', v_match.id,
    'kickedWallet', lower(v_target.wallet_address),
    'lobbyState', public.lobby_build_state(v_match.id, true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_kick(text, uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_kick(text, uuid, int) TO service_role;

-- ── 7. Transactional lobby_update_options (swaps + fee step-down + mode/policy) ──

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
  v_has_a boolean := false;
  v_has_b boolean := false;
  v_other_humans int := 0;
  v_stake_row record;
  v_next_mode text;
  v_next_mode_code smallint;
  v_next_policy text;
  v_next_fee numeric;
BEGIN
  IF v_actor = '' OR p_match_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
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

  -- Optional seat swap between two slots (including moving into an empty slot)
  IF p_swap_from IS NOT NULL AND p_swap_to IS NOT NULL AND p_swap_from <> p_swap_to THEN
    IF p_swap_from < 0 OR p_swap_from >= v_total OR p_swap_to < 0 OR p_swap_to >= v_total THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_SWAP_SLOT');
    END IF;

    SELECT * INTO v_seat_a
      FROM public.match_seats
     WHERE match_id = v_match.id AND seat_index = p_swap_from
     FOR UPDATE;
    v_has_a := FOUND;

    SELECT * INTO v_seat_b
      FROM public.match_seats
     WHERE match_id = v_match.id AND seat_index = p_swap_to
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

  -- Optional fee adjustment (never allows raising fee once guests are seated)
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
    WHEN p_game_mode IN ('classic', 'power', 'quick') THEN p_game_mode
    ELSE v_match.game_mode
  END;
  v_next_mode_code := CASE v_next_mode WHEN 'power' THEN 1 WHEN 'quick' THEN 2 ELSE 0 END;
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

REVOKE ALL ON FUNCTION public.lobby_update_options(text, uuid, int, int, numeric, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_update_options(text, uuid, int, int, numeric, text, text) TO service_role;

-- ── 8. Transactional lobby_set_ready ────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.lobby_set_ready(
  p_actor text,
  p_match_id uuid,
  p_ready boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := lower(trim(COALESCE(p_actor, '')));
  v_match public.matches%rowtype;
  v_updated int;
BEGIN
  IF v_actor = '' OR p_match_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_NOT_FOUND');
  END IF;
  IF v_match.lifecycle_status <> 'forming' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_ALREADY_STARTED');
  END IF;

  UPDATE public.match_seats
     SET ready = COALESCE(p_ready, false),
         ready_at = CASE WHEN COALESCE(p_ready, false) THEN now() ELSE NULL END
   WHERE match_id = v_match.id
     AND lower(wallet_address) = v_actor
     AND seat_status IN ('reserved', 'joined');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_IN_LOBBY');
  END IF;

  UPDATE public.matches
     SET version = version + 1
   WHERE id = v_match.id;

  RETURN jsonb_build_object(
    'ok', true,
    'matchId', v_match.id,
    'lobbyState', public.lobby_build_state(v_match.id, true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_set_ready(text, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_set_ready(text, uuid, boolean) TO service_role;

-- ── 9. Transactional lobby_start_match (atomic vault commit + joining lock) ──

CREATE OR REPLACE FUNCTION public.lobby_start_match(
  p_actor text,
  p_match_id uuid,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text := lower(trim(COALESCE(p_actor, '')));
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_existing_idem jsonb;
  v_match public.matches%rowtype;
  v_host text;
  v_required int;
  v_seated_count int;
  v_participants text[];
  v_deadline timestamptz;
  v_commit_res jsonb;
  v_result jsonb;
BEGIN
  IF v_actor = '' OR p_match_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_INPUT');
  END IF;

  IF v_idem IS NOT NULL THEN
    SELECT response_body INTO v_existing_idem
      FROM public.idempotency_keys
     WHERE scope = 'lobby:start'
       AND actor_wallet = v_actor
       AND idempotency_key = v_idem
       AND expires_at > now();
    IF v_existing_idem IS NOT NULL THEN
      RETURN v_existing_idem || jsonb_build_object('idempotent', true);
    END IF;
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_NOT_FOUND');
  END IF;

  -- Idempotent return when already started
  IF v_match.lifecycle_status IN ('joining', 'active') THEN
    IF EXISTS (
      SELECT 1 FROM public.match_seats
       WHERE match_id = v_match.id AND lower(wallet_address) = v_actor
         AND seat_status IN ('reserved', 'joined', 'joining', 'active')
    ) THEN
      RETURN jsonb_build_object(
        'ok', true,
        'alreadyStarted', true,
        'matchId', v_match.id,
        'roomCode', v_match.room_code,
        'lifecycleStatus', v_match.lifecycle_status,
        'joinDeadlineAt', v_match.join_deadline_at,
        'participants', v_match.participants,
        'gameMode', v_match.game_mode,
        'matchShape', v_match.match_shape,
        'entryFee', v_match.entry_fee,
        'lobbyState', public.lobby_build_state(v_match.id, true)
      );
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_ALREADY_STARTED');
  END IF;

  IF v_match.lifecycle_status <> 'forming' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_CLOSED');
  END IF;

  v_host := COALESCE(
    NULLIF(lower(trim(v_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_match.participants[1], '')))
  );
  IF v_match.origin <> 'clan_war' AND v_actor <> v_host THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ONLY_HOST_CAN_START');
  ELSIF v_match.origin = 'clan_war' AND NOT EXISTS (
    SELECT 1 FROM public.match_seats
     WHERE match_id = v_match.id AND lower(wallet_address) = v_actor
       AND seat_status IN ('reserved', 'joined')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_IN_LOBBY');
  END IF;

  v_required := CASE WHEN COALESCE(v_match.match_shape, '4P') = '1v1' THEN 2 ELSE 4 END;

  SELECT
    count(*),
    COALESCE(array_agg(lower(wallet_address) ORDER BY seat_index), ARRAY[]::text[])
  INTO v_seated_count, v_participants
  FROM public.match_seats
  WHERE match_id = v_match.id
    AND seat_status IN ('reserved', 'joined', 'joining', 'active');

  IF v_seated_count < v_required THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'LOBBY_INCOMPLETE',
      'seated', v_seated_count,
      'required', v_required
    );
  END IF;

  IF COALESCE(v_match.entry_fee, 0) > 0 THEN
    -- Ensure all human seats hold reserved stake under 'room:' || v_room_code before commit
    IF EXISTS (
      SELECT 1
        FROM public.match_seats ms
       WHERE ms.match_id = v_match.id
         AND ms.seat_kind = 'human'
         AND ms.seat_status IN ('reserved', 'joined')
         AND NOT EXISTS (
           SELECT 1
             FROM public.arena_match_stakes st
            WHERE st.wallet_address = lower(ms.wallet_address)
              AND st.match_key = ('room:' || v_match.room_code)
              AND st.status = 'reserved'
              AND st.amount >= v_match.entry_fee
         )
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INSUFFICIENT_SEAT_STAKES');
    END IF;

    v_commit_res := public.arena_vault_commit_match(ARRAY['room:' || v_match.room_code], v_match.id::text);
    IF COALESCE((v_commit_res->>'committed')::int, 0) < v_seated_count THEN
      RAISE EXCEPTION 'VAULT_COMMIT_INCOMPLETE' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_deadline := now() + interval '5 minutes';

  UPDATE public.match_seats
     SET seat_status = 'joining',
         ready = true,
         ready_at = COALESCE(ready_at, now())
   WHERE match_id = v_match.id
     AND seat_status IN ('reserved', 'joined');

  UPDATE public.game_invites
     SET status = 'expired'
   WHERE match_id = v_match.id
     AND status = 'pending';

  UPDATE public.matches
     SET lifecycle_status = 'joining',
         participants = v_participants,
         join_deadline_at = v_deadline,
         started_at = COALESCE(started_at, now()),
         version = version + 1
   WHERE id = v_match.id;

  IF v_match.origin = 'clan_war' AND (v_match.metadata ? 'fixtureId') THEN
    UPDATE public.clan_war_fixtures
       SET status = 'in_progress'
     WHERE id = (v_match.metadata->>'fixtureId')::uuid
       AND status IN ('unscheduled', 'scheduled_agreed', 'reschedule_pending');
  END IF;

  INSERT INTO public.match_outbox (match_id, operation_type, dedup_key, payload)
  VALUES (
    v_match.id,
    'room_seed',
    'room_seed:' || v_match.id::text,
    jsonb_build_object('match_id', v_match.id, 'room_code', v_match.room_code, 'participants', v_participants)
  )
  ON CONFLICT (dedup_key) DO NOTHING;

  v_result := jsonb_build_object(
    'ok', true,
    'matchId', v_match.id,
    'roomCode', v_match.room_code,
    'lifecycleStatus', 'joining',
    'joinDeadlineAt', v_deadline,
    'participants', v_participants,
    'gameMode', v_match.game_mode,
    'matchShape', v_match.match_shape,
    'entryFee', v_match.entry_fee,
    'lobbyState', public.lobby_build_state(v_match.id, true)
  );

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('lobby:start', v_actor, v_idem, 200, v_result, v_match.id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_start_match(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lobby_start_match(text, uuid, text) TO service_role;

-- ── 10. Transactional clan_war_get_or_create_match ──────────────────────────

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
  v_colors text[];
  v_allowed text[];
  v_in_a boolean;
  v_in_b boolean;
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

  -- Map fixture team roster deterministically:
  -- 1v1: clan_a[1] -> slot 0 (green), clan_b[1] -> slot 1 (yellow)
  -- 2v2: clan_a[1..2] -> slots 0,1 (green,blue), clan_b[1..2] -> slots 2,3 (red,yellow)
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

  -- Reuse active fixture match if one already exists
  IF v_fixture.match_id IS NOT NULL AND v_fixture.match_id ~* '^[0-9a-f-]{36}$' THEN
    SELECT * INTO v_match
      FROM public.matches
     WHERE id = v_fixture.match_id::uuid
     FOR UPDATE;
    IF FOUND AND v_match.lifecycle_status IN ('forming', 'reserved', 'joining', 'active') THEN
      -- Seat this fixture participant if not yet seated and match is still forming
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

  -- Ensure actor is not seated in another live match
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
    validation_token,
    expires_at,
    metadata
  )
  VALUES (
    v_room_code,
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
    encode(sha256(v_secret::bytea), 'hex'),
    now() + interval '45 minutes',
    jsonb_build_object(
      'hostWallet', v_actor,
      'roomSecret', v_secret,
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

-- ── 11. Extend mm_join_hybrid to promote forming TeamUp lobbies cleanly ──────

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

REVOKE ALL ON FUNCTION public.mm_join_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[], boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mm_join_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[], boolean, text) TO service_role;

COMMIT;
