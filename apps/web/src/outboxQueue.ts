/**
 * Pure Cloudflare Queues consumer for `public.match_outbox`.
 *
 * Kept free of `.open-next/worker.js` and `cloudflare:workers` runtime imports
 * so `tsx --test` can unit-test every dispatch path directly in Node.
 */

import type { OutboxQueueMessage } from '@3077/server/outboxEnqueue';
import {
  broadcastArenaDirectoryDelta,
  broadcastMatchFoundSignals,
  type ArenaDirectoryDelta,
} from '@3077/server/realtime/serverBroadcast';
import { buildReplayArchiveKey, gzipJsonBytes, type R2BucketLike } from '@3077/protocol/r2Media';
import { emitOpsAlert } from './opsAlert';
import { invokeSupabaseRpc, type RpcInvoker } from './reconciler';

export interface QueueMessageLike<T = OutboxQueueMessage> {
  readonly id: string;
  readonly attempts: number;
  readonly body: T;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatchLike<T = OutboxQueueMessage> {
  readonly queue: string;
  readonly messages: readonly QueueMessageLike<T>[];
}

export interface OutboxConsumerEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SENTRY_DSN?: string;
  NEXT_PUBLIC_SENTRY_DSN?: string;
  OPS_ALERT_WEBHOOK_URL?: string;
  LUDO_ASSETS?: R2BucketLike;
}

export interface OutboxConsumerDeps {
  rpcCaller?: RpcInvoker;
  broadcastMatchFound?: typeof broadcastMatchFoundSignals;
  broadcastDirectory?: typeof broadcastArenaDirectoryDelta;
  updateMatchReplayKey?: (
    supabaseUrl: string,
    serviceKey: string,
    matchId: string,
    replayKey: string,
  ) => Promise<boolean>;
}

const MAX_QUEUE_RETRIES = 5;

export function retryDelayForAttempt(attempts: number): number {
  const safe = Math.max(1, attempts);
  return Math.min(300, 10 * 2 ** Math.min(safe - 1, 5));
}

async function defaultUpdateMatchReplayKey(
  supabaseUrl: string,
  serviceKey: string,
  matchId: string,
  replayKey: string,
): Promise<boolean> {
  const res = await fetch(
    `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/matches?id=eq.${encodeURIComponent(matchId)}`,
    {
      method: 'PATCH',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ replay_r2_key: replayKey }),
      signal: AbortSignal.timeout(8_000),
    },
  );
  return res.ok;
}

export async function handleOutboxBatch(
  batch: QueueBatchLike<OutboxQueueMessage>,
  env: OutboxConsumerEnv,
  deps: OutboxConsumerDeps = {},
): Promise<{ acked: number; retried: number; skipped: number }> {
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const rpcCaller = deps.rpcCaller ?? invokeSupabaseRpc;
  const sendMatchFound = deps.broadcastMatchFound ?? broadcastMatchFoundSignals;
  const sendDirectory = deps.broadcastDirectory ?? broadcastArenaDirectoryDelta;
  const saveReplayKey = deps.updateMatchReplayKey ?? defaultUpdateMatchReplayKey;

  let acked = 0;
  let retried = 0;
  let skipped = 0;

  if (!supabaseUrl || !serviceKey) {
    for (const msg of batch.messages) {
      msg.retry({ delaySeconds: retryDelayForAttempt(msg.attempts) });
      retried += 1;
    }
    return { acked, retried, skipped };
  }

  for (const msg of batch.messages) {
    const body = msg.body;
    if (!body || !body.dedupKey || !body.operationType) {
      msg.ack();
      skipped += 1;
      continue;
    }

    try {
      // 1. Idempotent atomic claim in Postgres
      const claimRes = await rpcCaller(supabaseUrl, serviceKey, 'claim_outbox_item', {
        p_dedup_key: body.dedupKey,
      });
      if (!claimRes.ok) {
        throw new Error(`claim_outbox_item HTTP ${claimRes.status}: ${claimRes.text.slice(0, 160)}`);
      }
      const claimData = JSON.parse(claimRes.text || '{}') as {
        claimed?: boolean;
        payload?: Record<string, unknown>;
        match_id?: string | null;
      };
      if (!claimData.claimed) {
        // Already completed or locked by another worker — ack idempotently
        msg.ack();
        skipped += 1;
        continue;
      }

      const payload = claimData.payload ?? body.payload ?? {};
      const matchId = (claimData.match_id ?? body.matchId ?? payload.match_id) as string | undefined;

      // 2. Dispatch operation
      switch (body.operationType) {
        case 'match_found_hint': {
          const participants = Array.isArray(payload.participants)
            ? payload.participants.map((p) => String(p || '').toLowerCase()).filter(Boolean)
            : [];
          if (participants.length > 0 && matchId) {
            const ok = await sendMatchFound(
              participants,
              {
                matchId,
                roomCode: typeof payload.room_code === 'string' ? payload.room_code : undefined,
              },
              { supabaseUrl, serviceKey },
            );
            if (!ok) throw new Error('broadcastMatchFoundSignals failed');
          }
          break;
        }
        case 'lobby_sync_hint': {
          const ok = await sendDirectory(payload as unknown as ArenaDirectoryDelta, {
            supabaseUrl,
            serviceKey,
          });
          if (!ok) throw new Error('broadcastArenaDirectoryDelta failed');
          break;
        }
        case 'vault_refund': {
          if (matchId) {
            const r = await rpcCaller(supabaseUrl, serviceKey, 'arena_vault_refund_match', {
              p_match_id: matchId,
            });
            if (!r.ok) throw new Error(`arena_vault_refund_match HTTP ${r.status}`);
          }
          break;
        }
        case 'vault_release': {
          const wallet = typeof payload.wallet === 'string' ? payload.wallet : '';
          const matchKey = typeof payload.match_key === 'string' ? payload.match_key : '';
          if (wallet && matchKey) {
            const r = await rpcCaller(supabaseUrl, serviceKey, 'arena_vault_release', {
              p_wallet: wallet,
              p_match_key: matchKey,
            });
            if (!r.ok) throw new Error(`arena_vault_release HTTP ${r.status}`);
          }
          break;
        }
        case 'replay_archive': {
          if (!matchId) throw new Error('replay_archive missing matchId');
          if (!env.LUDO_ASSETS) throw new Error('LUDO_ASSETS R2 bucket binding unavailable');
          const key = buildReplayArchiveKey(matchId);
          const compressed = await gzipJsonBytes({
            matchId,
            archivedAt: new Date().toISOString(),
            ...payload,
          });
          await env.LUDO_ASSETS.put(key, compressed, {
            httpMetadata: {
              contentType: 'application/json',
              contentEncoding: 'gzip',
              cacheControl: 'public, max-age=31536000, immutable',
            },
          });
          const updated = await saveReplayKey(supabaseUrl, serviceKey, matchId, key);
          if (!updated) throw new Error(`Failed to persist replay_r2_key for ${matchId}`);
          break;
        }
        default: {
          // Audit-only or already-settled operation types (e.g. vault_commit/reserve)
          break;
        }
      }

      // 3. Mark completed in Postgres and ack
      await rpcCaller(supabaseUrl, serviceKey, 'complete_outbox_item', {
        p_dedup_key: body.dedupKey,
        p_status: 'completed',
      });
      msg.ack();
      acked += 1;
    } catch (err) {
      const errMsg = (err as Error)?.message || String(err);
      const isFinalAttempt = msg.attempts >= MAX_QUEUE_RETRIES;
      await rpcCaller(supabaseUrl, serviceKey, 'complete_outbox_item', {
        p_dedup_key: body.dedupKey,
        p_status: isFinalAttempt ? 'dead_letter' : 'failed',
        p_error: errMsg,
      }).catch(() => undefined);

      if (isFinalAttempt) {
        await emitOpsAlert(env as Record<string, string | undefined>, {
          severity: 'critical',
          scope: 'outbox_queue_dlq',
          detailKey: body.operationType,
          title: `Outbox message moved to DLQ (${body.operationType})`,
          message: `${body.dedupKey} failed after ${msg.attempts} attempts: ${errMsg}`,
          metadata: { dedupKey: body.dedupKey, matchId: body.matchId ?? null, attempts: msg.attempts },
        });
        msg.ack();
        acked += 1;
      } else {
        msg.retry({ delaySeconds: retryDelayForAttempt(msg.attempts) });
        retried += 1;
      }
    }
  }

  return { acked, retried, skipped };
}
