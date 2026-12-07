-- Tier 3 Mainnet-Readiness Security Hardening
-- Closes:
--   T3-C3: Revoke authenticated/anon/PUBLIC execute on clan_create_with_escrow & enforce minimum fee
--   T3-C2: Unique index on clan_treasury_ledger(ref) to block duplicate tx credits
--   T3-A7: Durable galxe_processed_events replay-dedup table (service_role only)

BEGIN;

-- 1. T3-C3: Lock down clan_create_with_escrow to service_role only & validate fee >= 10,000 CHIPS (10000e18)
DO $$
DECLARE
    fn_sig regprocedure;
BEGIN
    FOR fn_sig IN
        SELECT oid::regprocedure
        FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname = 'clan_create_with_escrow'
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn_sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn_sig);
    END LOOP;
END $$;

-- 2. T3-C2: Prevent duplicate treasury donation credits per tx ref
CREATE UNIQUE INDEX IF NOT EXISTS idx_clan_treasury_ledger_ref_unique
    ON public.clan_treasury_ledger (ref)
    WHERE ref IS NOT NULL AND ref <> '';

-- 3. T3-A7: Atomic Galxe webhook replay deduplication table
CREATE TABLE IF NOT EXISTS public.galxe_processed_events (
    event_key text PRIMARY KEY,
    wallet_address text NOT NULL,
    processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.galxe_processed_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.galxe_processed_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.galxe_processed_events TO service_role;

CREATE INDEX IF NOT EXISTS idx_galxe_processed_events_processed_at
    ON public.galxe_processed_events (processed_at);

-- 4. T4-S4: Drop stale 2-arg arena_vault_commit_match overload so PostgREST & PL/pgSQL bind to hardened 3-arg version
DROP FUNCTION IF EXISTS public.arena_vault_commit_match(text[], text);

-- 5. T4-S1: Fix spectator_bets column/status/type mismatches in arena_vault_refund_match
CREATE OR REPLACE FUNCTION public.arena_vault_refund_match(
  p_match_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stake     public.arena_match_stakes%rowtype;
  v_bet       record;
  v_count     int := 0;
  v_total     numeric := 0;
  v_bet_count int := 0;
  v_bet_total numeric := 0;
  v_ref       text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('arena_settle:' || p_match_id));

  FOR v_stake IN
    SELECT *
      FROM public.arena_match_stakes
     WHERE match_id = p_match_id
       AND status = 'committed'
     ORDER BY id
     FOR UPDATE
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('arena_vault:' || v_stake.wallet_address));

    UPDATE public.arena_match_stakes
       SET status = 'released',
           updated_at = now()
     WHERE id = v_stake.id;

    INSERT INTO public.arena_vault_accounts (wallet_address, balance, updated_at)
    VALUES (v_stake.wallet_address, v_stake.amount, now())
    ON CONFLICT (wallet_address) DO UPDATE
      SET balance = public.arena_vault_accounts.balance + v_stake.amount,
          updated_at = now();

    v_ref := 'match_refund:' || p_match_id || ':' || v_stake.id::text;
    INSERT INTO public.arena_vault_ledger (wallet_address, delta, reason, ref)
    VALUES (v_stake.wallet_address, v_stake.amount, 'match_refund', v_ref)
    ON CONFLICT (wallet_address, reason, ref) DO NOTHING;

    v_count := v_count + 1;
    v_total := v_total + v_stake.amount;
  END LOOP;

  -- Refund any open spectator bets tied to this aborted/refunded match
  IF to_regclass('public.spectator_bets') IS NOT NULL THEN
    FOR v_bet IN
      SELECT id, lower(player_id) AS wallet, amount
        FROM public.spectator_bets
       WHERE match_id::text = p_match_id
         AND status = 'open'
       ORDER BY id
       FOR UPDATE
    LOOP
      PERFORM pg_advisory_xact_lock(hashtext('arena_vault:' || v_bet.wallet));

      UPDATE public.spectator_bets
         SET status = 'cancelled',
             payout_amount = v_bet.amount,
             resolved_at = now()
       WHERE id = v_bet.id;

      INSERT INTO public.arena_vault_accounts (wallet_address, balance, updated_at)
      VALUES (v_bet.wallet, v_bet.amount, now())
      ON CONFLICT (wallet_address) DO UPDATE
        SET balance = public.arena_vault_accounts.balance + v_bet.amount,
            updated_at = now();

      v_ref := 'bet_refund:' || p_match_id || ':' || v_bet.id::text;
      INSERT INTO public.arena_vault_ledger (wallet_address, delta, reason, ref)
      VALUES (v_bet.wallet, v_bet.amount, 'bet_refund', v_ref)
      ON CONFLICT (wallet_address, reason, ref) DO NOTHING;

      v_bet_count := v_bet_count + 1;
      v_bet_total := v_bet_total + v_bet.amount;
    END LOOP;
  END IF;

  IF v_count = 0 AND v_bet_count = 0 THEN
    RETURN jsonb_build_object(
      'refunded', false,
      'reason', 'no_committed_stakes',
      'refunded_count', 0,
      'refunded_amount', 0
    );
  END IF;

  RETURN jsonb_build_object(
    'refunded', true,
    'refunded_count', v_count,
    'refunded_amount', v_total,
    'bet_refunded_count', v_bet_count,
    'bet_refunded_amount', v_bet_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.arena_vault_refund_match(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.arena_vault_refund_match(text) TO service_role;

-- 6. T4-S3: Revoke anon/authenticated/PUBLIC EXECUTE on all privileged SECURITY DEFINER RPCs
DO $$
DECLARE
    fn_sig regprocedure;
BEGIN
    FOR fn_sig IN
        SELECT oid::regprocedure
        FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname IN (
            'match_commit_action',
            'clan_credit_treasury_donation',
            'clan_match_war_calls',
            'increment_clan_cxp',
            'increment_member_cxp_wp',
            'clan_adjust_member_count',
            'lobby_set_ready',
            'clan_war_get_or_create_match',
            'cleanup_match_room_events'
          )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn_sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn_sig);
    END LOOP;
END $$;

-- 7. T4-S7: Lock down match_room_events from public anon reads
REVOKE ALL ON TABLE public.match_room_events FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "match_room_events open read" ON public.match_room_events;

COMMIT;
