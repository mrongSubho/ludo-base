-- ============================================================================
-- Migration: 202612030003_solvency_snapshot.sql
-- Description: Wave 10.1 — Read-only Postgres solvency snapshot RPC for the
--              hourly onchain-vs-offchain reserve drift check (`src/solvencyCheck.ts`).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.solvency_snapshot()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_vault_available numeric := 0;
    v_vault_reserved numeric := 0;
    v_vault_unclaimed numeric := 0;
    v_clan_treasury numeric := 0;
    v_clan_unclaimed numeric := 0;
    v_match_pool_active numeric := 0;
BEGIN
    -- ArenaVault: player available + reserved balances
    IF to_regclass('public.arena_vault_accounts') IS NOT NULL THEN
        SELECT
            COALESCE(SUM(GREATEST(balance, 0)), 0),
            COALESCE(SUM(GREATEST(reserved_balance, 0)), 0)
        INTO v_vault_available, v_vault_reserved
        FROM public.arena_vault_accounts;
    END IF;

    -- ArenaVault: issued but unclaimed vouchers
    IF to_regclass('public.arena_vault_claims') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(amount, 0)), 0)
        INTO v_vault_unclaimed
        FROM public.arena_vault_claims
        WHERE status IN ('pending', 'issued');
    END IF;

    -- ClanClaim: sum of clan treasuries
    IF to_regclass('public.clans') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(treasury_balance, 0)), 0)
        INTO v_clan_treasury
        FROM public.clans;
    END IF;

    -- ClanClaim: pending/issued claim vouchers
    IF to_regclass('public.clan_claim_vouchers') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(amount, 0)), 0)
        INTO v_clan_unclaimed
        FROM public.clan_claim_vouchers
        WHERE status IN ('pending', 'issued');
    END IF;

    -- MatchPool: active locked/joining paid matches
    IF to_regclass('public.matches') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(entry_fee, 0) * GREATEST(COALESCE(array_length(participants, 1), 0), 0)), 0)
        INTO v_match_pool_active
        FROM public.matches
        WHERE lifecycle_status IN ('forming', 'reserved', 'joining', 'active')
          AND COALESCE(entry_fee, 0) > 0;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'snapshot_at', now(),
        'arena_vault_liabilities', (v_vault_available + v_vault_reserved + v_vault_unclaimed),
        'arena_vault_available', v_vault_available,
        'arena_vault_reserved', v_vault_reserved,
        'arena_vault_unclaimed', v_vault_unclaimed,
        'clan_treasury_sum', v_clan_treasury,
        'clan_unclaimed_sum', v_clan_unclaimed,
        'match_pool_active_sum', v_match_pool_active
    );
END;
$$;

REVOKE ALL ON FUNCTION public.solvency_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solvency_snapshot() TO service_role;

COMMIT;
