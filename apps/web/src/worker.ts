// src/worker.ts (P0 + P1)
// Custom worker entrypoint wrapping the OpenNext handler and exporting
// Durable Object classes, with fast-path WebSocket upgrade on /api/room/,
// sharded mutation rate-limiting (P13/G1, F6), and Cron cleanup scheduler (P14/G2).
// See: docs/planning/SERVER_AUTHORITY_MIGRATION_PLAN.md §4.4, §5-P0, §5-P1

// @ts-expect-error: will be resolved by wrangler build against .open-next
import openNextHandler from "../.open-next/worker.js";
import { registerCloudflareBindingsProvider, type OutboxQueueMessage } from "@3077/server/outboxEnqueue";
import type { CloudflareBindingsSnapshot } from "@3077/server/cloudflareBindingsProvider";
import { handleOutboxBatch, type OutboxConsumerEnv, type QueueBatchLike } from "./outboxQueue";
import { edgeRateLimitRuleFor, handleScheduledTrigger } from "./reconciler";

export { MatchRoom } from "./room/MatchRoom";
export { RateLimitDO } from "./rateLimit/RateLimitDO";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** T3-C10: Normalize IPv4 (/24) and IPv6 (/64) prefixes so IPv6 callers cannot rotate low bits. */
function normalizeClientIpKey(ip: string): { shardPrefix: string; rateKeyIp: string } {
  const trimmed = ip.trim().toLowerCase();
  if (trimmed.includes(':')) {
    const hextets = trimmed.split(':').filter((h) => h.length > 0).slice(0, 4).join(':');
    const prefix64 = hextets || trimmed.slice(0, 16);
    return { shardPrefix: prefix64, rateKeyIp: prefix64 };
  }
  const octets = trimmed.split('.');
  const prefix24 = octets.length === 4 ? octets.slice(0, 3).join('.') : trimmed.slice(0, 12);
  return { shardPrefix: prefix24, rateKeyIp: trimmed };
}

export default {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Fast-path WebSocket upgrades directly to the DO, bypassing Next.js server functions
    if (url.pathname.startsWith("/api/room/")) {
      const parts = url.pathname.split("/").filter(Boolean);
      // Expected pattern: /api/room/:matchId/ws or /api/room/:matchId/info
      const matchId = parts[2];
      if (!matchId || !UUID_RE.test(matchId)) {
        return new Response("Invalid or missing matchId in /api/room/:matchId/*", { status: 400 });
      }

      if (!env.MATCH_ROOM) {
        return new Response("MATCH_ROOM binding not configured", { status: 500 });
      }

      // Edge IP rate limit on /api/room/* to block unbounded DO instantiation DoS
      if (env.RATE_LIMITER) {
        try {
          const cf = (request as unknown as { cf?: { colo?: string } }).cf;
          const colo = cf?.colo || 'def';
          const clientIp =
            request.headers.get('cf-connecting-ip') ||
            request.headers.get('x-real-ip') ||
            '127.0.0.1';
          const { shardPrefix, rateKeyIp } = normalizeClientIpKey(clientIp);
          const limiterId = env.RATE_LIMITER.idFromName(`${colo}_room_${shardPrefix}`);
          const limiter = env.RATE_LIMITER.get(limiterId);
          const checkResult = await limiter.check(`${rateKeyIp}:/api/room`, 60, 60_000);
          if (!checkResult.allowed) {
            return new Response(
              JSON.stringify({ error: 'Too Many Requests', code: 'RATE_LIMITED' }),
              {
                status: 429,
                headers: {
                  'Content-Type': 'application/json',
                  'Retry-After': String(Math.max(1, Math.ceil((checkResult.resetAt - Date.now()) / 1000))),
                },
              },
            );
          }
        } catch (err) {
          console.warn('[worker] Room RateLimitDO check failed:', err);
        }
      }

      const id = env.MATCH_ROOM.idFromName(matchId);
      return env.MATCH_ROOM.get(id).fetch(request);
    }

    // Distributed Rate Limiting (Wave 7.1):
    // Enforces `strict_do` tier routes using exact per-route budgets from
    // `lib/rateLimitRoutes.ts` (security-critical auth & onchain/escrow mutations).
    // Fails open to Next.js middleware in-process limiter on DO error (M4).
    const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';
    const strictRule = env.RATE_LIMITER
      ? edgeRateLimitRuleFor(request.method, normalizedPath)
      : null;
    if (env.RATE_LIMITER && strictRule) {
      try {
        const cf = (request as unknown as { cf?: { colo?: string } }).cf;
        const colo = cf?.colo || 'def';
        const clientIp =
          request.headers.get('cf-connecting-ip') ||
          request.headers.get('x-real-ip') ||
          '127.0.0.1';
        const { shardPrefix, rateKeyIp } = normalizeClientIpKey(clientIp);
        const routeClass = normalizedPath.split('/')[2] || 'mut';
        const shardKey = `${colo}_${routeClass}_${shardPrefix}`;

        const limiterId = env.RATE_LIMITER.idFromName(shardKey);
        const limiter = env.RATE_LIMITER.get(limiterId);
        const limitKey = `${rateKeyIp}:${normalizedPath}`;
        const checkResult = await limiter.check(limitKey, strictRule.limit, strictRule.windowMs);

        if (!checkResult.allowed) {
          return new Response(
            JSON.stringify({ error: 'Too Many Requests', code: 'RATE_LIMITED' }),
            {
              status: 429,
              headers: {
                'Content-Type': 'application/json',
                'X-RateLimit-Limit': String(strictRule.limit),
                'X-RateLimit-Remaining': '0',
                'X-RateLimit-Layer': 'strict_do',
                'Retry-After': String(Math.max(1, Math.ceil((checkResult.resetAt - Date.now()) / 1000))),
              },
            },
          );
        }
      } catch (err) {
        console.warn('[worker] RateLimitDO check failed; falling back to Next middleware rate limiter:', err);
      }
    }

    registerCloudflareBindingsProvider(() => env as unknown as CloudflareBindingsSnapshot);
    return openNextHandler.fetch(request, env, ctx);
  },

  async scheduled(event: ScheduledEvent, env: CloudflareEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      handleScheduledTrigger(
        event,
        env as unknown as Record<string, string | undefined>,
      ).then(() => undefined),
    );
  },

  async queue(
    batch: QueueBatchLike<OutboxQueueMessage>,
    env: CloudflareEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(
      handleOutboxBatch(batch, env as unknown as OutboxConsumerEnv).then((summary) => {
        console.log(JSON.stringify({ scope: 'outbox_queue_batch', queue: batch.queue, ...summary }));
      }),
    );
  },
};
