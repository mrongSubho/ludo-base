/**
 * Pure operational helpers shared by Cloudflare Worker entrypoint (`src/worker.ts`)
 * and unit tests (`scripts/s6-ops-reconciler.test.ts`). Keeping these helpers free
 * of the build-time OpenNext bundle import allows fast node:test execution.
 */

import { ruleAppliesTo, ruleFor, type LimitRule } from '@3077/protocol/rateLimitRoutes';
import { getCircuitBreaker } from '@3077/web3/circuitBreaker';
import { emitOpsAlert } from './opsAlert';
import { runHourlySolvencyCheck } from './solvencyCheck';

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

/**
 * Wave 7.1: Resolve the `strict_do` rate-limit rule for an incoming Worker
 * request directly from `lib/rateLimitRoutes.ts`, ensuring zero overlap with
 * Cloudflare native `RL_MUT*` bindings in `middleware.ts`.
 */
export function edgeRateLimitRuleFor(method: string, pathname: string): LimitRule | null {
  if (!pathname.startsWith('/api/')) return null;
  const apiPath = pathname.slice('/api'.length);
  const rule = ruleFor(apiPath);
  if (!rule || rule.tier !== 'strict_do') return null;
  if (!ruleAppliesTo(rule, method)) return null;
  return rule;
}

export function shouldEdgeRateLimitMutation(method: string, pathname: string): boolean {
  return edgeRateLimitRuleFor(method, pathname) !== null;
}

export async function invokeSupabaseRpc(
  supabaseUrl: string,
  serviceKey: string,
  fnName: string,
  params: Record<string, unknown> = {},
): Promise<RpcInvokeResult> {
  const breaker = getCircuitBreaker('supabase:reconciler', {
    failureThreshold: 5,
    cooldownMs: 20_000,
  });
  const gate = breaker.acquire();
  if (!gate.allowed) {
    return {
      ok: false,
      status: 503,
      text: `Circuit open: ${breaker.name} (retry in ${Math.ceil(gate.retryAfterMs / 1000)}s)`,
    };
  }

  const url = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/${fnName}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        'Prefer': 'return=representation',
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (res.status >= 500 || res.status === 429) {
      breaker.recordFailure(new Error(`Supabase RPC ${fnName} HTTP ${res.status}`));
    } else {
      breaker.recordSuccess();
    }
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    breaker.recordFailure(err);
    return { ok: false, status: 503, text: (err as Error)?.message || String(err) };
  }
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
    await emitOpsAlert(env, {
      severity: 'critical',
      scope: 'cron_reconcile_error',
      detailKey: `status_${reconcileRes.status}`,
      title: 'Match lifecycle reconciler RPC failed',
      message: `reconcile_match_lifecycle returned HTTP ${reconcileRes.status}`,
      metadata: { cron: cronExpr, detail: reconcileRes.text.slice(0, 200) },
    });
  } else {
    const summary = summarizeReconcilePayload(reconcileRes.text);
    console.log(
      JSON.stringify({
        scope: 'cron_reconcile_ok',
        cron: cronExpr,
        summary,
      }),
    );
    if (summary && Number(summary.dead_lettered_outbox ?? 0) > 0) {
      await emitOpsAlert(env, {
        severity: 'warning',
        scope: 'cron_dead_letter_outbox',
        detailKey: 'dead_lettered_outbox',
        title: 'Dead-lettered outbox items detected',
        message: `${summary.dead_lettered_outbox} outbox item(s) reached max retries`,
        metadata: summary,
      });
    }
  }

  if (cronExpr === RECONCILER_CRON) {
    return { mode: 'reconcile_only', reconcileOk: reconcileRes.ok };
  }

  // Hourly retention sweeps
  const hourlySweeps: Array<{ name: string; params?: Record<string, unknown> }> = [
    { name: 'cleanup_matchmaking_queue' },
    { name: 'cleanup_stale_data' },
    { name: 'cleanup_auth_challenges', params: { p_keep_hours: 24 } },
    { name: 'cleanup_sessions', params: { p_keep_days: 30 } },
    { name: 'cleanup_match_room_events', params: { p_keep_days: 30 } },
  ];

  for (const sweep of hourlySweeps) {
    const res = await rpcCaller(supabaseUrl, serviceKey, sweep.name, sweep.params);
    if (!res.ok) {
      console.error(`[cron] ${sweep.name} failed`, res.status, res.text.slice(0, 300));
      await emitOpsAlert(env, {
        severity: 'warning',
        scope: 'cron_retention_error',
        detailKey: sweep.name,
        title: `Hourly cleanup RPC ${sweep.name} failed`,
        message: `${sweep.name} returned HTTP ${res.status}`,
        metadata: { detail: res.text.slice(0, 200) },
      });
    } else {
      console.log(`[cron] ${sweep.name} ok`);
    }
  }

  // Wave 10.1: Hourly onchain-vs-Postgres solvency & reserve drift check
  await runHourlySolvencyCheck(env, rpcCaller).catch((err) => {
    console.error('[cron] runHourlySolvencyCheck threw:', err);
  });

  return { mode: 'hourly_plus_reconcile', reconcileOk: reconcileRes.ok };
}
