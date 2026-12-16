import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import {
    enrichLobbyState,
    LOBBY_SHAPE_COLORS,
    notifyRoomLobbySync,
} from '@/lib/lobby/lobbyServer';
import { broadcastArenaDirectoryDelta } from '@3077/server/realtime/serverBroadcast';
import { extractTraceId } from '@3077/client/latencyTrace';

const fillBotsSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        matchId: z.string().trim().min(1).max(128),
        slotIndex: z.union([z.number(), z.string()]).optional().nullable(),
        botDifficulty: z.enum(['rookie', 'pro', 'master']).optional(),
        clearBots: z.boolean().optional(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, fillBotsSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const session = await requireSession(request, 'app', 'lobby.manage');
        const actorWallet =
            session?.wallet ||
            (body.walletAddress && body.sessionId
                ? await requireAppSession(body.walletAddress, body.sessionId)
                : null);

        if (!actorWallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = await checkRateLimitShared(rateKey('lobby:fill-bots', actorWallet), 20, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many bot fill requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const matchId = body.matchId.trim();
        const traceId = extractTraceId(request, body.traceId);
        const db = serviceDb();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Supabase generated types omit dynamic metadata/match_seats columns
        const adminDb = db as any;

        const { data: matchRow, error: matchErr } = await adminDb
            .from('matches')
            .select('id, room_code, lifecycle_status, entry_fee, match_shape, game_mode, origin, participants, metadata')
            .eq('id', matchId)
            .maybeSingle();

        if (matchErr || !matchRow) {
            return NextResponse.json({ ok: false, error: 'LOBBY_NOT_FOUND' }, { status: 404 });
        }
        if (matchRow.lifecycle_status !== 'forming') {
            return NextResponse.json({ ok: false, error: 'LOBBY_NOT_FORMING' }, { status: 409 });
        }

        const existingMeta = (matchRow.metadata && typeof matchRow.metadata === 'object'
            ? matchRow.metadata
            : {}) as Record<string, unknown>;
        const hostWallet = String(
            existingMeta.hostWallet ||
            (Array.isArray(matchRow.participants) ? matchRow.participants[0] : '') ||
            '',
        ).toLowerCase();

        if (hostWallet !== actorWallet.toLowerCase()) {
            return NextResponse.json({ ok: false, error: 'ONLY_HOST_CAN_EDIT' }, { status: 403 });
        }

        const entryFee = Number(matchRow.entry_fee ?? 0);
        if (!Number.isFinite(entryFee) || entryFee > 0 || matchRow.origin === 'clan_war') {
            return NextResponse.json(
                {
                    ok: false,
                    error: 'BOT_FILL_FREE_ONLY',
                    message: 'AI bot fill is only allowed on free unranked squad rooms.',
                },
                { status: 403 },
            );
        }

        // Verify zero active vault stakes on this room
        if (matchRow.room_code) {
            const { data: roomStakes } = await adminDb
                .from('arena_match_stakes')
                .select('id')
                .eq('match_key', `room:${String(matchRow.room_code).trim()}`)
                .in('status', ['reserved', 'committed'])
                .limit(1);
            if (Array.isArray(roomStakes) && roomStakes.length > 0) {
                return NextResponse.json(
                    {
                        ok: false,
                        error: 'BOT_FILL_FREE_ONLY',
                        message: 'Cannot fill bots while a room has active Match Vault stakes.',
                    },
                    { status: 403 },
                );
            }
        }

        const shape = (matchRow.match_shape === '1v1' || matchRow.match_shape === '2v2' ? matchRow.match_shape : '4P') as
            | '1v1'
            | '2v2'
            | '4P';
        const colors = LOBBY_SHAPE_COLORS[shape];
        const nextDifficulty = body.botDifficulty ?? (existingMeta.botDifficulty === 'rookie' || existingMeta.botDifficulty === 'master' ? existingMeta.botDifficulty : 'pro');

        if (body.clearBots) {
            const { error: delErr } = await adminDb
                .from('match_seats')
                .delete()
                .eq('match_id', matchId)
                .eq('seat_kind', 'bot');
            if (delErr) {
                return NextResponse.json({ ok: false, error: delErr.message || 'Failed to clear bots' }, { status: 500 });
            }
        } else {
            const { data: seatedRows, error: seatErr } = await adminDb
                .from('match_seats')
                .select('seat_index, seat_status')
                .eq('match_id', matchId)
                .in('seat_status', ['invited', 'reserved', 'joined', 'joining', 'active']);

            if (seatErr) {
                return NextResponse.json({ ok: false, error: seatErr.message || 'Failed to inspect seats' }, { status: 500 });
            }

            const occupied = new Set<number>(
                (Array.isArray(seatedRows) ? seatedRows : []).map((r: { seat_index: number }) => Number(r.seat_index)),
            );

            const targetIndices: number[] = [];
            const requestedSlot =
                body.slotIndex !== undefined && body.slotIndex !== null && String(body.slotIndex).trim() !== ''
                    ? Number(body.slotIndex)
                    : null;

            if (requestedSlot !== null) {
                if (!Number.isSafeInteger(requestedSlot) || requestedSlot < 0 || requestedSlot >= colors.length) {
                    return NextResponse.json({ ok: false, error: 'INVALID_INPUT' }, { status: 400 });
                }
                if (!occupied.has(requestedSlot)) {
                    targetIndices.push(requestedSlot);
                }
            } else {
                for (let idx = 0; idx < colors.length; idx++) {
                    if (!occupied.has(idx)) targetIndices.push(idx);
                }
            }

            if (targetIndices.length > 0) {
                const shortId = matchId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'room';
                const rowsToInsert = targetIndices.map((slotIdx) => ({
                    match_id: matchId,
                    color: colors[slotIdx],
                    wallet_address: `bot:ai-${slotIdx}-${shortId}`,
                    seat_index: slotIdx,
                    seat_kind: 'bot',
                    seat_status: 'joined',
                    ready: true,
                }));

                const { error: insErr } = await adminDb
                    .from('match_seats')
                    .insert(rowsToInsert);
                if (insErr) {
                    return NextResponse.json({ ok: false, error: insErr.message || 'Failed to insert bot seats' }, { status: 500 });
                }
            }
        }

        const nextMeta: Record<string, unknown> = {
            ...existingMeta,
            botDifficulty: nextDifficulty,
            botBackfill: !body.clearBots,
            unranked: true,
        };
        await adminDb
            .from('matches')
            .update({ metadata: nextMeta })
            .eq('id', matchId)
            .eq('lifecycle_status', 'forming');

        const { data: rawLobby } = await adminDb.rpc('lobby_build_state', {
            p_match_id: matchId,
            p_include_secret: true,
        });

        const lobbyState = enrichLobbyState(
            (rawLobby && typeof rawLobby === 'object' ? rawLobby : null) as Record<string, unknown> | null,
            nextMeta,
            0,
        );

        await notifyRoomLobbySync(matchId);

        if (lobbyState && lobbyState.joinPolicy === 'open') {
            const slots = Array.isArray(lobbyState.slots) ? (lobbyState.slots as Array<{ status?: string }>) : [];
            void broadcastArenaDirectoryDelta({
                event: 'room_upsert',
                matchId,
                roomCode: typeof lobbyState.roomCode === 'string' ? lobbyState.roomCode : undefined,
                lifecycleStatus: 'forming',
                seatedCount: slots.filter((s) => s.status === 'joined').length,
                maxSeats: slots.length,
                gameMode: typeof lobbyState.gameMode === 'string' ? lobbyState.gameMode : undefined,
                matchShape: typeof lobbyState.matchType === 'string' ? lobbyState.matchType : undefined,
                entryFee: 0,
                allowInspect: typeof lobbyState.allowInspect === 'boolean' ? lobbyState.allowInspect : undefined,
                allowBetting: typeof lobbyState.allowBetting === 'boolean' ? lobbyState.allowBetting : undefined,
                traceId,
            });
        }

        return NextResponse.json({
            ok: true,
            matchId,
            lobbyState,
        });
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to fill squad bot seats';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
