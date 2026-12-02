import { NextResponse } from 'next/server';
import { requireAppSession, requireSession } from '@/lib/serverAuth';
import { checkRateLimitShared } from '@/lib/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@/lib/rateLimit';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';
import { broadcastArenaDirectoryDelta } from '@/lib/realtime/serverBroadcast';
import { extractTraceId } from '@/lib/latencyTrace';

export async function POST(request: Request) {
    try {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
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
