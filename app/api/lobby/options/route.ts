import { NextResponse } from 'next/server';
import { requireAppSession, requireSession } from '@/lib/serverAuth';
import { checkRateLimitShared } from '@/lib/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@/lib/rateLimit';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';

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

        const limit = await checkRateLimitShared(rateKey('lobby:options', actorWallet), 30, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many option update requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const matchId = typeof body.matchId === 'string' ? body.matchId.trim() : '';
        if (!matchId) {
            return NextResponse.json({ error: 'matchId is required' }, { status: 400 });
        }

        const swapFrom = Number.isInteger(Number(body.swapFrom)) ? Number(body.swapFrom) : null;
        const swapTo = Number.isInteger(Number(body.swapTo)) ? Number(body.swapTo) : null;
        const entryFee = body.entryFee !== undefined && body.entryFee !== null ? Number(body.entryFee) : null;
        const gameMode =
            body.gameMode === 'classic' || body.gameMode === 'power' || body.gameMode === 'quick'
                ? body.gameMode
                : null;
        const joinPolicy =
            body.joinPolicy === 'open' || body.joinPolicy === 'invite' ? body.joinPolicy : null;

        const res = await runLobbyRpc('lobby_update_options', {
            p_actor: actorWallet,
            p_match_id: matchId,
            p_swap_from: swapFrom,
            p_swap_to: swapTo,
            p_entry_fee: entryFee,
            p_game_mode: gameMode,
            p_join_policy: joinPolicy,
        });

        await notifyRoomLobbySync(matchId);
        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update lobby options';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
