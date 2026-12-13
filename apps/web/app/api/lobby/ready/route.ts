import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';

const lobbyReadySchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        matchId: z.string().trim().min(1).max(128),
        ready: z.boolean(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, lobbyReadySchema);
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

        const limit = await checkRateLimitShared(rateKey('lobby:ready', actorWallet), 30, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many ready toggle requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const matchId = typeof body.matchId === 'string' ? body.matchId.trim() : '';
        if (!matchId || typeof body.ready !== 'boolean') {
            return NextResponse.json({ error: 'matchId and boolean ready required' }, { status: 400 });
        }

        const res = await runLobbyRpc('lobby_set_ready', {
            p_actor: actorWallet,
            p_match_id: matchId,
            p_ready: body.ready,
        });

        await notifyRoomLobbySync(matchId);
        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update ready state';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
