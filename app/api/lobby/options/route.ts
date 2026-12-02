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

        const traceId = extractTraceId(request, typeof body.traceId === 'string' ? body.traceId : undefined);
        const swapFrom = Number.isInteger(Number(body.swapFrom)) ? Number(body.swapFrom) : null;
        const swapTo = Number.isInteger(Number(body.swapTo)) ? Number(body.swapTo) : null;
        const entryFee = body.entryFee !== undefined && body.entryFee !== null ? Number(body.entryFee) : null;
        const gameMode =
            body.gameMode === 'classic' || body.gameMode === 'power' || body.gameMode === 'quicky'
                ? body.gameMode
                : body.gameMode === 'quick'
                    ? 'quicky'
                    : null;
        const joinPolicy =
            body.joinPolicy === 'open' || body.joinPolicy === 'invite' ? body.joinPolicy : null;
        const allowInspect = typeof body.allowInspect === 'boolean' ? body.allowInspect : null;
        const allowBetting = typeof body.allowBetting === 'boolean' ? body.allowBetting : null;

        const hasCoreOptionChange = swapFrom !== null || swapTo !== null || entryFee !== null || gameMode !== null;
        const hasPrivacyChange = allowInspect !== null || allowBetting !== null || joinPolicy !== null;

        let res = hasCoreOptionChange || !hasPrivacyChange
            ? await runLobbyRpc('lobby_update_options', {
                p_actor: actorWallet,
                p_match_id: matchId,
                p_swap_from: swapFrom,
                p_swap_to: swapTo,
                p_entry_fee: entryFee,
                p_game_mode: gameMode,
                p_join_policy: joinPolicy,
            })
            : { ok: true as const, matchId };

        if (res.ok && (allowInspect !== null || allowBetting !== null || (!hasCoreOptionChange && joinPolicy !== null))) {
            res = await runLobbyRpc('lobby_update_privacy_settings', {
                p_actor: actorWallet,
                p_match_id: matchId,
                p_join_policy: joinPolicy,
                p_allow_inspect: allowInspect,
                p_allow_betting: allowBetting,
            });
        }

        await notifyRoomLobbySync(matchId);
        if (res.ok) {
            const lobby = res.lobbyState as {
                roomCode?: string;
                joinPolicy?: string;
                gameMode?: string;
                matchType?: string;
                entryFee?: number;
                allowInspect?: boolean;
                allowBetting?: boolean;
                slots?: Array<{ status?: string }>;
            } | undefined;
            const effectivePolicy = lobby?.joinPolicy ?? joinPolicy;
            void broadcastArenaDirectoryDelta({
                event: effectivePolicy === 'invite' ? 'room_removed' : 'room_upsert',
                matchId,
                roomCode: lobby?.roomCode,
                lifecycleStatus: 'forming',
                seatedCount: lobby?.slots?.filter((s) => s.status === 'joined').length,
                maxSeats: lobby?.slots?.length,
                gameMode: lobby?.gameMode,
                matchShape: lobby?.matchType,
                entryFee: lobby?.entryFee,
                allowInspect: lobby?.allowInspect,
                allowBetting: lobby?.allowBetting,
                traceId,
            });
        }
        return lobbyRpcResponse(res);
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update lobby options';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
