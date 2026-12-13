/**
 * Pure Config Envelope & Feature Flag Types (`@3077/protocol`).
 * Zero runtime or transport dependencies so Web, Mobile, and Worker share
 * identical signed config schemas and safe defaults.
 */

export type FeatureFlagKey =
    | 'paidPools'
    | 'spectatorBetting'
    | 'clanWars'
    | 'welcomeGrant'
    | 'arenaVaultDeposits'
    | 'quickMode'
    | 'freeBotBackfill';

export interface MinClientVersionMap {
    web: string;
    ios: string;
    android: string;
}

export interface ConfigBuckets {
    1001: {
        tiers: number[];
        minWagerChips: number;
        maxWagerChips: number;
    };
    1002: {
        matchSettleSec: number;
        claimChallengeSec: number;
        turnClockMs: number;
        bettingWindowMs: number;
    };
    1003: {
        maxRakeBps: number;
        spectatorPoolFeeBps: number;
        clanWarGovBps: number;
    };
    1004: Record<FeatureFlagKey, boolean>;
    1005: {
        rpcUrls: {
            baseSepolia: string[];
            baseMainnet: string[];
        };
        blockedCountries: string[];
        euDmaCountries: string[];
        tosVersion: string;
        privacyVersion: string;
        minClientVersion: MinClientVersionMap;
        minRoomProtocolVersion: number;
    };
}

export interface SignedConfigEnvelope {
    version: number;
    issuedAt: string;
    buckets: ConfigBuckets;
    alg: 'ECDSA-P256-SHA256';
    keyId: string;
    signature: string;
}

export const BLOCKED_COUNTRIES_DEFAULT: readonly string[] = ['KP', 'IR', 'SY', 'CU'];

export const EU_DMA_COUNTRIES: readonly string[] = [
    'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR',
    'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL',
    'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO',
];

function readPublicRpcUrl(val: string | undefined): string[] {
    if (val && typeof val === 'string' && /^https?:\/\//i.test(val.trim())) {
        return [val.trim()];
    }
    return [];
}

export const DEFAULT_PUBLIC_BASE_SEPOLIA_RPCS: readonly string[] = [
    ...readPublicRpcUrl(typeof process !== 'undefined' ? process.env?.NEXT_PUBLIC_MISSION_RPC_URL : undefined),
    'https://sepolia.base.org',
    'https://base-sepolia-rpc.publicnode.com',
].filter((url, idx, arr) => arr.indexOf(url) === idx);

export const DEFAULT_PUBLIC_BASE_MAINNET_RPCS: readonly string[] = [
    ...readPublicRpcUrl(typeof process !== 'undefined' ? process.env?.NEXT_PUBLIC_BASE_RPC_URL : undefined),
    'https://mainnet.base.org',
    'https://base-rpc.publicnode.com',
].filter((url, idx, arr) => arr.indexOf(url) === idx);

export const DEFAULT_MIN_CLIENT_VERSION: MinClientVersionMap = {
    web: '0.1.0',
    ios: '0.1.0',
    android: '0.1.0',
};

export const DEFAULT_CONFIG_BUCKETS: ConfigBuckets = {
    1001: {
        tiers: [0, 50, 100, 250, 500, 1000, 2500, 5000, 10000],
        minWagerChips: 0,
        maxWagerChips: 50000,
    },
    1002: {
        matchSettleSec: 180,
        claimChallengeSec: 604800,
        turnClockMs: 15000,
        bettingWindowMs: 15000,
    },
    1003: {
        maxRakeBps: 500,
        spectatorPoolFeeBps: 500,
        clanWarGovBps: 2000,
    },
    1004: {
        paidPools: true,
        spectatorBetting: true,
        clanWars: true,
        welcomeGrant: true,
        arenaVaultDeposits: true,
        quickMode: true,
        freeBotBackfill: true,
    },
    1005: {
        rpcUrls: {
            baseSepolia: [...DEFAULT_PUBLIC_BASE_SEPOLIA_RPCS],
            baseMainnet: [...DEFAULT_PUBLIC_BASE_MAINNET_RPCS],
        },
        blockedCountries: [...BLOCKED_COUNTRIES_DEFAULT],
        euDmaCountries: [...EU_DMA_COUNTRIES],
        tosVersion: 'v1',
        privacyVersion: 'v1',
        minClientVersion: { ...DEFAULT_MIN_CLIENT_VERSION },
        minRoomProtocolVersion: 1,
    },
};
