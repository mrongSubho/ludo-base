import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { isBlockedBetween } from '@3077/server/moderation';
import { extractTraceId, formatServerTiming } from '@3077/client/latencyTrace';
import { broadcastInviteSignal } from '@3077/server/realtime/serverBroadcast';

const lobbyInviteSchema = z
    .object({
        hostAddress: z.string().optional(),
        sessionId: z.string().optional(),
        guestAddress: z.string().trim().min(1).max(128),
        matchId: z.string().max(128).optional(),
        roomCode: z.string().max(24).optional(),
        seatColor: z.string().optional(),
        matchType: z.string().optional(),
        validationToken: z.string().max(128).optional(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    const apiStart = performance.now();
    try {
        const parsed = await parseJsonBody(request, lobbyInviteSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data as Record<string, unknown>;
        const traceId = extractTraceId(request, body.traceId);
        const session = await requireSession(request, 'app', 'lobby.manage');
        const wallet =
            session?.wallet ||
            (body.hostAddress && body.sessionId
                ? await requireAppSession(body.hostAddress, body.sessionId)
                : null);

        if (!wallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = await checkRateLimitShared(rateKey('lobby:invite', wallet), 20, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many invite requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const guestAddress = typeof body.guestAddress === 'string' ? body.guestAddress.trim().toLowerCase() : '';
        const matchIdInput = typeof body.matchId === 'string' && body.matchId.trim() ? body.matchId.trim() : null;
        const roomCodeInput = typeof body.roomCode === 'string' && body.roomCode.trim() ? body.roomCode.trim().toUpperCase() : null;

        if (!guestAddress) {
            return NextResponse.json({ error: 'guestAddress required' }, { status: 400 });
        }
        if (!matchIdInput && !roomCodeInput) {
            return NextResponse.json({ error: 'matchId or roomCode required' }, { status: 400 });
        }

        const db = serviceDb();

        // Bind invite strictly to an active 'forming' match where sender is the lobby host
        let matchQuery = db
            .from('matches')
            .select('id, room_code, match_shape, game_mode, entry_fee, lifecycle_status, metadata, expires_at, participants')
            .eq('lifecycle_status', 'forming');

        if (matchIdInput) {
            matchQuery = matchQuery.eq('id', matchIdInput);
        } else if (roomCodeInput) {
            matchQuery = matchQuery.eq('room_code', roomCodeInput);
        }

        const { data: matchRow } = await matchQuery.maybeSingle();
        if (!matchRow) {
            return NextResponse.json({ error: 'Forming lobby not found' }, { status: 404 });
        }

        const metadata = (matchRow.metadata || {}) as Record<string, unknown>;
        const hostWallet =
            typeof metadata.hostWallet === 'string' && metadata.hostWallet.trim()
                ? metadata.hostWallet.trim().toLowerCase()
                : Array.isArray(matchRow.participants) && matchRow.participants[0]
                    ? String(matchRow.participants[0]).toLowerCase()
                    : null;
        if (!hostWallet || hostWallet !== wallet.toLowerCase()) {
            return NextResponse.json({ error: 'Only the lobby host can send invites' }, { status: 403 });
        }

        const { data: senderSeat } = await db
            .from('match_seats')
            .select('color, seat_status')
            .eq('match_id', matchRow.id)
            .ilike('wallet_address', wallet)
            .in('seat_status', ['reserved', 'joined'])
            .maybeSingle();

        if (!senderSeat) {
            return NextResponse.json({ error: 'Sender is not seated in this forming lobby' }, { status: 403 });
        }

        if (await isBlockedBetween(db, wallet, guestAddress)) {
            return NextResponse.json({ error: 'Cannot invite a blocked player' }, { status: 403 });
        }

        const roomSecret = typeof metadata.roomSecret === 'string' ? metadata.roomSecret : null;
        const requestedColor =
            body.seatColor === 'green' || body.seatColor === 'red' || body.seatColor === 'yellow' || body.seatColor === 'blue'
                ? body.seatColor
                : null;
        const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

        await Promise.all([
            db
                .from('players')
                .upsert({ wallet_address: guestAddress }, { onConflict: 'wallet_address', ignoreDuplicates: true }),
            db
                .from('players')
                .update({ status: 'Online', last_seen_at: new Date().toISOString() })
                .eq('wallet_address', wallet),
        ]);

        const dbStart = performance.now();
        const { data: inserted, error } = await db
            .from('game_invites')
            .insert({
                match_id: matchRow.id,
                room_code: matchRow.room_code || roomCodeInput || '',
                host_address: wallet,
                guest_address: guestAddress,
                match_type: matchRow.match_shape || (typeof body.matchType === 'string' ? body.matchType : '2v2'),
                entry_fee: Number(matchRow.entry_fee ?? 0),
                status: 'pending',
                seat_color: requestedColor,
                validation_token: roomSecret || (typeof body.validationToken === 'string' ? body.validationToken : null),
                expires_at: expiresAt,
            })
            .select('id, match_id, room_code, expires_at')
            .single();
        const dbMs = performance.now() - dbStart;

        if (error) {
            return NextResponse.json({ error: error.message }, { status: 400 });
        }

        const sentAt = Date.now();
        void broadcastInviteSignal(guestAddress, {
            type: 'created',
            inviteId: inserted?.id,
            matchId: matchRow.id,
            roomCode: matchRow.room_code || roomCodeInput || undefined,
            traceId,
            sentAt,
        });

        const apiMs = performance.now() - apiStart;
        return NextResponse.json(
            {
                ok: true,
                inviteId: inserted?.id,
                matchId: matchRow.id,
                roomCode: matchRow.room_code,
                expiresAt,
                traceId,
                sentAt,
            },
            {
                headers: {
                    'X-Trace-Id': traceId,
                    'Server-Timing': formatServerTiming({ db: dbMs, api: apiMs }),
                },
            },
        );
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to send invite';
        return NextResponse.json({ error: msg }, { status: 400 });
    }
}
