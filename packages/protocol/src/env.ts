/**
 * Cross-platform public environment resolver (`@3077/web3` & `@3077/protocol`).
 *
 * Bundlers (Next.js webpack/Turbopack and Expo Metro) statically replace literal
 * `process.env.NEXT_PUBLIC_*` and `process.env.EXPO_PUBLIC_*` property accesses
 * at build time. Every supported public key is mapped explicitly below so static
 * bundle inlining AND `scripts/check-build-env.mjs` work identically on Web,
 * Cloudflare Workers, and React Native (iOS + Android), while `configurePublicEnv()`
 * lets native apps or tests inject runtime overrides at boot.
 */

export type PublicEnvKey =
    | 'SUPABASE_URL'
    | 'SUPABASE_ANON_KEY'
    | 'CDP_PROJECT_ID'
    | 'CDP_AUTH'
    | 'WC_PROJECT_ID'
    | 'CHAIN_ID'
    | 'BUILDER_CODE'
    | 'SENTRY_DSN'
    | 'CHIPS_ADDRESS'
    | 'MATCH_POOL_ADDRESS'
    | 'MISSION_CLAIM_ADDRESS'
    | 'LEGACY_CLAIM_ADDRESS'
    | 'CLAIM_HUB_ADDRESS'
    | 'SEASON_CLAIM_ADDRESS'
    | 'WALLET_INGAME'
    | 'VAPID_PUBLIC_KEY'
    | 'APP_URL'
    | 'ASSETS_BASE_URL'
    | 'MISSION_SYSTEM_ADDRESS'
    | 'MARKETPLACE_ADDRESS'
    | 'CLAN_CLAIM_ADDRESS'
    | 'ARENA_VAULT_ADDRESS'
    | 'TREASURY_WALLET'
    | 'CONFIG_PUBKEY'
    | 'USDC_ADDRESS'
    | 'ROOM_WS_URL'
    | 'MISSION_RPC_URL'
    | 'BASE_RPC_URL'
    | 'PAYMASTER_URL'
    | 'BUILD_NUMBER'
    | 'GIT_HASH';

export type PublicEnvOverrides = Partial<Record<PublicEnvKey, string | undefined>>;

let configuredOverrides: PublicEnvOverrides = {};

/**
 * Register runtime public env values (e.g. from `expo-constants` `extra` at mobile boot).
 * Merges into existing overrides unless `replace` is true.
 */
export function configurePublicEnv(overrides: PublicEnvOverrides, replace = false): void {
    configuredOverrides = replace ? { ...overrides } : { ...configuredOverrides, ...overrides };
}

export function resetPublicEnvForTest(): void {
    configuredOverrides = {};
}

function readBundlerEnv(key: PublicEnvKey): string | undefined {
    if (typeof process === 'undefined' || !process.env) return undefined;
    switch (key) {
        case 'SUPABASE_URL':
            return process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL;
        case 'SUPABASE_ANON_KEY':
            return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
        case 'CDP_PROJECT_ID':
            return process.env.NEXT_PUBLIC_CDP_PROJECT_ID || process.env.EXPO_PUBLIC_CDP_PROJECT_ID;
        case 'CDP_AUTH':
            return process.env.NEXT_PUBLIC_CDP_AUTH || process.env.EXPO_PUBLIC_CDP_AUTH;
        case 'WC_PROJECT_ID':
            return process.env.NEXT_PUBLIC_WC_PROJECT_ID || process.env.EXPO_PUBLIC_WC_PROJECT_ID;
        case 'CHAIN_ID':
            return process.env.NEXT_PUBLIC_CHAIN_ID || process.env.EXPO_PUBLIC_CHAIN_ID;
        case 'BUILDER_CODE':
            return process.env.NEXT_PUBLIC_BUILDER_CODE || process.env.EXPO_PUBLIC_BUILDER_CODE;
        case 'SENTRY_DSN':
            return process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.EXPO_PUBLIC_SENTRY_DSN;
        case 'CHIPS_ADDRESS':
            return process.env.NEXT_PUBLIC_CHIPS_ADDRESS || process.env.EXPO_PUBLIC_CHIPS_ADDRESS;
        case 'MATCH_POOL_ADDRESS':
            return process.env.NEXT_PUBLIC_MATCH_POOL_ADDRESS || process.env.EXPO_PUBLIC_MATCH_POOL_ADDRESS;
        case 'MISSION_CLAIM_ADDRESS':
            return process.env.NEXT_PUBLIC_MISSION_CLAIM_ADDRESS || process.env.EXPO_PUBLIC_MISSION_CLAIM_ADDRESS;
        case 'LEGACY_CLAIM_ADDRESS':
            return process.env.NEXT_PUBLIC_LEGACY_CLAIM_ADDRESS || process.env.EXPO_PUBLIC_LEGACY_CLAIM_ADDRESS;
        case 'CLAIM_HUB_ADDRESS':
            return process.env.NEXT_PUBLIC_CLAIM_HUB_ADDRESS || process.env.EXPO_PUBLIC_CLAIM_HUB_ADDRESS;
        case 'SEASON_CLAIM_ADDRESS':
            return process.env.NEXT_PUBLIC_SEASON_CLAIM_ADDRESS || process.env.EXPO_PUBLIC_SEASON_CLAIM_ADDRESS;
        case 'WALLET_INGAME':
            return process.env.NEXT_PUBLIC_WALLET_INGAME || process.env.EXPO_PUBLIC_WALLET_INGAME;
        case 'VAPID_PUBLIC_KEY':
            return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY;
        case 'APP_URL':
            return process.env.NEXT_PUBLIC_APP_URL || process.env.EXPO_PUBLIC_APP_URL;
        case 'ASSETS_BASE_URL':
            return process.env.NEXT_PUBLIC_ASSETS_BASE_URL || process.env.EXPO_PUBLIC_ASSETS_BASE_URL;
        case 'MISSION_SYSTEM_ADDRESS':
            return process.env.NEXT_PUBLIC_MISSION_SYSTEM_ADDRESS || process.env.EXPO_PUBLIC_MISSION_SYSTEM_ADDRESS;
        case 'MARKETPLACE_ADDRESS':
            return process.env.NEXT_PUBLIC_MARKETPLACE_ADDRESS || process.env.EXPO_PUBLIC_MARKETPLACE_ADDRESS;
        case 'CLAN_CLAIM_ADDRESS':
            return process.env.NEXT_PUBLIC_CLAN_CLAIM_ADDRESS || process.env.EXPO_PUBLIC_CLAN_CLAIM_ADDRESS;
        case 'ARENA_VAULT_ADDRESS':
            return process.env.NEXT_PUBLIC_ARENA_VAULT_ADDRESS || process.env.EXPO_PUBLIC_ARENA_VAULT_ADDRESS;
        case 'TREASURY_WALLET':
            return process.env.NEXT_PUBLIC_TREASURY_WALLET || process.env.EXPO_PUBLIC_TREASURY_WALLET;
        case 'CONFIG_PUBKEY':
            return process.env.NEXT_PUBLIC_CONFIG_PUBKEY || process.env.EXPO_PUBLIC_CONFIG_PUBKEY;
        case 'USDC_ADDRESS':
            return process.env.NEXT_PUBLIC_USDC_ADDRESS || process.env.EXPO_PUBLIC_USDC_ADDRESS;
        case 'ROOM_WS_URL':
            return process.env.NEXT_PUBLIC_ROOM_WS_URL || process.env.EXPO_PUBLIC_ROOM_WS_URL;
        case 'MISSION_RPC_URL':
            return process.env.NEXT_PUBLIC_MISSION_RPC_URL || process.env.EXPO_PUBLIC_MISSION_RPC_URL;
        case 'BASE_RPC_URL':
            return process.env.NEXT_PUBLIC_BASE_RPC_URL || process.env.EXPO_PUBLIC_BASE_RPC_URL;
        case 'PAYMASTER_URL':
            return process.env.NEXT_PUBLIC_PAYMASTER_URL || process.env.EXPO_PUBLIC_PAYMASTER_URL;
        case 'BUILD_NUMBER':
            return process.env.NEXT_PUBLIC_BUILD_NUMBER || process.env.EXPO_PUBLIC_BUILD_NUMBER;
        case 'GIT_HASH':
            return process.env.NEXT_PUBLIC_GIT_HASH || process.env.EXPO_PUBLIC_GIT_HASH;
    }
}

/**
 * Resolve a public env key from (1) explicit `configurePublicEnv()` overrides,
 * (2) `NEXT_PUBLIC_<KEY>`, or (3) `EXPO_PUBLIC_<KEY>`.
 */
export function getPublicEnv(key: PublicEnvKey): string | undefined {
    const override = configuredOverrides[key];
    if (override !== undefined && override !== '') return override;
    const raw = readBundlerEnv(key);
    return raw && raw.length > 0 ? raw : undefined;
}
