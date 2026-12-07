-- ============================================================================
-- Migration: 202612080002_tier2_mainnet_security.sql
-- Description: Tier 2 Mainnet-Readiness Security & Integrity Remediation
--   - T2-A1: Revoke match-scoped sessions on lobby_leave / lobby_kick; sync
--            sessions.seat_color on host seat swap in lobby_update_options.
--   - T2-A4: Allow reserved/joining -> finished in matches_enforce_lifecycle_transition;
--            prevent reconcile_match_lifecycle from refunding matches with live match_states.
--   - T2-B1/B6: Strict participant-scoped arena_vault_commit_participants; harden
--               mm_join_hybrid to derive party/wager/mode exclusively from Postgres
--               host-owned forming lobby; enforce exact stake amount equality.
--   - T2-B2: Replace nonexistent matchmaking_queue.cancelled_at with updated_at.
--   - T2-B3: Column-scoped SELECT on public.matches excluding metadata & validation_token.
--   - T2-B7: Harden mm_backfill_bots against spoofed partyWallets & fix 2v2 colors.
--   - T2-B9: Reset non-host ready=false on lobby option/seat changes; enforce ready=true
--            on all human seats in lobby_start_match.
--   - T2-B10: Block clan_war mutations in lobby_kick, lobby_update_options, and
--             lobby_update_privacy_settings.
--   - T2-B13: Exclude hybrid rows in mm_join_queue; fix 2v2 color pairing in assign_match_seats;
--             stop caching 'searching' responses in idempotency_keys.
--   - T2-B16/B17/B22: Strip roomSecret from non-host responses, verify invite ownership,
--                     unify wallet advisory lock & cancel stale queue on lobby entry.
-- ============================================================================

BEGIN;

-- ── 1. T2-B3: Column-scoped SELECT on public.matches (hide metadata & validation_token) ──

DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'matches'
     AND column_name NOT IN ('metadata', 'validation_token');

  IF v_cols IS NOT NULL AND length(v_cols) > 0 THEN
    EXECUTE 'REVOKE SELECT ON public.matches FROM PUBLIC, anon, authenticated';
    EXECUTE format('GRANT SELECT (%s) ON public.matches TO anon, authenticated', v_cols);
  END IF;
END $$;

-- ── 2. T2-A4: Allow reserved/joining -> finished in lifecycle trigger ─────────

CREATE OR REPLACE FUNCTION public.matches_enforce_lifecycle_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_allowed boolean := false;
BEGIN
  IF NEW.lifecycle_status = OLD.lifecycle_status
     AND OLD.lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
     AND (NEW.winner_address IS NOT NULL OR NEW.finished_at IS NOT NULL) THEN
    NEW.lifecycle_status := 'finished';
  END IF;

  IF NEW.lifecycle_status = OLD.lifecycle_status THEN
    RETURN NEW;
  END IF;

  v_allowed := CASE OLD.lifecycle_status
    WHEN 'forming'  THEN NEW.lifecycle_status IN ('reserved', 'joining', 'active', 'aborted', 'expired')
    WHEN 'reserved' THEN NEW.lifecycle_status IN ('joining', 'active', 'finished', 'aborted', 'expired')
    WHEN 'joining'  THEN NEW.lifecycle_status IN ('active', 'finished', 'aborted', 'expired')
    WHEN 'active'   THEN NEW.lifecycle_status IN ('finished', 'aborted', 'expired')
    ELSE false
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN_MATCH_LIFECYCLE_TRANSITION: % -> %',
      OLD.lifecycle_status, NEW.lifecycle_status
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.version = OLD.version THEN
    NEW.version := OLD.version + 1;
  END IF;

  IF NEW.lifecycle_status = 'active' AND NEW.started_at IS NULL THEN
    NEW.started_at := now();
  ELSIF NEW.lifecycle_status = 'aborted' AND NEW.aborted_at IS NULL THEN
    NEW.aborted_at := now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.matches_enforce_lifecycle_transition() FROM PUBLIC, anon, authenticated;

-- ── 3. T2-A4 & T2-B7: Guard reconcile_match_lifecycle against live games ────

CREATE OR REPLACE FUNCTION public.reconcile_match_lifecycle(
  p_batch_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(p_batch_limit, 50), 1), 200);
  v_match record;
  v_ticket record;
  v_stake record;
  v_refund jsonb;
  v_expired_forming int := 0;
  v_expired_joining int := 0;
  v_expired_stale_active int := 0;
  v_expired_tickets int := 0;
  v_expired_invites int := 0;
  v_released_stakes int := 0;
  v_refunded_matches int := 0;
  v_dead_lettered int := 0;
  v_purged_idem int := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('reconcile_match_lifecycle'));

  -- 1. Expire abandoned 'forming' / 'reserved' lobbies past their deadline
  FOR v_match IN
    SELECT id, room_code, entry_fee, origin, metadata
      FROM public.matches
     WHERE lifecycle_status IN ('forming', 'reserved')
       AND expires_at IS NOT NULL
       AND expires_at <= now()
     ORDER BY expires_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  LOOP
    IF v_match.room_code IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext('lobby:' || v_match.room_code));
    END IF;

    UPDATE public.matches
       SET lifecycle_status = 'expired',
           aborted_at = COALESCE(aborted_at, now()),
           abort_reason = COALESCE(abort_reason, 'lobby_expired'),
           version = version + 1
     WHERE id = v_match.id
       AND lifecycle_status IN ('forming', 'reserved');

    UPDATE public.match_seats
       SET seat_status = 'expired',
           left_at = COALESCE(left_at, now())
     WHERE match_id = v_match.id
       AND seat_status IN ('invited', 'reserved', 'joining', 'joined', 'active');

    UPDATE public.game_invites
       SET status = 'expired'
     WHERE match_id = v_match.id
       AND status = 'pending';

    IF v_match.origin = 'clan_war' AND (v_match.metadata ? 'fixtureId') THEN
      UPDATE public.clan_war_fixtures
         SET match_id = NULL,
             status = CASE WHEN status = 'in_progress' THEN 'scheduled_agreed' ELSE status END
       WHERE id = (v_match.metadata->>'fixtureId')::uuid
         AND match_id = v_match.id::text;
    END IF;

    FOR v_stake IN
      SELECT id, wallet_address, match_key
        FROM public.arena_match_stakes
       WHERE status = 'reserved'
         AND (
           match_id = v_match.id::text
           OR (v_match.room_code IS NOT NULL AND match_key = ('room:' || v_match.room_code))
         )
       ORDER BY id
    LOOP
      PERFORM public.arena_vault_release(v_stake.wallet_address, v_stake.match_key);
      v_released_stakes := v_released_stakes + 1;
    END LOOP;

    INSERT INTO public.match_outbox (match_id, operation_type, dedup_key, payload, status, completed_at)
    VALUES (
      v_match.id,
      'vault_release',
      'reconcile_forming:' || v_match.id::text,
      jsonb_build_object('match_id', v_match.id, 'room_code', v_match.room_code, 'reason', 'lobby_expired'),
      'completed',
      now()
    )
    ON CONFLICT (dedup_key) DO NOTHING;

    v_expired_forming := v_expired_forming + 1;
  END LOOP;

  -- 2. Expire 'joining' matches that missed join_deadline_at ONLY if gameplay never started
  --    (no match_states row exists), preventing cron from refunding live paid matches.
  FOR v_match IN
    SELECT m.id, m.room_code, m.entry_fee, m.origin, m.metadata
      FROM public.matches m
     WHERE m.lifecycle_status = 'joining'
       AND m.join_deadline_at IS NOT NULL
       AND m.join_deadline_at <= now()
       AND NOT EXISTS (
         SELECT 1 FROM public.match_states ms WHERE ms.match_id = m.id::text
       )
     ORDER BY m.join_deadline_at ASC
     LIMIT v_limit
     FOR UPDATE OF m SKIP LOCKED
  LOOP
    IF v_match.room_code IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext('lobby:' || v_match.room_code));
    END IF;

    v_refund := public.arena_vault_refund_match(v_match.id::text);
    IF COALESCE((v_refund->>'refunded')::boolean, false) THEN
      v_refunded_matches := v_refunded_matches + 1;
    END IF;

    FOR v_stake IN
      SELECT id, wallet_address, match_key
        FROM public.arena_match_stakes
       WHERE status = 'reserved'
         AND (
           match_id = v_match.id::text
           OR (v_match.room_code IS NOT NULL AND match_key = ('room:' || v_match.room_code))
         )
       ORDER BY id
    LOOP
      PERFORM public.arena_vault_release(v_stake.wallet_address, v_stake.match_key);
      v_released_stakes := v_released_stakes + 1;
    END LOOP;

    UPDATE public.matches
       SET lifecycle_status = 'expired',
           aborted_at = COALESCE(aborted_at, now()),
           abort_reason = COALESCE(abort_reason, 'join_deadline_expired'),
           version = version + 1
     WHERE id = v_match.id
       AND lifecycle_status = 'joining';

    UPDATE public.match_seats
       SET seat_status = 'expired',
           left_at = COALESCE(left_at, now())
     WHERE match_id = v_match.id
       AND seat_status IN ('invited', 'reserved', 'joining', 'joined', 'active');

    UPDATE public.matchmaking_queue
       SET status = 'expired',
           updated_at = now()
     WHERE match_id = v_match.id
       AND status IN ('searching', 'reserved', 'matched', 'joining');

    UPDATE public.game_invites
       SET status = 'expired'
     WHERE match_id = v_match.id
       AND status = 'pending';

    IF v_match.origin = 'clan_war' AND (v_match.metadata ? 'fixtureId') THEN
      UPDATE public.clan_war_fixtures
         SET match_id = NULL,
             status = CASE WHEN status = 'in_progress' THEN 'scheduled_agreed' ELSE status END
       WHERE id = (v_match.metadata->>'fixtureId')::uuid
         AND match_id = v_match.id::text;
    END IF;

    INSERT INTO public.match_outbox (match_id, operation_type, dedup_key, payload, status, completed_at)
    VALUES (
      v_match.id,
      'vault_refund',
      'reconcile_joining_refund:' || v_match.id::text,
      jsonb_build_object('match_id', v_match.id, 'refund', v_refund, 'reason', 'join_deadline_expired'),
      'completed',
      now()
    )
    ON CONFLICT (dedup_key) DO NOTHING;

    v_expired_joining := v_expired_joining + 1;
  END LOOP;

  -- 2b. Expire stale zero-state 'active' matches older than 30 minutes (e.g. abandoned bot_backfill)
  FOR v_match IN
    SELECT m.id
      FROM public.matches m
     WHERE m.lifecycle_status = 'active'
       AND m.entry_fee = 0
       AND m.created_at <= now() - interval '30 minutes'
       AND NOT EXISTS (
         SELECT 1 FROM public.match_states ms WHERE ms.match_id = m.id::text
       )
     ORDER BY m.created_at ASC
     LIMIT v_limit
     FOR UPDATE OF m SKIP LOCKED
  LOOP
    UPDATE public.matches
       SET lifecycle_status = 'expired',
           aborted_at = COALESCE(aborted_at, now()),
           abort_reason = COALESCE(abort_reason, 'stale_unstarted_active'),
           version = version + 1
     WHERE id = v_match.id
       AND lifecycle_status = 'active';
    v_expired_stale_active := v_expired_stale_active + 1;
  END LOOP;

  -- 3. Expire stale searching/reserved matchmaking tickets & release 'qm:' stakes
  FOR v_ticket IN
    SELECT id, player_id, wager
      FROM public.matchmaking_queue
     WHERE status IN ('searching', 'reserved')
       AND expires_at <= now()
     ORDER BY expires_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('wallet_lock:' || lower(v_ticket.player_id)));

    UPDATE public.matchmaking_queue
       SET status = 'expired',
           updated_at = now()
     WHERE id = v_ticket.id
       AND status IN ('searching', 'reserved');

    IF COALESCE(v_ticket.wager, 0) > 0 THEN
      PERFORM public.arena_vault_release(lower(v_ticket.player_id), 'qm:' || lower(v_ticket.player_id));
      v_released_stakes := v_released_stakes + 1;
    END IF;

    v_expired_tickets := v_expired_tickets + 1;
  END LOOP;

  -- 4. Expire overdue pending game invites
  WITH due_invites AS (
    SELECT id
      FROM public.game_invites
     WHERE status = 'pending'
       AND expires_at IS NOT NULL
       AND expires_at <= now()
     ORDER BY expires_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.game_invites gi
     SET status = 'expired'
    FROM due_invites d
   WHERE gi.id = d.id;
  GET DIAGNOSTICS v_expired_invites = ROW_COUNT;

  -- 5. Recover timed-out outbox leases & dead-letter exhausted items
  UPDATE public.match_outbox
     SET status = CASE WHEN attempts + 1 >= max_attempts THEN 'dead_letter' ELSE 'failed' END,
         attempts = attempts + 1,
         last_error = COALESCE(last_error, 'reconcile_processing_timeout'),
         updated_at = now()
   WHERE status = 'processing'
     AND locked_at IS NOT NULL
     AND locked_at <= now() - interval '2 minutes';

  WITH dl AS (
    SELECT id
      FROM public.match_outbox
     WHERE status IN ('pending', 'failed')
       AND attempts >= max_attempts
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.match_outbox o
     SET status = 'dead_letter',
         updated_at = now()
    FROM dl
   WHERE o.id = dl.id;
  GET DIAGNOSTICS v_dead_lettered = ROW_COUNT;

  -- 6. Bounded cleanup of expired idempotency keys & week-old completed outbox rows
  WITH stale_idem AS (
    SELECT id
      FROM public.idempotency_keys
     WHERE expires_at <= now()
     LIMIT 500
  )
  DELETE FROM public.idempotency_keys k
   USING stale_idem s
   WHERE k.id = s.id;
  GET DIAGNOSTICS v_purged_idem = ROW_COUNT;

  WITH old_outbox AS (
    SELECT id
      FROM public.match_outbox
     WHERE status = 'completed'
       AND completed_at IS NOT NULL
       AND completed_at <= now() - interval '7 days'
     LIMIT 500
  )
  DELETE FROM public.match_outbox o
   USING old_outbox x
   WHERE o.id = x.id;

  RETURN jsonb_build_object(
    'ok', true,
    'batch_limit', v_limit,
    'expired_forming', v_expired_forming,
    'expired_joining', v_expired_joining,
    'expired_stale_active', v_expired_stale_active,
    'expired_tickets', v_expired_tickets,
    'expired_invites', v_expired_invites,
    'released_stakes', v_released_stakes,
    'refunded_matches', v_refunded_matches,
    'dead_lettered_outbox', v_dead_lettered,
    'purged_idempotency', v_purged_idem,
    'reconciled_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_match_lifecycle(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_match_lifecycle(integer) TO service_role;

-- ── 4. T2-B1 & T2-B6: Participant-scoped exact-amount vault commit ──────────

CREATE OR REPLACE FUNCTION public.arena_vault_commit_participants(
  p_match_id        text,
  p_wallets         text[],
  p_allowed_keys    text[],
  p_expected_amount numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wallet text;
  v_stake_id uuid;
  v_committed int := 0;
  v_wallets text[];
BEGIN
  IF p_expected_amount IS NULL OR p_expected_amount <= 0 OR p_expected_amount <> trunc(p_expected_amount) THEN
    RAISE EXCEPTION 'BAD_EXPECTED_AMOUNT' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT lower(trim(w)) ORDER BY lower(trim(w))), ARRAY[]::text[])
    INTO v_wallets
    FROM unnest(COALESCE(p_wallets, ARRAY[]::text[])) AS w
   WHERE w IS NOT NULL AND length(trim(w)) > 0;

  IF cardinality(v_wallets) = 0 THEN
    RAISE EXCEPTION 'EMPTY_PARTICIPANTS' USING ERRCODE = 'P0001';
  END IF;

  -- Lock and commit exactly one exact-amount reserved stake row per participant wallet
  -- in deterministic wallet order to prevent deadlocks and stake-lowering races.
  FOREACH v_wallet IN ARRAY v_wallets LOOP
    PERFORM pg_advisory_xact_lock(hashtext('arena_vault:' || v_wallet));

    SELECT id
      INTO v_stake_id
      FROM public.arena_match_stakes
     WHERE wallet_address = v_wallet
       AND match_key = ANY(p_allowed_keys)
       AND status = 'reserved'
       AND amount = p_expected_amount
     ORDER BY (CASE WHEN match_key LIKE 'room:%' THEN 0 ELSE 1 END), created_at ASC
     LIMIT 1
     FOR UPDATE;

    IF v_stake_id IS NULL THEN
      RAISE EXCEPTION 'VAULT_COMMIT_INCOMPLETE' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.arena_match_stakes
       SET status = 'committed',
           match_id = p_match_id,
           updated_at = now()
     WHERE id = v_stake_id;

    v_committed := v_committed + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'committed', v_committed,
    'match_id', p_match_id,
    'expected_amount', p_expected_amount
  );
END;
$$;

REVOKE ALL ON FUNCTION public.arena_vault_commit_participants(text, text[], text[], numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.arena_vault_commit_participants(text, text[], text[], numeric) TO service_role;

-- ── 5. T2-B13: Preserve 2v2 team colors in assign_match_seats ───────────────

CREATE OR REPLACE FUNCTION public.assign_match_seats(
    p_match_id uuid,
    p_match_shape text,
    p_participants text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_colors text[];
    v_ordered_wallets text[];
    v_wallet text;
    v_idx integer;
BEGIN
    v_colors := public.lobby_shape_colors(COALESCE(p_match_shape, '4P'));

    IF p_match_shape = '2v2' THEN
        -- Preserve caller/party team ordering for 2v2: slots 0,1 = green,blue; slots 2,3 = red,yellow
        SELECT coalesce(array_agg(w ORDER BY ord), ARRAY[]::text[])
        INTO v_ordered_wallets
        FROM (
            SELECT w, min(ord) AS ord
            FROM (
                SELECT lower(trim(x)) AS w, row_number() OVER () AS ord
                FROM unnest(COALESCE(p_participants, ARRAY[]::text[])) AS x
                WHERE x IS NOT NULL AND length(trim(x)) > 0
            ) raw
            GROUP BY w
        ) dedup;
    ELSE
        -- Deterministic byte-for-byte ASCII order for 1v1 and 4P
        SELECT coalesce(array_agg(w ORDER BY w COLLATE "C"), ARRAY[]::text[])
        INTO v_ordered_wallets
        FROM (
            SELECT DISTINCT lower(trim(unnest(COALESCE(p_participants, ARRAY[]::text[])))) AS w
        ) sub
        WHERE w IS NOT NULL AND length(w) > 0;
    END IF;

    FOR v_idx IN 1..cardinality(v_ordered_wallets) LOOP
        v_wallet := v_ordered_wallets[v_idx];
        IF v_idx <= cardinality(v_colors) THEN
            INSERT INTO public.match_seats (match_id, color, wallet_address, seat_index, assigned_at)
            VALUES (p_match_id, v_colors[v_idx], v_wallet, v_idx - 1, now())
            ON CONFLICT (match_id, color) DO NOTHING;
        END IF;
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_match_seats(uuid, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_match_seats(uuid, text, text[]) TO service_role;

-- ── 6. T2-B2, T2-B6, T2-B13, T2-B17: Hardened mm_join_queue ─────────────────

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
  IF v_wager <> trunc(v_wager) THEN
    RAISE EXCEPTION 'INVALID_WAGER_AMOUNT' USING ERRCODE = 'P0001';
  END IF;

  perform pg_advisory_xact_lock(hashtext('wallet_lock:' || v_player));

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

  -- T2-B2: matchmaking_queue has updated_at (no cancelled_at column)
  UPDATE public.matchmaking_queue
     SET status = 'expired',
         updated_at = now()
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
    -- T2-B6: Normalize reservation whenever amount <> v_wager (prevents excess over-commitment)
    IF NOT EXISTS (
      SELECT 1
        FROM public.arena_match_stakes st
       WHERE st.wallet_address = v_player
         AND st.match_key = ('qm:' || v_player)
         AND st.status = 'reserved'
         AND st.amount = v_wager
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
       -- T2-B13: Never poach hybrid-lobby host rows into solo QuickMatch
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
              AND st.amount = v_wager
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
      v_commit_res := public.arena_vault_commit_participants(v_match_id::text, v_participants, v_stake_keys, v_wager);
      IF COALESCE((v_commit_res->>'committed')::int, 0) <> cardinality(v_participants) THEN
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

  RETURN jsonb_build_object(
    'status', 'searching',
    'ticket_id', v_ticket_id,
    'effective_wager_min', v_eff_min,
    'effective_wager_max', v_eff_max
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mm_join_queue(text, text, text, numeric, numeric, numeric, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_join_queue(text, text, text, numeric, numeric, numeric, boolean, text) TO service_role;

-- ── 7. T2-B1, T2-B2, T2-B6, T2-B13: Hardened mm_join_hybrid ─────────────────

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
  v_room text := NULLIF(upper(trim(COALESCE(p_room_code, ''))), '');
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_existing_idem jsonb;
  v_forming_match public.matches%rowtype;
  v_host text;
  v_mode text;
  v_shape text;
  v_wager numeric;
  v_eff_min numeric;
  v_eff_max numeric;
  v_ticket_id uuid;
  v_total_seats int;
  v_opponents_needed int;
  v_opponents_found record;
  v_party text[];
  v_participants text[];
  v_match_id uuid;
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

  PERFORM pg_advisory_xact_lock(hashtext('wallet_lock:' || v_player));
  PERFORM pg_advisory_xact_lock(hashtext('lobby:' || v_room));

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

  -- T2-B2: updated_at instead of nonexistent cancelled_at
  UPDATE public.matchmaking_queue
     SET status = 'expired',
         updated_at = now()
   WHERE player_id = v_player
     AND status IN ('searching', 'reserved')
     AND expires_at <= now();

  -- T2-B1: Must resolve an existing forming lobby owned by v_player in Postgres.
  -- Derive party, wager, game_mode, match_shape, and opponents_needed strictly from DB.
  SELECT * INTO v_forming_match
    FROM public.matches
   WHERE upper(room_code) = v_room
     AND lifecycle_status = 'forming'
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HYBRID_LOBBY_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  IF v_forming_match.origin = 'clan_war' OR v_forming_match.join_policy = 'clan_war' THEN
    RAISE EXCEPTION 'CLAN_WAR_HYBRID_FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  v_host := COALESCE(
    NULLIF(lower(trim(v_forming_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_forming_match.participants[1], '')))
  );
  IF v_player <> v_host THEN
    RAISE EXCEPTION 'ONLY_HOST_CAN_HYBRID_FILL' USING ERRCODE = 'P0001';
  END IF;

  v_mode := CASE WHEN v_forming_match.game_mode = 'quick' THEN 'quicky' ELSE COALESCE(v_forming_match.game_mode, 'power') END;
  v_shape := COALESCE(v_forming_match.match_shape, '4P');
  v_wager := GREATEST(0, COALESCE(v_forming_match.entry_fee, 0));

  IF v_mode NOT IN ('classic', 'power', 'quicky', 'snakes', 'ctf') OR v_shape NOT IN ('1v1', '2v2', '4P') THEN
    RAISE EXCEPTION 'INVALID_QUEUE_PARAMS' USING ERRCODE = 'P0001';
  END IF;
  IF v_mode = 'snakes' AND v_shape = '2v2' THEN
    RAISE EXCEPTION 'SNAKES_2V2_NOT_SUPPORTED' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(array_agg(lower(ms.wallet_address) ORDER BY ms.seat_index), ARRAY[]::text[])
    INTO v_party
    FROM public.match_seats ms
   WHERE ms.match_id = v_forming_match.id
     AND ms.seat_kind = 'human'
     AND ms.seat_status IN ('reserved', 'joined', 'joining', 'active');

  IF cardinality(v_party) = 0 OR NOT (v_player = ANY(v_party)) THEN
    RAISE EXCEPTION 'HOST_NOT_SEATED' USING ERRCODE = 'P0001';
  END IF;

  v_total_seats := CASE WHEN v_shape IN ('2v2', '4P') THEN 4 ELSE 2 END;
  v_opponents_needed := v_total_seats - cardinality(v_party);
  IF v_opponents_needed <= 0 THEN
    RAISE EXCEPTION 'LOBBY_ALREADY_FULL' USING ERRCODE = 'P0001';
  END IF;

  v_eff_min := v_wager;
  v_eff_max := v_wager;
  v_mode_code := CASE v_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;

  -- Verify every seated party member holds an exact-amount room reservation when paid
  IF v_wager > 0 THEN
    IF EXISTS (
      SELECT 1
        FROM unnest(v_party) AS pw
       WHERE NOT EXISTS (
         SELECT 1
           FROM public.arena_match_stakes st
          WHERE st.wallet_address = pw
            AND st.match_key = ('room:' || v_forming_match.room_code)
            AND st.status = 'reserved'
            AND st.amount = v_wager
       )
    ) THEN
      RAISE EXCEPTION 'INSUFFICIENT_PARTY_STAKES' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.matchmaking_queue
     SET game_mode = v_mode,
         match_type = v_shape,
         wager = v_wager,
         wager_min = v_eff_min,
         wager_max = v_eff_max,
         ranked = p_ranked,
         room_code = v_forming_match.room_code,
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
      v_player, v_mode, v_shape, v_wager, v_eff_min, v_eff_max,
      p_ranked, v_forming_match.room_code, 'searching', now() + interval '30 seconds', v_idem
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
       AND q2.match_type = v_shape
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
              AND st.amount = v_wager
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
    v_match_id := v_forming_match.id;

    DELETE FROM public.match_seats WHERE match_id = v_match_id;
    UPDATE public.game_invites
       SET status = 'expired'
     WHERE match_id = v_match_id
       AND status = 'pending';

    UPDATE public.matches
       SET game_mode = v_mode,
           game_mode_code = v_mode_code,
           match_shape = v_shape,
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

    PERFORM public.assign_match_seats(v_match_id, v_shape, v_participants);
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
           room_code = v_forming_match.room_code,
           join_deadline_at = v_deadline,
           expires_at = now() + interval '10 minutes'
     WHERE id = ANY(v_opponents_found.ticket_ids) OR id = v_ticket_id;

    IF v_wager > 0 THEN
      -- Commit strictly party room stakes + matched opponent qm stakes (exact amount)
      SELECT array_agg(k) INTO v_stake_keys
        FROM (
          SELECT 'room:' || v_forming_match.room_code AS k
          UNION ALL
          SELECT 'qm:' || opp FROM unnest(v_opponents_found.player_ids) AS opp
        ) ks;
      v_commit_res := public.arena_vault_commit_participants(v_match_id::text, v_participants, v_stake_keys, v_wager);
      IF COALESCE((v_commit_res->>'committed')::int, 0) <> cardinality(v_participants) THEN
        RAISE EXCEPTION 'VAULT_COMMIT_INCOMPLETE' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    INSERT INTO public.match_outbox (match_id, operation_type, dedup_key, payload)
    VALUES (
      v_match_id,
      'match_found_hint',
      'match_found_hint:' || v_match_id::text,
      jsonb_build_object('match_id', v_match_id, 'room_code', v_forming_match.room_code, 'participants', v_participants)
    )
    ON CONFLICT (dedup_key) DO NOTHING;

    v_result := jsonb_build_object(
      'status', 'matched',
      'ticket_id', v_ticket_id,
      'match_id', v_match_id,
      'room_code', v_forming_match.room_code,
      'match_shape', v_shape,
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

  -- T2-B13: Never cache 'searching' responses in idempotency_keys
  RETURN jsonb_build_object(
    'status', 'searching',
    'ticket_id', v_ticket_id,
    'effective_wager_min', v_eff_min,
    'effective_wager_max', v_eff_max
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mm_join_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[], boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mm_join_hybrid(text, text, text, numeric, numeric, numeric, text, int, text[], boolean, text) TO service_role;

-- ── 8. T2-B7: Hardened mm_backfill_bots (no spoofed partyWallets, in-place lobby promote, 2v2 colors) ──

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
  v_shape text := p_match_type;
  v_room_in text := NULLIF(upper(trim(COALESCE(p_room_code, ''))), '');
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_existing_idem jsonb;
  v_forming_match public.matches%rowtype;
  v_host text;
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
  IF v_mode NOT IN ('classic', 'power', 'quicky', 'snakes', 'ctf') OR v_shape NOT IN ('1v1', '2v2', '4P') THEN
    RAISE EXCEPTION 'INVALID_QUEUE_PARAMS' USING ERRCODE = 'P0001';
  END IF;
  IF v_mode = 'snakes' AND v_shape = '2v2' THEN
    RAISE EXCEPTION 'SNAKES_2V2_NOT_SUPPORTED' USING ERRCODE = 'P0001';
  END IF;

  perform pg_advisory_xact_lock(hashtext('wallet_lock:' || v_player));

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

  -- T2-B7: Never trust arbitrary p_party_wallets from client.
  -- If p_room_code is provided, verify an existing host-owned free forming lobby and promote in-place.
  IF v_room_in IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('lobby:' || v_room_in));
    SELECT * INTO v_forming_match
      FROM public.matches
     WHERE upper(room_code) = v_room_in
       AND lifecycle_status = 'forming'
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'LOBBY_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_forming_match.origin = 'clan_war' OR v_forming_match.join_policy = 'clan_war' THEN
      RAISE EXCEPTION 'CLAN_WAR_BACKFILL_FORBIDDEN' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_forming_match.entry_fee, 0) > 0 THEN
      RAISE EXCEPTION 'BOT_BACKFILL_FREE_ONLY' USING ERRCODE = 'P0001';
    END IF;

    v_host := COALESCE(
      NULLIF(lower(trim(v_forming_match.metadata->>'hostWallet')), ''),
      lower(trim(COALESCE(v_forming_match.participants[1], '')))
    );
    IF v_player <> v_host THEN
      RAISE EXCEPTION 'ONLY_HOST_CAN_BACKFILL' USING ERRCODE = 'P0001';
    END IF;

    v_mode := CASE WHEN v_forming_match.game_mode = 'quick' THEN 'quicky' ELSE COALESCE(v_forming_match.game_mode, v_mode) END;
    v_shape := COALESCE(v_forming_match.match_shape, v_shape);
    SELECT COALESCE(array_agg(lower(ms.wallet_address) ORDER BY ms.seat_index), ARRAY[v_player])
      INTO v_humans
      FROM public.match_seats ms
     WHERE ms.match_id = v_forming_match.id
       AND ms.seat_kind = 'human'
       AND ms.seat_status IN ('reserved', 'joined', 'joining', 'active');
  ELSE
    v_humans := ARRAY[v_player];
  END IF;

  v_seat_colors := public.lobby_shape_colors(v_shape);
  v_total_seats := cardinality(v_seat_colors);

  IF EXISTS (
    SELECT 1
      FROM public.arena_match_stakes
     WHERE status IN ('reserved', 'committed')
       AND (
         wallet_address = ANY(v_humans)
         OR (v_room_in IS NOT NULL AND match_key = ('room:' || v_room_in))
       )
  ) THEN
    RAISE EXCEPTION 'BOT_BACKFILL_FREE_ONLY' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.matchmaking_queue
     SET status = 'cancelled',
         updated_at = now()
   WHERE player_id = ANY(v_humans)
     AND status IN ('searching', 'reserved');

  v_bot_count := GREATEST(1, v_total_seats - cardinality(v_humans));
  FOR v_i IN 1..v_bot_count LOOP
    v_bots := array_append(v_bots, 'bot:' || v_i::text);
  END LOOP;
  v_participants := v_humans || v_bots;
  v_mode_code := CASE v_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;

  IF v_forming_match.id IS NOT NULL THEN
    v_match_id := v_forming_match.id;
    v_room := v_forming_match.room_code;
    DELETE FROM public.match_seats WHERE match_id = v_match_id;
    UPDATE public.game_invites
       SET status = 'expired'
     WHERE match_id = v_match_id
       AND status = 'pending';
    UPDATE public.matches
       SET game_mode = v_mode,
           game_mode_code = v_mode_code,
           match_shape = v_shape,
           participants = v_participants,
           host_proven = false,
           room_owner = v_player,
           lifecycle_status = 'active',
           origin = 'bot_backfill',
           join_policy = 'matchmaking',
           entry_fee = 0,
           ranked = false,
           started_at = COALESCE(started_at, now()),
           metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('botBackfill', true, 'unranked', true, 'botDifficulty', p_bot_difficulty),
           version = version + 1
     WHERE id = v_match_id;
  ELSE
    v_room := 'AI-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    INSERT INTO public.matches (
      room_code, game_mode, game_mode_code, match_shape, participants,
      host_proven, room_owner, lifecycle_status, origin, join_policy, entry_fee, ranked, metadata
    )
    VALUES (
      v_room, v_mode, v_mode_code, v_shape, v_participants,
      false, v_player, 'active', 'bot_backfill', 'matchmaking', 0, false,
      jsonb_build_object('botBackfill', true, 'unranked', true, 'botDifficulty', p_bot_difficulty)
    )
    RETURNING id INTO v_match_id;
  END IF;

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
    'matchType', v_shape,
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

-- ── 9. T2-B17: lobby_create cancels active queue & unifies wallet lock ──────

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
  IF v_entry_fee <> trunc(v_entry_fee) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_ENTRY_FEE');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('wallet_lock:' || v_host));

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

  -- T2-B17: Cancel any active searching queue ticket & release qm: stake before creating lobby
  UPDATE public.matchmaking_queue
     SET status = 'cancelled',
         updated_at = now()
   WHERE player_id = v_host
     AND status IN ('searching', 'reserved');
  PERFORM public.arena_vault_release(v_host, 'qm:' || v_host);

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
         AND st.amount = v_entry_fee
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

-- ── 10. T2-B6, T2-B16, T2-B17, T2-B22: Hardened lobby_join ──────────────────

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
  v_host text;
  v_is_host boolean;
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

  PERFORM pg_advisory_xact_lock(hashtext('wallet_lock:' || v_player));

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

  v_host := COALESCE(
    NULLIF(lower(trim(v_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_match.participants[1], '')))
  );
  v_is_host := (v_player = v_host);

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
        'lobbyState', public.lobby_build_state(v_match.id, v_is_host)
      );
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_ALREADY_STARTED');
  END IF;

  IF v_match.lifecycle_status <> 'forming' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_CLOSED');
  END IF;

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
      'lobbyState', public.lobby_build_state(v_match.id, v_is_host)
    ) || CASE WHEN v_is_host THEN jsonb_build_object('roomSecret', v_match.metadata->>'roomSecret') ELSE '{}'::jsonb END;
  END IF;

  -- Cancel active searching queue & release qm: stake before joining lobby
  UPDATE public.matchmaking_queue
     SET status = 'cancelled',
         updated_at = now()
   WHERE player_id = v_player
     AND status IN ('searching', 'reserved');
  PERFORM public.arena_vault_release(v_player, 'qm:' || v_player);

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

  -- T2-B16 & T2-B22: Only accept a pending invite issued by the lobby host for this match & player
  SELECT * INTO v_invite
    FROM public.game_invites
   WHERE match_id = v_match.id
     AND lower(guest_address) = v_player
     AND lower(host_address) = v_host
     AND status = 'pending'
     AND (expires_at IS NULL OR expires_at > now())
     AND (p_invite_id IS NULL OR id = p_invite_id)
   ORDER BY created_at DESC
   LIMIT 1;

  IF (v_match.metadata->'kickedWallets') ? v_player AND NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_KICKED');
  END IF;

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

  -- T2-B6: Enforce exact amount = v_match.entry_fee
  IF COALESCE(v_match.entry_fee, 0) > 0 THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.arena_match_stakes st
       WHERE st.wallet_address = v_player
         AND st.match_key = ('room:' || v_match.room_code)
         AND st.status = 'reserved'
         AND st.amount = v_match.entry_fee
    ) THEN
      PERFORM public.arena_vault_reserve(v_player, 'room:' || v_match.room_code, v_match.entry_fee);
    END IF;
  END IF;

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
    v_invite.id
  );

  IF v_invite.id IS NOT NULL THEN
    UPDATE public.game_invites
       SET status = 'accepted'
     WHERE id = v_invite.id
       AND match_id = v_match.id
       AND lower(guest_address) = v_player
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

  -- T2-B16: Never leak roomSecret to non-host guests
  v_result := jsonb_build_object(
    'ok', true,
    'matchId', v_match.id,
    'roomCode', v_match.room_code,
    'seatColor', v_colors[v_target_slot + 1],
    'slotIndex', v_target_slot,
    'lobbyState', public.lobby_build_state(v_match.id, v_is_host)
  ) || CASE WHEN v_is_host THEN jsonb_build_object('roomSecret', v_expected_secret) ELSE '{}'::jsonb END;

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('lobby:join', v_player, v_idem, 200, v_result, v_match.id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_join(text, uuid, text, text, int, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_join(text, uuid, text, text, int, uuid, text) TO service_role;

-- ── 11. T2-A1 & T2-B16: lobby_leave revokes match-scoped sessions ───────────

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

  PERFORM pg_advisory_xact_lock(hashtext('wallet_lock:' || v_player));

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
      FOR v_stake IN
        SELECT wallet_address
          FROM public.arena_match_stakes
         WHERE match_key = ('room:' || v_match.room_code)
           AND status = 'reserved'
      LOOP
        PERFORM public.arena_vault_release(v_stake.wallet_address, 'room:' || v_match.room_code);
      END LOOP;

      UPDATE public.matchmaking_queue
         SET status = 'cancelled',
             updated_at = now()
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

      -- T2-A1: Revoke all match-scoped sessions for this closed lobby
      UPDATE public.sessions
         SET revoked_at = COALESCE(revoked_at, now())
       WHERE match_id = v_match.id::text
         AND scope = 'match'
         AND revoked_at IS NULL;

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
      DELETE FROM public.match_seats
       WHERE match_id = v_match.id
         AND lower(wallet_address) = v_player;

      -- T2-A1: Revoke departing guest's match-scoped sessions immediately
      UPDATE public.sessions
         SET revoked_at = COALESCE(revoked_at, now())
       WHERE match_id = v_match.id::text
         AND lower(wallet_address) = v_player
         AND scope = 'match'
         AND revoked_at IS NULL;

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
           SET status = 'cancelled',
               updated_at = now()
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
          'lobbyState', public.lobby_build_state(v_match.id, false)
        );
      END IF;
    END IF;
  ELSE
    UPDATE public.match_seats
       SET seat_status = 'left',
           left_at = COALESCE(left_at, now())
     WHERE match_id = v_match.id
       AND lower(wallet_address) = v_player
       AND seat_status IN ('reserved', 'joined', 'joining', 'active');

    UPDATE public.sessions
       SET revoked_at = COALESCE(revoked_at, now())
     WHERE match_id = v_match.id::text
       AND lower(wallet_address) = v_player
       AND scope = 'match'
       AND revoked_at IS NULL;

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

REVOKE ALL ON FUNCTION public.lobby_leave(text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_leave(text, uuid, text) TO service_role;

-- ── 12. T2-A1 & T2-B10: lobby_kick blocks clan_war & revokes sessions ───────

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
  IF v_match.origin = 'clan_war' OR v_match.join_policy = 'clan_war' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CLAN_WAR_KICK_FORBIDDEN');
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

  -- T2-A1: Immediately revoke kicked player's match-scoped sessions
  UPDATE public.sessions
     SET revoked_at = COALESCE(revoked_at, now())
   WHERE match_id = v_match.id::text
     AND lower(wallet_address) = lower(v_target.wallet_address)
     AND scope = 'match'
     AND revoked_at IS NULL;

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

REVOKE ALL ON FUNCTION public.lobby_kick(text, uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_kick(text, uuid, int) TO service_role;

-- ── 13. T2-A1, T2-B9, T2-B10: Hardened lobby_update_options ─────────────────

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
  v_rules_changed boolean := false;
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

  IF v_match.origin = 'clan_war' OR v_match.join_policy = 'clan_war' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CLAN_WAR_OPTIONS_LOCKED');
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
      v_rules_changed := true;
      DELETE FROM public.match_seats
       WHERE match_id = v_match.id
         AND seat_index IN (p_swap_from, p_swap_to);

      IF v_has_a THEN
        INSERT INTO public.match_seats (
          match_id, seat_index, color, wallet_address, seat_kind, seat_status, ready, joined_at, ready_at, invite_id
        ) VALUES (
          v_match.id, p_swap_to, v_colors[p_swap_to + 1], v_seat_a.wallet_address,
          v_seat_a.seat_kind, v_seat_a.seat_status, (lower(v_seat_a.wallet_address) = v_host), v_seat_a.joined_at,
          CASE WHEN lower(v_seat_a.wallet_address) = v_host THEN v_seat_a.ready_at ELSE NULL END, v_seat_a.invite_id
        );
        -- T2-A1: Sync match-scoped session seat_color immediately on swap
        UPDATE public.sessions
           SET seat_color = v_colors[p_swap_to + 1]
         WHERE match_id = v_match.id::text
           AND lower(wallet_address) = lower(v_seat_a.wallet_address)
           AND scope = 'match'
           AND revoked_at IS NULL;
      END IF;

      IF v_has_b THEN
        INSERT INTO public.match_seats (
          match_id, seat_index, color, wallet_address, seat_kind, seat_status, ready, joined_at, ready_at, invite_id
        ) VALUES (
          v_match.id, p_swap_from, v_colors[p_swap_from + 1], v_seat_b.wallet_address,
          v_seat_b.seat_kind, v_seat_b.seat_status, (lower(v_seat_b.wallet_address) = v_host), v_seat_b.joined_at,
          CASE WHEN lower(v_seat_b.wallet_address) = v_host THEN v_seat_b.ready_at ELSE NULL END, v_seat_b.invite_id
        );
        UPDATE public.sessions
           SET seat_color = v_colors[p_swap_from + 1]
         WHERE match_id = v_match.id::text
           AND lower(wallet_address) = lower(v_seat_b.wallet_address)
           AND scope = 'match'
           AND revoked_at IS NULL;
      END IF;
    END IF;
  END IF;

  v_next_fee := v_match.entry_fee;
  IF p_entry_fee IS NOT NULL AND p_entry_fee >= 0 AND p_entry_fee <> v_match.entry_fee THEN
    IF p_entry_fee <> trunc(p_entry_fee) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVALID_ENTRY_FEE');
    END IF;

    SELECT count(*) INTO v_other_humans
      FROM public.match_seats
     WHERE match_id = v_match.id
       AND lower(wallet_address) <> v_host
       AND seat_status IN ('reserved', 'joined', 'joining', 'active');

    IF p_entry_fee > v_match.entry_fee AND v_other_humans > 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CANNOT_RAISE_FEE_WITH_GUESTS');
    END IF;

    v_rules_changed := true;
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
  IF v_next_mode <> v_match.game_mode THEN
    v_rules_changed := true;
  END IF;
  IF v_next_mode = 'snakes' AND COALESCE(v_match.match_shape, '4P') = '2v2' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SNAKES_2V2_NOT_SUPPORTED');
  END IF;
  v_next_mode_code := CASE v_next_mode WHEN 'power' THEN 1 WHEN 'quicky' THEN 2 WHEN 'snakes' THEN 3 WHEN 'ctf' THEN 4 ELSE 0 END;
  v_next_policy := CASE
    WHEN p_join_policy IN ('open', 'invite') AND v_match.join_policy <> 'clan_war' THEN p_join_policy
    ELSE v_match.join_policy
  END;

  -- T2-B9: Reset non-host guest readiness whenever rules, fee, or seats change
  IF v_rules_changed THEN
    UPDATE public.match_seats
       SET ready = false,
           ready_at = NULL
     WHERE match_id = v_match.id
       AND lower(wallet_address) <> v_host
       AND seat_status IN ('reserved', 'joined');
  END IF;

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

-- ── 14. T2-B10 & T2-B22: Guard lobby_update_privacy_settings ────────────────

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

  -- T2-B10: Never allow mutating join_policy on a clan_war fixture
  IF (v_match.origin = 'clan_war' OR v_match.join_policy = 'clan_war') AND p_join_policy IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CLAN_WAR_POLICY_LOCKED');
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

  -- T2-B22: Return include_secret=true since caller is verified host
  RETURN jsonb_build_object(
    'ok', true,
    'lobbyState', public.lobby_build_state(p_match_id, true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_update_privacy_settings(text, uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_update_privacy_settings(text, uuid, text, boolean, boolean) TO service_role;

-- ── 15. T2-B1, T2-B6, T2-B9: Hardened lobby_start_match ─────────────────────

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
  v_unready_count int;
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

  v_host := COALESCE(
    NULLIF(lower(trim(v_match.metadata->>'hostWallet')), ''),
    lower(trim(COALESCE(v_match.participants[1], '')))
  );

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
        'lobbyState', public.lobby_build_state(v_match.id, v_actor = v_host)
      );
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_ALREADY_STARTED');
  END IF;

  IF v_match.lifecycle_status <> 'forming' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'LOBBY_CLOSED');
  END IF;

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

  -- T2-B9: Enforce that all seated human players have explicitly marked ready=true
  SELECT count(*) INTO v_unready_count
    FROM public.match_seats
   WHERE match_id = v_match.id
     AND seat_kind = 'human'
     AND seat_status IN ('reserved', 'joined')
     AND lower(wallet_address) <> v_host
     AND COALESCE(ready, false) = false;

  IF v_unready_count > 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'PLAYERS_NOT_READY',
      'unreadyCount', v_unready_count
    );
  END IF;

  IF COALESCE(v_match.entry_fee, 0) > 0 THEN
    -- T2-B1 & T2-B6: Participant-scoped exact-amount commit
    v_commit_res := public.arena_vault_commit_participants(
      v_match.id::text,
      v_participants,
      ARRAY['room:' || v_match.room_code],
      v_match.entry_fee
    );
    IF COALESCE((v_commit_res->>'committed')::int, 0) <> v_seated_count THEN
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
    'lobbyState', public.lobby_build_state(v_match.id, v_actor = v_host)
  );

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (scope, actor_wallet, idempotency_key, response_status, response_body, resource_id)
    VALUES ('lobby:start', v_actor, v_idem, 200, v_result, v_match.id::text)
    ON CONFLICT (scope, actor_wallet, idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.lobby_start_match(text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lobby_start_match(text, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
