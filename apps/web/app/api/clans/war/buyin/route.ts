/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSession, requireAppSession } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimit, rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { buyInWarCall, startWarSearch } from '@3077/server/clan/clanWarService';
import { ClanServiceError } from '@3077/server/clan/clanService';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';

const warBuyinSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        clanId: z.string().trim().min(1).max(128),
        action: z.string().optional(),
        stakeAmount: z.union([z.number(), z.string()]).optional(),
        txHash: z.string().optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, warBuyinSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const authed =
            (await requireSession(request, 'app'))?.wallet ||
            (body.walletAddress && body.sessionId ? await requireAppSession(body.walletAddress, body.sessionId) : null);

        if (!authed) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = checkRateLimit(rateKey('clans:war:buyin', authed), 20, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many war buy-in requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const compliance = await requirePaidPlayCompliance(request, authed, 'clanWars');
        if (!compliance.ok) {
            return complianceErrorResponse(compliance);
        }

        const { clanId, action, stakeAmount, txHash } = body;
        if (!clanId) return NextResponse.json({ error: 'clanId required' }, { status: 400 });

        if (action === 'start_search') {
            await startWarSearch(clanId, authed);
            return NextResponse.json({ success: true, message: 'War search started' });
        }

        const numericStake = Number(stakeAmount);
        if (!Number.isFinite(numericStake) || numericStake <= 0) {
            return NextResponse.json({ error: 'Positive finite stakeAmount required' }, { status: 400 });
        }
        if (typeof txHash !== 'string' || !txHash.trim()) {
            return NextResponse.json({ error: 'On-chain transaction hash (txHash) required' }, { status: 400 });
        }

        const stake = await buyInWarCall({
            clanId,
            walletAddress: authed,
            stakeAmount: numericStake,
            txHash: txHash.trim(),
        });

        return NextResponse.json({ success: true, stake });
    } catch (err: any) {
        if (err instanceof ClanServiceError) {
            return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
        }
        console.error('[clans:war:buyin]', err);
        return NextResponse.json({ error: err.message || 'War buy-in failed' }, { status: 500 });
    }
}
