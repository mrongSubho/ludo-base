import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';
import { broadcastArenaDirectoryDelta } from '@3077/server/realtime/serverBroadcast';
import { extractTraceId } from '@3077/client/latencyTrace';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';
import { getBlockedWallets } from '@3077/server/moderation';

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

        // T2-B14 & T4-14-L8: Enforce paid-play compliance and user_blocks against lobby host/participants.
        {
            const db = serviceDb();
            const q = matchId
                ? db.from('matches').select('entry_fee, room_owner, participants').eq('id', matchId).maybeSingle()
                : db.from('matches').select('entry_fee, room_owner, participants').eq('room_code', roomCode!).order('created_at', { ascending: false }).limit(1).maybeSingle();
            const { data: targetLobby } = await q;
            if (targetLobby) {
                const lobbyWallets = [
                    String((targetLobby as { room_owner?: string | null }).room_owner || ''),
                    ...(((targetLobby as { participants?: string[] | null }).participants) || []),
                ]
                    .map((w) => w.toLowerCase())
                    .filter((w) => /^0x[a-f0-9]{40}$/.test(w) && w !== actorWallet.toLowerCase());
                if (lobbyWallets.length > 0) {
                    const blockedSet = await getBlockedWallets(db, actorWallet.toLowerCase());
                    if (lobbyWallets.some((w) => blockedSet.has(w))) {
                        return NextResponse.json(
                            { error: 'Unable to join this lobby due to block settings' },
                            { status: 403 },
                        );
                    }
                }
                if (Number(targetLobby.entry_fee ?? 0) > 0) {
                    const compliance = await requirePaidPlayCompliance(request, actorWallet, 'paidPools');
                    if (!compliance.ok) {
                        return complianceErrorResponse(compliance);
                    }
                }
            }
        }

        const secret = typeof body.secret === 'string' && body.secret.trim() ? body.secret.trim() : null;
        const inviteId = typeof body.inviteId === 'string' && body.inviteId.trim() ? body.inviteId.trim() : null;
        // T2-B18: Guard against Number(null) === 0 and Number('') === 0 coercion
        const rawDesiredSeat = body.desiredSeat;
        const desiredSlot =
            rawDesiredSeat !== undefined && rawDesiredSeat !== null && String(rawDesiredSeat).trim() !== '' && Number.isInteger(Number(rawDesiredSeat))
                ? Number(rawDesiredSeat)
                : null;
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
