-- ============================================================================
-- Migration: 202612020001_durable_matchmaking_lifecycle.sql (Phase S1)
-- Description: Additive durable lifecycle schema for matches, match_seats,
--              matchmaking_queue, and game_invites, plus match_outbox and
--              idempotency_keys.
-- Safe backfill maps all legacy rows to explicit states before tightening
-- partial unique constraints and adding transition enforcement triggers.
-- ============================================================================

BEGIN;

-- ── 1. Extend public.matches with explicit lifecycle & concurrency metadata ───

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS join_policy text NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS entry_fee numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ranked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS join_deadline_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS aborted_at timestamptz,
  ADD COLUMN IF NOT EXISTS abort_reason text;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.matches'::regclass
       AND contype = 'c'
       AND (
         conname IN (
           'matches_lifecycle_status_check',
           'matches_version_check',
           'matches_origin_check',
           'matches_join_policy_check',
           'matches_entry_fee_check'
         )
       )
  LOOP
    EXECUTE format('ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

-- Backfill existing matches into an explicit lifecycle state BEFORE adding
-- downstream uniqueness constraints on seats/queue. Do NOT touch finished_at
-- so /api/match/record keeps its settlement replay guard intact.
WITH match_snapshots AS (
  SELECT
    m0.id AS target_match_id,
    s.match_id AS match_id,
    s.state AS state,
    s.updated_at AS updated_at
  FROM public.matches m0
  LEFT JOIN LATERAL (
    SELECT s0.match_id, s0.state, s0.updated_at
      FROM public.match_states s0
     WHERE s0.match_id = m0.id::text
     LIMIT 1
  ) s ON true
)
UPDATE public.matches m
SET
  origin = CASE
    WHEN m.origin <> 'legacy' THEN m.origin
    WHEN (m.metadata ? 'botBackfill') THEN 'bot_backfill'
    ELSE 'legacy'
  END,
  ranked = CASE
    WHEN (m.metadata ? 'unranked') AND (m.metadata->>'unranked') = 'true' THEN false
    ELSE m.ranked
  END,
  lifecycle_status = CASE
    WHEN ms.state->>'winner' = 'aborted'
      OR NULLIF(trim(COALESCE(ms.state->>'abortReason', '')), '') IS NOT NULL
      THEN 'aborted'
    WHEN m.winner_address IS NOT NULL
      OR m.finished_at IS NOT NULL
      OR NULLIF(trim(COALESCE(ms.state->>'winner', '')), '') IS NOT NULL
      OR ms.state->>'status' = 'finished'
      THEN 'finished'
    WHEN ms.match_id IS NOT NULL
      AND ms.updated_at >= (now() - interval '6 hours')
      THEN 'active'
    WHEN ms.match_id IS NULL
      AND m.created_at >= (now() - interval '15 minutes')
      THEN 'joining'
    ELSE 'expired'
  END,
  aborted_at = CASE
    WHEN (
      ms.state->>'winner' = 'aborted'
      OR NULLIF(trim(COALESCE(ms.state->>'abortReason', '')), '') IS NOT NULL
    )
      THEN COALESCE(m.aborted_at, ms.updated_at, m.created_at)
    ELSE m.aborted_at
  END,
  abort_reason = CASE
    WHEN (
      ms.state->>'winner' = 'aborted'
      OR NULLIF(trim(COALESCE(ms.state->>'abortReason', '')), '') IS NOT NULL
    )
      THEN COALESCE(m.abort_reason, NULLIF(trim(COALESCE(ms.state->>'abortReason', '')), ''), 'aborted')
    ELSE m.abort_reason
  END,
  started_at = CASE
    WHEN ms.match_id IS NOT NULL AND m.started_at IS NULL
      THEN m.created_at
    ELSE m.started_at
  END,
  expires_at = CASE
    WHEN m.winner_address IS NULL
      AND m.finished_at IS NULL
      AND ms.match_id IS NULL
      AND m.created_at < (now() - interval '15 minutes')
      THEN COALESCE(m.expires_at, m.created_at)
    WHEN m.winner_address IS NULL
      AND m.finished_at IS NULL
      AND ms.match_id IS NOT NULL
      AND NULLIF(trim(COALESCE(ms.state->>'winner', '')), '') IS NULL
      AND NULLIF(trim(COALESCE(ms.state->>'abortReason', '')), '') IS NULL
      AND COALESCE(ms.state->>'status', '') <> 'finished'
      AND ms.updated_at < (now() - interval '6 hours')
      THEN COALESCE(m.expires_at, ms.updated_at)
    ELSE m.expires_at
  END
FROM match_snapshots ms
WHERE ms.target_match_id = m.id;

ALTER TABLE public.matches
  ADD CONSTRAINT matches_lifecycle_status_check
    CHECK (lifecycle_status IN ('forming', 'reserved', 'joining', 'active', 'finished', 'aborted', 'expired')),
  ADD CONSTRAINT matches_version_check
    CHECK (version >= 1),
  ADD CONSTRAINT matches_origin_check
    CHECK (origin IN ('legacy', 'quickmatch', 'hybrid', 'invite', 'open', 'bot_backfill', 'clan_war', 'rematch', 'local')),
  ADD CONSTRAINT matches_join_policy_check
    CHECK (join_policy IN ('open', 'invite', 'matchmaking', 'clan_war')),
  ADD CONSTRAINT matches_entry_fee_check
    CHECK (entry_fee >= 0);

CREATE INDEX IF NOT EXISTS matches_lifecycle_active_idx
  ON public.matches (lifecycle_status, join_deadline_at, expires_at)
  WHERE lifecycle_status IN ('forming', 'reserved', 'joining', 'active');

-- ── 2. Extend public.match_seats with readiness & active-human uniqueness ───

ALTER TABLE public.match_seats
  ADD COLUMN IF NOT EXISTS seat_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS ready boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS joined_at timestamptz,
  ADD COLUMN IF NOT EXISTS ready_at timestamptz,
  ADD COLUMN IF NOT EXISTS left_at timestamptz,
  ADD COLUMN IF NOT EXISTS invite_id uuid;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.match_seats'::regclass
       AND contype = 'c'
       AND conname IN ('match_seats_seat_status_check')
  LOOP
    EXECUTE format('ALTER TABLE public.match_seats DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

-- Sync legacy seat_status from parent match lifecycle BEFORE deduplication.
UPDATE public.match_seats ms
SET
  seat_status = CASE m.lifecycle_status
    WHEN 'finished' THEN 'completed'
    WHEN 'aborted' THEN 'expired'
    WHEN 'expired' THEN 'expired'
    WHEN 'joining' THEN 'joining'
    WHEN 'forming' THEN 'joined'
    ELSE 'active'
  END,
  left_at = CASE
    WHEN m.lifecycle_status IN ('finished', 'aborted', 'expired')
      THEN COALESCE(ms.left_at, m.aborted_at, m.finished_at, m.expires_at, now())
    ELSE ms.left_at
  END
FROM public.matches m
WHERE m.id = ms.match_id;

-- Deduplicate any overlapping historical non-terminal human seats so the
-- one-active-seat-per-wallet partial unique index always applies cleanly.
WITH ranked_human_seats AS (
  SELECT
    ctid,
    ROW_NUMBER() OVER (
      PARTITION BY wallet_address
      ORDER BY assigned_at DESC, match_id DESC, seat_index ASC
    ) AS rn
  FROM public.match_seats
  WHERE seat_kind = 'human'
    AND wallet_address ~ '^0x[0-9a-f]{40}$'
    AND seat_status IN ('reserved', 'joining', 'joined', 'active')
)
UPDATE public.match_seats ms
SET
  seat_status = 'expired',
  left_at = COALESCE(ms.left_at, now())
FROM ranked_human_seats r
WHERE ms.ctid = r.ctid
  AND r.rn > 1;

ALTER TABLE public.match_seats
  ADD CONSTRAINT match_seats_seat_status_check
    CHECK (seat_status IN ('invited', 'reserved', 'joining', 'joined', 'active', 'left', 'kicked', 'completed', 'expired'));

ALTER TABLE public.match_seats
  DROP CONSTRAINT IF EXISTS match_seats_invite_id_fkey;

-- Partial unique constraint: one active/forming/joining human seat per wallet.
DROP INDEX IF EXISTS public.match_seats_one_active_human_idx;
CREATE UNIQUE INDEX match_seats_one_active_human_idx
  ON public.match_seats (wallet_address)
  WHERE seat_kind = 'human'
    AND wallet_address ~ '^0x[0-9a-f]{40}$'
    AND seat_status IN ('reserved', 'joining', 'joined', 'active');

CREATE INDEX IF NOT EXISTS match_seats_wallet_active_idx
  ON public.match_seats (wallet_address, assigned_at DESC);

-- ── 3. Extend public.matchmaking_queue states, versioning & idempotency ─────

ALTER TABLE public.matchmaking_queue
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS ranked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS criteria_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS join_deadline_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.matchmaking_queue'::regclass
       AND contype = 'c'
       AND (
         pg_get_constraintdef(oid) ILIKE '%status%'
         OR conname IN (
           'matchmaking_queue_status_check',
           'matchmaking_queue_version_check',
           'matchmaking_queue_criteria_version_check'
         )
       )
  LOOP
    EXECUTE format('ALTER TABLE public.matchmaking_queue DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

-- Expire lapsed searching/matched/reserved/joining queue rows & deduplicate per player.
UPDATE public.matchmaking_queue q
SET
  status = 'expired',
  updated_at = now()
WHERE q.status IN ('searching', 'reserved', 'matched', 'joining')
  AND (
    q.expires_at <= now()
    OR EXISTS (
      SELECT 1
        FROM public.matches m
       WHERE m.id = q.match_id
         AND m.lifecycle_status IN ('finished', 'aborted', 'expired')
    )
  );

WITH ranked_active_tickets AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY player_id
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM public.matchmaking_queue
  WHERE status IN ('searching', 'reserved', 'matched', 'joining')
)
UPDATE public.matchmaking_queue q
SET
  status = 'expired',
  updated_at = now()
FROM ranked_active_tickets r
WHERE q.id = r.id
  AND r.rn > 1;

ALTER TABLE public.matchmaking_queue
  ADD CONSTRAINT matchmaking_queue_status_check
    CHECK (status IN ('searching', 'reserved', 'matched', 'joining', 'joined', 'cancelled', 'expired', 'failed')),
  ADD CONSTRAINT matchmaking_queue_version_check
    CHECK (version >= 1),
  ADD CONSTRAINT matchmaking_queue_criteria_version_check
    CHECK (criteria_version >= 1);

DROP INDEX IF EXISTS public.matchmaking_one_active_player_idx;
CREATE UNIQUE INDEX matchmaking_one_active_player_idx
  ON public.matchmaking_queue (player_id)
  WHERE status IN ('searching', 'reserved', 'matched', 'joining');

CREATE UNIQUE INDEX IF NOT EXISTS matchmaking_queue_idempotency_idx
  ON public.matchmaking_queue (player_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ── 4. Link public.game_invites cleanly to canonical matches & seats ────────

ALTER TABLE public.game_invites
  ADD COLUMN IF NOT EXISTS match_id uuid REFERENCES public.matches(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS seat_color text,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

ALTER TABLE public.game_invites
  DROP CONSTRAINT IF EXISTS game_invites_seat_color_check;
ALTER TABLE public.game_invites
  ADD CONSTRAINT game_invites_seat_color_check
    CHECK (seat_color IS NULL OR seat_color IN ('green', 'red', 'yellow', 'blue'));

CREATE INDEX IF NOT EXISTS game_invites_match_idx
  ON public.game_invites (match_id)
  WHERE match_id IS NOT NULL;

ALTER TABLE public.match_seats
  ADD CONSTRAINT match_seats_invite_id_fkey
  FOREIGN KEY (invite_id) REFERENCES public.game_invites(id) ON DELETE SET NULL;

-- ── 5. Durable outbox & idempotency tables (strictly service_role only) ─────

CREATE TABLE IF NOT EXISTS public.match_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id uuid REFERENCES public.matches(id) ON DELETE CASCADE,
  operation_type text NOT NULL CHECK (
    operation_type IN (
      'vault_reserve',
      'vault_release',
      'vault_commit',
      'vault_refund',
      'vault_settle',
      'room_seed',
      'room_abort',
      'match_found_hint',
      'lobby_sync_hint'
    )
  ),
  dedup_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'processing', 'completed', 'failed', 'dead_letter')
  ),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 8 CHECK (max_attempts >= 1),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS match_outbox_due_idx
  ON public.match_outbox (status, available_at)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS match_outbox_match_idx
  ON public.match_outbox (match_id, created_at DESC)
  WHERE match_id IS NOT NULL;

ALTER TABLE public.match_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.match_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.match_outbox TO service_role;

CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  actor_wallet text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text,
  response_status integer,
  response_body jsonb,
  resource_id text,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope, actor_wallet, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idempotency_keys_expires_idx
  ON public.idempotency_keys (expires_at);

ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.idempotency_keys FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.idempotency_keys TO service_role;

-- ── 6. Database-level transition guards & terminal synchronization ──────────

CREATE OR REPLACE FUNCTION public.matches_enforce_lifecycle_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_allowed boolean := false;
BEGIN
  -- Promote non-terminal match automatically if winner_address/finished_at is stamped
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
    WHEN 'reserved' THEN NEW.lifecycle_status IN ('joining', 'active', 'aborted', 'expired')
    WHEN 'joining'  THEN NEW.lifecycle_status IN ('active', 'aborted', 'expired')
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

DROP TRIGGER IF EXISTS trg_matches_enforce_lifecycle ON public.matches;
CREATE TRIGGER trg_matches_enforce_lifecycle
  BEFORE UPDATE ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.matches_enforce_lifecycle_transition();

CREATE OR REPLACE FUNCTION public.sync_seats_on_match_terminal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.lifecycle_status IN ('finished', 'aborted', 'expired')
     AND OLD.lifecycle_status IS DISTINCT FROM NEW.lifecycle_status THEN
    UPDATE public.match_seats
       SET seat_status = CASE WHEN NEW.lifecycle_status = 'finished' THEN 'completed' ELSE 'expired' END,
           left_at = COALESCE(left_at, now())
     WHERE match_id = NEW.id
       AND seat_status IN ('invited', 'reserved', 'joining', 'joined', 'active');

    UPDATE public.matchmaking_queue
       SET status = CASE WHEN NEW.lifecycle_status = 'finished' THEN 'joined' ELSE 'expired' END,
           updated_at = now()
     WHERE match_id = NEW.id
       AND status IN ('reserved', 'matched', 'joining');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_matches_sync_terminal_seats ON public.matches;
CREATE TRIGGER trg_matches_sync_terminal_seats
  AFTER UPDATE ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_seats_on_match_terminal();

CREATE OR REPLACE FUNCTION public.sync_match_lifecycle_from_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_winner text;
  v_abort text;
  v_status text;
BEGIN
  IF NEW.match_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NEW;
  END IF;

  v_winner := NULLIF(trim(COALESCE(NEW.state->>'winner', '')), '');
  v_abort  := NULLIF(trim(COALESCE(NEW.state->>'abortReason', '')), '');
  v_status := NULLIF(trim(COALESCE(NEW.state->>'status', '')), '');

  -- Never touch matches.finished_at here so /api/match/record still runs XP/settlement.
  IF v_winner = 'aborted' OR v_abort IS NOT NULL THEN
    UPDATE public.matches
       SET lifecycle_status = 'aborted',
           aborted_at = COALESCE(aborted_at, now()),
           abort_reason = COALESCE(abort_reason, v_abort, 'aborted')
     WHERE id = NEW.match_id::uuid
       AND lifecycle_status NOT IN ('finished', 'aborted', 'expired');
  ELSIF v_winner IS NOT NULL OR v_status = 'finished' THEN
    UPDATE public.matches
       SET lifecycle_status = 'finished'
     WHERE id = NEW.match_id::uuid
       AND lifecycle_status NOT IN ('finished', 'aborted', 'expired');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_match_states_sync_lifecycle ON public.match_states;
CREATE TRIGGER trg_match_states_sync_lifecycle
  AFTER INSERT OR UPDATE ON public.match_states
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_match_lifecycle_from_state();

CREATE OR REPLACE FUNCTION public.matchmaking_queue_enforce_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_allowed boolean := false;
BEGIN
  IF NEW.status = OLD.status THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  v_allowed := CASE OLD.status
    WHEN 'searching' THEN NEW.status IN ('reserved', 'matched', 'cancelled', 'expired', 'failed')
    WHEN 'reserved'  THEN NEW.status IN ('matched', 'joining', 'cancelled', 'expired', 'failed')
    WHEN 'matched'   THEN NEW.status IN ('joining', 'joined', 'cancelled', 'expired', 'failed')
    WHEN 'joining'   THEN NEW.status IN ('joined', 'expired', 'failed')
    ELSE false
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN_TICKET_TRANSITION: % -> %',
      OLD.status, NEW.status
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.version = OLD.version THEN
    NEW.version := OLD.version + 1;
  END IF;
  NEW.updated_at := now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_matchmaking_queue_enforce_transition ON public.matchmaking_queue;
CREATE TRIGGER trg_matchmaking_queue_enforce_transition
  BEFORE UPDATE ON public.matchmaking_queue
  FOR EACH ROW
  EXECUTE FUNCTION public.matchmaking_queue_enforce_transition();

REVOKE ALL ON FUNCTION public.matches_enforce_lifecycle_transition() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_seats_on_match_terminal() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_match_lifecycle_from_state() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matchmaking_queue_enforce_transition() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
