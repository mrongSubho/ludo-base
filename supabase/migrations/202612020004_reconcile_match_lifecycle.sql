-- ============================================================================
-- Migration: 202612020004_reconcile_match_lifecycle.sql (Phase S6)
-- Description: Bounded cron lifecycle reconciler for forming lobbies, expired
--              joining deadlines, stale matchmaking tickets, invites, stakes,
--              and match_outbox / idempotency_keys hygiene.
-- ============================================================================

BEGIN;

CREATE INDEX IF NOT EXISTS matches_reconcile_forming_idx
  ON public.matches (expires_at)
  WHERE lifecycle_status IN ('forming', 'reserved') AND expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS matches_reconcile_joining_idx
  ON public.matches (join_deadline_at)
  WHERE lifecycle_status = 'joining' AND join_deadline_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS matchmaking_queue_reconcile_idx
  ON public.matchmaking_queue (expires_at)
  WHERE status IN ('searching', 'reserved');

CREATE INDEX IF NOT EXISTS game_invites_reconcile_idx
  ON public.game_invites (expires_at)
  WHERE status = 'pending' AND expires_at IS NOT NULL;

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

  -- 2. Expire 'joining' matches that missed join_deadline_at & refund committed stakes
  FOR v_match IN
    SELECT id, room_code, entry_fee, origin, metadata
      FROM public.matches
     WHERE lifecycle_status = 'joining'
       AND join_deadline_at IS NOT NULL
       AND join_deadline_at <= now()
     ORDER BY join_deadline_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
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
    PERFORM pg_advisory_xact_lock(hashtext('mm_wallet:' || lower(v_ticket.player_id)));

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

COMMIT;
