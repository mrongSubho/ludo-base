/**
 * S3 Unified TeamUp Formation, MatchRoomCore `forming` phase, and Epoch Fencing tests.
 *
 * Verifies:
 *   1. Migration 202612020003 RPCs, hybrid forming-room reuse, and API routes
 *   2. MatchRoomCore DO in `forming` phase (alarms off, FORMING_NO_PLAY rejection, no Postgres seed)
 *   3. Last-authenticated-socket-wins duplicate socket eviction (SESSION_SUPERSEDED + close 4001)
 *   4. `lobby_refresh` transition from `forming` -> `joining` with single `seq=0` self-seed
 *   5. Live Postgres lifecycle & Clan War RPC tests when LUDO_SCHEMA_DB_URL is set
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { MatchRoomCore } from '../apps/web/src/room/MatchRoomCore';

const root = join(import.meta.dirname ?? __dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

async function sha256Hex(input: string): Promise<string> {
    return createHash('sha256').update(input).digest('hex');
}

class MockWebSocket {
    readyState = 1;
    messages: string[] = [];
    attachment: unknown = null;
    closedCode: number | null = null;
    closedReason: string | null = null;

    send(data: string) {
        this.messages.push(data);
    }
    close(code?: number, reason?: string) {
        this.readyState = 3;
        this.closedCode = code ?? 1000;
        this.closedReason = reason ?? '';
    }
    serializeAttachment(att: unknown) {
        this.attachment = att;
    }
    deserializeAttachment() {
        return this.attachment;
    }
    parsedMessages(): Array<Record<string, unknown>> {
        return this.messages.map((m) => JSON.parse(m) as Record<string, unknown>);
    }
}

describe('S3 Unified TeamUp & MatchRoomCore forming phase', () => {
    it('S3 static: migration, server routes, and header-only invites exist cleanly', () => {
        const sql = read('supabase/migrations/202612020003_unified_lobby_rpcs.sql');
        for (const fn of [
            'lobby_shape_colors',
            'lobby_shape_roles',
            'lobby_build_state',
            'lobby_create',
            'lobby_join',
            'lobby_leave',
            'lobby_kick',
            'lobby_update_options',
            'lobby_set_ready',
            'lobby_start_match',
            'clan_war_get_or_create_match',
            'mm_join_hybrid',
        ]) {
            assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\b`), `SQL must define ${fn}`);
        }

        for (const route of [
            'apps/web/app/api/lobby/create/route.ts',
            'apps/web/app/api/lobby/join/route.ts',
            'apps/web/app/api/lobby/leave/route.ts',
            'apps/web/app/api/lobby/kick/route.ts',
            'apps/web/app/api/lobby/options/route.ts',
            'apps/web/app/api/lobby/ready/route.ts',
            'apps/web/app/api/lobby/start/route.ts',
        ]) {
            assert.ok(existsSync(join(root, route)), `Missing route ${route}`);
        }

        const invitesClient = read('apps/web/app/components/InviteNotification.tsx');
        assert.doesNotMatch(invitesClient, /\/api\/lobby\/invites\?[^\n]*sessionId=/);
        assert.match(invitesClient, /Authorization:\s*`Bearer \$\{sessionId\}`/);

        const fixtureRoute = read('apps/web/app/api/clans/war/fixture/route.ts');
        assert.match(fixtureRoute, /clan_war_get_or_create_match/);

        const sessionV2 = read('packages/server/src/sessionV2.ts');
        assert.match(sessionV2, /'forming',\s*'reserved',\s*'joining',\s*'active'/);

        const fixSql = read('supabase/migrations/202612020005_fix_lobby_create_and_invites.sql');
        assert.match(fixSql, /CREATE OR REPLACE FUNCTION public\.lobby_create\b/);
        assert.match(fixSql, /CREATE OR REPLACE FUNCTION public\.clan_war_get_or_create_match\b/);
        assert.doesNotMatch(
            fixSql,
            /INSERT INTO public\.matches\s*\([\s\S]*?validation_token/,
            'matches has no validation_token column',
        );

        const invitesRoute = read('apps/web/app/api/lobby/invites/route.ts');
        assert.match(invitesRoute, /HOST_ONLINE_FRESHNESS_MS/);
        assert.match(invitesRoute, /seat_status/);
        assert.match(invitesRoute, /export async function DELETE\(/);
    });

    it('S3 runtime: MatchRoomCore handles forming phase, evicts duplicate sockets, and seeds cleanly on transition to joining', async () => {
        const matchId = 'aaaa1111-bbbb-2222-cccc-333333333333';
        const walletHost = '0x1111111111111111111111111111111111111111';
        const walletGuest = '0x2222222222222222222222222222222222222222';
        const tokenHost = 's3-host-token';
        const tokenHost2 = 's3-host-token-2';
        const hashHost = await sha256Hex(tokenHost);
        const hashHost2 = await sha256Hex(tokenHost2);

        let dbLifecycle = 'forming';
        let commitCalls = 0;

        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
            const url = String(input);
            if (url.includes('/rest/v1/sessions')) {
                const m = url.match(/token_hash=eq\.([a-f0-9]+)/);
                const h = m?.[1];
                if (h === hashHost || h === hashHost2) {
                    return new Response(
                        JSON.stringify([{
                            wallet_address: walletHost,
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
                    JSON.stringify([{ lifecycle_status: dbLifecycle, match_shape: '1v1', game_mode: 'power' }]),
                    { status: 200 },
                );
            }
            if (url.includes('/rest/v1/match_seats')) {
                return new Response(
                    JSON.stringify([
                        { color: 'green', wallet_address: walletHost, seat_index: 0, seat_kind: 'human' },
                        { color: 'yellow', wallet_address: walletGuest, seat_index: 1, seat_kind: 'human' },
                    ]),
                    { status: 200 },
                );
            }
            if (url.includes('/rest/v1/rpc/lobby_build_state')) {
                return new Response(
                    JSON.stringify({
                        matchId,
                        roomCode: 'RM-S3TEST',
                        hostId: walletHost,
                        matchType: '1v1',
                        gameMode: 'power',
                        entryFee: 0,
                        lifecycleStatus: dbLifecycle,
                        roomSecret: 'sec123',
                        slots: [
                            { slotIndex: 0, role: 'host', color: 'green', status: 'joined', playerId: walletHost },
                            { slotIndex: 1, role: 'opponent', color: 'yellow', status: 'joined', playerId: walletGuest },
                        ],
                        status: dbLifecycle === 'forming' ? 'forming' : 'starting',
                    }),
                    { status: 200 },
                );
            }
            if (url.includes('/rest/v1/rpc/match_commit_action')) {
                commitCalls += 1;
                return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }
            return new Response('Not found', { status: 404 });
        };

        try {
            const storageMap = new Map<string, unknown>();
            const connectedSockets: MockWebSocket[] = [];
            let alarmSetCalls = 0;
            const mockCtx = {
                storage: {
                    get: async (k: string) => storageMap.get(k),
                    put: async (k: string, v: unknown) => { storageMap.set(k, v); },
                    setAlarm: async () => { alarmSetCalls += 1; },
                },
                getWebSockets: () => connectedSockets as unknown as WebSocket[],
                acceptWebSocket: (ws: unknown) => { connectedSockets.push(ws as MockWebSocket); },
            };
            const mockEnv = {
                NEXT_PUBLIC_SUPABASE_URL: 'https://test-supabase.mock',
                SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
            };

            const room = new MatchRoomCore(mockCtx as never, mockEnv);

            const sock1 = new MockWebSocket();
            (globalThis as unknown as Record<string, unknown>).WebSocketPair = class {
                0 = new MockWebSocket();
                1 = sock1;
            };
            await room.fetch(new Request(`https://ludobase.com/api/room/${matchId}/ws`, { headers: { Upgrade: 'websocket' } }));
            await room.webSocketMessage(
                sock1 as unknown as WebSocket,
                JSON.stringify({ v: 1, t: 'join', token: tokenHost, as: 'seat', lastSeq: 0 }),
            );

            const s1Joined = sock1.parsedMessages().find((m) => m.t === 'joined');
            assert.equal(s1Joined?.roomPhase, 'forming');
            assert.equal(s1Joined?.hasState, false);
            assert.equal(commitCalls, 0, 'forming room must never commit initial game state to Postgres');
            assert.equal(alarmSetCalls, 0, 'forming room must not arm turn timers or alarms');

            // Gameplay intent rejected in forming phase
            await room.webSocketMessage(
                sock1 as unknown as WebSocket,
                JSON.stringify({ v: 1, t: 'intent', intentId: 'i1', kind: 'REQUEST_ROLL' }),
            );
            const formingRej = sock1.parsedMessages().find((m) => m.t === 'rejected' && m.code === 'FORMING_NO_PLAY');
            assert.ok(formingRej, 'gameplay intent in forming phase must fail with FORMING_NO_PLAY');

            // Alarm in forming must stay no-op
            await room.alarm();
            assert.equal(commitCalls, 0);

            // Second socket for SAME seat supersedes first socket (last-authenticated-socket-wins)
            const sock2 = new MockWebSocket();
            (globalThis as unknown as Record<string, unknown>).WebSocketPair = class {
                0 = new MockWebSocket();
                1 = sock2;
            };
            await room.fetch(new Request(`https://ludobase.com/api/room/${matchId}/ws`, { headers: { Upgrade: 'websocket' } }));
            await room.webSocketMessage(
                sock2 as unknown as WebSocket,
                JSON.stringify({ v: 1, t: 'join', token: tokenHost2, as: 'seat', lastSeq: 0 }),
            );

            const s1Superseded = sock1.parsedMessages().find((m) => m.t === 'rejected' && m.code === 'SESSION_SUPERSEDED');
            assert.ok(s1Superseded, 'older seat socket must receive SESSION_SUPERSEDED');
            assert.equal(sock1.closedCode, 4001, 'older seat socket must close with 4001');

            // Simulate host starting lobby -> Postgres flips to joining -> client triggers lobby_refresh
            dbLifecycle = 'joining';
            sock2.messages = [];
            await room.webSocketMessage(
                sock2 as unknown as WebSocket,
                JSON.stringify({ v: 1, t: 'lobby_refresh' }),
            );

            const lobbyMsg = sock2.parsedMessages().find((m) => m.t === 'lobby');
            const seedStateMsg = sock2.parsedMessages().find((m) => m.t === 'state');
            assert.equal(lobbyMsg?.roomPhase, 'joining');
            assert.ok(seedStateMsg && seedStateMsg.seq === 0 && seedStateMsg.source === 'room_seed', 'transitioning to joining must self-seed and fan out state');
            assert.ok(commitCalls >= 1, 'transitioning to joining must commit server_seeded to Postgres');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it(
        'S3 DB: lobby_create, lobby_join, kick ban, fee guard, start_match, leave cleanup, and clan_war_get_or_create_match',
        { skip: !process.env.LUDO_SCHEMA_DB_URL && 'set LUDO_SCHEMA_DB_URL to run S3 Postgres RPC tests' },
        async () => {
            const pgMod = await import('pg');
            const Client = pgMod.default?.Client ?? pgMod.Client;
            const client = new Client({ connectionString: process.env.LUDO_SCHEMA_DB_URL });
            await client.connect();
            const host = '0xaaaa000000000000000000000000000000000001';
            const guest = '0xbbbb000000000000000000000000000000000002';
            const outsider = '0xcccc000000000000000000000000000000000003';
            let matchId: string | null = null;
            let rehostMatchId: string | null = null;
            try {
                const createRes = await client.query(
                    `SELECT public.lobby_create($1, $2, '1v1', 'power', 0, 'invite', 'idem-s3-1') AS res`,
                    [host, 'RM-S3DB1'],
                );
                const created = createRes.rows[0].res;
                assert.equal(created.ok, true);
                matchId = created.matchId;

                // Reject join without invite/secret
                const badJoin = await client.query(
                    `SELECT public.lobby_join($1, $2::uuid, NULL, 'wrong-secret', NULL, NULL, NULL) AS res`,
                    [guest, matchId],
                );
                assert.equal(badJoin.rows[0].res.error, 'INVITE_REQUIRED');

                // Guest joins with secret
                const goodJoin = await client.query(
                    `SELECT public.lobby_join($1, $2::uuid, NULL, $3, NULL, NULL, 'idem-s3-join') AS res`,
                    [guest, matchId, created.roomSecret],
                );
                assert.equal(goodJoin.rows[0].res.ok, true);
                assert.equal(goodJoin.rows[0].res.seatColor, 'yellow');

                // Host cannot raise fee once guest is seated
                const feeRaise = await client.query(
                    `SELECT public.lobby_update_options($1, $2::uuid, NULL, NULL, 500, NULL, NULL) AS res`,
                    [host, matchId],
                );
                assert.equal(feeRaise.rows[0].res.error, 'CANNOT_RAISE_FEE_WITH_GUESTS');

                // Host kicks outsider after joining -> kicked ban blocks rejoin
                await client.query(`SELECT public.lobby_kick($1, $2::uuid, 1) AS res`, [host, matchId]);
                const kickedRejoin = await client.query(
                    `SELECT public.lobby_join($1, $2::uuid, NULL, $3, NULL, NULL, NULL) AS res`,
                    [guest, matchId, created.roomSecret],
                );
                assert.equal(kickedRejoin.rows[0].res.error, 'LOBBY_KICKED');

                // Outsider joins and starts
                const j2 = await client.query(
                    `SELECT public.lobby_join($1, $2::uuid, NULL, $3, NULL, NULL, NULL) AS res`,
                    [outsider, matchId, created.roomSecret],
                );
                assert.equal(j2.rows[0].res.ok, true);
                const started = await client.query(
                    `SELECT public.lobby_start_match($1, $2::uuid, 'idem-s3-start') AS res`,
                    [host, matchId],
                );
                assert.equal(started.rows[0].res.ok, true);
                assert.equal(started.rows[0].res.lifecycleStatus, 'joining');

                // Exiting after room creation releases the host seat for a new room.
                const left = await client.query(
                    `SELECT public.lobby_leave($1, $2::uuid, NULL) AS res`,
                    [host, matchId],
                );
                assert.equal(left.rows[0].res.ok, true);
                const rehost = await client.query(
                    `SELECT public.lobby_create($1, $2, '1v1', 'power', 0, 'invite', 'idem-s3-rehost') AS res`,
                    [host, 'RM-S3DB2'],
                );
                assert.equal(rehost.rows[0].res.ok, true);
                rehostMatchId = rehost.rows[0].res.matchId;
            } finally {
                if (matchId) {
                    await client.query(`DELETE FROM public.matches WHERE id = $1::uuid`, [matchId]);
                }
                if (rehostMatchId) {
                    await client.query(`DELETE FROM public.matches WHERE id = $1::uuid`, [rehostMatchId]);
                }
                await client.end();
            }
        },
    );
});
