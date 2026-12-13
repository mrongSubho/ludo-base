import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CircuitBreaker,
    CircuitOpenError,
    getCircuitBreaker,
    resetCircuitBreakersForTest,
} from '@3077/web3/circuitBreaker';
import { createCircuitProtectedFetch } from '@3077/web3/rpcTransport';
import { commitCheckpointToPostgres } from '../apps/web/src/room/roomPersistence';
import type { GameState } from '@3077/engine/types';

test('CircuitBreaker: CLOSED -> OPEN -> HALF_OPEN -> CLOSED lifecycle', async () => {
    let now = 1_000;
    let tripCount = 0;
    const cb = new CircuitBreaker('test-upstream', {
        failureThreshold: 3,
        cooldownMs: 10_000,
        now: () => now,
        onTrip: () => {
            tripCount += 1;
        },
    });

    assert.equal(cb.snapshot().state, 'CLOSED');

    for (let i = 0; i < 3; i++) {
        await assert.rejects(
            cb.execute(async () => {
                throw new Error('upstream 503');
            }),
            /upstream 503/,
        );
    }

    assert.equal(cb.snapshot().state, 'OPEN');
    assert.equal(tripCount, 1);

    // Fails fast while OPEN without invoking fn
    let invoked = false;
    await assert.rejects(
        cb.execute(async () => {
            invoked = true;
            return 'ok';
        }),
        (err: unknown) => err instanceof CircuitOpenError && err.code === 'CIRCUIT_OPEN',
    );
    assert.equal(invoked, false);

    // Advance clock past cooldown -> HALF_OPEN probe succeeds -> CLOSED
    now += 10_001;
    assert.equal(cb.snapshot().state, 'HALF_OPEN');
    const result = await cb.execute(async () => 'recovered');
    assert.equal(result, 'recovered');
    assert.equal(cb.snapshot().state, 'CLOSED');
    assert.equal(cb.snapshot().consecutiveFailures, 0);
});

test('CircuitBreaker: HALF_OPEN failure re-opens circuit', async () => {
    let now = 5_000;
    const cb = new CircuitBreaker('reopen-test', {
        failureThreshold: 2,
        cooldownMs: 5_000,
        now: () => now,
    });

    cb.recordFailure(new Error('f1'));
    cb.recordFailure(new Error('f2'));
    assert.equal(cb.snapshot().state, 'OPEN');

    now += 5_000;
    assert.equal(cb.snapshot().state, 'HALF_OPEN');
    await assert.rejects(
        cb.execute(async () => {
            throw new Error('still down');
        }),
        /still down/,
    );
    assert.equal(cb.snapshot().state, 'OPEN');
    assert.equal(cb.snapshot().retryAfterMs, 5_000);
});

test('createCircuitProtectedFetch: trips after 3 consecutive 503s and short-circuits 4th call', async () => {
    resetCircuitBreakersForTest();
    let calls = 0;
    const fakeFetch = (async () => {
        calls += 1;
        return new Response('Service Unavailable', { status: 503 });
    }) as unknown as typeof fetch;

    const guarded = createCircuitProtectedFetch('https://rpc-flaky.example', fakeFetch);
    await guarded('https://rpc-flaky.example');
    await guarded('https://rpc-flaky.example');
    await guarded('https://rpc-flaky.example');
    assert.equal(calls, 3);

    await assert.rejects(
        guarded('https://rpc-flaky.example'),
        (err: unknown) => err instanceof CircuitOpenError,
    );
    assert.equal(calls, 3, '4th call must fail fast without hitting network');
    resetCircuitBreakersForTest();
});

test('commitCheckpointToPostgres: fails fast with transient result when circuit is OPEN', async () => {
    resetCircuitBreakersForTest();
    const breaker = getCircuitBreaker('supabase:room_persistence', {
        failureThreshold: 5,
        cooldownMs: 20_000,
    });
    for (let i = 0; i < 5; i++) breaker.recordFailure(new Error('pg down'));
    assert.equal(breaker.snapshot().state, 'OPEN');

    const res = await commitCheckpointToPostgres(
        {
            NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
            SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
        },
        '11111111-1111-4111-8111-111111111111',
        1,
        2,
        {} as GameState,
        [{ seq: 2, event_type: 'move_committed', payload: {} }],
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
        assert.equal(res.kind, 'transient');
        assert.match(res.error, /Circuit open/);
    }
    resetCircuitBreakersForTest();
});
