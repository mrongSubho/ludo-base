import { NextResponse } from 'next/server';
import { requireAppSession, requireSessionWallet, serviceDb } from '@/lib/serverAuth';
import { broadcastArenaDirectoryDelta } from '@/lib/realtime/serverBroadcast';
import { extractTraceId } from '@/lib/latencyTrace';

export async function POST(request: Request) {
    try {
        // serviceDb() is called in-handler (never at module scope): module
        // eval at build time must not require secrets.
        const supabase = serviceDb();
        const body = (await request.json().catch(() => ({}))) as {
            ticketId?: string;
            playerId?: string;
            sessionId?: string;
            idempotencyKey?: string;
        };
        const { ticketId, playerId, sessionId } = body;
        const idempotencyKey =
            request.headers.get('x-idempotency-key') ||
            request.headers.get('idempotency-key') ||
            body.idempotencyKey ||
            undefined;

        let owner = playerId;
        if (!owner && ticketId) {
            owner = (await supabase.from('matchmaking_queue').select('player_id').eq('id', ticketId).maybeSingle()).data?.player_id;
        }
        const wallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: owner })) ||
            (owner && sessionId ? await requireAppSession(owner, sessionId) : null);
        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });

        console.log('📡 [Matchmaking] Transactional cancellation request:', { ticketId, wallet });

        const { data, error } = await supabase.rpc('mm_cancel_ticket', {
            p_player_id: wallet,
            p_ticket_id: ticketId || undefined,
            ...(idempotencyKey ? { p_idempotency_key: idempotencyKey } : {}),
        });

        if (error) {
            console.error('❌ [Matchmaking] Cancel Error:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const result = (data || {}) as {
            cancelled?: boolean;
            race_lost?: boolean;
            status?: string;
            ticket_id?: string;
            match_id?: string;
            room_code?: string;
            seat_color?: string;
            join_deadline_at?: string;
        };

        if (result.race_lost && result.match_id) {
            return NextResponse.json({
                success: false,
                cancelled: false,
                raceLost: true,
                status: result.status || 'matched',
                match_id: result.match_id,
                room_code: result.room_code || null,
                seat_color: result.seat_color || null,
                join_deadline_at: result.join_deadline_at || null,
            });
        }

        void broadcastArenaDirectoryDelta({
            event: 'queue_changed',
            traceId: extractTraceId(request),
        });

        return NextResponse.json({
            success: true,
            cancelled: result.cancelled !== false,
            status: result.status || 'cancelled',
            ticket_id: result.ticket_id ?? ticketId ?? null,
        });
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unexpected cancellation error';
        console.error('❌ [Matchmaking] Unexpected error:', msg);
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
