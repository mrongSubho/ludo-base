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

        const limit = await checkRateLimitShared(rateKey('lobby:start', actorWallet), 20, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many start requests', retryAfter: limit.retryAfterSec },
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
        const res = await runLobbyRpc('lobby_start_match', {
            p_actor: actorWallet,
            p_match_id: matchId,
            p_idempotency_key: idempotencyKey,
        });

        await notifyRoomLobbySync(matchId);
        if (res.ok) {
            const lobby = res.lobbyState as { roomCode?: string; allowInspect?: boolean; allowBetting?: boolean } | undefined;
            void broadcastArenaDirectoryDelta({
                event: 'room_started',
                matchId,
                roomCode: lobby?.roomCode || (typeof res.roomCode === 'string' ? res.roomCode : undefined),
                lifecycleStatus: 'joining',
                allowInspect: lobby?.allowInspect,
                allowBetting: lobby?.allowBetting,
                traceId,
            });
        }
        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to start lobby match';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
