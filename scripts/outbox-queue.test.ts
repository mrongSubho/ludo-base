import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { handleOutboxBatch, retryDelayForAttempt, type QueueMessageLike } from '../src/outboxQueue';
import type { OutboxQueueMessage } from '../lib/outboxEnqueue';
import { resetOpsAlertCooldownsForTest } from '../src/opsAlert';
import { stripJsonc } from './lib-wrangler-guard.mjs';

const root = join(import.meta.dirname ?? __dirname, '..');

function makeMsg(body: OutboxQueueMessage, attempts = 1): {
    msg: QueueMessageLike<OutboxQueueMessage>;
    state: { acked: boolean; retried: boolean; delaySeconds?: number };
} {
    const state: { acked: boolean; retried: boolean; delaySeconds?: number } = {
        acked: false,
        retried: false,
    };
    const msg: QueueMessageLike<OutboxQueueMessage> = {
        id: `msg-${body.dedupKey}`,
        attempts,
        body,
        ack() {
            state.acked = true;
        },
        retry(opts) {
            state.retried = true;
            state.delaySeconds = opts?.delaySeconds;
        },
    };
    return { msg, state };
}

test('wrangler.jsonc configures OUTBOX_QUEUE, ludo-outbox-dlq, and LUDO_ASSETS R2 bucket', () => {
    const raw = readFileSync(join(root, 'wrangler.jsonc'), 'utf8');
    const cfg = JSON.parse(stripJsonc(raw)) as {
        queues?: {
            producers?: Array<{ binding: string; queue: string }>;
            consumers?: Array<{ queue: string; dead_letter_queue?: string }>;
        };
        r2_buckets?: Array<{ binding: string; bucket_name: string }>;
        vars?: Record<string, string>;
    };

    assert.ok(
        cfg.queues?.producers?.some((p) => p.binding === 'OUTBOX_QUEUE' && p.queue === 'ludo-outbox'),
        'OUTBOX_QUEUE producer binding must be configured',
    );
    assert.ok(
        cfg.queues?.consumers?.some((c) => c.queue === 'ludo-outbox' && c.dead_letter_queue === 'ludo-outbox-dlq'),
        'ludo-outbox consumer with DLQ must be configured',
    );
    assert.ok(
        cfg.r2_buckets?.some((b) => b.binding === 'LUDO_ASSETS' && b.bucket_name === 'ludo-assets'),
        'LUDO_ASSETS R2 bucket must be configured',
    );
    assert.equal(typeof cfg.vars?.NEXT_PUBLIC_ASSETS_BASE_URL, 'string');
});

test('handleOutboxBatch: acks idempotently when claim_outbox_item reports already claimed/completed', async () => {
    const { msg, state } = makeMsg({
        dedupKey: 'match_found_hint:m-1',
        operationType: 'match_found_hint',
        matchId: 'm-1',
        payload: { participants: ['0xaaa', '0xbbb'] },
    });

    const summary = await handleOutboxBatch(
        { queue: 'ludo-outbox', messages: [msg] },
        { NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srv-key' },
        {
            rpcCaller: async () => ({
                ok: true,
                status: 200,
                text: JSON.stringify({ claimed: false }),
            }),
        },
    );

    assert.equal(state.acked, true);
    assert.equal(summary.skipped, 1);
    assert.equal(summary.acked, 0);
});

test('handleOutboxBatch: archives replay_archive payload gzipped to R2 and stamps replay_r2_key', async () => {
    const matchId = '22222222-2222-4222-8222-222222222222';
    const putCalls: Array<{ key: string; bytes: number; encoding?: string }> = [];
    const savedKeys: Array<{ matchId: string; key: string }> = [];
    const completedCalls: Array<{ fn: string; params?: Record<string, unknown> }> = [];

    const { msg, state } = makeMsg({
        dedupKey: `replay_archive:${matchId}`,
        operationType: 'replay_archive',
        matchId,
        payload: { events: [{ seq: 1, event_type: 'roll' }] },
    });

    const summary = await handleOutboxBatch(
        { queue: 'ludo-outbox', messages: [msg] },
        {
            NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
            SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
            LUDO_ASSETS: {
                async put(key, value, opts) {
                    const size = value instanceof Uint8Array ? value.byteLength : 0;
                    putCalls.push({ key, bytes: size, encoding: opts?.httpMetadata?.contentEncoding });
                },
            },
        },
        {
            rpcCaller: async (_u, _k, fn, params) => {
                completedCalls.push({ fn, params });
                if (fn === 'claim_outbox_item') {
                    return {
                        ok: true,
                        status: 200,
                        text: JSON.stringify({
                            claimed: true,
                            match_id: matchId,
                            payload: { events: [{ seq: 1, event_type: 'roll' }] },
                        }),
                    };
                }
                return { ok: true, status: 200, text: JSON.stringify({ ok: true }) };
            },
            updateMatchReplayKey: async (_u, _k, id, key) => {
                savedKeys.push({ matchId: id, key });
                return true;
            },
        },
    );

    assert.equal(state.acked, true);
    assert.equal(summary.acked, 1);
    assert.equal(putCalls.length, 1);
    assert.match(putCalls[0].key, /^replays\/\d{4}-\d{2}\/22222222-2222-4222-8222-222222222222\.json\.gz$/);
    assert.equal(putCalls[0].encoding, 'gzip');
    assert.ok(putCalls[0].bytes > 0);
    assert.equal(savedKeys.length, 1);
    assert.equal(savedKeys[0].key, putCalls[0].key);
    assert.ok(completedCalls.some((c) => c.fn === 'complete_outbox_item' && c.params?.p_status === 'completed'));
});

test('handleOutboxBatch: retries with exponential backoff on transient error and marks dead_letter on final attempt', async () => {
    resetOpsAlertCooldownsForTest();
    const { msg, state } = makeMsg(
        {
            dedupKey: 'vault_refund:m-fail',
            operationType: 'vault_refund',
            matchId: 'm-fail',
            payload: {},
        },
        5,
    );

    let lastStatus = '';
    const summary = await handleOutboxBatch(
        { queue: 'ludo-outbox', messages: [msg] },
        { NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srv-key' },
        {
            rpcCaller: async (_u, _k, fn, params) => {
                if (fn === 'claim_outbox_item') {
                    return { ok: true, status: 200, text: JSON.stringify({ claimed: true, match_id: 'm-fail', payload: {} }) };
                }
                if (fn === 'arena_vault_refund_match') {
                    return { ok: false, status: 503, text: 'db down' };
                }
                if (fn === 'complete_outbox_item') {
                    lastStatus = String(params?.p_status || '');
                    return { ok: true, status: 200, text: '{}' };
                }
                return { ok: true, status: 200, text: '{}' };
            },
        },
    );

    assert.equal(summary.retried, 1);
    assert.equal(state.retried, true);
    assert.equal(state.delaySeconds, retryDelayForAttempt(5));
    assert.equal(lastStatus, 'dead_letter');
});

test('enqueueReplayArchive: inserts idempotent match_outbox row and pushes to OUTBOX_QUEUE', async () => {
    const { enqueueReplayArchive } = await import('../src/room/roomPersistence');
    const matchId = '33333333-3333-4333-8333-333333333333';
    const fetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const queuedMsgs: OutboxQueueMessage[] = [];

    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        fetchCalls.push({
            url: String(url),
            body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
        });
        return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const result = await enqueueReplayArchive(
        {
            NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
            SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
            OUTBOX_QUEUE: {
                async send(body) {
                    queuedMsgs.push(body);
                },
            },
        },
        matchId,
        {
            winner: 'green',
            gameMode: 'power',
            playerCount: '1v1',
            roomId: 'QM-ARC01',
        } as unknown as import('../lib/types').GameState,
        42,
        fakeFetch,
    );

    assert.deepEqual(result, { inserted: true, queued: true });
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0].url, /\/rest\/v1\/match_outbox\?on_conflict=dedup_key$/);
    assert.equal(fetchCalls[0].body.operation_type, 'replay_archive');
    assert.equal(fetchCalls[0].body.dedup_key, `replay_archive:${matchId}`);
    assert.equal(queuedMsgs.length, 1);
    assert.equal(queuedMsgs[0].operationType, 'replay_archive');
    assert.equal(queuedMsgs[0].dedupKey, `replay_archive:${matchId}`);
    assert.equal(queuedMsgs[0].matchId, matchId);
});
