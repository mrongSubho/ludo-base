-- Wave 1 Auth & PostgREST Hardening (C1, C2, H6, M6)
-- 1. Bind domain and chain_id on auth_challenges for strict Session v2 verification.
-- 2. Add atomic siwe_used_nonces table + ensure unique index on app_sessions.nonce.
-- 3. Add parameterized search_active_clans RPC to eliminate PostgREST .or() filter injection.

BEGIN;

ALTER TABLE public.auth_challenges
    ADD COLUMN IF NOT EXISTS domain TEXT,
    ADD COLUMN IF NOT EXISTS chain_id INTEGER;

CREATE TABLE IF NOT EXISTS public.siwe_used_nonces (
    nonce TEXT PRIMARY KEY,
    wallet_address TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS siwe_used_nonces_created_at_idx
    ON public.siwe_used_nonces (created_at);

ALTER TABLE public.siwe_used_nonces ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.siwe_used_nonces FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.siwe_used_nonces TO service_role;

CREATE UNIQUE INDEX IF NOT EXISTS app_sessions_nonce_uidx
    ON public.app_sessions (nonce);

CREATE OR REPLACE FUNCTION public.search_active_clans(
    p_query TEXT DEFAULT NULL,
    p_division TEXT DEFAULT NULL,
    p_limit INTEGER DEFAULT 20,
    p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
    clan JSONB,
    total_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
    v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
    v_escaped TEXT := NULL;
BEGIN
    IF p_query IS NOT NULL AND btrim(p_query) <> '' THEN
        v_escaped := replace(
            replace(
                replace(left(btrim(p_query), 32), '\', '\\'),
                '%', '\%'
            ),
            '_', '\_'
        );
    END IF;

    RETURN QUERY
    SELECT
        to_jsonb(c.*) AS clan,
        COUNT(*) OVER() AS total_count
    FROM public.clans c
    WHERE c.status = 'active'
      AND (p_division IS NULL OR c.division = p_division)
      AND (
          v_escaped IS NULL
          OR c.name ILIKE '%' || v_escaped || '%' ESCAPE '\'
          OR c.tag ILIKE '%' || v_escaped || '%' ESCAPE '\'
      )
    ORDER BY c.cwr DESC, c.level DESC
    LIMIT v_limit
    OFFSET v_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.search_active_clans(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_active_clans(TEXT, TEXT, INTEGER, INTEGER) TO service_role;

COMMIT;
