/**
 * S4 Room-Only Joining, Online Fail-Closed Authority & Real MatchRoomCore Dev Sidecar Tests.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { resolveMatchAuthorityMode } from '@3077/protocol/netcode/authorityGate';
import { createDevRoomServer } from './dev-room-server';

const root = join(import.meta.dirname ?? __dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

async function sha256Hex(input: string): Promise<string> {
    return createHash('sha256').update(input).digest('hex');
}

describe('S4 Room-Only Joining & Dev Room Sidecar', () => {
    it('S4 static: authorityGate, useGameActions, useClientPresence, and Board fail closed with zero p2p mode', () => {
        const authSrc = read('packages/protocol/src/netcode/authorityGate.ts');
        assert.doesNotMatch(authSrc, /'p2p'/);
        assert.equal(
            resolveMatchAuthorityMode({
                roomAuthority: false,
                hasRoomConnection: false,
                isNetworkedMatch: true,
                matchId: 'match-uuid-123',
            }),
            'room',
        );
        assert.equal(
            resolveMatchAuthorityMode({
                roomAuthority: false,
                hasRoomConnection: false,
                isNetworkedMatch: false,
                matchId: 'local',
            }),
            'offline',
        );

        const actionsSrc = read('apps/web/hooks/useGameActions.ts');
        assert.doesNotMatch(actionsSrc, /matchAuthorityMode\s*===\s*'p2p'/);

        const presenceSrc = read('apps/web/hooks/useClientPresence.ts');
        assert.doesNotMatch(presenceSrc, /'p2p'/);

        const boardSrc =
            read('apps/web/app/components/Board.tsx') +
            '\n' +
            read('apps/web/app/components/board/BoardReconnectOverlay.tsx');
        assert.match(boardSrc, /roomError === 'not-deployed'/);
        assert.match(boardSrc, /roomError === 'auth-expired'/);
        assert.match(boardSrc, /roomError === 'protocol-mismatch'/);
        assert.match(boardSrc, /onExitMatch\?\.\(\)/);
    });

    it('S4 runtime: dev-room-server executes real MatchRoomCore over HTTP/WS and triggers mm_ack_joining', async () => {
        const matchId = 'dddd4444-1111-2222-3333-444444444444';
        const walletA = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        const walletB = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
        const tokenA = 's4-dev-token-a';
        const hashA = await sha256Hex(tokenA);
        let ackCalled = false;

        const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        const originalFetch = globalThis.fetch;

        process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://dev-sidecar.mock';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'dev-service-role';

        globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
            const url = String(input);
            if (!url.startsWith('https://dev-sidecar.mock')) {
                return originalFetch(input, init);
            }
            if (url.includes('/rest/v1/sessions')) {
                if (url.includes(hashA)) {
                    return new Response(
                        JSON.stringify([{
                            wallet_address: walletA,
                            scope: 'match',
                            match_id: matchId,
                            seat_color: 'green',
                            expires_at: new Date(Date.now() + 60_000).toISOString(),
                        }]),
                        { status: 200 },
                    );
                }
                return new Response(JSON.stringify([]), { status: 200 });
            }
            if (url.includes('/rest/v1/match_states')) {
                return new Response(JSON.stringify([]), { status: 200 });
            }
            if (url.includes('/rest/v1/matches')) {
                return new Response(
                    JSON.stringify([{ lifecycle_status: 'joining', match_shape: '1v1', game_mode: 'classic' }]),
                    { status: 200 },
                );
            }
            if (url.includes('/rest/v1/match_seats')) {
                return new Response(
                    JSON.stringify([
                        { color: 'green', wallet_address: walletA, seat_index: 0, seat_kind: 'human' },
                        { color: 'yellow', wallet_address: walletB, seat_index: 1, seat_kind: 'human' },
                    ]),
                    { status: 200 },
                );
            }
            if (url.includes('/rest/v1/rpc/mm_ack_joining')) {
                ackCalled = true;
                return new Response(
                    JSON.stringify({ ok: true, all_joined: true, lifecycle_status: 'active' }),
                    { status: 200 },
                );
            }
            if (url.includes('/rest/v1/rpc/match_commit_action')) {
                return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }
            return new Response('Not found', { status: 404 });
        };

        const devRoom = createDevRoomServer(0);
        try {
            const port = await devRoom.start();

            const probeRes = await originalFetch(`http://127.0.0.1:${port}/api/room/${matchId}/ws`);
            assert.equal(probeRes.status, 426, 'Non-upgrade probe must return 426 Expected WebSocket upgrade');
            assert.ok(probeRes.headers.get('X-Room-Instance'), 'Room must attach X-Room-Instance header');

            const infoRes = await originalFetch(`http://127.0.0.1:${port}/api/room/${matchId}/info`);
            assert.equal(infoRes.status, 200);
            const infoJson = (await infoRes.json()) as Record<string, unknown>;
            assert.equal(infoJson.ok, true);
            assert.equal(infoJson.hasState, true);

            const ws = new WebSocket(`ws://127.0.0.1:${port}/api/room/${matchId}/ws`);
            const received: Array<Record<string, unknown>> = [];

            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Dev sidecar WS timeout')), 5000);
                ws.on('open', () => {
                    ws.send(JSON.stringify({ v: 1, t: 'join', token: tokenA, as: 'seat', lastSeq: 0 }));
                });
                ws.on('message', (data) => {
                    const frame = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
                    received.push(frame);
                    if (frame.t === 'joined') {
                        ws.send(JSON.stringify({ v: 1, t: 'intent', intentId: 's4-roll', kind: 'REQUEST_ROLL' }));
                    }
                    if (frame.t === 'intent_ack' && frame.intentId === 's4-roll') {
                        clearTimeout(timer);
                        resolve();
                    }
                });
                ws.on('error', (err) => {
                    clearTimeout(timer);
                    reject(err);
                });
            });

            ws.close();
            assert.ok(received.some((f) => f.t === 'joined' && f.seat === 'green'));
            assert.ok(received.some((f) => f.t === 'intent_ack' && f.intentId === 's4-roll'));
            assert.equal(ackCalled, true, 'MatchRoomCore must call mm_ack_joining when seat connects in joining phase');
        } finally {
            await devRoom.shutdown();
            globalThis.fetch = originalFetch;
            if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
            else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
            if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
            else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
        }
    });
});
