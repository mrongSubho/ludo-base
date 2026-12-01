/**
 * Pure operational helpers shared by Cloudflare Worker entrypoint (`src/worker.ts`)
 * and unit tests (`scripts/s6-ops-reconciler.test.ts`). Keeping these helpers free
 * of the build-time OpenNext bundle import allows fast node:test execution.
 */

export const RECONCILER_CRON = '*/2 * * * *';
export const HOURLY_CLEANUP_CRON = '0 * * * *';
export const RECONCILE_BATCH_LIMIT = 50;

export interface RpcInvokeResult {
  ok: boolean;
  status: number;
  text: string;
}

export type RpcInvoker = (
  supabaseUrl: string,
  serviceKey: string,
  fnName: string,
  params?: Record<string, unknown>,
) => Promise<RpcInvokeResult>;

export function shouldEdgeRateLimitMutation(method: string, pathname: string): boolean {
  const upper = method.toUpperCase();
  const isMutation =
    upper === 'POST' || upper === 'PUT' || upper === 'PATCH' || upper === 'DELETE';
  if (!isMutation) return false;
  return (
    pathname.startsWith('/api/auth/') ||
    pathname.startsWith('/api/match/start') ||
    pathname.startsWith('/api/chips/') ||
    pathname.startsWith('/api/matchmaking/') ||
    pathname.startsWith('/api/lobby/') ||
    pathname.startsWith('/api/messages') ||
    pathname.startsWith('/api/social/moderation')
  );
}

export async function invokeSupabaseRpc(
  supabaseUrl: string,
  serviceKey: string,
  fnName: string,
  params: Record<string, unknown> = {},
): Promise<RpcInvokeResult> {
  const url = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/${fnName}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'apikey': serviceKey,
      'Authorization': `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation',
    },
    body: JSON.stringify(params),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

function summarizeReconcilePayload(rawText: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      expired_forming: parsed.expired_forming ?? 0,
      expired_joining: parsed.expired_joining ?? 0,
      expired_tickets: parsed.expired_tickets ?? 0,
      expired_invites: parsed.expired_invites ?? 0,
      released_stakes: parsed.released_stakes ?? 0,
      refunded_matches: parsed.refunded_matches ?? 0,
      dead_lettered_outbox: parsed.dead_lettered_outbox ?? 0,
      purged_idempotency: parsed.purged_idempotency ?? 0,
    };
  } catch {
    return null;
  }
}

export async function handleScheduledTrigger(
  event: { cron?: string; scheduledTime?: number },
  env: Record<string, string | undefined>,
  rpcCaller: RpcInvoker = invokeSupabaseRpc,
): Promise<{ mode: 'reconcile_only' | 'hourly_plus_reconcile' | 'skipped'; reconcileOk?: boolean }> {
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    console.warn('[cron] Supabase URL or service key missing; skipping scheduled trigger');
    return { mode: 'skipped' };
  }

  const cronExpr = event.cron || HOURLY_CLEANUP_CRON;
  console.log(
    JSON.stringify({
      scope: 'cron_start',
      cron: cronExpr,
      scheduledTime: event.scheduledTime ?? Date.now(),
    }),
  );

  // Bounded 2-minute lifecycle reconciler always executes on both `*/2 * * * *`
  // and `0 * * * *` (so manual dashboard cron triggers reconcile immediately too).
  const reconcileRes = await rpcCaller(
    supabaseUrl,
    serviceKey,
    'reconcile_match_lifecycle',
    { p_batch_limit: RECONCILE_BATCH_LIMIT },
  );
  if (!reconcileRes.ok) {
    console.error(
      JSON.stringify({
        scope: 'cron_reconcile_error',
        cron: cronExpr,
        status: reconcileRes.status,
        detail: reconcileRes.text.slice(0, 300),
      }),
    );
  } else {
    const summary = summarizeReconcilePayload(reconcileRes.text);
    console.log(
      JSON.stringify({
        scope: 'cron_reconcile_ok',
        cron: cronExpr,
        summary,
      }),
    );
  }

  if (cronExpr === RECONCILER_CRON) {
    return { mode: 'reconcile_only', reconcileOk: reconcileRes.ok };
  }

  // Hourly retention sweeps
  const queueRes = await rpcCaller(supabaseUrl, serviceKey, 'cleanup_matchmaking_queue');
  if (!queueRes.ok) {
    console.error('[cron] cleanup_matchmaking_queue failed', queueRes.status, queueRes.text.slice(0, 300));
  } else {
    console.log('[cron] cleanup_matchmaking_queue ok');
  }

  const staleRes = await rpcCaller(supabaseUrl, serviceKey, 'cleanup_stale_data');
  if (!staleRes.ok) {
    console.error('[cron] cleanup_stale_data failed', staleRes.status, staleRes.text.slice(0, 300));
  } else {
    console.log('[cron] cleanup_stale_data ok');
  }

  const authRes = await rpcCaller(supabaseUrl, serviceKey, 'cleanup_auth_challenges', { p_keep_hours: 24 });
  if (!authRes.ok) {
    console.error('[cron] cleanup_auth_challenges failed', authRes.status, authRes.text.slice(0, 300));
  } else {
    console.log('[cron] cleanup_auth_challenges ok');
  }

  const sessRes = await rpcCaller(supabaseUrl, serviceKey, 'cleanup_sessions', { p_keep_days: 30 });
  if (!sessRes.ok) {
    console.error('[cron] cleanup_sessions failed', sessRes.status, sessRes.text.slice(0, 300));
  } else {
    console.log('[cron] cleanup_sessions ok');
  }

  const roomEventsRes = await rpcCaller(supabaseUrl, serviceKey, 'cleanup_match_room_events', { p_keep_days: 30 });
  if (!roomEventsRes.ok) {
    console.error('[cron] cleanup_match_room_events failed', roomEventsRes.status, roomEventsRes.text.slice(0, 300));
  } else {
    console.log('[cron] cleanup_match_room_events ok');
  }

  return { mode: 'hourly_plus_reconcile', reconcileOk: reconcileRes.ok };
}
