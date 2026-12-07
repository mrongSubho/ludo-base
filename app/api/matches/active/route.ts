import { NextResponse } from 'next/server';
import { requireSessionWallet, serviceDb } from '@/lib/serverAuth';
import { isSeatInTier1Afk, isSeatPermanentlyLocked, normalizeSeatAfkStats } from '@/lib/afkPolicy';
import type { ColorCorner, GameState, KickReason, PlayerColor } from '@/lib/types';

export type MatchLifecycleStatus =
    | 'forming'
    | 'reserved'
    | 'joining'
    | 'active'
    | 'finished'
    | 'aborted'
    | 'expired';

export interface ActiveMatchSummary {
    matchId: string;
    roomCode: string | null;
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    playerCount: '1v1' | '2v2' | '4P';
    seatColor: PlayerColor;
    seatStatus: 'active' | 'tier1_afk' | 'kicked';
    lifecycleStatus?: MatchLifecycleStatus;
    joinDeadlineAt?: number | null;
    afkTriggers: number;
    afkDeadlineAt: number | null;
    afkWindowMs: number | null;
    kickReason: KickReason | null;
    initialBoardConfig?: {
        players: NonNullable<GameState['initialBoardConfig']>['players'];
        colorCorner: ColorCorner;
    };
    isOffline?: boolean;
    serverNow: number;
}

const RECENT_KICK_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * GET /api/matches/active
 * Returns the caller's most recent in-progress online match (or recently kicked
 * match) so a browser reload/reopen can present a Rejoin / Kicked popup.
 */
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const expectedWallet = searchParams.get('walletAddress') || undefined;
        const hintMatchId = searchParams.get('matchId') || undefined;

        const wallet = await requireSessionWallet(request, { scope: 'app', expectedWallet });
        if (!wallet) {
            return NextResponse.json({ error: 'Valid app session required' }, { status: 401 });
        }

        const lowWallet = wallet.toLowerCase();
        const db = serviceDb();

        const { data: seats, error: seatsErr } = await db
            .from('match_seats')
            .select('match_id, color, assigned_at, seat_status')
            .eq('wallet_address', lowWallet)
            .order('assigned_at', { ascending: false })
            .limit(8);

        if (seatsErr) {
            return NextResponse.json({ error: seatsErr.message }, { status: 500 });
        }

        const seatRows = (seats ?? []) as Array<{
            match_id: string;
            color: PlayerColor;
            assigned_at: string;
            seat_status?: string;
        }>;
        if (seatRows.length === 0) {
            return NextResponse.json({ activeMatch: null });
        }

        const candidateIds = Array.from(
            new Set([
                ...(hintMatchId && seatRows.some((s) => s.match_id === hintMatchId) ? [hintMatchId] : []),
                ...seatRows.map((s) => s.match_id),
            ]),
        );

        const [{ data: stateRows }, { data: matchRows }] = await Promise.all([
            db
                .from('match_states')
                .select('match_id, room_code, state, updated_at')
                .in('match_id', candidateIds),
            db
                .from('matches')
                .select('id, winner_address, finished_at, game_mode, match_shape, room_code, lifecycle_status, join_deadline_at, expires_at')
                .in('id', candidateIds),
        ]);

        const stateByMatch = new Map<string, { room_code?: string; state?: GameState; updated_at?: string }>();
        for (const r of (stateRows ?? []) as unknown as Array<{ match_id: string; room_code?: string; state?: GameState; updated_at?: string }>) {
            stateByMatch.set(r.match_id, r);
        }

        const matchById = new Map<
            string,
            {
                id: string;
                winner_address?: string | null;
                finished_at?: string | null;
                game_mode?: string;
                match_shape?: string;
                room_code?: string;
                lifecycle_status?: MatchLifecycleStatus;
                join_deadline_at?: string | null;
                expires_at?: string | null;
            }
        >();
        for (const m of (matchRows ?? []) as unknown as Array<{
            id: string;
            winner_address?: string | null;
            finished_at?: string | null;
            game_mode?: string;
            match_shape?: string;
            room_code?: string;
            lifecycle_status?: MatchLifecycleStatus;
            join_deadline_at?: string | null;
            expires_at?: string | null;
        }>) {
            matchById.set(m.id, m);
        }

        const now = Date.now();

        for (const id of candidateIds) {
            const seat = seatRows.find((s) => s.match_id === id);
            if (!seat) continue;
            const stateRow = stateByMatch.get(id);
            const matchRow = matchById.get(id);
            const st = stateRow?.state;
            const lifecycleStatus = matchRow?.lifecycle_status;

            if (matchRow?.winner_address || matchRow?.finished_at) continue;
            if (lifecycleStatus === 'finished' || lifecycleStatus === 'aborted' || lifecycleStatus === 'expired') continue;
            if (seat.seat_status === 'left' || seat.seat_status === 'completed' || seat.seat_status === 'expired') continue;

            const isPreStartOrEarlyActive =
                lifecycleStatus === 'forming' ||
                lifecycleStatus === 'reserved' ||
                lifecycleStatus === 'joining' ||
                lifecycleStatus === 'active';

            if (!st) {
                if (!isPreStartOrEarlyActive) continue;
                const deadlineIso = matchRow?.join_deadline_at || matchRow?.expires_at || null;
                const deadlineMs = deadlineIso ? Date.parse(deadlineIso) : NaN;
                if (Number.isFinite(deadlineMs) && deadlineMs <= now) continue;

                const activeMatch: ActiveMatchSummary = {
                    matchId: id,
                    roomCode: matchRow?.room_code || null,
                    gameMode: (matchRow?.game_mode || 'power') as 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf',
                    playerCount: (matchRow?.match_shape || '4P') as '1v1' | '2v2' | '4P',
                    seatColor: seat.color,
                    seatStatus: 'active',
                    lifecycleStatus,
                    joinDeadlineAt: Number.isFinite(deadlineMs) ? deadlineMs : null,
                    afkTriggers: 0,
                    afkDeadlineAt: null,
                    afkWindowMs: null,
                    kickReason: null,
                    serverNow: now,
                };
                return NextResponse.json({ activeMatch });
            }

            if (st.winner || st.abortReason || st.status === 'finished') continue;

            const seatAfk = normalizeSeatAfkStats(st.afkStats?.[seat.color]);
            const kicked = isSeatPermanentlyLocked(seatAfk) || seat.seat_status === 'kicked';
            const updatedAtMs = stateRow?.updated_at ? Date.parse(stateRow.updated_at) : 0;

            if (kicked) {
                if (seatAfk.kickReason === 'explicit_leave') continue;
                if (updatedAtMs > 0 && now - updatedAtMs > RECENT_KICK_WINDOW_MS) continue;
            }

            const tier1 = !kicked && isSeatInTier1Afk(seatAfk);
            const joinDeadlineMs = matchRow?.join_deadline_at ? Date.parse(matchRow.join_deadline_at) : NaN;
            const activeMatch: ActiveMatchSummary = {
                matchId: id,
                roomCode: stateRow?.room_code || matchRow?.room_code || null,
                gameMode: (st.gameMode || matchRow?.game_mode || 'power') as 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf',
                playerCount: (st.playerCount || matchRow?.match_shape || '4P') as '1v1' | '2v2' | '4P',
                seatColor: seat.color,
                seatStatus: kicked ? 'kicked' : tier1 ? 'tier1_afk' : 'active',
                ...(lifecycleStatus ? { lifecycleStatus } : {}),
                ...(Number.isFinite(joinDeadlineMs) ? { joinDeadlineAt: joinDeadlineMs } : {}),
                afkTriggers: Number(seatAfk.afkTriggers ?? seatAfk.totalTriggers ?? 0),
                afkDeadlineAt: typeof seatAfk.afkDeadlineAt === 'number' ? seatAfk.afkDeadlineAt : null,
                afkWindowMs: typeof seatAfk.afkWindowMs === 'number' ? seatAfk.afkWindowMs : null,
                kickReason: seatAfk.kickReason ?? null,
                initialBoardConfig: st.initialBoardConfig?.players?.length && st.initialBoardConfig?.colorCorner
                    ? {
                          players: st.initialBoardConfig.players,
                          colorCorner: st.initialBoardConfig.colorCorner,
                      }
                    : undefined,
                serverNow: now,
            };

            return NextResponse.json({ activeMatch });
        }

        return NextResponse.json({ activeMatch: null });
    } catch (err: unknown) {
        console.error('[matches/active] unexpected error:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Failed to inspect active match' },
            { status: 500 },
        );
    }
}
