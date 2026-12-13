import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';
import { broadcastArenaDirectoryDelta } from '@3077/server/realtime/serverBroadcast';
import { extractTraceId } from '@3077/client/latencyTrace';

const lobbyKickSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        matchId: z.string().trim().min(1).max(128),
        slotIndex: z.union([z.number(), z.string()]),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, lobbyKickSchema);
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

        const limit = await checkRateLimitShared(rateKey('lobby:kick', actorWallet), 30, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many kick requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const matchId = typeof body.matchId === 'string' ? body.matchId.trim() : '';
        const slotIndex = Number(body.slotIndex);
        if (!matchId || !Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 3) {
            return NextResponse.json({ error: 'Valid matchId and slotIndex (0-3) required' }, { status: 400 });
        }

        const traceId = extractTraceId(request, typeof body.traceId === 'string' ? body.traceId : undefined);
        const res = await runLobbyRpc('lobby_kick', {
            p_actor: actorWallet,
            p_match_id: matchId,
            p_slot_index: slotIndex,
        });

        await notifyRoomLobbySync(matchId);
        if (res.ok) {
            const lobby = res.lobbyState as { roomCode?: string; slots?: Array<{ status?: string }> } | undefined;
            void broadcastArenaDirectoryDelta({
                event: 'room_seats_changed',
                matchId,
                roomCode: lobby?.roomCode,
                lifecycleStatus: 'forming',
                seatedCount: lobby?.slots?.filter((s) => s.status === 'joined').length,
                maxSeats: lobby?.slots?.length,
                traceId,
            });
        }
        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to kick seat';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
