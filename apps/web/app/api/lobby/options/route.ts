import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import {
    enrichLobbyState,
    lobbyRpcResponse,
    notifyRoomLobbySync,
    parseFreeTurnTimerSecs,
    runLobbyRpc,
} from '@/lib/lobby/lobbyServer';
import { broadcastArenaDirectoryDelta } from '@3077/server/realtime/serverBroadcast';
import { extractTraceId } from '@3077/client/latencyTrace';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';
import { ENTRY_FEE_TIERS } from '@3077/engine/entryFeeDial';

const lobbyOptionsSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        matchId: z.string().trim().min(1).max(128),
        swapFrom: z.union([z.number(), z.string()]).optional().nullable(),
        swapTo: z.union([z.number(), z.string()]).optional().nullable(),
        entryFee: z.union([z.number(), z.string()]).optional().nullable(),
        gameMode: z.string().optional().nullable(),
        joinPolicy: z.string().optional().nullable(),
        allowInspect: z.boolean().optional().nullable(),
        allowBetting: z.boolean().optional().nullable(),
        turnTimerSecs: z.union([z.number(), z.string()]).optional().nullable(),
        botDifficulty: z.enum(['rookie', 'pro', 'master']).optional().nullable(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, lobbyOptionsSchema);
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
        // T2-B18: Guard against Number(null) === 0 and Number('') === 0 coercion
        const parseOptInt = (v: unknown): number | null => {
            if (v === undefined || v === null || String(v).trim() === '') return null;
            const n = Number(v);
            return Number.isSafeInteger(n) ? n : null;
        };
        const swapFrom = parseOptInt(body.swapFrom);
        const swapTo = parseOptInt(body.swapTo);
        const hasEntryFeeParam = body.entryFee !== undefined && body.entryFee !== null && String(body.entryFee).trim() !== '';
        const entryFee = hasEntryFeeParam ? Number(body.entryFee) : null;
        if (entryFee !== null) {
            if (!Number.isSafeInteger(entryFee) || entryFee < 0 || !(ENTRY_FEE_TIERS as readonly number[]).includes(entryFee)) {
                return NextResponse.json({ error: 'entryFee must be a supported integer tier' }, { status: 400 });
            }
            if (entryFee > 0) {
                const compliance = await requirePaidPlayCompliance(request, actorWallet, 'paidPools');
                if (!compliance.ok) {
                    return complianceErrorResponse(compliance);
                }
            }
        }
        const gameMode =
            body.gameMode === 'classic' || body.gameMode === 'power' || body.gameMode === 'quicky' || body.gameMode === 'snakes' || body.gameMode === 'ctf'
                ? body.gameMode
                : body.gameMode === 'quick'
                    ? 'quicky'
                    : null;
        const joinPolicy =
            body.joinPolicy === 'open' || body.joinPolicy === 'invite' ? body.joinPolicy : null;
        const allowInspect = typeof body.allowInspect === 'boolean' ? body.allowInspect : null;
        const allowBetting = typeof body.allowBetting === 'boolean' ? body.allowBetting : null;

        const hasTurnTimerParam =
            body.turnTimerSecs !== undefined &&
            body.turnTimerSecs !== null &&
            String(body.turnTimerSecs).trim() !== '';
        const turnTimerSecs = parseFreeTurnTimerSecs(body.turnTimerSecs);
        if (hasTurnTimerParam && turnTimerSecs === null) {
            return NextResponse.json(
                { error: 'turnTimerSecs must be 10, 15, or 20' },
                { status: 400 },
            );
        }
        const botDifficulty =
            body.botDifficulty === 'rookie' || body.botDifficulty === 'pro' || body.botDifficulty === 'master'
                ? body.botDifficulty
                : null;

        const hasCoreOptionChange = swapFrom !== null || swapTo !== null || entryFee !== null || gameMode !== null;
        const hasPrivacyChange = allowInspect !== null || allowBetting !== null || joinPolicy !== null;
        const hasFreeMetaChange = turnTimerSecs !== null || botDifficulty !== null;

        let res = hasCoreOptionChange || (!hasPrivacyChange && !hasFreeMetaChange)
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

        let matchMetadata: Record<string, unknown> | null = null;
        let matchEntryFee: number | null = null;
        const db = serviceDb();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic JSONB metadata column update
        const adminDb = db as any;

        if (res.ok && hasFreeMetaChange) {
            const { data: matchRow, error: fetchErr } = await adminDb
                .from('matches')
                .select('entry_fee, lifecycle_status, origin, participants, metadata')
                .eq('id', matchId)
                .maybeSingle();

            if (fetchErr || !matchRow) {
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
            const effectiveFee = Number(matchRow.entry_fee ?? 0);
            if (effectiveFee > 0 || matchRow.origin === 'clan_war') {
                return NextResponse.json(
                    {
                        ok: false,
                        error: 'FREE_MODE_ONLY',
                        message: 'Custom turn timers and bot settings are available only in free entry rooms.',
                    },
                    { status: 403 },
                );
            }

            const nextMeta: Record<string, unknown> = {
                ...existingMeta,
                ...(turnTimerSecs !== null ? { turnTimerSecs } : {}),
                ...(botDifficulty !== null ? { botDifficulty } : {}),
            };
            const { error: updErr } = await adminDb
                .from('matches')
                .update({ metadata: nextMeta })
                .eq('id', matchId)
                .eq('lifecycle_status', 'forming');

            if (updErr) {
                return NextResponse.json({ ok: false, error: updErr.message || 'Failed to save room settings' }, { status: 500 });
            }

            matchMetadata = nextMeta;
            matchEntryFee = effectiveFee;

            if (!res.lobbyState) {
                const rebuilt = await adminDb.rpc('lobby_build_state', { p_match_id: matchId, p_include_secret: true });
                if (rebuilt.data) {
                    res = { ...res, ok: true, matchId, lobbyState: rebuilt.data };
                }
            }
        } else if (res.ok && res.lobbyState) {
            const { data: metaRow } = await adminDb
                .from('matches')
                .select('entry_fee, metadata')
                .eq('id', matchId)
                .maybeSingle();
            if (metaRow) {
                matchMetadata = (metaRow.metadata && typeof metaRow.metadata === 'object'
                    ? metaRow.metadata
                    : null) as Record<string, unknown> | null;
                matchEntryFee = Number(metaRow.entry_fee ?? 0);
            }
        }

        if (res.ok && res.lobbyState && typeof res.lobbyState === 'object') {
            res = {
                ...res,
                lobbyState: enrichLobbyState(
                    res.lobbyState as Record<string, unknown>,
                    matchMetadata,
                    matchEntryFee,
                ),
            };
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
