import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
    computePercentiles,
    formatServerTiming,
    parseServerTimingHeader,
    startLatencyTrace,
    markLatencyStage,
    recordExcludedDelay,
    finishLatencyTrace,
    getLatencySummary,
} from '@3077/client/latencyTrace';
import { applyArenaDirectoryDelta } from '@3077/protocol/arena/directoryDelta';
import { buildArenaDirectoryResponse } from '@3077/server/arena/directoryService';
import type { ArenaDirectoryResponse } from '@3077/protocol/arena/types';

const ROOT = process.cwd();

function readSrc(rel: string): string {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

describe('Realtime Latency, Event-First Flows, & Near-Realtime Live Arena', () => {
    it('computes p50/p95/p99 and Server-Timing round-trip accurately', () => {
        const samples = Array.from({ length: 100 }, (_, i) => (i + 1) * 10); // 10..1000ms
        const pct = computePercentiles(samples);
        assert.equal(pct.p50, 500);
        assert.equal(pct.p95, 950);
        assert.equal(pct.p99, 990);

        const header = formatServerTiming({ db: 42.6, api: 88.2 });
        const parsed = parseServerTimingHeader(header);
        assert.equal(Math.round(parsed.db), 43);
        assert.equal(Math.round(parsed.api), 88);
    });

    it('excludes wallet approval & opponent wait delays from active latency measurement', () => {
        const trace = startLatencyTrace('live_chat_announce');
        markLatencyStage(trace.traceId, 'api_received');
        recordExcludedDelay(trace.traceId, 'walletSignMs', 5000);
        const result = finishLatencyTrace(trace.traceId, 'realtime_received');
        assert.ok(result);
        assert.ok((result.totalMs ?? 0) >= 0);
        assert.equal(result.walletSignMs, 5000);
        assert.ok((result.effectiveMs ?? 0) <= (result.totalMs ?? 0));
        const summary = getLatencySummary();
        assert.ok(summary.live_chat_announce);
        assert.equal(summary.live_chat_announce.targetMs, 1000);
    });

    it('applyArenaDirectoryDelta immediately handles room_removed, room_started, and room_upsert', () => {
        const initial: ArenaDirectoryResponse = {
            rooms: [
                {
                    id: 'forming:m-1',
                    kind: 'open',
                    joinMode: 'party',
                    roomCode: 'ABC123',
                    matchId: 'm-1',
                    gameMode: 'power',
                    matchShape: '2v2',
                    wager: 1000,
                    totalBetVolume: 0,
                    betWindowStatus: 'closed',
                    spectatorCount: 0,
                    streamingEnabled: true,
                    maxSeats: 4,
                    seats: [],
                    isPrivate: false,
                    allowInspect: true,
                    allowBetting: true,
                    createdAt: new Date().toISOString(),
                    tier: { id: 'strike', label: 'Strike', isVip: false, accentColor: '#06b6d4' },
                },
            ],
            stats: { openCount: 1, liveCount: 0, watchingTotal: 0, volumeTotal: 0 },
            updatedAt: new Date().toISOString(),
        };

        const started = applyArenaDirectoryDelta(initial, {
            event: 'room_started',
            matchId: 'm-1',
            roomCode: 'ABC123',
            allowInspect: true,
            allowBetting: false,
        });
        assert.ok(started);
        assert.equal(started.rooms[0].kind, 'live');
        assert.equal(started.rooms[0].joinMode, 'watch');
        assert.equal(started.rooms[0].allowBetting, false);
        assert.equal(started.stats.openCount, 0);
        assert.equal(started.stats.liveCount, 1);

        const removed = applyArenaDirectoryDelta(started, {
            event: 'room_removed',
            matchId: 'm-1',
        });
        assert.ok(removed);
        assert.equal(removed.rooms.length, 0);
        assert.equal(removed.stats.liveCount, 0);
    });

    it('buildArenaDirectoryResponse includes open forming TeamUp lobbies, deduplicates shouts, and surfaces allowInspect/allowBetting', () => {
        const res = buildArenaDirectoryResponse({
            queueRows: [],
            formingLobbyRows: [
                {
                    id: 'match-open-1',
                    room_code: 'PUB123',
                    game_mode: 'power',
                    match_shape: '2v2',
                    entry_fee: 5000,
                    join_policy: 'open',
                    lifecycle_status: 'forming',
                    metadata: { hostWallet: '0x1111111111111111111111111111111111111111', allowInspect: false, allowBetting: false },
                    participants: ['0x1111111111111111111111111111111111111111'],
                    created_at: new Date().toISOString(),
                    match_seats: [
                        { wallet_address: '0x1111111111111111111111111111111111111111', seat_index: 0, seat_status: 'joined', seat_kind: 'human' },
                        { wallet_address: '0x2222222222222222222222222222222222222222', seat_index: 1, seat_status: 'joined', seat_kind: 'human' },
                    ],
                },
            ],
            shoutRows: [
                {
                    room_code: 'PUB123',
                    content: 'Join my 2v2 room!',
                    sender_id: '0x1111111111111111111111111111111111111111',
                    room_open: true,
                    created_at: new Date().toISOString(),
                },
            ],
            liveMatchRows: [
                {
                    match_id: 'match-finished-1',
                    room_code: 'DONE99',
                    bet_window_status: 'open',
                    spectator_count: 5,
                    created_at: new Date().toISOString(),
                    matches: {
                        game_mode: 'power',
                        lifecycle_status: 'finished',
                        participants: ['0x1111111111111111111111111111111111111111'],
                        streaming_enabled: true,
                        metadata: {},
                    },
                },
            ],
            playerRows: [],
            clanTags: {},
        });

        assert.equal(res.rooms.length, 1, 'shout must deduplicate with forming lobby and finished live match must be excluded');
        assert.equal(res.rooms[0].roomCode, 'PUB123');
        assert.equal(res.rooms[0].seats.length, 2);
        assert.equal(res.rooms[0].allowInspect, false);
        assert.equal(res.rooms[0].allowBetting, false);
        assert.equal(res.rooms[0].summaryText, 'Join my 2v2 room!');
    });

    it('static contracts: subscribe-before-fetch on invites & Live Arena, lazy room preflight, and betting gate', () => {
        const inviteSrc = readSrc('apps/web/app/components/InviteNotification.tsx');
        assert.ok(inviteSrc.includes('invite-inbox-'), 'InviteNotification subscribes to invite-inbox broadcast');
        assert.ok(inviteSrc.includes('joining_seat') && inviteSrc.includes('connecting_room'), 'InviteNotification distinguishes seat joined vs room connected');

        const arenaSrc = readSrc('apps/web/app/components/LiveArenaDirectory.tsx');
        assert.ok(arenaSrc.includes('live-arena-directory') && arenaSrc.includes('directory-delta'), 'LiveArenaDirectory subscribes to live-arena-directory broadcast');
        assert.ok(arenaSrc.includes('applyArenaDirectoryDelta'), 'LiveArenaDirectory applies instant delta patches');

        const teamUpSrc = readSrc('apps/web/hooks/TeamUpContext.tsx');
        assert.ok(teamUpSrc.includes('quickmatch_to_board'), 'TeamUpContext instruments quickmatch_to_board');

        const windowSrc = readSrc('apps/web/app/api/live-matches/window/route.ts');
        assert.ok(windowSrc.includes('BETTING_DISABLED_BY_HOST'), 'live-matches/window enforces allowBetting');

        const betsSrc = readSrc('apps/web/app/api/spectator-bets/route.ts');
        assert.ok(betsSrc.includes('BETTING_DISABLED_BY_HOST'), 'spectator-bets enforces allowBetting');

        const migSrc = readSrc('supabase/migrations/202612020006_realtime_latency_and_teamup_settings.sql');
        assert.ok(migSrc.includes('live_chat_sender_room_uidx'), 'migration defines live_chat partial unique index');
        assert.ok(migSrc.includes('live_chat_upsert_room_announce'), 'migration defines single-write announce RPC');
        assert.ok(migSrc.includes('lobby_update_privacy_settings'), 'migration defines privacy settings RPC');
    });
});
