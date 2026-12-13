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

const lobbyStartSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        matchId: z.string().trim().min(1).max(128),
        idempotencyKey: z.string().max(128).optional(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, lobbyStartSchema);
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
        // T2-B14: Enforce paid-play compliance before starting a paid lobby
        {
            const { data: targetLobby } = await serviceDb()
                .from('matches')
                .select('entry_fee')
                .eq('id', matchId)
                .maybeSingle();
            if (targetLobby && Number(targetLobby.entry_fee ?? 0) > 0) {
                const compliance = await requirePaidPlayCompliance(request, actorWallet, 'paidPools');
                if (!compliance.ok) {
                    return complianceErrorResponse(compliance);
                }
            }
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
