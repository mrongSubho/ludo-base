-- ============================================================================
-- Migration: 202612040001_outbox_queue_and_r2_replays.sql
-- Description: Support Cloudflare Queues consumer claiming/completion on
--              public.match_outbox, add 'replay_archive' operation_type, and
--              add replay_r2_key column on public.matches for R2 archival.
-- ============================================================================

BEGIN;

-- 1. Add replay_r2_key on public.matches for Cloudflare R2 replay archives
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS replay_r2_key text;

CREATE INDEX IF NOT EXISTS matches_replay_r2_key_idx
  ON public.matches (id)
  WHERE replay_r2_key IS NOT NULL;

-- 2. Extend match_outbox operation_type check to allow 'replay_archive'
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.match_outbox'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%operation_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.match_outbox DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.match_outbox
  ADD CONSTRAINT match_outbox_operation_type_check CHECK (
    operation_type IN (
      'vault_reserve',
      'vault_release',
      'vault_commit',
      'vault_refund',
      'vault_settle',
      'room_seed',
      'room_abort',
      'match_found_hint',
      'lobby_sync_hint',
      'replay_archive'
    )
  );

-- 3. Atomically claim a single outbox item by dedup_key (idempotent for Queues)
CREATE OR REPLACE FUNCTION public.claim_outbox_item(
  p_dedup_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.match_outbox%rowtype;
BEGIN
  SELECT *
    INTO v_row
    FROM public.match_outbox
   WHERE dedup_key = p_dedup_key
     AND status IN ('pending', 'failed')
     AND attempts < max_attempts
   FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'dedup_key', p_dedup_key);
  END IF;

  UPDATE public.match_outbox
     SET status = 'processing',
         locked_at = now(),
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'claimed', true,
    'id', v_row.id,
    'match_id', v_row.match_id,
    'operation_type', v_row.operation_type,
    'dedup_key', v_row.dedup_key,
    'payload', v_row.payload,
    'attempts', v_row.attempts,
    'max_attempts', v_row.max_attempts
  );
END;
$$;

-- 4. Mark an outbox item completed, failed, or dead_letter
CREATE OR REPLACE FUNCTION public.complete_outbox_item(
  p_dedup_key text,
  p_status text,
  p_error text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.match_outbox%rowtype;
BEGIN
  IF p_status NOT IN ('completed', 'failed', 'dead_letter') THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_STATUS: %', p_status USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.match_outbox
     SET status = CASE
           WHEN p_status = 'failed' AND attempts + 1 >= max_attempts THEN 'dead_letter'
           ELSE p_status
         END,
         attempts = CASE WHEN p_status = 'completed' THEN attempts ELSE attempts + 1 END,
         last_error = CASE WHEN p_status = 'completed' THEN NULL ELSE LEFT(COALESCE(p_error, last_error), 500) END,
         completed_at = CASE WHEN p_status = 'completed' THEN now() ELSE completed_at END,
         locked_at = NULL,
         available_at = CASE
           WHEN p_status = 'failed' THEN now() + make_interval(secs => LEAST(300, 10 * POWER(2, LEAST(attempts, 5))::int))
           ELSE available_at
         END,
         updated_at = now()
   WHERE dedup_key = p_dedup_key
   RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', v_row.status,
    'attempts', v_row.attempts
  );
END;
$$;

-- 5. Bounded sweep of due pending/failed outbox rows for cron safety-net enqueue
CREATE OR REPLACE FUNCTION public.list_due_outbox_items(
  p_limit integer DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_items jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', id,
        'match_id', match_id,
        'operation_type', operation_type,
        'dedup_key', dedup_key,
        'payload', payload
      ) AS row_obj
        FROM public.match_outbox
       WHERE status IN ('pending', 'failed')
         AND attempts < max_attempts
         AND available_at <= now() - interval '15 seconds'
       ORDER BY available_at ASC
       LIMIT v_limit
    ) sub;

  RETURN v_items;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_outbox_item(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_outbox_item(text) TO service_role;

REVOKE ALL ON FUNCTION public.complete_outbox_item(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_outbox_item(text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.list_due_outbox_items(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_due_outbox_items(integer) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
