import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, serviceDb } from '@/lib/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const presencePostSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        status: z.enum(['Online', 'Offline', 'In Match']),
        currentRoomCode: z.string().max(80).optional().nullable(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, presencePostSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, sessionId, status, currentRoomCode } = parsed.data;
        const wallet = await requireAppSession(walletAddress, sessionId);
        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
        const allowed = ['Online', 'Offline', 'In Match'];
        if (!allowed.includes(String(status))) return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
        const updates: Record<string, string | null> = {
            status: String(status),
            last_seen_at: new Date().toISOString(),
            current_room_code: status === 'In Match' ? String(currentRoomCode || '').slice(0, 80) || null : null,
        };
        const { error } = await serviceDb().from('players').update(updates).eq('wallet_address', wallet);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
