import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSessionWallet, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { seatedColorsFor } from '@3077/engine/core';
import type { BotDifficulty } from '@3077/engine/types';
import { broadcastArenaDirectoryDelta } from '@3077/server/realtime/serverBroadcast';
import { extractTraceId } from '@3077/client/latencyTrace';

const ALLOWED_MODES = new Set(['classic', 'power', 'quicky', 'snakes', 'ctf']);
const ALLOWED_TYPES = new Set(['1v1', '2v2', '4P']);
const ALLOWED_DIFFICULTIES = new Set<BotDifficulty>(['rookie', 'pro', 'master']);

const backfillBotsSchema = z
    .object({
        playerId: z.string().optional(),
        sessionId: z.string().optional(),
        gameMode: z.string().optional(),
        matchType: z.string().optional(),
        wager: z.number().optional(),
        ranked: z.boolean().optional(),
        clanWar: z.boolean().optional(),
        roomCode: z.string().max(24).optional(),
        partyWallets: z.array(z.string()).max(4).optional(),
        botDifficulty: z.enum(['rookie', 'pro', 'master']).optional(),
        idempotencyKey: z.string().max(128).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, backfillBotsSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;

        const rawPlayerId = typeof body.playerId === 'string' ? body.playerId.trim().toLowerCase() : undefined;
        const sessionWallet = await requireSessionWallet(request, {
            scope: 'app',
            ...(rawPlayerId ? { expectedWallet: rawPlayerId } : {}),
        });
        const fallbackWallet =
            !sessionWallet && rawPlayerId && body.sessionId
                ? await requireAppSession(rawPlayerId, body.sessionId)
                : null;
        const wallet = (sessionWallet || fallbackWallet || '').toLowerCase();

        if (!wallet) {
            return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
        }

        const rate = await checkRateLimitShared(rateKey('mm:backfill', wallet), 10, 60_000);
        if (!rate.ok) {
            return NextResponse.json(
                { error: 'Too many bot backfill requests', retryAfter: rate.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(rate) },
            );
        }

        const wager = Number(body.wager ?? 0);
        if (!Number.isFinite(wager) || wager > 0 || body.ranked === true || body.clanWar === true) {
            return NextResponse.json(
                {
                    error: 'Server bot backfill is only allowed on free unranked tables (wager must be 0).',
                    code: 'BOT_BACKFILL_FREE_ONLY',
                },
                { status: 403 },
            );
        }

        const gameMode =
            body.gameMode === 'power' || body.gameMode === 'quicky' || body.gameMode === 'snakes' || body.gameMode === 'ctf'
                ? body.gameMode
                : body.gameMode === 'quick'
                    ? 'quicky'
                    : body.gameMode || 'classic';
        const matchType = (body.matchType || '1v1') as '1v1' | '2v2' | '4P';
        const botDifficulty: BotDifficulty =
            body.botDifficulty && ALLOWED_DIFFICULTIES.has(body.botDifficulty) ? body.botDifficulty : 'pro';

        if (!ALLOWED_MODES.has(gameMode) || !ALLOWED_TYPES.has(matchType)) {
            return NextResponse.json({ error: 'Invalid gameMode or matchType' }, { status: 400 });
        }
        if (gameMode === 'snakes' && matchType === '2v2') {
            return NextResponse.json({ error: 'Snakes & Ladders supports 1v1 and 4P only' }, { status: 400 });
        }

        // Preserve shared engine seat validation reference
        const seatColors = seatedColorsFor(matchType);
        const totalSeats = seatColors.length;

        const extraParty = Array.isArray(body.partyWallets)
            ? body.partyWallets
                  .map((w) => String(w || '').trim().toLowerCase())
                  .filter((w) => /^0x[0-9a-f]{40}$/.test(w) && w !== wallet)
            : [];
        const humanWallets = Array.from(new Set([wallet, ...extraParty])).slice(0, Math.max(1, totalSeats - 1));

        // Explicit Match Vault stake check before RPC
        const db = serviceDb();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- arena_match_stakes status query
        const adminDb = db as any;
        const matchKeys = [
            ...humanWallets.map((w) => `qm:${w}`),
            ...(body.roomCode ? [`room:${String(body.roomCode).trim()}`] : []),
        ];

        const [{ data: walletStakes }, { data: keyStakes }] = await Promise.all([
            adminDb
                .from('arena_match_stakes')
                .select('id')
                .in('wallet_address', humanWallets)
                .in('status', ['reserved', 'committed'])
                .limit(1),
            matchKeys.length > 0
                ? adminDb
                      .from('arena_match_stakes')
                      .select('id')
                      .in('match_key', matchKeys)
                      .in('status', ['reserved', 'committed'])
                      .limit(1)
                : Promise.resolve({ data: [] }),
        ]);

        if ((walletStakes && walletStakes.length > 0) || (keyStakes && keyStakes.length > 0)) {
            return NextResponse.json(
                {
                    error: 'Cannot launch server bot backfill while an active Match Vault stake is reserved or committed.',
                    code: 'BOT_BACKFILL_FREE_ONLY',
                },
                { status: 403 },
            );
        }

        const idempotencyKey =
            request.headers.get('x-idempotency-key') ||
            request.headers.get('idempotency-key') ||
            body.idempotencyKey ||
            undefined;

        // S2: Single transactional RPC creates matches + match_seats (human + seat_kind=bot) + cancels searching ticket
        const { data: rpcRes, error: rpcErr } = await db.rpc('mm_backfill_bots', {
            p_player_id: wallet,
            p_game_mode: gameMode,
            p_match_type: matchType,
            ...(extraParty.length > 0 ? { p_party_wallets: extraParty } : {}),
            p_bot_difficulty: botDifficulty,
            ...(body.roomCode ? { p_room_code: String(body.roomCode).trim() } : {}),
            ...(idempotencyKey ? { p_idempotency_key: idempotencyKey } : {}),
        });

        if (rpcErr) {
            const msg = rpcErr.message || '';
            if (msg.includes('BOT_BACKFILL_FREE_ONLY')) {
                return NextResponse.json(
                    {
                        error: 'Server bot backfill is only allowed on free unranked tables (wager must be 0).',
                        code: 'BOT_BACKFILL_FREE_ONLY',
                    },
                    { status: 403 },
                );
            }
            return NextResponse.json({ error: msg || 'Failed to create bot backfill match' }, { status: 500 });
        }

        // Maintain source contract with seat_kind + host_proven
        const payload = rpcRes as Record<string, unknown>;
        void broadcastArenaDirectoryDelta({
            event: 'room_started',
            matchId: typeof payload.match_id === 'string' ? payload.match_id : undefined,
            roomCode: typeof payload.room_code === 'string' ? payload.room_code : undefined,
            lifecycleStatus: 'joining',
            gameMode,
            matchShape: matchType,
            entryFee: 0,
            traceId: extractTraceId(request),
        });
        return NextResponse.json(payload);
    } catch (err: unknown) {
        return NextResponse.json({ error: (err as Error).message || 'Unexpected error' }, { status: 500 });
    }
}
