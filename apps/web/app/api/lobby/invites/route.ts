import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const dismissInviteSchema = z
    .object({
        inviteId: z.string().max(128).optional(),
        roomCode: z.string().max(24).optional(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { extractTraceId } from '@3077/client/latencyTrace';
import { broadcastInviteSignal } from '@3077/server/realtime/serverBroadcast';

const INVITE_MAX_AGE_MS = 5 * 60_000;
const HOST_ONLINE_FRESHNESS_MS = 2 * 60_000;

export async function GET(request: Request) {
    try {
        const session = await requireSession(request, 'app');
        if (!session?.wallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const requestedWallet = searchParams.get('wallet')?.toLowerCase();
        if (requestedWallet && requestedWallet !== session.wallet) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const db = serviceDb();
        const nowMs = Date.now();

        const { data, error } = await db
            .from('game_invites')
            .select('id, match_id, room_code, host_address, match_type, entry_fee, seat_color, validation_token, status, created_at, expires_at, match:matches(lifecycle_status, game_mode, match_shape, expires_at)')
            .eq('guest_address', session.wallet)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(15);

        if (error) {
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const rows = data || [];
        if (rows.length === 0) {
            return NextResponse.json({ invites: [] });
        }

        const matchIds = Array.from(
            new Set(rows.map((r) => r.match_id).filter((id): id is string => typeof id === 'string' && id.length > 0)),
        );
        const hostWallets = Array.from(
            new Set(rows.map((r) => String(r.host_address || '').trim().toLowerCase()).filter(Boolean)),
        );

        const [seatsRes, hostsRes] = await Promise.all([
            matchIds.length > 0
                ? db
                      .from('match_seats')
                      .select('match_id, wallet_address, seat_status')
                      .in('match_id', matchIds)
                      .in('seat_status', ['reserved', 'joined'])
                : Promise.resolve({ data: [] as Array<{ match_id: string; wallet_address: string | null; seat_status: string }> }),
            hostWallets.length > 0
                ? db
                      .from('players')
                      .select('wallet_address, status, last_seen_at')
                      .in('wallet_address', hostWallets)
                : Promise.resolve({ data: [] as Array<{ wallet_address: string; status: string; last_seen_at: string }> }),
        ]);

        const seatedByMatch = new Map<string, Set<string>>();
        for (const s of seatsRes.data || []) {
            if (!s.match_id || !s.wallet_address) continue;
            let set = seatedByMatch.get(s.match_id);
            if (!set) {
                set = new Set();
                seatedByMatch.set(s.match_id, set);
            }
            set.add(s.wallet_address.toLowerCase());
        }

        const hostPresence = new Map<string, { status: string; lastSeenMs: number }>();
        for (const p of hostsRes.data || []) {
            hostPresence.set(p.wallet_address.toLowerCase(), {
                status: p.status || 'Offline',
                lastSeenMs: p.last_seen_at ? Date.parse(p.last_seen_at) : 0,
            });
        }

        const staleInviteIds: string[] = [];
        const invites = [];

        for (const row of rows) {
            const matchObj = row.match as {
                lifecycle_status?: string;
                game_mode?: string;
                match_shape?: string;
                expires_at?: string | null;
            } | null;

            const hostWallet = String(row.host_address || '').trim().toLowerCase();
            const createdAtMs = row.created_at ? Date.parse(row.created_at) : 0;
            const inviteExpiresAtMs = row.expires_at ? Date.parse(row.expires_at) : createdAtMs + INVITE_MAX_AGE_MS;
            const matchExpiresAtMs = matchObj?.expires_at ? Date.parse(matchObj.expires_at) : Infinity;

            const inviteFresh = Number.isFinite(inviteExpiresAtMs) && inviteExpiresAtMs > nowMs;
            const matchForming =
                Boolean(row.match_id) &&
                Boolean(matchObj) &&
                matchObj?.lifecycle_status === 'forming' &&
                Number.isFinite(matchExpiresAtMs) &&
                matchExpiresAtMs > nowMs;
            const hostSeated = row.match_id ? seatedByMatch.get(row.match_id)?.has(hostWallet) ?? false : false;
            const presence = hostPresence.get(hostWallet);
            const hostOnline =
                Boolean(presence) &&
                presence!.status !== 'Offline' &&
                Number.isFinite(presence!.lastSeenMs) &&
                nowMs - presence!.lastSeenMs <= HOST_ONLINE_FRESHNESS_MS;

            if (!inviteFresh || !matchForming || !hostSeated || !hostOnline) {
                if (row.id) staleInviteIds.push(row.id);
                continue;
            }

            invites.push({
                id: row.id,
                match_id: row.match_id,
                room_code: row.room_code,
                host_address: row.host_address,
                match_type: matchObj?.match_shape || row.match_type,
                game_mode: matchObj?.game_mode || 'power',
                entry_fee: row.entry_fee,
                seat_color: row.seat_color,
                validation_token: row.validation_token,
                status: row.status,
                created_at: row.created_at,
                expires_at: row.expires_at,
            });
        }

        if (staleInviteIds.length > 0) {
            await db
                .from('game_invites')
                .update({ status: 'expired' })
                .in('id', staleInviteIds)
                .eq('guest_address', session.wallet)
                .eq('status', 'pending');
        }

        return NextResponse.json({ invites });
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load invites';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    try {
        const session = await requireSession(request, 'app');
        if (!session?.wallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = await checkRateLimitShared(rateKey('lobby:invites:dismiss', session.wallet), 60, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const { searchParams } = new URL(request.url);
        const parsed = await parseJsonBody(request, dismissInviteSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data as Record<string, unknown>;
        const inviteId =
            searchParams.get('id')?.trim() ||
            (typeof body.inviteId === 'string' && body.inviteId.trim() ? body.inviteId.trim() : null);
        const roomCode =
            searchParams.get('roomCode')?.trim().toUpperCase() ||
            (typeof body.roomCode === 'string' && body.roomCode.trim() ? body.roomCode.trim().toUpperCase() : null);

        if (!inviteId && !roomCode) {
            return NextResponse.json({ error: 'inviteId or roomCode required' }, { status: 400 });
        }

        const db = serviceDb();
        let query = db
            .from('game_invites')
            .update({ status: 'rejected' })
            .eq('guest_address', session.wallet)
            .eq('status', 'pending');

        if (inviteId) {
            query = query.eq('id', inviteId);
        } else if (roomCode) {
            query = query.eq('room_code', roomCode);
        }

        const { error } = await query;
        if (error) {
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const traceId = extractTraceId(request, body.traceId);
        void broadcastInviteSignal(session.wallet, {
            type: 'dismissed',
            inviteId: inviteId ?? undefined,
            roomCode: roomCode ?? undefined,
            traceId,
        });

        return NextResponse.json({ ok: true, traceId });
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to dismiss invite';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
