/**
 * Write-Ahead Log (WAL) policy & types for MatchRoom Durable Object (Wave 8.2).
 *
 * Separates non-blocking interactive turn ticks (persisted synchronously to DO
 * SQLite and flushed to Postgres in coalesced batches) from synchronous
 * lifecycle barriers (`server_seeded`, terminal win, `match_aborted`, or
 * backpressure saturation).
 */

export interface WalEntry {
  seq: number;
  event_type: string;
  payload: Record<string, unknown>;
}

/** Coalesced background checkpoint flush delay after a hot-path turn tick. */
export const WAL_FLUSH_DEBOUNCE_MS = 1_500;

/** Flush immediately (via waitUntil) once this many unpersisted entries accumulate. */
export const WAL_FLUSH_BATCH_SIZE = 6;

/** Backpressure cap: switch to synchronous flush if Postgres lags this far behind. */
export const WAL_MAX_BACKPRESSURE = 100;

/** Exponential retry backoff schedule when Postgres checkpoint flush fails transiently. */
export const WAL_RETRY_BACKOFFS_MS = [2_000, 5_000, 15_000, 30_000] as const;

export function nextWalRetryDelayMs(failureCount: number): number {
  const idx = Math.min(Math.max(0, failureCount - 1), WAL_RETRY_BACKOFFS_MS.length - 1);
  return WAL_RETRY_BACKOFFS_MS[idx];
}

export function isSyncBarrierEvent(
  eventType: string,
  isFinished: boolean,
  walQueueLength: number,
): boolean {
  if (isFinished) return true;
  if (eventType === 'server_seeded' || eventType === 'match_aborted') return true;
  if (walQueueLength >= WAL_MAX_BACKPRESSURE) return true;
  return false;
}
