import { NextResponse } from 'next/server';
import { z } from 'zod';
import { relaySettlePool } from '@3077/server/poolRelayer';
import { requireAppSession, requireSessionWallet } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import type { Address, Hex } from 'viem';

const settleRelaySchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        poolId: z.string().trim().min(1).max(200),
        plan: z.array(
            z.object({
                addr: z.string().trim().min(1),
                amount: z.union([z.string(), z.number(), z.bigint()]),
            }),
        ),
        deadline: z.union([z.string(), z.number(), z.bigint()]),
        nonce: z.union([z.string(), z.number(), z.bigint()]),
        hostSig: z.string().optional(),
        edgeSig: z.string().trim().min(1),
        winnerAddresses: z.array(z.string()).optional(),
        participants: z.array(z.string()).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, settleRelaySchema);
        if (!parsed.ok) return parsed.response;
        const {
            walletAddress,
            sessionId,
            poolId,
            plan,
            deadline,
            nonce,
            hostSig,
            edgeSig,
            participants,
        } = parsed.data;

        const wallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: walletAddress })) ||
            (walletAddress && sessionId ? await requireAppSession(walletAddress, sessionId) : null);

        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });

        const payoutPlan = plan.slice(0, 4).map((p) => ({
            addr: p.addr as Address,
            amount: BigInt(p.amount),
        }));

        const boundedParticipants = Array.isArray(participants)
            ? ([...new Set(participants.map((p) => p.toLowerCase()))].filter((a) => /^0x[a-f0-9]{40}$/.test(a)).slice(0, 4) as Address[])
            : undefined;

        const tx = await relaySettlePool({
            poolId: poolId as Hex,
            payoutPlan,
            deadline: BigInt(deadline),
            nonce: BigInt(nonce),
            hostSig: (hostSig || '0x') as Hex,
            edgeSig: edgeSig as Hex,
            participants: boundedParticipants,
        });

        if (!tx) {
            return NextResponse.json({ error: 'Relay settlement failed' }, { status: 500 });
        }

        return NextResponse.json({ success: true, tx });
    } catch (err: unknown) {
        console.error('[settle/relay] error:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'relay settlement failed' },
            { status: 500 },
        );
    }
}
