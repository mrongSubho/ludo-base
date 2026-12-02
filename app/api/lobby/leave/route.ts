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

        const limit = await checkRateLimitShared(rateKey('lobby:leave', actorWallet), 30, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many leave requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const matchId = typeof body.matchId === 'string' ? body.matchId.trim() : '';
        if (!matchId) {
            return NextResponse.json({ error: 'matchId is required' }, { status: 400 });
        }
        const idempotencyKey =
            typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
                ? body.idempotencyKey.trim()
                : undefined;

        const traceId = extractTraceId(request, typeof body.traceId === 'string' ? body.traceId : undefined);
        const res = await runLobbyRpc('lobby_leave', {
            p_player: actorWallet,
            p_match_id: matchId,
            p_idempotency_key: idempotencyKey,
        });

        await notifyRoomLobbySync(matchId);
        if (res.ok) {
            const lobby = res.lobbyState as { roomCode?: string; lifecycleStatus?: string; slots?: Array<{ status?: string }> } | undefined;
            const cancelled = res.cancelled === true || res.aborted === true || !lobby || lobby.lifecycleStatus === 'aborted' || lobby.lifecycleStatus === 'expired';
            void broadcastArenaDirectoryDelta({
                event: cancelled ? 'room_removed' : 'room_seats_changed',
                matchId,
                roomCode: lobby?.roomCode || (typeof res.roomCode === 'string' ? res.roomCode : undefined),
                lifecycleStatus: cancelled ? 'aborted' : 'forming',
                seatedCount: lobby?.slots?.filter((s) => s.status === 'joined').length,
                maxSeats: lobby?.slots?.length,
                traceId,
            });
        }
        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to leave lobby';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
