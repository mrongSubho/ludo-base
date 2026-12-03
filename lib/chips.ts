/**
 * MatchPool / ClaimHub / CHIPS ABIs + addresses for app join/claim (Phase 1).
 * Addresses live in env (NEXT_PUBLIC_*); fill TOKEN_PARAMS.md at deploy.
 */
import { encodeAbiParameters, getAddress, isAddress, keccak256, parseAbiParameters, toBytes, toHex } from "viem";
import { IS_MAINNET } from "./chains";

export const MATCH_POOL_ABI = [
    {
        type: "function",
        name: "joinPool",
        stateMutability: "nonpayable",
        inputs: [{ name: "poolId", type: "bytes32" }],
        outputs: [],
    },
    {
        type: "function",
        name: "claimMatch",
        stateMutability: "nonpayable",
        inputs: [{ name: "poolId", type: "bytes32" }],
        outputs: [],
    },
    {
        type: "function",
        name: "refundJoin",
        stateMutability: "nonpayable",
        inputs: [{ name: "poolId", type: "bytes32" }],
        outputs: [],
    },
    {
        type: "function",
        name: "claimable",
        stateMutability: "view",
        inputs: [
            { name: "poolId", type: "bytes32" },
            { name: "player", type: "address" },
        ],
        outputs: [{ name: "", type: "uint256" }],
    },
    {
        type: "function",
        name: "settlePool",
        stateMutability: "nonpayable",
        inputs: [
            { name: "poolId", type: "bytes32" },
            {
                name: "payoutPlan",
                type: "tuple[]",
                components: [
                    { name: "addr", type: "address" },
                    { name: "amount", type: "uint256" },
                ],
            },
            { name: "deadline", type: "uint64" },
            { name: "nonce", type: "uint256" },
            { name: "hostSig", type: "bytes" },
            { name: "edgeSig", type: "bytes" },
        ],
        outputs: [],
    },
    {
        type: "function",
        name: "getPoolSummary",
        stateMutability: "view",
        inputs: [{ name: "poolId", type: "bytes32" }],
        outputs: [
            { name: "status", type: "uint8" },
            { name: "maxSeats", type: "uint8" },
            { name: "filledSeats", type: "uint8" },
            { name: "shape", type: "uint8" },
            { name: "authority", type: "address" },
            { name: "entryFee", type: "uint128" },
            { name: "gross", type: "uint128" },
            { name: "prizeFund", type: "uint128" },
            { name: "hostBond", type: "uint128" },
            { name: "settleBy", type: "uint64" },
            { name: "claimUnlockAt", type: "uint64" },
            { name: "settleNonce", type: "uint256" },
        ],
    },
] as const;

export const CHIPS_ERC20_ABI = [
    {
        type: "function",
        name: "totalSupply",
        stateMutability: "view",
        inputs: [],
        outputs: [{ name: "", type: "uint256" }],
    },
    {
        type: "function",
        name: "approve",
        stateMutability: "nonpayable",
        inputs: [
            { name: "spender", type: "address" },
            { name: "amount", type: "uint256" },
        ],
        outputs: [{ name: "", type: "bool" }],
    },
    {
        type: "function",
        name: "allowance",
        stateMutability: "view",
        inputs: [
            { name: "owner", type: "address" },
            { name: "spender", type: "address" },
        ],
        outputs: [{ name: "", type: "uint256" }],
    },
    {
        type: "function",
        name: "balanceOf",
        stateMutability: "view",
        inputs: [{ name: "account", type: "address" }],
        outputs: [{ name: "", type: "uint256" }],
    },
    {
        type: "function",
        name: "transfer",
        stateMutability: "nonpayable",
        inputs: [
            { name: "to", type: "address" },
            { name: "amount", type: "uint256" },
        ],
        outputs: [{ name: "", type: "bool" }],
    },
    {
        type: "function",
        name: "decimals",
        stateMutability: "view",
        inputs: [],
        outputs: [{ name: "", type: "uint8" }],
    },
    {
        type: "event",
        name: "Transfer",
        inputs: [
            { name: "from", type: "address", indexed: true },
            { name: "to", type: "address", indexed: true },
            { name: "value", type: "uint256", indexed: false },
        ],
    },
] as const;

export function matchPoolAddress(): `0x${string}` | undefined {
    const a = process.env.NEXT_PUBLIC_MATCH_POOL_ADDRESS;
    if (!a || !isAddress(a)) return undefined;
    return getAddress(a);
}

export function chipsAddress(): `0x${string}` | undefined {
    const a = process.env.NEXT_PUBLIC_CHIPS_ADDRESS;
    if (!a || !isAddress(a)) return undefined;
    return getAddress(a);
}

/** Pool status enum from MatchPool. */
export const PoolStatus = {
    Open: 0,
    Funded: 1,
    Locked: 2,
    Settled: 3,
    Cancelled: 4,
    Expired: 5,
} as const;

/**
 * Deterministic pool id — must match Edge `createPool` (MatchPool comment:
 * keccak(chainId, matchId, roomCode, chainSalt)).
 */
export function derivePoolId(params: {
    chainId: number;
    matchId: string;
    roomCode: string;
    salt?: string;
}): `0x${string}` {
    const matchIdB32 = keccak256(toBytes(params.matchId));
    const roomB32 = keccak256(toBytes(params.roomCode));
    const saltB32 = keccak256(toBytes(params.salt ?? "ludo-base-pool-v1"));
    return keccak256(
        encodeAbiParameters(parseAbiParameters("uint256, bytes32, bytes32, bytes32"), [
            BigInt(params.chainId),
            matchIdB32,
            roomB32,
            saltB32,
        ]),
    );
}

export function isChipsConfigured(): boolean {
    return Boolean(matchPoolAddress() && chipsAddress());
}

/** Compact 0xabc…def for UI. */
export function shortHex(h: string | undefined | null): string {
    if (!h || h.length < 12) return h || "";
    return `${h.slice(0, 6)}…${h.slice(-4)}`;
}

export function formatChips(raw: bigint | number | undefined | null): string {
    if (raw == null) return "0";
    const n = typeof raw === "bigint" ? Number(raw) / 1e18 : raw;
    if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(n % 1_000_000_000 === 0 ? 0 : 1)}B`;
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}K`;
    return String(Math.floor(n));
}

const CHIPS_E18 = BigInt("1000000000000000000");

function formatScaledSuffix(whole: number, unitStep: number, suffix: string): string {
    const scaled = Math.floor(whole / unitStep);
    const intPart = Math.floor(scaled / 100);
    const frac = scaled % 100;
    if (frac === 0) return `${intPart}${suffix}`;
    const fracStr = String(frac).padStart(2, "0").replace(/0+$/, "");
    return `${intPart}.${fracStr}${suffix}`;
}

/**
 * Compact header/wallet formatter (`1k`, `1.19k`, `3.92M`, `1.5B`) truncated to
 * two decimals without rounding up balances.
 */
export function formatCompactChips(raw: bigint | number | undefined | null): string {
    if (raw == null) return "0";
    const whole =
        typeof raw === "bigint"
            ? raw <= BigInt(0)
                ? 0
                : Number(raw / CHIPS_E18)
            : !Number.isFinite(raw) || raw <= 0
              ? 0
              : Math.floor(raw);

    if (whole >= 1_000_000_000) return formatScaledSuffix(whole, 10_000_000, "B");
    if (whole >= 1_000_000) return formatScaledSuffix(whole, 10_000, "M");
    if (whole >= 1_000) return formatScaledSuffix(whole, 10, "k");
    return String(whole);
}

export interface TotalChipsInput {
    walletChips?: number;
    vaultAvailableChips?: number;
    vaultReservedChips?: number;
    vaultClaimableChips?: number;
    clanClaimableChips?: number;
    legacyClaimableChips?: number;
    escrowChips?: number;
}

export interface TotalChipsBreakdown {
    walletChips: number;
    vaultAvailableChips: number;
    vaultReservedChips: number;
    vaultTotalChips: number;
    vaultClaimableChips: number;
    clanClaimableChips: number;
    legacyClaimableChips: number;
    unclaimedChips: number;
    escrowChips: number;
    totalChips: number;
    totalFormatted: string;
}

function cleanWholeChips(v: unknown): number {
    const n = typeof v === "number" ? v : Number(v ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Aggregates disjoint on-chain, vault, claim-hub, and escrow CHIPS buckets. */
export function computeTotalChipsBreakdown(input: TotalChipsInput): TotalChipsBreakdown {
    const walletChips = cleanWholeChips(input.walletChips);
    const vaultAvailableChips = cleanWholeChips(input.vaultAvailableChips);
    const vaultReservedChips = cleanWholeChips(input.vaultReservedChips);
    const vaultTotalChips = vaultAvailableChips + vaultReservedChips;
    const vaultClaimableChips = cleanWholeChips(input.vaultClaimableChips);
    const clanClaimableChips = cleanWholeChips(input.clanClaimableChips);
    const legacyClaimableChips = cleanWholeChips(input.legacyClaimableChips);
    const unclaimedChips = vaultClaimableChips + clanClaimableChips + legacyClaimableChips;
    const escrowChips = cleanWholeChips(input.escrowChips);
    const totalChips = walletChips + vaultTotalChips + unclaimedChips + escrowChips;

    return {
        walletChips,
        vaultAvailableChips,
        vaultReservedChips,
        vaultTotalChips,
        vaultClaimableChips,
        clanClaimableChips,
        legacyClaimableChips,
        unclaimedChips,
        escrowChips,
        totalChips,
        totalFormatted: formatCompactChips(totalChips),
    };
}

export { toHex };

export function claimHubAddress(): `0x${string}` | undefined {
    const a = process.env.NEXT_PUBLIC_CLAIM_HUB_ADDRESS;
    if (!a || !isAddress(a)) return undefined;
    return getAddress(a);
}

export const CLAIM_HUB_ABI = [
    {
        type: "function",
        name: "claimMany",
        stateMutability: "nonpayable",
        inputs: [{ name: "poolIds", type: "bytes32[]" }],
        outputs: [],
    },
    {
        type: "function",
        name: "claimMatch",
        stateMutability: "nonpayable",
        inputs: [{ name: "poolId", type: "bytes32" }],
        outputs: [],
    },
] as const;

export function legacyClaimAddress(): `0x${string}` | undefined {
    const a = process.env.NEXT_PUBLIC_LEGACY_CLAIM_ADDRESS;
    return a && a.startsWith("0x") ? (a as `0x${string}`) : undefined;
}

export function seasonClaimAddress(): `0x${string}` | undefined {
    const a = process.env.NEXT_PUBLIC_SEASON_CLAIM_ADDRESS;
    return a && a.startsWith("0x") ? (a as `0x${string}`) : undefined;
}

export const DEFAULT_CLAN_CLAIM_ADDRESS = "0x72c1EFe1d56d1dB2E4Ce7452835636c622Cc1802" as const;

export function clanClaimAddress(): `0x${string}` | undefined {
    const a = process.env.NEXT_PUBLIC_CLAN_CLAIM_ADDRESS || (IS_MAINNET ? undefined : DEFAULT_CLAN_CLAIM_ADDRESS);
    if (!a || !isAddress(a)) return undefined;
    return getAddress(a);
}

export const CLAN_CLAIM_DEPOSIT_ABI = [
    {
        type: "function",
        name: "depositWarStake",
        stateMutability: "nonpayable",
        inputs: [
            { name: "warId", type: "bytes32" },
            { name: "clanId", type: "bytes32" },
            { name: "amount", type: "uint256" },
        ],
        outputs: [],
    },
    {
        type: "function",
        name: "fundTreasury",
        stateMutability: "nonpayable",
        inputs: [
            { name: "clanId", type: "bytes32" },
            { name: "amount", type: "uint256" },
        ],
        outputs: [],
    },
    {
        type: "function",
        name: "settleWar",
        stateMutability: "nonpayable",
        inputs: [
            { name: "warId", type: "bytes32" },
            { name: "winningClanId", type: "bytes32" },
            { name: "protocolRake", type: "uint256" },
            { name: "winningClanTreasuryCut", type: "uint256" },
        ],
        outputs: [],
    },
    {
        type: "event",
        name: "WarStakeDeposited",
        inputs: [
            { name: "warId", type: "bytes32", indexed: true },
            { name: "clanId", type: "bytes32", indexed: true },
            { name: "contributor", type: "address", indexed: true },
            { name: "amount", type: "uint256", indexed: false },
        ],
    },
    {
        type: "event",
        name: "ClanTreasuryFunded",
        inputs: [
            { name: "clanId", type: "bytes32", indexed: true },
            { name: "contributor", type: "address", indexed: true },
            { name: "amount", type: "uint256", indexed: false },
        ],
    },
    {
        type: "event",
        name: "RewardClaimed",
        inputs: [
            { name: "claimId", type: "bytes32", indexed: true },
            { name: "clanId", type: "bytes32", indexed: true },
            { name: "recipient", type: "address", indexed: true },
            { name: "amount", type: "uint256", indexed: false },
            { name: "claimType", type: "uint8", indexed: false },
        ],
    },
] as const;

export function arenaVaultAddress(): `0x${string}` | undefined {
    const a = process.env.NEXT_PUBLIC_ARENA_VAULT_ADDRESS || (IS_MAINNET ? undefined : "0xadace69584e7c301d177636101277F7f0a53a9F0");
    if (!a || !isAddress(a)) return undefined;
    return getAddress(a);
}

export const ARENA_VAULT_ABI = [
    {
        type: "function",
        name: "depositVault",
        stateMutability: "nonpayable",
        inputs: [{ name: "amount", type: "uint256" }],
        outputs: [],
    },
    {
        type: "function",
        name: "claimReward",
        stateMutability: "nonpayable",
        inputs: [
            {
                name: "voucher",
                type: "tuple",
                components: [
                    { name: "claimId", type: "bytes32" },
                    { name: "recipient", type: "address" },
                    { name: "amount", type: "uint256" },
                    { name: "claimType", type: "uint8" },
                    { name: "nonce", type: "uint256" },
                    { name: "deadline", type: "uint64" },
                ],
            },
            { name: "signature", type: "bytes" },
        ],
        outputs: [],
    },
    {
        type: "function",
        name: "claimBatch",
        stateMutability: "nonpayable",
        inputs: [
            {
                name: "vouchers",
                type: "tuple[]",
                components: [
                    { name: "claimId", type: "bytes32" },
                    { name: "recipient", type: "address" },
                    { name: "amount", type: "uint256" },
                    { name: "claimType", type: "uint8" },
                    { name: "nonce", type: "uint256" },
                    { name: "deadline", type: "uint64" },
                ],
            },
            { name: "signatures", type: "bytes[]" },
        ],
        outputs: [],
    },
    {
        type: "event",
        name: "VaultDeposited",
        inputs: [
            { name: "player", type: "address", indexed: true },
            { name: "amount", type: "uint256", indexed: false },
        ],
    },
    {
        type: "event",
        name: "VaultClaimed",
        inputs: [
            { name: "claimId", type: "bytes32", indexed: true },
            { name: "recipient", type: "address", indexed: true },
            { name: "amount", type: "uint256", indexed: false },
            { name: "claimType", type: "uint8", indexed: false },
        ],
    },
] as const;

export const LEGACY_CLAIM_ABI = [
    {
        type: "function",
        name: "claim",
        stateMutability: "nonpayable",
        inputs: [
            { name: "chipsAmount", type: "uint256" },
            { name: "proof", type: "bytes32[]" },
        ],
        outputs: [],
    },
    {
        type: "function",
        name: "claimed",
        stateMutability: "view",
        inputs: [{ name: "wallet", type: "address" }],
        outputs: [{ type: "bool" }],
    },
    {
        type: "function",
        name: "snapshotRoot",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "bytes32" }],
    },
    {
        type: "function",
        name: "windowEndsAt",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "uint64" }],
    },
] as const;

export const SEASON_CLAIM_ABI = [
    {
        type: "function",
        name: "claim",
        stateMutability: "nonpayable",
        inputs: [
            { name: "epoch", type: "uint256" },
            { name: "amount", type: "uint256" },
            { name: "proof", type: "bytes32[]" },
        ],
        outputs: [],
    },
    {
        type: "function",
        name: "claimed",
        stateMutability: "view",
        inputs: [
            { name: "epoch", type: "uint256" },
            { name: "wallet", type: "address" },
        ],
        outputs: [{ type: "bool" }],
    },
    {
        type: "function",
        name: "epochRoot",
        stateMutability: "view",
        inputs: [{ name: "epoch", type: "uint256" }],
        outputs: [{ type: "bytes32" }],
    },
] as const;
