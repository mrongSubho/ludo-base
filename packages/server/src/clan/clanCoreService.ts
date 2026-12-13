/* eslint-disable @typescript-eslint/no-explicit-any */
import { serviceDb } from '../serverAuth';
import {
    createPublicClient,
    http,
    type Address,
    type Hex,
} from 'viem';
import { ACTIVE_CHAIN, ACTIVE_CHAIN_ID, IS_MAINNET } from '@3077/web3/chains';
import {
    CHIPS_ERC20_ABI,
    chipsAddress,
} from '@3077/web3/chips';
import { getActiveRpcUrl, verifyErc20TransferLog, waitForConfirmedReceipt } from '../onchainReceipt';
import { recordSocialOnboarding } from '../onboardingProgressWriter';
import { filterProfanity } from '../moderation';
import type {
    Clan,
    ClanMember,
    ClanJoinPolicy,
    ClanCrest,
    ClanLevelConfig,
} from '@3077/protocol/clan/types';

const SEPOLIA_CHIPS_FALLBACK: Address = '0xB200000000000000000000821408122b9Ed3d05B';
function resolveChipsContract(): Address {
    const configured = chipsAddress();
    if (configured) return configured;
    if (IS_MAINNET) throw new ClanServiceError('CHIPS contract is not configured for Base Mainnet', 503);
    return SEPOLIA_CHIPS_FALLBACK;
}
export const PROTOCOL_TREASURY_WALLET: Address =
    (process.env.NEXT_PUBLIC_TREASURY_WALLET as Address) ||
    '0xbcCa5DcBF293D98A627fD3814D5AE8249bB1DFaF';
const CLAN_CREATION_FEE_RAW = BigInt(10_000) * (BigInt(10) ** BigInt(18)); // 10,000 CHIPS in 1e18

/**
 * Read a player's on-chain CHIPS ERC-20 balance on Base Sepolia.
 */
export async function getOnChainChipsBalance(walletAddress: string): Promise<bigint> {
    try {
        const tokenAddress = resolveChipsContract();
        const rpc = getActiveRpcUrl();
        const client = createPublicClient({ chain: ACTIVE_CHAIN, transport: http(rpc) });
        const bal = await client.readContract({
            address: tokenAddress,
            abi: CHIPS_ERC20_ABI,
            functionName: 'balanceOf',
            args: [walletAddress as Address],
        });
        return BigInt(bal);
    } catch (e) {
        console.warn('[clanService] Failed to read on-chain CHIPS balance:', e);
        return BigInt(0);
    }
}

export class ClanServiceError extends Error {
    constructor(
        message: string,
        public readonly statusCode: number = 400,
        public readonly code?: string,
    ) {
        super(message);
        this.name = 'ClanServiceError';
    }
}

/**
 * Fetch a single clan by its unique ID.
 */
export async function getClan(clanId: string): Promise<Clan | null> {
    const db = serviceDb();
    const { data, error } = await (db as any)
        .from('clans')
        .select('*')
        .eq('id', clanId)
        .eq('status', 'active')
        .maybeSingle();

    if (error || !data) return null;
    return data as Clan;
}

/**
 * Fetch a single clan by its unique tag.
 */
export async function getClanByTag(tag: string): Promise<Clan | null> {
    const db = serviceDb();
    const { data, error } = await (db as any)
        .from('clans')
        .select('*')
        .eq('tag', tag.trim().toUpperCase())
        .eq('status', 'active')
        .maybeSingle();

    if (error || !data) return null;
    return data as Clan;
}

/**
 * Search and discover active clans.
 */
export async function searchClans(options: {
    query?: string;
    division?: string;
    limit?: number;
    offset?: number;
}): Promise<{ clans: Clan[]; total: number }> {
    const db = serviceDb();
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const offset = Math.max(options.offset ?? 0, 0);
    // Strip control chars and bound length before invoking parameterized SQL RPC
    const cleanQuery = options.query
        ? options.query.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 32)
        : '';
    const pQuery = cleanQuery.length > 0 ? cleanQuery : null;

    const { data, error } = await (db as any).rpc('search_active_clans', {
        p_query: pQuery,
        p_division: options.division || null,
        p_limit: limit,
        p_offset: offset,
    });
    if (error) {
        throw new ClanServiceError(error.message, 500);
    }

    const rows = (data || []) as Array<{ clan: Clan; total_count: number | string }>;
    const total = rows.length > 0 ? Number(rows[0].total_count || 0) : 0;
    const maskedClans = rows.map((r) =>
        r.clan.treasury_public ? r.clan : { ...r.clan, treasury_balance: 0 },
    );

    return {
        clans: maskedClans,
        total,
    };
}

/**
 * Get clan level configuration details.
 */
export async function getClanLevelConfig(level: number): Promise<ClanLevelConfig | null> {
    const db = serviceDb();
    const { data } = await (db as any)
        .from('clan_level_config')
        .select('*')
        .eq('level', level)
        .maybeSingle();

    return (data as ClanLevelConfig) || null;
}

/**
 * Fetch next clan level config (for CXP progress bars).
 */
export async function getNextClanLevelConfig(currentLevel: number): Promise<ClanLevelConfig | null> {
    const db = serviceDb();
    const { data } = await (db as any)
        .from('clan_level_config')
        .select('*')
        .gt('level', currentLevel)
        .order('level', { ascending: true })
        .limit(1)
        .maybeSingle();

    return (data as ClanLevelConfig) || null;
}

/**
 * Get the current clan and member record for a player's wallet.
 */
export async function getPlayerClan(walletAddress: string): Promise<{
    clan: Clan;
    member: ClanMember;
    levelConfig: ClanLevelConfig | null;
} | null> {
    const db = serviceDb();
    const wallet = walletAddress.toLowerCase();

    const { data: member, error: memberErr } = await (db as any)
        .from('clan_members')
        .select('*')
        .eq('wallet_address', wallet)
        .maybeSingle();

    if (memberErr || !member) return null;

    const clan = await getClan(member.clan_id);
    if (!clan) return null;

    const levelConfig = await getClanLevelConfig(clan.level);

    return {
        clan,
        member: member as ClanMember,
        levelConfig,
    };
}

/**
 * Pre-flight availability & balance check before on-chain clan creation tx.
 */
export async function checkClanAvailability(params: {
    walletAddress: string;
    name: string;
    tag: string;
}): Promise<{
    available: boolean;
    reason?: string;
    onChainChips: string;
    hasEnoughChips: boolean;
}> {
    const db = serviceDb();
    const wallet = params.walletAddress.toLowerCase();
    const name = params.name.trim();
    const tag = params.tag.trim().toUpperCase();

    if (name.length < 3 || name.length > 24) {
        return { available: false, reason: 'Clan name must be between 3 and 24 characters', onChainChips: '0', hasEnoughChips: false };
    }
    if (tag.length < 2 || tag.length > 5 || !/^[A-Z0-9]+$/.test(tag)) {
        return { available: false, reason: 'Clan tag must be 2–5 alphanumeric characters', onChainChips: '0', hasEnoughChips: false };
    }

    const [existingMember, nameClash, tagClash, chipsBal] = await Promise.all([
        getPlayerClan(wallet),
        (db as any).from('clans').select('id').ilike('name', name).limit(1).maybeSingle(),
        (db as any).from('clans').select('id').eq('tag', tag).limit(1).maybeSingle(),
        getOnChainChipsBalance(wallet),
    ]);

    const hasEnoughChips = chipsBal >= CLAN_CREATION_FEE_RAW;
    if (existingMember) {
        return {
            available: false,
            reason: 'You are already a member of a clan',
            onChainChips: chipsBal.toString(),
            hasEnoughChips,
        };
    }
    if (nameClash?.data) {
        return {
            available: false,
            reason: 'That clan name is already taken',
            onChainChips: chipsBal.toString(),
            hasEnoughChips,
        };
    }
    if (tagClash?.data) {
        return {
            available: false,
            reason: 'That clan tag is already taken',
            onChainChips: chipsBal.toString(),
            hasEnoughChips,
        };
    }

    return {
        available: true,
        onChainChips: chipsBal.toString(),
        hasEnoughChips,
    };
}

/**
 * Server-sourced clan tags for a list of wallets (prevents client tag spoofing).
 */
export async function getClanTagsForWallets(
    wallets: string[],
): Promise<Record<string, { clanId: string; tag: string; name: string }>> {
    const clean = [...new Set(wallets.map((w) => w.toLowerCase()).filter(Boolean))];
    if (clean.length === 0) return {};

    const db = serviceDb();
    const { data } = await (db as any)
        .from('clan_members')
        .select('wallet_address, clan_id, clan:clans(id, tag, name, status)')
        .in('wallet_address', clean);

    const out: Record<string, { clanId: string; tag: string; name: string }> = {};
    for (const row of data || []) {
        if (row?.clan?.status === 'active' && row?.clan?.tag) {
            out[String(row.wallet_address).toLowerCase()] = {
                clanId: String(row.clan_id),
                tag: String(row.clan.tag),
                name: String(row.clan.name),
            };
        }
    }
    return out;
}

/**
 * Create a new clan using the atomic Postgres RPC `clan_create_with_escrow`.
 * Spends 10,000 CHIPS from the user's escrow account to the protocol treasury.
 */
export async function createClan(params: {
    leaderWallet: string;
    name: string;
    tag: string;
    bio?: string;
    crest?: ClanCrest;
    txHash?: string;
}): Promise<{ clanId: string }> {
    const db = serviceDb();
    const leader = params.leaderWallet.toLowerCase();
    const name = filterProfanity(params.name.trim()).trim();
    const tag = params.tag.trim().toUpperCase();

    if (name.length < 3 || name.length > 24) {
        throw new ClanServiceError('Clan name must be between 3 and 24 characters', 400);
    }
    if (tag.length < 2 || tag.length > 5) {
        throw new ClanServiceError('Clan tag must be between 2 and 5 characters', 400);
    }
    if (!/^[A-Z0-9]+$/.test(tag)) {
        throw new ClanServiceError('Clan tag must contain only alphanumeric characters', 400);
    }

    // Check if player is already in a clan
    const existing = await getPlayerClan(leader);
    if (existing) {
        throw new ClanServiceError('You must leave your current clan before creating a new one', 409);
    }

    const crestJson = params.crest ?? {
        emblem: 'shield',
        primary: '#00E5FF',
        secondary: '#0D1117',
    };

    // If an on-chain transaction hash is provided, verify the confirmed CHIPS transfer strictly.
    if (params.txHash) {
        const txHash = params.txHash.trim().toLowerCase();
        if (!/^0x[0-9a-f]{64}$/.test(txHash)) {
            throw new ClanServiceError('Invalid transaction hash format', 400);
        }

        // T3-C2: Cross-endpoint replay prevention across clans.crest and ALL chips_events
        const [{ data: existingTx }, { data: existingEvent }] = await Promise.all([
            (db as any)
                .from('clans')
                .select('id')
                .contains('crest', { txHash })
                .maybeSingle(),
            (db as any)
                .from('chips_events')
                .select('tx_hash')
                .eq('chain_id', ACTIVE_CHAIN_ID)
                .eq('tx_hash', txHash)
                .limit(1)
                .maybeSingle(),
        ]);

        if (existingTx || existingEvent) {
            throw new ClanServiceError('This transaction hash has already been used', 409, 'TRANSACTION_ALREADY_USED');
        }

        const tokenContract = resolveChipsContract();
        const receipt = await waitForConfirmedReceipt(
            txHash,
            (msg, status = 400) => new ClanServiceError(msg, status),
        );
        verifyErc20TransferLog({
            logs: receipt.logs,
            tokenContract,
            expectedFrom: leader,
            expectedTo: PROTOCOL_TREASURY_WALLET,
            minAmountWei: CLAN_CREATION_FEE_RAW,
            makeError: (msg, status = 400) => new ClanServiceError(msg, status),
        });

        // Atomic claim in chips_events BEFORE creating the clan (prevents concurrent & cross-endpoint replay).
        const { error: claimTxErr } = await (db as any)
            .from('chips_events')
            .insert({
                chain_id: ACTIVE_CHAIN_ID,
                tx_hash: txHash,
                log_index: 0,
                event_name: 'ClanCreatedOnChain',
                wallet_address: leader,
                amount: CLAN_CREATION_FEE_RAW.toString(),
                payload: {
                    name,
                    tag,
                    treasury: PROTOCOL_TREASURY_WALLET,
                },
            });
        if (claimTxErr) {
            if (claimTxErr.code === '23505') {
                throw new ClanServiceError('This transaction hash has already been used', 409, 'TRANSACTION_ALREADY_USED');
            }
            throw new ClanServiceError(claimTxErr.message, 500);
        }

        const crestWithTx = {
            ...crestJson,
            txHash,
        };

        const { data: clanData, error: clanErr } = await (db as any)
            .from('clans')
            .insert({
                name,
                tag,
                bio: params.bio?.trim() || null,
                crest: crestWithTx,
                leader_wallet: leader,
                level: 1,
                member_count: 1,
            })
            .select('id')
            .single();

        if (clanErr) {
            if (clanErr.code === '23505') {
                throw new ClanServiceError('A clan with this name or tag already exists', 409, 'NAME_OR_TAG_TAKEN');
            }
            throw new ClanServiceError(clanErr.message, 500);
        }

        const clanId = clanData.id;

        const { error: memberErr } = await (db as any)
            .from('clan_members')
            .insert({
                clan_id: clanId,
                wallet_address: leader,
                role: 'commander',
            });

        if (memberErr) {
            throw new ClanServiceError(memberErr.message, 500);
        }

        // Complete 'clan' onboarding track
        try {
            await recordSocialOnboarding(db, leader, 'clan', 1);
        } catch {
            // Best-effort onboarding credit
        }

        return { clanId };
    }

    const requestId = crypto.randomUUID();

    // Legacy fallback (no txHash): debit from genuinely funded DB escrow only.
    // Unbacked on-chain-to-escrow minting is disallowed; on-chain creation requires txHash proof.
    const { data, error } = await (db as any).rpc('clan_create_with_escrow', {
        p_leader_wallet: leader,
        p_name: name,
        p_tag: tag,
        p_bio: params.bio?.trim() || null,
        p_crest: crestJson,
        p_request_id: requestId,
    });

    if (error) {
        const msg = String(error.message || '');
        if (msg.includes('INSUFFICIENT_ESCROW') || msg.includes('insufficient_escrow')) {
            throw new ClanServiceError('Insufficient CHIPS balance (10,000 CHIPS required to create a clan)', 402, 'INSUFFICIENT_CHIPS');
        }
        if (msg.includes('ALREADY_IN_CLAN') || msg.includes('already in a clan')) {
            throw new ClanServiceError('You are already a member of a clan', 409);
        }
        if (msg.includes('BAD_NAME')) {
            throw new ClanServiceError('Clan name must be between 3 and 24 characters', 400);
        }
        if (msg.includes('BAD_TAG')) {
            throw new ClanServiceError('Clan tag must be between 2 and 5 characters', 400);
        }
        if (msg.includes('PLAYER_NOT_FOUND')) {
            throw new ClanServiceError('Player profile not found. Please connect your wallet first.', 404);
        }
        if (msg.includes('ESCROW_DISABLED')) {
            throw new ClanServiceError('Escrow deposits are currently paused.', 503);
        }
        if (error.code === '23505') {
            throw new ClanServiceError('A clan with this name or tag already exists', 409, 'NAME_OR_TAG_TAKEN');
        }
        throw new ClanServiceError(error.message, 500);
    }

    const clanId = data?.clan_id || data;
    try {
        await recordSocialOnboarding(db, leader, 'clan', 1);
    } catch {
        // Best-effort onboarding credit
    }
    return { clanId };
}

/**
 * Update clan settings (bio, join policy, minimum requirements, treasury visibility).
 */
export async function updateClanSettings(
    clanId: string,
    actorWallet: string,
    updates: {
        bio?: string;
        join_policy?: ClanJoinPolicy;
        min_rxp?: number;
        min_level?: number;
        farcaster_channel?: string;
        treasury_public?: boolean;
    },
): Promise<void> {
    const db = serviceDb();
    const actor = actorWallet.toLowerCase();

    const { data: member } = await (db as any)
        .from('clan_members')
        .select('role')
        .eq('clan_id', clanId)
        .eq('wallet_address', actor)
        .maybeSingle();

    if (!member || !['commander', 'officer'].includes(member.role)) {
        throw new ClanServiceError('Only commanders and officers can update clan settings', 403);
    }

    if (typeof updates.treasury_public === 'boolean' && member.role !== 'commander') {
        throw new ClanServiceError('Only the clan commander can change treasury visibility', 403);
    }

    const payload: Record<string, unknown> = {};
    if (typeof updates.bio === 'string') payload.bio = filterProfanity(updates.bio.trim()).slice(0, 200);
    if (updates.join_policy) payload.join_policy = updates.join_policy;
    if (typeof updates.min_rxp === 'number') payload.min_rxp = Math.max(0, updates.min_rxp);
    if (typeof updates.min_level === 'number') payload.min_level = Math.max(1, updates.min_level);
    if (typeof updates.farcaster_channel === 'string') {
        payload.farcaster_channel = updates.farcaster_channel.trim().slice(0, 64);
    }
    if (typeof updates.treasury_public === 'boolean') {
        payload.treasury_public = updates.treasury_public;
    }

    if (Object.keys(payload).length === 0) return;

    const { error } = await (db as any)
        .from('clans')
        .update(payload)
        .eq('id', clanId);

    if (error) throw new ClanServiceError(error.message, 500);
}

/**
 * Escalating CHIPS fee for clan rebranding:
 * 1st rename (renameCount=0): 2,000 CHIPS
 * 2nd rename (renameCount=1): 3,000 CHIPS
 * 3rd rename (renameCount=2): 5,000 CHIPS
 * 4th rename (renameCount=3): 8,000 CHIPS ... (Fibonacci progression)
 */
export function getClanRenameFeeChips(renameCount: number): number {
    const count = Math.max(0, Math.floor(Number(renameCount) || 0));
    if (count === 0) return 2000;
    if (count === 1) return 3000;
    let prev = 2000;
    let curr = 3000;
    for (let i = 2; i <= count; i++) {
        const next = prev + curr;
        prev = curr;
        curr = next;
    }
    return curr;
}

/**
 * Update clan crest customization (commander or officer).
 */
export async function updateClanCrest(
    clanId: string,
    actorWallet: string,
    crest: Partial<ClanCrest>,
): Promise<ClanCrest> {
    const db = serviceDb();
    const actor = actorWallet.toLowerCase();

    const [{ data: member }, { data: clan }] = await Promise.all([
        (db as any)
            .from('clan_members')
            .select('role')
            .eq('clan_id', clanId)
            .eq('wallet_address', actor)
            .maybeSingle(),
        (db as any)
            .from('clans')
            .select('id, crest, status')
            .eq('id', clanId)
            .eq('status', 'active')
            .maybeSingle(),
    ]);

    if (!clan) throw new ClanServiceError('Clan not found', 404);
    if (!member || !['commander', 'officer'].includes(member.role)) {
        throw new ClanServiceError('Only commanders and officers can update the clan crest', 403);
    }

    const existing = (clan.crest || {}) as ClanCrest;
    const nextCrest: ClanCrest = {
        ...existing,
        emblem: typeof crest.emblem === 'string' && crest.emblem.trim()
            ? crest.emblem.trim().slice(0, 24)
            : (existing.emblem || 'shield'),
        primary: typeof crest.primary === 'string' && /^#[0-9a-fA-F]{6}$/.test(crest.primary.trim())
            ? crest.primary.trim()
            : (existing.primary || '#00E5FF'),
        secondary: typeof crest.secondary === 'string' && /^#[0-9a-fA-F]{6}$/.test(crest.secondary.trim())
            ? crest.secondary.trim()
            : (existing.secondary || '#0D1117'),
    };

    const { error } = await (db as any)
        .from('clans')
        .update({ crest: nextCrest })
        .eq('id', clanId);

    if (error) throw new ClanServiceError(error.message, 500);
    return nextCrest;
}

/**
 * Rebrand clan name and/or tag (commander-only, escalating CHIPS fee on-chain).
 */
export async function renameClan(params: {
    clanId: string;
    commanderWallet: string;
    newName?: string;
    newTag?: string;
    txHash: string;
}): Promise<{ name: string; tag: string; rename_count: number; nextRenameFeeChips: number }> {
    const db = serviceDb();
    const actor = params.commanderWallet.toLowerCase();

    const [{ data: member }, { data: clan }] = await Promise.all([
        (db as any)
            .from('clan_members')
            .select('role')
            .eq('clan_id', params.clanId)
            .eq('wallet_address', actor)
            .maybeSingle(),
        (db as any)
            .from('clans')
            .select('*')
            .eq('id', params.clanId)
            .eq('status', 'active')
            .maybeSingle(),
    ]);

    if (!clan) throw new ClanServiceError('Clan not found', 404);
    if (!member || member.role !== 'commander') {
        throw new ClanServiceError('Only the clan commander can rebrand the clan', 403);
    }

    const nextName = typeof params.newName === 'string' && params.newName.trim()
        ? filterProfanity(params.newName.trim()).trim()
        : String(clan.name);
    const nextTag = typeof params.newTag === 'string' && params.newTag.trim()
        ? params.newTag.trim().toUpperCase()
        : String(clan.tag).toUpperCase();

    if (nextName === clan.name && nextTag === clan.tag) {
        throw new ClanServiceError('New name or tag must differ from current identity', 400);
    }
    if (nextName.length < 3 || nextName.length > 24) {
        throw new ClanServiceError('Clan name must be between 3 and 24 characters', 400);
    }
    if (nextTag.length < 2 || nextTag.length > 5 || !/^[A-Z0-9]+$/.test(nextTag)) {
        throw new ClanServiceError('Clan tag must be 2–5 alphanumeric characters', 400);
    }

    const [nameClash, tagClash] = await Promise.all([
        nextName.toLowerCase() !== String(clan.name).toLowerCase()
            ? (db as any).from('clans').select('id').ilike('name', nextName).neq('id', params.clanId).limit(1).maybeSingle()
            : Promise.resolve({ data: null }),
        nextTag !== String(clan.tag).toUpperCase()
            ? (db as any).from('clans').select('id').eq('tag', nextTag).neq('id', params.clanId).limit(1).maybeSingle()
            : Promise.resolve({ data: null }),
    ]);

    if (nameClash?.data) {
        throw new ClanServiceError('That clan name is already taken', 409, 'NAME_OR_TAG_TAKEN');
    }
    if (tagClash?.data) {
        throw new ClanServiceError('That clan tag is already taken', 409, 'NAME_OR_TAG_TAKEN');
    }

    const currentRenameCount = Math.max(0, Number(clan.rename_count || 0));
    const requiredChips = getClanRenameFeeChips(currentRenameCount);
    const requiredWei = BigInt(requiredChips) * (BigInt(10) ** BigInt(18));

    const txHash = params.txHash?.trim().toLowerCase();
    if (!txHash || !/^0x[0-9a-f]{64}$/.test(txHash)) {
        throw new ClanServiceError(
            `Confirmed on-chain transaction (${requiredChips.toLocaleString()} CHIPS) is required`,
            400,
        );
    }

    // Prevent transaction hash reuse
    const { data: priorEvent } = await (db as any)
        .from('chips_events')
        .select('tx_hash')
        .eq('chain_id', ACTIVE_CHAIN_ID)
        .eq('tx_hash', txHash)
        .limit(1)
        .maybeSingle();

    if (priorEvent) {
        throw new ClanServiceError('This transaction hash has already been used', 409, 'TX_ALREADY_USED');
    }

    const tokenAddress = resolveChipsContract();
    const receipt = await waitForConfirmedReceipt(
        txHash as Hex,
        (msg, status = 400) => new ClanServiceError(msg, status),
    );
    verifyErc20TransferLog({
        logs: receipt.logs,
        tokenContract: tokenAddress,
        expectedFrom: actor,
        expectedTo: PROTOCOL_TREASURY_WALLET,
        minAmountWei: requiredWei,
        makeError: (msg, status = 400) => new ClanServiceError(msg, status),
    });

    const nextCount = currentRenameCount + 1;
    // T3-C2: Atomic insert into chips_events BEFORE mutating clan identity.
    const { error: claimTxErr } = await (db as any)
        .from('chips_events')
        .insert({
            chain_id: ACTIVE_CHAIN_ID,
            tx_hash: txHash,
            log_index: 0,
            event_name: 'ClanRenamedOnChain',
            wallet_address: actor,
            amount: requiredWei.toString(),
            payload: {
                clanId: params.clanId,
                previousName: clan.name,
                previousTag: clan.tag,
                newName: nextName,
                newTag: nextTag,
                renameCount: nextCount,
                treasury: PROTOCOL_TREASURY_WALLET,
            },
        });
    if (claimTxErr) {
        if (claimTxErr.code === '23505') {
            throw new ClanServiceError('This transaction hash has already been used', 409, 'TX_ALREADY_USED');
        }
        throw new ClanServiceError(claimTxErr.message, 500);
    }

    const { error: updErr } = await (db as any)
        .from('clans')
        .update({
            name: nextName,
            tag: nextTag,
            rename_count: nextCount,
        })
        .eq('id', params.clanId);

    if (updErr) {
        if (updErr.code === '23505') {
            throw new ClanServiceError('A clan with this name or tag already exists', 409, 'NAME_OR_TAG_TAKEN');
        }
        throw new ClanServiceError(updErr.message, 500);
    }

    return {
        name: nextName,
        tag: nextTag,
        rename_count: nextCount,
        nextRenameFeeChips: getClanRenameFeeChips(nextCount),
    };
}
