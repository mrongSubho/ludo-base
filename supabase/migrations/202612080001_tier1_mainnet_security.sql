-- ============================================================================
-- Migration: 202612080001_tier1_mainnet_security.sql
-- Description: Tier 1 + Mainnet Readiness security hardening:
--   1. ArenaVault voucher_issued_at lock + roll_prize double-spend fix
--   2. ArenaVault integer whole-CHIPS reserve + wager-verified commit
--   3. ArenaVault match refund also refunds open spectator_bets
--   4. Fix solvency_snapshot() schema mismatches (arena_match_stakes, claimable, clan_claims)
--   5. Revoke PUBLIC/anon/authenticated on chain_indexer_cursor RPCs + per-contract cursor
--   6. Case-insensitive tx_hash uniqueness on chips_events
--   7. UNIQUE(lower(referee_wallet)) on referral_links
-- ============================================================================

BEGIN;

-- ── 1. ArenaVault voucher_issued_at lock & roll_prize hardening ─────────────
ALTER TABLE public.arena_vault_claims
  ADD COLUMN IF NOT EXISTS voucher_issued_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.arena_vault_roll_prize(
  p_wallet   text,
  p_claim_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wallet text := lower(trim(p_wallet));
  v_claim  public.arena_vault_claims%rowtype;
  v_bal    numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('arena_vault:' || v_wallet));

  SELECT * INTO v_claim
    FROM public.arena_vault_claims
   WHERE id = p_claim_id
     AND wallet_address = v_wallet
     AND status = 'claimable'
   FOR UPDATE;

  IF v_claim.id IS NULL THEN
    RAISE EXCEPTION 'CLAIM_NOT_AVAILABLE' USING ERRCODE = 'P0001';
  END IF;

  -- Never allow rolling a withdrawal claim back into the vault, nor any claim
  -- whose EIP-712 pull voucher has already been signed and handed to the user.
  IF v_claim.claim_type NOT IN ('match_prize', 'match_refund') THEN
    RAISE EXCEPTION 'CLAIM_TYPE_NOT_ROLLABLE' USING ERRCODE = 'P0001';
  END IF;

  IF v_claim.voucher_issued_at IS NOT NULL THEN
    RAISE EXCEPTION 'VOUCHER_ALREADY_ISSUED' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.arena_vault_claims
     SET status = 'rolled', claimed_at = now()
   WHERE id = v_claim.id;

  INSERT INTO public.arena_vault_accounts (wallet_address, balance, updated_at)
  VALUES (v_wallet, v_claim.amount, now())
  ON CONFLICT (wallet_address) DO UPDATE
    SET balance = public.arena_vault_accounts.balance + v_claim.amount,
        updated_at = now()
  RETURNING balance INTO v_bal;

  RETURN jsonb_build_object('balance', v_bal, 'rolledAmount', v_claim.amount);
END;
$$;

-- ── 2. ArenaVault integer whole-CHIPS reserve + wager-checked commit ────────
CREATE OR REPLACE FUNCTION public.arena_vault_reserve(
  p_wallet    text,
  p_match_key text,
  p_amount    numeric
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wallet   text := lower(trim(p_wallet));
  v_key      text := trim(p_match_key);
  v_existing public.arena_match_stakes%rowtype;
  v_diff     numeric;
  v_bal      numeric;
BEGIN
  IF p_amount IS NULL OR p_amount < 1 OR p_amount <> floor(p_amount) THEN
    RAISE EXCEPTION 'BAD_AMOUNT' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('arena_vault:' || v_wallet));

  INSERT INTO public.arena_vault_accounts (wallet_address, balance, updated_at)
  VALUES (v_wallet, 0, now())
  ON CONFLICT (wallet_address) DO NOTHING;

  SELECT * INTO v_existing
    FROM public.arena_match_stakes
   WHERE match_key = v_key AND wallet_address = v_wallet
   FOR UPDATE;

  IF v_existing.id IS NOT NULL THEN
    IF v_existing.status = 'committed' THEN
      RAISE EXCEPTION 'MATCH_ALREADY_COMMITTED' USING ERRCODE = 'P0001';
    END IF;
    IF v_existing.status = 'reserved' THEN
      v_diff := p_amount - v_existing.amount;
      IF v_diff = 0 THEN
        SELECT balance INTO v_bal FROM public.arena_vault_accounts WHERE wallet_address = v_wallet;
        RETURN jsonb_build_object('balance', v_bal, 'reserved', p_amount);
      END IF;
      UPDATE public.arena_vault_accounts
         SET balance = balance - v_diff, updated_at = now()
       WHERE wallet_address = v_wallet AND balance >= v_diff
      RETURNING balance INTO v_bal;
      IF v_bal IS NULL THEN
        RAISE EXCEPTION 'INSUFFICIENT_VAULT' USING ERRCODE = 'P0001';
      END IF;
      UPDATE public.arena_match_stakes
         SET amount = p_amount, updated_at = now()
       WHERE id = v_existing.id;
      RETURN jsonb_build_object('balance', v_bal, 'reserved', p_amount);
    END IF;
  END IF;

  UPDATE public.arena_vault_accounts
     SET balance = balance - p_amount, updated_at = now()
   WHERE wallet_address = v_wallet AND balance >= p_amount
  RETURNING balance INTO v_bal;

  IF v_bal IS NULL THEN
    RAISE EXCEPTION 'INSUFFICIENT_VAULT' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.arena_match_stakes (match_key, wallet_address, amount, status)
  VALUES (v_key, v_wallet, p_amount, 'reserved')
  ON CONFLICT (match_key, wallet_address) DO UPDATE
    SET amount = excluded.amount, status = 'reserved', updated_at = now();

  RETURN jsonb_build_object('balance', v_bal, 'reserved', p_amount);
END;
$$;

CREATE OR REPLACE FUNCTION public.arena_vault_commit_match(
  p_match_keys     text[],
  p_match_id       text,
  p_expected_wager numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated int;
BEGIN
  IF p_expected_wager IS NOT NULL AND (p_expected_wager < 1 OR p_expected_wager <> floor(p_expected_wager)) THEN
    RAISE EXCEPTION 'BAD_WAGER' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.arena_match_stakes
     SET status = 'committed', match_id = p_match_id, updated_at = now()
   WHERE match_key = ANY(p_match_keys)
     AND status = 'reserved'
     AND amount >= 1
     AND amount = floor(amount)
     AND (p_expected_wager IS NULL OR amount = p_expected_wager);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN jsonb_build_object('committed', v_updated, 'match_id', p_match_id);
END;
$$;

-- ── 3. ArenaVault refund also refunds open spectator_bets on aborted matches ─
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

  -- Refund any unsettled spectator bets tied to this aborted/refunded match
  IF to_regclass('public.spectator_bets') IS NOT NULL THEN
    FOR v_bet IN
      SELECT id, lower(bettor_address) AS wallet, amount
        FROM public.spectator_bets
       WHERE match_id = p_match_id
         AND status = 'pending'
       ORDER BY id
       FOR UPDATE
    LOOP
      PERFORM pg_advisory_xact_lock(hashtext('arena_vault:' || v_bet.wallet));

      UPDATE public.spectator_bets
         SET status = 'refunded',
             payout_amount = v_bet.amount,
             settled_at = now()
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
      'refunded_total', 0,
      'bet_refunded_count', 0,
      'bet_refunded_total', 0,
      'match_id', p_match_id
    );
  END IF;

  RETURN jsonb_build_object(
    'refunded', true,
    'refunded_count', v_count,
    'refunded_total', v_total,
    'bet_refunded_count', v_bet_count,
    'bet_refunded_total', v_bet_total,
    'match_id', p_match_id
  );
END;
$$;

-- ── 4. Fix solvency_snapshot() schema bugs ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.solvency_snapshot()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_vault_available   numeric := 0;
    v_vault_reserved    numeric := 0;
    v_vault_unclaimed   numeric := 0;
    v_clan_treasury     numeric := 0;
    v_clan_unclaimed    numeric := 0;
    v_match_pool_active numeric := 0;
BEGIN
    IF to_regclass('public.arena_vault_accounts') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(balance, 0)), 0)
        INTO v_vault_available
        FROM public.arena_vault_accounts;
    END IF;

    IF to_regclass('public.arena_match_stakes') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(amount, 0)), 0)
        INTO v_vault_reserved
        FROM public.arena_match_stakes
        WHERE status IN ('reserved', 'committed');
    END IF;

    IF to_regclass('public.arena_vault_claims') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(amount, 0)), 0)
        INTO v_vault_unclaimed
        FROM public.arena_vault_claims
        WHERE status = 'claimable';
    END IF;

    IF to_regclass('public.clans') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(treasury_balance, 0)), 0)
        INTO v_clan_treasury
        FROM public.clans;
    END IF;

    IF to_regclass('public.clan_claims') IS NOT NULL THEN
        SELECT COALESCE(SUM(GREATEST(amount, 0)), 0)
        INTO v_clan_unclaimed
        FROM public.clan_claims
        WHERE status = 'claimable';
    END IF;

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

-- ── 5. Lock down chain_indexer_cursor RPCs + add per-contract cursors ───────
REVOKE ALL ON FUNCTION public.get_chain_indexer_cursor(INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_chain_indexer_cursor(INT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_chain_indexer_cursor(INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.update_chain_indexer_cursor(INT, BIGINT) TO service_role;

CREATE TABLE IF NOT EXISTS public.chain_indexer_contract_cursors (
  chain_id         INT NOT NULL,
  contract_address TEXT NOT NULL,
  last_block       BIGINT NOT NULL DEFAULT 0,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, contract_address),
  CONSTRAINT chain_indexer_contract_lower CHECK (contract_address = lower(contract_address))
);
ALTER TABLE public.chain_indexer_contract_cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chain_indexer_contract_cursors FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_contract_indexer_cursor(p_chain_id INT, p_contract TEXT)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_last_block BIGINT;
BEGIN
  SELECT last_block INTO v_last_block
    FROM public.chain_indexer_contract_cursors
   WHERE chain_id = p_chain_id
     AND contract_address = lower(trim(p_contract));
  RETURN COALESCE(v_last_block, 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_contract_indexer_cursor(p_chain_id INT, p_contract TEXT, p_last_block BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.chain_indexer_contract_cursors (chain_id, contract_address, last_block, updated_at)
  VALUES (p_chain_id, lower(trim(p_contract)), p_last_block, now())
  ON CONFLICT (chain_id, contract_address)
  DO UPDATE SET
    last_block = EXCLUDED.last_block,
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.get_contract_indexer_cursor(INT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_contract_indexer_cursor(INT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_contract_indexer_cursor(INT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.update_contract_indexer_cursor(INT, TEXT, BIGINT) TO service_role;

-- ── 6. Case-insensitive tx_hash uniqueness on chips_events ──────────────────
DO $$
BEGIN
  IF to_regclass('public.chips_events') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS chips_events_chain_tx_lower_log_uidx
      ON public.chips_events (chain_id, lower(tx_hash), log_index);
  END IF;
END $$;

-- ── 7. Enforce UNIQUE(lower(referee_wallet)) on referral_links ──────────────
DO $$
BEGIN
  IF to_regclass('public.referral_links') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS referral_links_referee_lower_uidx
      ON public.referral_links (lower(referee_wallet));
  END IF;
END $$;

-- Re-assert strict service_role-only grants on modified ArenaVault RPCs
REVOKE ALL ON FUNCTION public.arena_vault_roll_prize(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.arena_vault_reserve(text, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.arena_vault_commit_match(text[], text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.arena_vault_refund_match(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.solvency_snapshot() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.arena_vault_roll_prize(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.arena_vault_reserve(text, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.arena_vault_commit_match(text[], text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.arena_vault_refund_match(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.solvency_snapshot() TO service_role;

COMMIT;
