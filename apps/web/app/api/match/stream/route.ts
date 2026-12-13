/* eslint-disable @typescript-eslint/no-unused-vars -- lint burn-down quarantine 2026-09-23 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { buildStreamMessage, isFreshIssuedAt } from '@3077/protocol/matchProof';
import { parseJsonBody } from '@/lib/apiValidation';

const matchStreamSchema = z
    .object({
        matchId: z.string().trim().min(1).max(128),
        roomCode: z.string().trim().min(1).max(64),
        hostAddress: z.string().optional().nullable(),
        enabled: z.boolean().optional(),
        message: z.string().optional(),
        signature: z.string().optional(),
        issuedAt: z.string().optional(),
    })
    .passthrough();
import { verifyPersonalSign } from '@3077/web3/walletVerify';
import { serviceDb, requireSession } from '@3077/server/serverAuth';
import {
    SPECTATOR_BET_WINDOW_DEFAULT_SEC,
    computeBetWindowBounds,
    isBetWindowOpen,
} from '@3077/server/spectatorBetting';

/** Service-role DB — host proof is a wallet signature, not an app session. Throws loudly when unconfigured. */
function db() {
    return serviceDb();
}

/** Bound hanging Supabase calls so the route cannot stall the platform. */
async function withTimeout<T>(p: PromiseLike<T>, ms: number, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            Promise.resolve(p),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * Host go-live / stop-live.
 * Live DB primary key is match_id (room_code is required text, not unique).
 * Stream on  → upsert live row + matches.streaming_enabled
 * Stream off → delete live row + streaming_enabled false
 */
export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, matchStreamSchema);
        if (!parsed.ok) return parsed.response;
        const { matchId, roomCode, hostAddress, enabled, message, signature, issuedAt } = parsed.data;

        if (!matchId) {
            return NextResponse.json({ error: 'Missing matchId' }, { status: 400 });
        }
        if (!roomCode) {
            return NextResponse.json({ error: 'Missing roomCode' }, { status: 400 });
        }

        const sb = db();
        const { data: match, error: matchLookupError } = await sb.from('matches')
            .select('id, room_code, participants, finished_at, winner_address')
            .eq('id', matchId).maybeSingle();
        if (matchLookupError) return NextResponse.json({ error: matchLookupError.message }, { status: 500 });
        if (!match) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
        if (String(match.room_code || '') !== String(roomCode)) {
            return NextResponse.json({ error: 'Room does not match canonical match' }, { status: 403 });
        }
        const canonicalHost = String(match.participants?.[0] || '').toLowerCase();
        if (!canonicalHost) {
            return NextResponse.json({ error: 'Match has no canonical host' }, { status: 403 });
        }
        const session = (await requireSession(request, { scope: 'match', matchId: String(matchId) })) ||
                        (await requireSession(request, { scope: 'app' }));
        const hasSignatureProof = Boolean(message && signature && issuedAt && hostAddress);

        if (!session && !hasSignatureProof) {
            return NextResponse.json({ error: 'Session or host signature required' }, { status: 401 });
        }

        if (hasSignatureProof && message && signature && issuedAt && hostAddress) {
            if (String(hostAddress).toLowerCase() !== canonicalHost ||
                !isFreshIssuedAt(issuedAt) ||
                message !== buildStreamMessage({ matchId: String(matchId), roomCode: String(roomCode), hostAddress: canonicalHost, enabled: !!enabled, issuedAt })) {
                return NextResponse.json({ error: 'Invalid host proof' }, { status: 401 });
            }
            const verdict = await verifyPersonalSign({
                address: canonicalHost,
                message,
                signature,
            });
            if (!verdict.ok) {
                return NextResponse.json(
                    { error: 'Invalid host signature', code: verdict.code },
                    { status: 401 },
                );
            }
        } else if (!session || session.wallet.toLowerCase() !== canonicalHost) {
            return NextResponse.json({ error: 'Only the canonical match host may toggle streaming' }, { status: 403 });
        }

        // Never open or modify a betting window after a match outcome is already decided.
        const { data: stateRow } = await sb
            .from('match_states')
            .select('state')
            .eq('match_id', matchId)
            .maybeSingle();
        const stateWinner = (stateRow?.state as { winner?: unknown } | null)?.winner;
        const isMatchDecided = Boolean(match.finished_at || match.winner_address || stateWinner);
        const recovered = canonicalHost;

        const { error: matchError } = await withTimeout(
            sb.from('matches')
                .update({ streaming_enabled: !!enabled })
                .eq('id', matchId),
            12_000,
            'matches.update'
        );

        if (matchError) {
            console.error('❌ [API] matches.streaming_enabled:', matchError);
            return NextResponse.json({ error: matchError.message }, { status: 500 });
        }

        if (enabled) {
            if (isMatchDecided) {
                return NextResponse.json({ error: 'Cannot open stream or betting window on a finished match' }, { status: 409 });
            }
            const { data: existingLive } = await sb
                .from('live_matches')
                .select('bet_window_status, current_bet_type, window_opened_at, window_closed_at, spectator_count')
                .eq('match_id', matchId)
                .maybeSingle();

            const nowIso = new Date().toISOString();
            const bounds = computeBetWindowBounds(Date.now(), SPECTATOR_BET_WINDOW_DEFAULT_SEC);

            // Preserve any previously opened window so toggling stream never re-opens or extends a closed window.
            const hasWindow = Boolean(existingLive?.window_opened_at);
            const windowStatus = hasWindow
                ? existingLive?.bet_window_status === 'settled'
                    ? 'settled'
                    : isBetWindowOpen({
                          status: existingLive?.bet_window_status,
                          windowClosedAt: existingLive?.window_closed_at,
                      })
                      ? 'open'
                      : 'closed'
                : 'open';

            const { error: liveError } = await withTimeout(
                sb.from('live_matches')
                    .upsert({
                        match_id: matchId,
                        room_code: String(roomCode),
                        host_address: canonicalHost,
                        bet_window_status: windowStatus,
                        current_bet_type: existingLive?.current_bet_type || 'winner',
                        window_opened_at: existingLive?.window_opened_at || bounds.windowOpenedAt,
                        window_closed_at: existingLive?.window_closed_at || bounds.windowClosedAt,
                        spectator_count: existingLive?.spectator_count ?? 0,
                        created_at: nowIso,
                        updated_at: nowIso,
                    }, { onConflict: 'match_id' }),
                12_000,
                'live_matches.upsert'
            );

            if (liveError) {
                console.error('❌ [API] live_matches upsert:', liveError);
                return NextResponse.json({ error: liveError.message }, { status: 500 });
            }
        } else {
            // Never DELETE the live_matches row (that would erase window_opened_at and allow re-opening a fresh 90s window).
            const nowIso = new Date().toISOString();
            const { error: liveError } = await withTimeout(
                sb.from('live_matches')
                    .update({ bet_window_status: 'closed', window_closed_at: nowIso, updated_at: nowIso })
                    .eq('match_id', matchId),
                12_000,
                'live_matches.close'
            );
            if (liveError) {
                console.error('❌ [API] live_matches close:', liveError);
            }
        }

        return NextResponse.json({ success: true, enabled: !!enabled, roomCode, matchId });
    } catch (err) {
        console.error('❌ [API] Unexpected error in /api/match/stream:', err);
        return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
}
