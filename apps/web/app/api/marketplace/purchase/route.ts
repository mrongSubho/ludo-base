import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { Address } from 'viem';
import { requireAppSession, requireSessionWallet, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';
import { checkRateLimit, rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { buildPurchaseIntentMessage } from '@3077/protocol/purchaseIntent';
import {
    DEFAULT_CHIPS_ADDRESS,
    MARKET_CURRENCIES,
    MARKETPLACE_PRICES as PRICES,
    marketCurrencyAmountWei,
    treasuryWalletAddress,
    usdcAddress,
    type MarketCurrency,
} from '@3077/web3/marketplacePrices';
import { ACTIVE_CHAIN_NAME, DEFAULT_CHAIN_ID } from '@3077/web3/chains';
import { chipsAddress } from '@3077/web3/chips';
import { isFreshIssuedAt } from '@3077/protocol/matchProof';
import { getActivePublicClient, verifyErc20TransferLog, waitForConfirmedReceipt } from '@3077/server/onchainReceipt';
import { verifyPersonalSign } from '@3077/web3/walletVerify';

const purchaseSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        itemIds: z.array(z.string()).min(1).max(30),
        requestId: z.string().trim().min(1).max(100),
        currency: z.string().optional(),
        txHash: z.string().optional().nullable(),
        message: z.string().optional(),
        signature: z.string().optional(),
        issuedAt: z.string().optional(),
    })
    .passthrough();

const E18 = BigInt(10) ** BigInt(18);

class PurchaseHttpError extends Error {
    status: number;
    constructor(message: string, status = 400) {
        super(message);
        this.status = status;
    }
}



export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, purchaseSchema);
        if (!parsed.ok) return parsed.response;
        const {
            walletAddress,
            sessionId,
            itemIds,
            requestId,
            currency,
            txHash,
            message,
            signature,
            issuedAt,
        } = parsed.data;
        const wallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: walletAddress })) ||
            (await requireAppSession(walletAddress, sessionId));
        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });

        // T3-C6: Enforce geo/sanctions & age/ToS compliance on real-money marketplace purchases.
        const compliance = await requirePaidPlayCompliance(request, wallet);
        if (!compliance.ok) return complianceErrorResponse(compliance);

        // A session is not a rate limit. `requestId` here is a genuine
        // idempotency key for a debit, so it stays client-supplied; what is
        // missing is a bound on how many purchases one wallet may attempt.
        const limit = checkRateLimit(rateKey('marketplace:purchase', wallet), 10, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const ids = Array.isArray(itemIds) ? [...new Set(itemIds.map(String))] : [];
        const id = String(requestId || '').slice(0, 100);
        if (
            !ids.length ||
            ids.length > 30 ||
            !id ||
            ids.some((sku) => !Object.prototype.hasOwnProperty.call(PRICES, sku) || typeof PRICES[sku] !== 'number' || PRICES[sku] <= 0)
        ) {
            return NextResponse.json({ error: 'Invalid purchase' }, { status: 400 });
        }

        const totalChips = ids.reduce((sum, sku) => sum + PRICES[sku], 0);
        if (!Number.isFinite(totalChips) || totalChips <= 0) {
            return NextResponse.json({ error: 'Invalid purchase total' }, { status: 400 });
        }

        // On-chain payment path (CHIPS / USDC / ETH on active Base chain)
        if (txHash !== undefined && txHash !== null && String(txHash).trim() !== '') {
            const cleanTxHash = String(txHash).trim().toLowerCase();
            if (!/^0x[0-9a-f]{64}$/.test(cleanTxHash)) {
                return NextResponse.json({ error: 'Invalid transaction hash' }, { status: 400 });
            }
            const payCurrency = String(currency || '').toUpperCase() as MarketCurrency;
            if (!MARKET_CURRENCIES.includes(payCurrency)) {
                return NextResponse.json({ error: 'Unsupported payment currency' }, { status: 400 });
            }

            const db = serviceDb();
            const { data: existingReq } = await db
                .from('chips_marketplace_purchases')
                .select('wallet_address, item_ids')
                .eq('request_id', id)
                .maybeSingle();
            if (existingReq) {
                if (existingReq.wallet_address.toLowerCase() !== wallet.toLowerCase()) {
                    return NextResponse.json({ error: 'Request ID belongs to another wallet' }, { status: 409 });
                }
                return NextResponse.json({
                    success: true,
                    itemIds: ids,
                    currency: payCurrency,
                    txHash: cleanTxHash,
                    chainId: DEFAULT_CHAIN_ID,
                    idempotent: true,
                });
            }

            const { data: existingEvent } = await db
                .from('chips_events')
                .select('tx_hash')
                .eq('chain_id', DEFAULT_CHAIN_ID)
                .eq('tx_hash', cleanTxHash)
                .limit(1)
                .maybeSingle();
            if (existingEvent) {
                return NextResponse.json(
                    { error: 'Transaction hash has already been used for a purchase' },
                    { status: 409 },
                );
            }

            const makeError = (msg: string, status = 400) => new PurchaseHttpError(msg, status);
            const receipt = await waitForConfirmedReceipt(cleanTxHash, makeError);
            const treasury = treasuryWalletAddress();
            const expectedWei = marketCurrencyAmountWei(totalChips, payCurrency);
            if (expectedWei <= BigInt(0)) {
                throw new PurchaseHttpError('Invalid expected payment amount', 400);
            }

            if (payCurrency === 'CHIPS' || payCurrency === 'USDC') {
                const tokenContract: Address =
                    payCurrency === 'CHIPS'
                        ? ((chipsAddress() || DEFAULT_CHIPS_ADDRESS) as Address)
                        : usdcAddress();
                try {
                    verifyErc20TransferLog({
                        logs: receipt.logs,
                        tokenContract,
                        expectedFrom: wallet,
                        expectedTo: treasury,
                        minAmountWei: expectedWei,
                        makeError,
                    });
                } catch (err) {
                    const fallbackMsg = `Transaction logs do not show the required ${payCurrency} transfer to the protocol treasury`;
                    throw new PurchaseHttpError(
                        err instanceof PurchaseHttpError && payCurrency === 'CHIPS' ? err.message : fallbackMsg,
                        err instanceof PurchaseHttpError ? err.status : 400,
                    );
                }
            } else {
                const client = getActivePublicClient();
                const tx = await client.getTransaction({ hash: cleanTxHash as `0x${string}` });
                const walletLower = wallet.toLowerCase();
                const treasuryLower = treasury.toLowerCase();
                // Native ETH payments must be direct value transfers from the authenticated wallet to treasury.
                const directOk =
                    tx.from.toLowerCase() === walletLower &&
                    tx.to?.toLowerCase() === treasuryLower &&
                    tx.value >= expectedWei;

                if (!directOk) {
                    throw new PurchaseHttpError(
                        `Transaction does not show the required direct ETH transfer to the protocol treasury on ${ACTIVE_CHAIN_NAME}`,
                        400,
                    );
                }
            }

            // Atomic insert (never upsert) so concurrent replay of the same txHash fails with 23505.
            const { error: eventInsertErr } = await db.from('chips_events').insert({
                chain_id: DEFAULT_CHAIN_ID,
                tx_hash: cleanTxHash,
                log_index: 0,
                event_name: `MarketplacePurchase${payCurrency}`,
                wallet_address: wallet.toLowerCase(),
                amount: Number(expectedWei),
                payload: {
                    requestId: id,
                    itemIds: ids,
                    currency: payCurrency,
                    totalChips,
                    wei: expectedWei.toString(),
                    treasury,
                },
            });
            if (eventInsertErr) {
                if (eventInsertErr.code === '23505') {
                    return NextResponse.json(
                        { error: 'Transaction hash has already been used for a purchase' },
                        { status: 409 },
                    );
                }
                console.error('[marketplace/purchase] chips_events insert error:', eventInsertErr.message);
                return NextResponse.json({ error: 'Failed to record purchase event' }, { status: 500 });
            }

            const { error: purchaseInsertErr } = await db
                .from('chips_marketplace_purchases')
                .insert({
                    request_id: id,
                    wallet_address: wallet.toLowerCase(),
                    item_ids: ids,
                    total_base: totalChips,
                });
            if (purchaseInsertErr && purchaseInsertErr.code !== '23505') {
                console.error('[marketplace/purchase] ledger insert error:', purchaseInsertErr.message);
                return NextResponse.json({ error: 'Failed to record marketplace purchase' }, { status: 500 });
            }

            return NextResponse.json({
                success: true,
                itemIds: ids,
                currency: payCurrency,
                txHash: cleanTxHash,
                chainId: DEFAULT_CHAIN_ID,
            });
        }

        // Legacy signed escrowed-CHIPS rail (zero-gas fallback)
        if (!message || !signature || !issuedAt) {
            return NextResponse.json({ error: 'Missing purchase intent signature' }, { status: 401 });
        }
        if (!isFreshIssuedAt(issuedAt)) {
            return NextResponse.json({ error: 'Purchase intent expired' }, { status: 401 });
        }

        const expected = buildPurchaseIntentMessage({
            buyer: wallet,
            itemIds: ids,
            totalChips,
            requestId: id,
            issuedAt,
        });
        if (message !== expected) {
            return NextResponse.json({ error: 'Message payload mismatch' }, { status: 401 });
        }
        const verdict = await verifyPersonalSign({ address: wallet, message, signature });
        if (!verdict.ok) {
            const error = verdict.code === 'ecrecover-invalid' ? 'Invalid signature' : 'Signer mismatch';
            return NextResponse.json({ error, code: verdict.code }, { status: 401 });
        }

        const totalBase = (BigInt(totalChips) * E18).toString();
        // Typed from the migration chain (DB-22 regen: the RPC now resolves in
        // types/database.types.ts, so the `as never` blanket cast is gone).
        const { data, error } = await serviceDb().rpc('chips_escrow_spend_purchase', {
            p_wallet: wallet, p_request_id: id, p_item_ids: ids,
            // numeric param; the value is 1e18-scale exact (string), a JSON
            // number would lose precision above 2^53.
            p_total_base: totalBase as unknown as number,
        });
        if (error) {
            const msg = error.message || '';
            if (msg.includes('ESCROW_DISABLED')) {
                return NextResponse.json(
                    { error: 'CHIPS escrow is not armed yet; purchases are suspended' },
                    { status: 503 },
                );
            }
            if (msg.includes('INSUFFICIENT_ESCROW')) {
                return NextResponse.json(
                    { error: 'Insufficient escrowed CHIPS — deposit first' },
                    { status: 409 },
                );
            }
            return NextResponse.json({ error: msg }, { status: 409 });
        }
        // The RPC returns jsonb `{balance, idempotent}` — the schema types the
        // return as Json, so narrow once at the boundary.
        const balance = (data as { balance?: number } | null)?.balance;
        return NextResponse.json({ success: true, balance, itemIds: ids });
    } catch (error) {
        if (error instanceof PurchaseHttpError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
