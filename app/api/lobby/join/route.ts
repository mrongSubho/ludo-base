import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession } from '@/lib/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@/lib/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@/lib/rateLimit';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';
import { broadcastArenaDirectoryDelta } from '@/lib/realtime/serverBroadcast';
import { extractTraceId } from '@/lib/latencyTrace';

const lobbyJoinSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        matchId: z.string().max(128).optional(),
        roomCode: z.string().max(24).optional(),
        secret: z.string().max(128).optional().nullable(),
        inviteId: z.string().max(128).optional().nullable(),
        desiredSeat: z.union([z.number(), z.string()]).optional().nullable(),
        idempotencyKey: z.string().max(128).optional(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, lobbyJoinSchema);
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

        const limit = await checkRateLimitShared(rateKey('lobby:join', actorWallet), 20, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many lobby join requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const matchId = typeof body.matchId === 'string' && body.matchId.trim() ? body.matchId.trim() : null;
        const roomCode = typeof body.roomCode === 'string' && body.roomCode.trim() ? body.roomCode.trim().toUpperCase() : null;
        if (!matchId && !roomCode) {
            return NextResponse.json({ error: 'matchId or roomCode required' }, { status: 400 });
        }

        const secret = typeof body.secret === 'string' && body.secret.trim() ? body.secret.trim() : null;
        const inviteId = typeof body.inviteId === 'string' && body.inviteId.trim() ? body.inviteId.trim() : null;
        const desiredSlot = Number.isInteger(Number(body.desiredSeat)) ? Number(body.desiredSeat) : null;
        const idempotencyKey =
            typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
                ? body.idempotencyKey.trim()
                : undefined;

        const traceId = extractTraceId(request, typeof body.traceId === 'string' ? body.traceId : undefined);
        const res = await runLobbyRpc('lobby_join', {
            p_player: actorWallet,
            p_match_id: matchId,
            p_room_code: roomCode,
            p_secret: secret,
            p_desired_slot: desiredSlot,
            p_invite_id: inviteId,
            p_idempotency_key: idempotencyKey,
        });

        if (res.ok && res.matchId) {
            await notifyRoomLobbySync(String(res.matchId));
            const lobby = res.lobbyState as { roomCode?: string; slots?: Array<{ status?: string }> } | undefined;
            void broadcastArenaDirectoryDelta({
                event: 'room_seats_changed',
                matchId: String(res.matchId),
                roomCode: lobby?.roomCode || roomCode || undefined,
                lifecycleStatus: 'forming',
                seatedCount: lobby?.slots?.filter((s) => s.status === 'joined').length,
                maxSeats: lobby?.slots?.length,
                traceId,
            });
        }

        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to join lobby';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
