/* eslint-disable @typescript-eslint/no-explicit-any -- lint burn-down quarantine 2026-09-23 */
import { NextResponse } from 'next/server';
import { requireSessionWallet, requireAppSession, serviceDb } from '@3077/server/serverAuth';

/**
 * GET /api/matchmaking/status?ticketId=…&walletAddress=…
 * GET /api/matchmaking/status?matchId=…&walletAddress=…
 * Session-gated ticket poll. Returns validation_token for the OWNER only —
 * the token is secret material (no anon column grant), so polling must go
 * through here, never direct from the browser. The matchId form returns the
 * matched roster for deterministic host resolution (caller must be a
 * participant).
 */
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const ticketId = searchParams.get('ticketId');
        const matchId = searchParams.get('matchId');
        // P3: the session never travels in the query string. A URL is a bearer
        // credential in a place that gets logged, so the only accepted forms are
        // the `x-session-id` header and `Authorization: Bearer`.
        let sessionId = request.headers.get('x-session-id');
        const authHeader = request.headers.get('authorization') || '';
        if (!sessionId && authHeader.toLowerCase().startsWith('bearer ')) {
            sessionId = authHeader.slice(7).trim();
        }
        const expectedWallet = searchParams.get('walletAddress') || undefined;
        let wallet = await requireSessionWallet(request, { scope: 'app', expectedWallet });
        if (!wallet && sessionId) {
            wallet = await requireAppSession(expectedWallet, sessionId);
        }
        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
        if ((!ticketId || ticketId === 'undefined') && !matchId) {
            return NextResponse.json({ error: 'Missing or invalid ticketId/matchId' }, { status: 400 });
        }

        const db = serviceDb();
        // Caller-scoped assignment lookup by matchId
        if (matchId && (!ticketId || ticketId === 'undefined')) {
            const [{ data: seatRow }, { data: matchRow }, { data: roster, error: rosterError }] = await Promise.all([
                db
                    .from('match_seats')
                    .select('color, seat_status')
                    .eq('match_id', matchId)
                    .eq('wallet_address', wallet)
                    .maybeSingle(),
                db
                    .from('matches')
                    .select('participants, room_code, lifecycle_status, join_deadline_at')
                    .eq('id', matchId)
                    .maybeSingle(),
                db
                    .from('matchmaking_queue')
                    .select('player_id')
                    .eq('match_id', matchId),
            ]);
            if (rosterError) throw rosterError;
            let players = [...new Set((roster || []).map(r => String(r.player_id || '').toLowerCase()).filter(Boolean))];
            if (players.length < 2 && Array.isArray(matchRow?.participants)) {
                players = [...new Set(matchRow.participants.map(p => String(p || '').toLowerCase()).filter(Boolean))];
            }
            if (!players.includes(wallet) && !seatRow) {
                return NextResponse.json({ error: 'Not a participant' }, { status: 403 });
            }
            return NextResponse.json({
                status: 'matched',
                match_id: matchId,
                room_code: matchRow?.room_code ?? null,
                seat_color: seatRow?.color ?? null,
                lifecycle_status: matchRow?.lifecycle_status ?? null,
                join_deadline_at: matchRow?.join_deadline_at ?? null,
                players,
            });
        }
        // 1. Primary check by specific ticket ID (must belong to the session wallet).
        // Unreachable via the guards above; kept as a fail-closed type guard.
        if (!ticketId) return NextResponse.json({ error: 'Missing or invalid ticketId/matchId' }, { status: 400 });
        const { data, error } = await db
            .from('matchmaking_queue')
            .select('id, status, match_id, room_code, validation_token, player_id, created_at, expires_at')
            .eq('id', ticketId)
            .maybeSingle();
        if (error) throw error;

        let ticket = data && data.player_id?.toLowerCase() === wallet ? data : null;

        // A matched ticket older than 10 minutes is stale — never dispatch it.
        // Missing/unparseable timestamps fail closed (treated as stale).
        const isStaleMatch = (row: { created_at?: string | null }) => {
            const t = row?.created_at ? Date.parse(row.created_at) : NaN;
            return !Number.isFinite(t) || Date.now() - t > 10 * 60 * 1000;
        };

        // 2. Secondary fallback: recent matched tickets for this wallet,
        // preferring the polled ticket's lineage (same match_id) so a poll
        // can't pair with a stale match from an older search. Stale
        // candidates fall through to `searching` rather than dispatching.
        if (!ticket || ticket.status !== 'matched') {
            const { data: candidates, error: fbError } = await db
                .from('matchmaking_queue')
                .select('id, status, match_id, room_code, validation_token, player_id, created_at, expires_at')
                .eq('player_id', wallet)
                .eq('status', 'matched')
                .order('created_at', { ascending: false })
                .limit(5);
            if (fbError) throw fbError;
            const fresh = (candidates || []).filter(c => !isStaleMatch(c));
            const lineageId = ticket?.match_id ?? null;
            const picked = (lineageId ? fresh.find(c => c.match_id === lineageId) : undefined) ?? fresh[0] ?? null;
            if (picked) ticket = picked;
        }

        if (!ticket) return NextResponse.json({ status: 'searching' });
        if (ticket.status === 'searching') {
            const expiresMs = ticket.expires_at ? Date.parse(ticket.expires_at) : NaN;
            // T2-B21: Never resurrect an already-expired ticket; only renew active tickets.
            if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
                return NextResponse.json({ status: 'expired' });
            }
            if (Number.isFinite(expiresMs) && expiresMs - Date.now() < 15 * 1000) {
                await db
                    .from('matchmaking_queue')
                    .update({ expires_at: new Date(Date.now() + 30 * 1000).toISOString() })
                    .eq('id', ticket.id)
                    .eq('status', 'searching');
            }
        }
        if (ticket.status === 'matched' && isStaleMatch(ticket)) {
            return NextResponse.json({ status: 'searching' });
        }

        // Ensure matched ticket has a validation_token (inheriting from match sibling or minting)
        if (ticket.status === 'matched' && ticket.match_id && !ticket.validation_token) {
            const { data: sibling } = await db
                .from('matchmaking_queue')
                .select('validation_token')
                .eq('match_id', ticket.match_id)
                .not('validation_token', 'is', null)
                .limit(1)
                .maybeSingle();

            const tokenToUse = sibling?.validation_token ?? [...crypto.getRandomValues(new Uint8Array(16))]
                .map(b => b.toString(16).padStart(2, '0')).join('');

            ticket.validation_token = tokenToUse;
            if (ticket.match_id) {
                await db
                    .from('matchmaking_queue')
                    .update({ validation_token: tokenToUse })
                    .eq('match_id', ticket.match_id)
                    .is('validation_token', null);
            }
        }

        // Caller-scoped assignment details (seatColor, lifecycleStatus, joinDeadlineAt)
        let seatColor: string | null = null;
        let lifecycleStatus: string | null = null;
        let joinDeadlineAt: string | null = null;
        let players: string[] = [];

        const isMatchedLike =
            ticket.status === 'matched' || ticket.status === 'joining' || ticket.status === 'joined';

        if (isMatchedLike && ticket.match_id) {
            const [{ data: seatRow }, { data: matchRow }, { data: roster }] = await Promise.all([
                db
                    .from('match_seats')
                    .select('color, seat_status')
                    .eq('match_id', ticket.match_id)
                    .eq('wallet_address', wallet)
                    .maybeSingle(),
                db
                    .from('matches')
                    .select('participants, lifecycle_status, join_deadline_at')
                    .eq('id', ticket.match_id)
                    .maybeSingle(),
                db
                    .from('matchmaking_queue')
                    .select('player_id')
                    .eq('match_id', ticket.match_id),
            ]);

            seatColor = seatRow?.color ?? null;
            lifecycleStatus = matchRow?.lifecycle_status ?? null;
            joinDeadlineAt = matchRow?.join_deadline_at ?? null;

            players = [...new Set((roster || []).map(r => String(r.player_id || '').toLowerCase()).filter(Boolean))];
            if (players.length < 2 && Array.isArray(matchRow?.participants)) {
                players = [...new Set(matchRow.participants.map(p => String(p || '').toLowerCase()).filter(Boolean))];
            }
        }
        return NextResponse.json({
            status: ticket.status,
            match_id: ticket.match_id,
            room_code: ticket.room_code,
            seat_color: seatColor,
            lifecycle_status: lifecycleStatus,
            join_deadline_at: joinDeadlineAt,
            validation_token: ticket.validation_token ?? null,
            players,
        });
    } catch (err: any) {
        console.error('❌ [Matchmaking] Status Error:', err.message || err);
        return NextResponse.json({ error: err.message || 'Status check failed' }, { status: 500 });
    }
}
