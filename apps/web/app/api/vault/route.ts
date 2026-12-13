/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSession } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { checkRateLimit, rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';
import { issueVaultVoucher } from '@3077/server/arenaVaultVoucher';
import { ACTIVE_CHAIN_ID, parseChainId } from '@3077/web3/chains';
import {
    ArenaVaultError,
    creditVaultDeposit,
    getVaultSummary,
    markVaultClaimsExecuted,
    requestVaultWithdrawal,
    rollPrizeToVault,
} from '@3077/server/arenaVaultService';

const vaultPostSchema = z
    .object({
        action: z.string().trim().min(1).max(64),
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        txHash: z.string().optional(),
        amountChips: z.union([z.number(), z.string()]).optional(),
        matchKey: z.string().optional(),
        chainId: z.union([z.number(), z.string()]).optional(),
        claimId: z.string().optional(),
        claimIds: z.array(z.string()).optional(),
    })
    .passthrough();

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const walletParam = searchParams.get('walletAddress') || undefined;
        const session = await requireSession(request, 'app');
        const wallet = session?.wallet || (walletParam && session ? walletParam : null);

        if (!wallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const summary = await getVaultSummary(wallet);
        return NextResponse.json(summary);
    } catch (err: any) {
        console.error('[vault:GET]', err);
        return NextResponse.json({ error: err.message || 'Failed to load Match Vault' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, vaultPostSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const authed =
            (await requireSession(request, 'app'))?.wallet ||
            (body.walletAddress && body.sessionId
                ? await requireAppSession(body.walletAddress, body.sessionId)
                : null);

        if (!authed) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = checkRateLimit(rateKey('vault:post', authed), 30, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many vault requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const { action } = body;

        if (action === 'deposit' || action === 'roll_prize') {
            const compliance = await requirePaidPlayCompliance(request, authed, 'arenaVaultDeposits');
            if (!compliance.ok) {
                return complianceErrorResponse(compliance);
            }
        }

        if (action === 'reserve' || action === 'release') {
            return NextResponse.json(
                { error: 'Direct vault stake reserve/release is restricted to server matchmaking/lobby routes' },
                { status: 403 },
            );
        }

        if (action === 'deposit') {
            const { txHash, amountChips } = body;
            if (!txHash) return NextResponse.json({ error: 'txHash required' }, { status: 400 });
            const res = await creditVaultDeposit({
                walletAddress: authed,
                txHash: String(txHash),
                expectedAmountChips: amountChips ? Number(amountChips) : undefined,
            });
            return NextResponse.json({ success: true, ...res });
        }

        if (action === 'withdraw') {
            const { amountChips, chainId: rawChainId } = body;
            const resolvedChainId = rawChainId !== undefined ? parseChainId(rawChainId) : ACTIVE_CHAIN_ID;
            if (!resolvedChainId) {
                return NextResponse.json({ error: `Unsupported chainId (expected ${ACTIVE_CHAIN_ID})` }, { status: 400 });
            }
            const res = await requestVaultWithdrawal({
                walletAddress: authed,
                amountChips: Number(amountChips),
                chainId: resolvedChainId,
            });
            return NextResponse.json({ success: true, ...res });
        }

        if (action === 'issue_vouchers') {
            const ids: string[] = Array.isArray(body.claimIds)
                ? body.claimIds.map(String)
                : body.claimId
                  ? [String(body.claimId)]
                  : [];
            if (!ids.length) return NextResponse.json({ error: 'claimId(s) required' }, { status: 400 });
            const resolvedChainId = body.chainId !== undefined ? parseChainId(body.chainId) : ACTIVE_CHAIN_ID;
            if (!resolvedChainId) {
                return NextResponse.json({ error: `Unsupported chainId (expected ${ACTIVE_CHAIN_ID})` }, { status: 400 });
            }
            const vouchers = await Promise.all(
                ids.map((id) =>
                    issueVaultVoucher({
                        claimId: id,
                        walletAddress: authed,
                        chainId: resolvedChainId,
                    }),
                ),
            );
            return NextResponse.json({ success: true, vouchers });
        }

        if (action === 'confirm_claim') {
            const ids: string[] = Array.isArray(body.claimIds) ? body.claimIds.map(String) : [];
            const txHash = String(body.txHash || '');
            if (!ids.length || !txHash) {
                return NextResponse.json({ error: 'claimIds and txHash required' }, { status: 400 });
            }
            await markVaultClaimsExecuted({ walletAddress: authed, claimIds: ids, txHash });
            return NextResponse.json({ success: true });
        }

        if (action === 'roll_prize') {
            const claimId = String(body.claimId || '');
            if (!claimId) return NextResponse.json({ error: 'claimId required' }, { status: 400 });
            const res = await rollPrizeToVault({ walletAddress: authed, claimId });
            return NextResponse.json({ success: true, ...res });
        }

        return NextResponse.json({ error: `Unknown vault action: ${String(action)}` }, { status: 400 });
    } catch (err: any) {
        if (err instanceof ArenaVaultError) {
            return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
        }
        console.error('[vault:POST]', err);
        return NextResponse.json({ error: err.message || 'Vault action failed' }, { status: 500 });
    }
}
