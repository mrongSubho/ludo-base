import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';
import { broadcastArenaDirectoryDelta } from '@3077/server/realtime/serverBroadcast';
import { extractTraceId } from '@3077/client/latencyTrace';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';
import { ENTRY_FEE_TIERS } from '@3077/engine/entryFeeDial';

const lobbyCreateSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        roomCode: z.string().trim().max(24).optional(),
        matchShape: z.string().optional(),
        matchType: z.string().optional(),
        gameMode: z.string().optional(),
        entryFee: z.union([z.number(), z.string()]).optional(),
        joinPolicy: z.string().optional(),
        idempotencyKey: z.string().max(128).optional(),
        traceId: z.string().max(128).optional(),
        allowInspect: z.boolean().optional(),
        allowBetting: z.boolean().optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, lobbyCreateSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data as Record<string, unknown>;
        const session = await requireSession(request, 'app', 'lobby.manage');
        const actorWallet =
            session?.wallet ||
            (body.walletAddress && body.sessionId
                ? await requireAppSession(body.walletAddress, body.sessionId)
                : null);

        if (!actorWallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = await checkRateLimitShared(rateKey('lobby:create', actorWallet), 20, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many lobby requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const roomCode = typeof body.roomCode === 'string' ? body.roomCode : undefined;
        const matchShape =
            body.matchShape === '1v1' || body.matchShape === '2v2' || body.matchShape === '4P'
                ? body.matchShape
                : body.matchType === '1v1' || body.matchType === '2v2' || body.matchType === '4P'
                    ? body.matchType
                    : '2v2';
        const gameMode =
            body.gameMode === 'classic' || body.gameMode === 'power' || body.gameMode === 'quicky' || body.gameMode === 'snakes' || body.gameMode === 'ctf'
                ? body.gameMode
                : body.gameMode === 'quick'
                    ? 'quicky'
                    : 'power';
        if (gameMode === 'snakes' && matchShape === '2v2') {
            return NextResponse.json({ error: 'Snakes & Ladders supports 1v1 and 4P only' }, { status: 400 });
        }
        const rawFee = body.entryFee === undefined || body.entryFee === null || body.entryFee === '' ? 0 : Number(body.entryFee);
        if (!Number.isSafeInteger(rawFee) || rawFee < 0 || !(ENTRY_FEE_TIERS as readonly number[]).includes(rawFee)) {
            return NextResponse.json({ error: 'entryFee must be a supported integer tier' }, { status: 400 });
        }
        const entryFee = rawFee;
        if (entryFee > 0) {
            const compliance = await requirePaidPlayCompliance(request, actorWallet, 'paidPools');
            if (!compliance.ok) {
                return complianceErrorResponse(compliance);
            }
        }
        const joinPolicy = body.joinPolicy === 'open' ? 'open' : 'invite';
        const idempotencyKey =
            typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
                ? body.idempotencyKey.trim()
                : undefined;

        const traceId = extractTraceId(request, typeof body.traceId === 'string' ? body.traceId : undefined);
        const allowInspect = typeof body.allowInspect === 'boolean' ? body.allowInspect : undefined;
        const allowBetting = typeof body.allowBetting === 'boolean' ? body.allowBetting : undefined;

        let res = await runLobbyRpc('lobby_create', {
            p_host: actorWallet,
            p_room_code: roomCode,
            p_match_shape: matchShape,
            p_game_mode: gameMode,
            p_entry_fee: entryFee,
            p_join_policy: joinPolicy,
            p_idempotency_key: idempotencyKey,
        });

        if (res.ok && res.matchId && (allowInspect === false || allowBetting === false)) {
            const priv = await runLobbyRpc('lobby_update_privacy_settings', {
                p_actor: actorWallet,
                p_match_id: String(res.matchId),
                p_join_policy: joinPolicy,
                p_allow_inspect: allowInspect ?? true,
                p_allow_betting: allowBetting ?? true,
            });
            if (priv.ok && priv.lobbyState) {
                res = { ...res, lobbyState: priv.lobbyState };
            }
        }

        if (res.ok && res.matchId) {
            await notifyRoomLobbySync(String(res.matchId));
            const lobby = res.lobbyState as { roomCode?: string; joinPolicy?: string; allowInspect?: boolean; allowBetting?: boolean; slots?: Array<{ status?: string }> } | undefined;
            if ((lobby?.joinPolicy ?? joinPolicy) === 'open') {
                void broadcastArenaDirectoryDelta({
                    event: 'room_upsert',
                    matchId: String(res.matchId),
                    roomCode: lobby?.roomCode || (typeof res.roomCode === 'string' ? res.roomCode : undefined),
                    lifecycleStatus: 'forming',
                    seatedCount: lobby?.slots?.filter((s) => s.status === 'joined').length ?? 1,
                    maxSeats: matchShape === '1v1' ? 2 : 4,
                    gameMode,
                    matchShape,
                    entryFee,
                    allowInspect: lobby?.allowInspect ?? allowInspect ?? true,
                    allowBetting: lobby?.allowBetting ?? allowBetting ?? true,
                    traceId,
                });
            }
        }

        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to create lobby';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
