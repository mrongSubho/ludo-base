import { NextResponse } from 'next/server';
import { requireSession, serviceDb } from '@/lib/serverAuth';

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
        const nowIso = new Date().toISOString();

        const { data, error } = await db
            .from('game_invites')
            .select('id, match_id, room_code, host_address, match_type, entry_fee, seat_color, validation_token, status, created_at, expires_at, match:matches(lifecycle_status, game_mode, match_shape)')
            .eq('guest_address', session.wallet)
            .eq('status', 'pending')
            .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
            .order('created_at', { ascending: false })
            .limit(10);

        if (error) {
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const invites = (data || [])
            .filter((row) => {
                const matchObj = row.match as { lifecycle_status?: string } | null;
                return !row.match_id || !matchObj || matchObj.lifecycle_status === 'forming';
            })
            .map((row) => {
                const matchObj = row.match as { game_mode?: string; match_shape?: string } | null;
                return {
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
                };
            });

        return NextResponse.json({ invites });
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load invites';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}
