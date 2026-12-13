import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSessionWallet, requireAppSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const syncConfirmSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        matchIds: z.array(z.string()).min(1).max(100),
        txHash: z.string().trim().min(1).max(128),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, syncConfirmSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, sessionId, matchIds, txHash } = parsed.data;

        const wallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: walletAddress })) ||
            (walletAddress && sessionId ? await requireAppSession(walletAddress, sessionId) : null);

        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });

        if (!Array.isArray(matchIds) || matchIds.length === 0 || !txHash) {
            return NextResponse.json({ error: 'Missing matchIds or txHash' }, { status: 400 });
        }

        const db = serviceDb();
        const { error } = await db
            .from('player_free_matches')
            .update({
                onchain_synced: true,
                sync_tx_hash: String(txHash),
            })
            .eq('player_id', wallet.toLowerCase())
            .in('match_id', matchIds);

        if (error) {
            console.error('[matches/sync-confirm] update failed:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        return NextResponse.json({ success: true, count: matchIds.length });
    } catch (err: unknown) {
        console.error('[matches/sync-confirm] unexpected error:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'failed to confirm match sync' },
            { status: 500 },
        );
    }
}
