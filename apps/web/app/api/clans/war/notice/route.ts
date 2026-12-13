/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSession, requireAppSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const warNoticeSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        clanId: z.string().trim().min(1).max(128),
        action: z.string().optional(),
        bracket: z.union([z.number(), z.string()]).optional(),
        memberFee: z.union([z.number(), z.string()]).optional(),
        stakersPct: z.union([z.number(), z.string()]).optional(),
        treasuryPct: z.union([z.number(), z.string()]).optional(),
        leaderPct: z.union([z.number(), z.string()]).optional(),
        officersPct: z.union([z.number(), z.string()]).optional(),
        treasurySubsidy: z.union([z.number(), z.string()]).optional(),
    })
    .passthrough();
import { checkRateLimit, rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import {
    getActiveWarCall,
    getActiveWarForClan,
    postWarNotice,
    cancelWarNotice,
} from '@3077/server/clan/clanWarService';
import { ClanServiceError } from '@3077/server/clan/clanService';

export async function GET(request: Request) {
    try {
        const session = await requireSession(request, 'app');
        if (!session?.wallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const clanId = searchParams.get('clanId');
        if (!clanId) return NextResponse.json({ error: 'clanId parameter required' }, { status: 400 });

        // T3-C17: Restrict private war notice & stake roster to active members of this clan.
        const { data: membership } = await (serviceDb() as any)
            .from('clan_members')
            .select('clan_id')
            .eq('clan_id', clanId)
            .eq('wallet_address', session.wallet.toLowerCase())
            .maybeSingle();
        if (!membership) {
            return NextResponse.json({ error: 'Forbidden: clan membership required' }, { status: 403 });
        }

        const [callData, warData] = await Promise.all([
            getActiveWarCall(clanId),
            getActiveWarForClan(clanId),
        ]);

        return NextResponse.json({
            ...callData,
            activeWar: warData.activeWar,
            fixtures: warData.fixtures,
        });
    } catch (err: any) {
        console.error('[clans:war:notice:GET]', err);
        return NextResponse.json({ error: err.message || 'Failed to fetch war notice' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, warNoticeSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const authed =
            (await requireSession(request, 'app'))?.wallet ||
            (body.walletAddress && body.sessionId ? await requireAppSession(body.walletAddress, body.sessionId) : null);

        if (!authed) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = checkRateLimit(rateKey('clans:war:notice', authed), 20, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many war notice requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const { clanId, action } = body;
        if (!clanId) return NextResponse.json({ error: 'clanId required' }, { status: 400 });

        if (action === 'cancel') {
            await cancelWarNotice(clanId, authed);
            return NextResponse.json({ success: true, message: 'War notice cancelled, refunds available' });
        }

        const {
            bracket,
            memberFee,
            stakersPct,
            treasuryPct,
            leaderPct,
            officersPct,
            treasurySubsidy,
        } = body;

        if (!bracket || !memberFee) {
            return NextResponse.json({ error: 'bracket and memberFee required' }, { status: 400 });
        }

        const warCall = await postWarNotice({
            clanId,
            actorWallet: authed,
            bracket: Number(bracket) as 5 | 10 | 15 | 20,
            memberFee: Number(memberFee),
            stakersPct: Number(stakersPct ?? 50),
            treasuryPct: Number(treasuryPct ?? 25),
            leaderPct: Number(leaderPct ?? 15),
            officersPct: Number(officersPct ?? 10),
            treasurySubsidy: treasurySubsidy ? Number(treasurySubsidy) : 0,
        });

        return NextResponse.json({ success: true, warCall });
    } catch (err: any) {
        if (err instanceof ClanServiceError) {
            return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
        }
        console.error('[clans:war:notice:POST]', err);
        return NextResponse.json({ error: err.message || 'Failed to post war notice' }, { status: 500 });
    }
}
