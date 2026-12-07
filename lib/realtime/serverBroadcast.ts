/**
 * Server-side Supabase Realtime HTTP Broadcast emitter.
 *
 * Uses Supabase's stateless `/realtime/v1/api/broadcast` endpoint so serverless
 * Next.js routes and Cloudflare Workers push sub-200ms wakeup/delta hints without
 * paying WebSocket handshake overhead or relaxing DB-09 default-deny RLS.
 *
 * Security invariant: NEVER include secrets, roomSecrets, validation tokens, or
 * private session material in broadcast payloads. Clients always treat these as
 * non-authoritative wakeups or public directory deltas.
 */

export interface BroadcastMessage {
    topic: string;
    event: string;
    payload: Record<string, unknown>;
}

export type ArenaDirectoryDeltaEvent =
    | 'room_upsert'
    | 'room_seats_changed'
    | 'room_started'
    | 'room_removed'
    | 'queue_changed';

export interface ArenaDirectoryDelta {
    event: ArenaDirectoryDeltaEvent;
    matchId?: string;
    roomCode?: string;
    lifecycleStatus?: 'forming' | 'joining' | 'active' | 'finished' | 'aborted' | 'expired';
    seatedCount?: number;
    maxSeats?: number;
    gameMode?: string;
    matchShape?: string;
    entryFee?: number;
    allowInspect?: boolean;
    allowBetting?: boolean;
    traceId?: string;
    sentAt?: number;
}

export interface BroadcastCredentials {
    supabaseUrl?: string;
    serviceKey?: string;
}

export async function broadcastRealtimeMessages(
    messages: BroadcastMessage[],
    creds?: BroadcastCredentials,
): Promise<boolean> {
    if (!messages.length) return true;
    const supabaseUrl = (creds?.supabaseUrl || process.env.NEXT_PUBLIC_SUPABASE_URL)?.trim();
    const serviceKey = (creds?.serviceKey || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
    if (!supabaseUrl || !serviceKey) return false;

    const endpoint = `${supabaseUrl.replace(/\/+$/, '')}/realtime/v1/api/broadcast`;
    try {
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`,
            },
            body: JSON.stringify({ messages }),
            signal: AbortSignal.timeout(1200),
        });
        return res.ok;
    } catch {
        return false;
    }
}

export async function broadcastInviteSignal(
    guestWallet: string,
    payload: {
        type: 'created' | 'dismissed' | 'expired';
        inviteId?: string;
        matchId?: string;
        roomCode?: string;
        traceId?: string;
        sentAt?: number;
    },
): Promise<boolean> {
    const addr = guestWallet.trim().toLowerCase();
    if (!addr) return false;
    return broadcastRealtimeMessages([
        {
            topic: `invite-inbox-${addr}`,
            event: 'invite-signal',
            payload: {
                ...payload,
                sentAt: payload.sentAt ?? Date.now(),
            },
        },
    ]);
}

export async function broadcastMatchFoundSignals(
    wallets: string[],
    payload: {
        matchId: string;
        roomCode?: string;
        traceId?: string;
        sentAt?: number;
    },
    creds?: BroadcastCredentials,
): Promise<boolean> {
    const sentAt = payload.sentAt ?? Date.now();
    const unique = Array.from(new Set(wallets.map((w) => w.trim().toLowerCase()).filter(Boolean)));
    if (!unique.length) return true;
    return broadcastRealtimeMessages(
        unique.map((addr) => ({
            topic: `matchm-player-${addr}`,
            event: 'match-found',
            payload: {
                matchId: payload.matchId,
                roomCode: payload.roomCode,
                traceId: payload.traceId,
                sentAt,
            },
        })),
        creds,
    );
}

export async function broadcastArenaDirectoryDelta(
    delta: ArenaDirectoryDelta,
    creds?: BroadcastCredentials,
): Promise<boolean> {
    return broadcastRealtimeMessages(
        [
            {
                topic: 'live-arena-directory',
                event: 'directory-delta',
                payload: {
                    ...delta,
                    sentAt: delta.sentAt ?? Date.now(),
                },
            },
        ],
        creds,
    );
}
