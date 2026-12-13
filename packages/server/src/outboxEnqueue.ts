/**
 * Fast-path producer helper for Cloudflare Queues (`OUTBOX_QUEUE`).
 *
 * Always writes AFTER (or alongside) a durable Postgres `match_outbox` insert.
 * Fails open silently when running outside Cloudflare Workers (local `next dev`
 * or Node tests), because the 2-minute cron reconciler sweeps any unqueued
 * pending rows automatically.
 */

export type OutboxOperationType =
    | 'vault_reserve'
    | 'vault_release'
    | 'vault_commit'
    | 'vault_refund'
    | 'vault_settle'
    | 'room_seed'
    | 'room_abort'
    | 'match_found_hint'
    | 'lobby_sync_hint'
    | 'replay_archive';

export interface OutboxQueueMessage {
    dedupKey: string;
    operationType: OutboxOperationType;
    matchId?: string | null;
    payload: Record<string, unknown>;
    enqueuedAt?: number;
}

export interface QueueProducerLike<T = OutboxQueueMessage> {
    send(body: T, options?: { delaySeconds?: number }): Promise<void>;
    sendBatch?(messages: Array<{ body: T; delaySeconds?: number }>): Promise<void>;
}

import {
    registerCloudflareBindingsProvider,
    resolveCloudflareBindings,
} from './cloudflareBindingsProvider';

export { registerCloudflareBindingsProvider };

async function resolveOutboxQueue(): Promise<QueueProducerLike | null> {
    const bindings = await resolveCloudflareBindings();
    return (bindings?.OUTBOX_QUEUE as QueueProducerLike | null | undefined) ?? null;
}

export async function enqueueOutboxMessage(
    msg: OutboxQueueMessage,
    queueOverride?: QueueProducerLike | null,
): Promise<{ queued: boolean; reason?: string }> {
    try {
        const queue = queueOverride !== undefined ? queueOverride : await resolveOutboxQueue();
        if (!queue) {
            return { queued: false, reason: 'queue_binding_unavailable' };
        }
        await queue.send({
            ...msg,
            enqueuedAt: msg.enqueuedAt ?? Date.now(),
        });
        return { queued: true };
    } catch (err) {
        console.warn('[outboxEnqueue] Failed to push to OUTBOX_QUEUE (cron safety net will retry):', (err as Error)?.message);
        return { queued: false, reason: (err as Error)?.message || 'enqueue_error' };
    }
}
