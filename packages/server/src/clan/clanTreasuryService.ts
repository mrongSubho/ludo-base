/* eslint-disable @typescript-eslint/no-explicit-any */
import { serviceDb } from '../serverAuth';
import {
    keccak256,
    parseEventLogs,
    parseUnits,
    toBytes,
    type Hex,
    type Log,
} from 'viem';
import { ACTIVE_CHAIN_ID } from '@3077/web3/chains';
import {
    CLAN_CLAIM_DEPOSIT_ABI,
    DEFAULT_CLAN_CLAIM_ADDRESS,
    clanClaimAddress,
} from '@3077/web3/chips';
import { waitForConfirmedReceipt } from '../onchainReceipt';
import { ClanServiceError } from './clanCoreService';
import type { ClanTreasuryLedgerEntry } from '@3077/protocol/clan/types';

/**
 * Fetch recent treasury ledger entries for a clan.
 */
export async function getClanTreasuryLedger(clanId: string, limit = 25): Promise<ClanTreasuryLedgerEntry[]> {
    const db = serviceDb();
    const { data, error } = await (db as any)
        .from('clan_treasury_ledger')
        .select('*')
        .eq('clan_id', clanId)
        .order('created_at', { ascending: false })
        .limit(limit);

    if (error) throw new ClanServiceError(error.message, 500);
    return (data || []) as ClanTreasuryLedgerEntry[];
}

/**
 * Verify that `logs` contain a matching `ClanTreasuryFunded` event from `claimContract`.
 * Exported for unit testing.
 */
export function verifyTreasuryFundedLog(params: {
    logs: Log[];
    claimContract: string;
    clanId: Hex;
    contributor: string;
    minAmountWei: bigint;
}): void {
    const decoded = parseEventLogs({
        abi: CLAN_CLAIM_DEPOSIT_ABI,
        logs: params.logs,
        eventName: 'ClanTreasuryFunded',
    });

    const contractLower = params.claimContract.toLowerCase();
    const contributorLower = params.contributor.toLowerCase();

    const match = decoded.find((l) => {
        const args = l.args as { clanId?: Hex; contributor?: string; amount?: bigint };
        return (
            l.address.toLowerCase() === contractLower &&
            args.clanId?.toLowerCase() === params.clanId.toLowerCase() &&
            args.contributor?.toLowerCase() === contributorLower &&
            (args.amount ?? BigInt(0)) >= params.minAmountWei
        );
    });

    if (!match) {
        throw new ClanServiceError(
            'Transaction receipt does not match a ClanClaim.fundTreasury deposit',
            400,
        );
    }
}

/**
 * Credit a verified on-chain `ClanClaim.fundTreasury` donation to the clan treasury.
 */
export async function fundClanTreasuryWithTx(params: {
    clanId: string;
    walletAddress: string;
    amountChips: number;
    txHash: string;
}): Promise<{ treasuryBalance: number }> {
    const db = serviceDb();
    const wallet = params.walletAddress.toLowerCase();
    const txHash = params.txHash.trim().toLowerCase();

    if (!Number.isFinite(params.amountChips) || params.amountChips <= 0) {
        throw new ClanServiceError('Positive CHIPS amount required', 400);
    }
    if (!/^0x[0-9a-f]{64}$/.test(txHash)) {
        throw new ClanServiceError('Invalid transaction hash format', 400);
    }

    const { data: member } = await (db as any)
        .from('clan_members')
        .select('id')
        .eq('clan_id', params.clanId)
        .eq('wallet_address', wallet)
        .maybeSingle();

    if (!member) {
        throw new ClanServiceError('Only clan members can fund this clan treasury', 403);
    }

    // T3-C2: Cross-endpoint replay check (no event_name filter)
    const { data: usedTx } = await (db as any)
        .from('chips_events')
        .select('tx_hash')
        .eq('chain_id', ACTIVE_CHAIN_ID)
        .eq('tx_hash', txHash)
        .limit(1)
        .maybeSingle();

    if (usedTx) {
        throw new ClanServiceError('This transaction has already been credited', 409, 'TRANSACTION_ALREADY_USED');
    }

    const claimContract = clanClaimAddress() || DEFAULT_CLAN_CLAIM_ADDRESS;
    const clanIdBytes32 = keccak256(toBytes(params.clanId));
    const expectedWei = parseUnits(String(params.amountChips), 18);

    const receipt = await waitForConfirmedReceipt(
        txHash,
        (msg, status = 400) => new ClanServiceError(msg, status),
    );

    verifyTreasuryFundedLog({
        logs: receipt.logs,
        claimContract,
        clanId: clanIdBytes32,
        contributor: wallet,
        minAmountWei: expectedWei,
    });

    // Atomic insert (never upsert) before crediting treasury to prevent N-times concurrent inflation.
    const { error: claimTxErr } = await (db as any).from('chips_events').insert({
        chain_id: ACTIVE_CHAIN_ID,
        tx_hash: txHash,
        log_index: 0,
        event_name: 'ClanTreasuryFunded',
        wallet_address: wallet,
        amount: expectedWei.toString(),
        memo_bytes32: clanIdBytes32,
        payload: { clanId: params.clanId, amountChips: params.amountChips },
    });
    if (claimTxErr) {
        if (claimTxErr.code === '23505') {
            throw new ClanServiceError('This transaction has already been credited', 409, 'TRANSACTION_ALREADY_USED');
        }
        throw new ClanServiceError(claimTxErr.message, 500);
    }

    const { data: newBal, error } = await (db as any).rpc('clan_credit_treasury_donation', {
        p_clan_id: params.clanId,
        p_wallet: wallet,
        p_amount: params.amountChips,
        p_tx_hash: txHash,
    });

    if (error) throw new ClanServiceError(error.message, 500);
    return { treasuryBalance: Number(newBal ?? 0) };
}
