/**
 * Route rate limits (Phase 3 / SEC-34 + Wave 7.1 single source of truth).
 *
 * `src/worker.ts` and `middleware.ts` both read from this table so no route is
 * double-charged across `RateLimitDO` and Cloudflare native `RL_MUT*` bindings:
 *
 *  - `strict_do`: Enforced at `src/worker.ts` via `RateLimitDO` with exact
 *    `limit` / `windowMs` (security-critical auth & onchain/escrow mutations).
 *    `middleware.ts` skips `RL_MUT*` and keeps only the local Map fail-open floor.
 *  - `native`: Enforced at `middleware.ts` via in-process Map pre-filter +
 *    Cloudflare native `RL_MUT*` binding.
 *  - `memory`: Enforced at `middleware.ts` via per-isolate Map only (public reads).
 */

export type RateLimitTier = 'memory' | 'native' | 'strict_do';

export interface LimitRule {
    /** Requests allowed per window, per client. */
    limit: number;
    windowMs: number;
    /** Distributed enforcement tier (Wave 7.1). */
    tier: RateLimitTier;
    /**
     * Only apply to these methods. Empty means all.
     * Reads and writes are throttled differently: a GET costs a key, a POST
     * costs a write.
     */
    methods?: string[];
}

/**
 * Keyed by the path **after** `/api`, without the leading slash — so
 * `app/api/farcaster/route.ts` is `farcaster`.
 */
export const RATE_LIMITS: Record<string, LimitRule> = {
    // ── Spends a server-side API key on an anonymous request ───────────────
    farcaster: { limit: 20, windowMs: 60_000, tier: 'memory' },
    activity: { limit: 20, windowMs: 60_000, tier: 'memory' },
    friends: { limit: 20, windowMs: 60_000, tier: 'memory' },

    // ── Service-role reads/writes ──────────────────────────────────────────
    activities: { limit: 60, windowMs: 60_000, tier: 'memory' },
    'predictors/board': { limit: 30, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'presence/online': { limit: 120, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'presence': { limit: 120, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'live-chat': { limit: 60, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    messages: { limit: 60, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'social/moderation': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'csp-report': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },

    // ── Matchmaking: creates and consumes queue rows ──────────────────────
    'matchmaking/join': { limit: 10, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'matchmaking/cancel': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'matchmaking/pools': { limit: 30, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'matchmaking/status': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'matchmaking/backfill-bots': { limit: 10, windowMs: 60_000, tier: 'native', methods: ['POST'] },

    // ── Live AI Arena ──────────────────────────────────────────────────────
    'live-arena/power4p': { limit: 40, windowMs: 60_000, tier: 'native', methods: ['PATCH'] },
    'live-arena/directory': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },

    // ── Strict DO consistency: auth & onchain/escrow mutations ─────────────
    'auth/challenge': { limit: 30, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'auth/verify': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'auth/match': { limit: 30, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'siwe/verify': { limit: 10, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'chips/settle/propose': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST', 'PUT'] },
    'chips/settle/relay': { limit: 10, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'vault': { limit: 30, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'missions/daily-bonus': { limit: 10, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'missions/claim': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'missions/voucher': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'onboarding/claim': { limit: 10, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'onboarding/referral': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'marketplace/purchase': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'galxe/callback': { limit: 60, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'clans/claims': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'clans/war/buyin': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'match/start': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },
    'match/record': { limit: 20, windowMs: 60_000, tier: 'strict_do', methods: ['POST'] },

    // ── Public reads & native-throttled mutations ──────────────────────────
    geo: { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    config: { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'compliance/consent': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'spectator-bets': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    notices: { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'profile/public': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'missions/list': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'onboarding/progress': { limit: 60, windowMs: 60_000, tier: 'native' },
    'lobby/create': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/join': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/leave': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/kick': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/options': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/fill-bots': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/ready': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/start': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/invite': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'lobby/invites': { limit: 60, windowMs: 60_000, tier: 'native', methods: ['GET', 'DELETE'] },
    'marketplace/inventory': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'matches/active': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'matches/history': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'matches/sync-confirm': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'matches/unsynced': { limit: 60, windowMs: 60_000, tier: 'memory', methods: ['GET'] },
    'clans': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'clans/action': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'clans/chat': { limit: 60, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'clans/war/board': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'clans/war/fixture': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'clans/war/notice': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'media/upload': { limit: 10, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'profile': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST', 'PATCH', 'PUT'] },
    'profile/ecdh': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'wallet-links': { limit: 10, windowMs: 60_000, tier: 'native', methods: ['POST', 'DELETE'] },
    'push/subscribe': { limit: 20, windowMs: 60_000, tier: 'native', methods: ['POST', 'DELETE'] },
    'push/test': { limit: 10, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'friendships': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST', 'PATCH', 'DELETE'] },
    'social/poke': { limit: 30, windowMs: 60_000, tier: 'native', methods: ['POST'] },
    'feedback': { limit: 10, windowMs: 60_000, tier: 'native', methods: ['POST'] },
};

export const NEVER_LIMIT = new Set([
    'match/state',
    'match/stream',
    'media/[...key]',
]);

export const SESSION_GATED = new Set([
    'auth/logout',
    'auth/match',
    'auth/session',
    'auth/verify',
    'chips/escrow-balance',
    'chips/lobby-ticket',
    'chips/settle/propose',
    'chips/settle/relay',
    'clans',
    'clans/action',
    'clans/chat',
    'clans/claims',
    'clans/war/board',
    'clans/war/buyin',
    'clans/war/fixture',
    'clans/war/notice',
    'compliance/consent',
    'feedback',
    'friendships',
    'galxe/callback',
    'live-matches/window',
    'lobby/create',
    'lobby/invite',
    'lobby/join',
    'lobby/kick',
    'lobby/leave',
    'lobby/options',
    'lobby/fill-bots',
    'lobby/policy',
    'lobby/ready',
    'lobby/start',
    'marketplace/inventory',
    'marketplace/purchase',
    'match/record',
    'match/start',
    'matches/active',
    'matches/history',
    'matches/sync-confirm',
    'matches/unsynced',
    'matchmaking/backfill-bots',
    'matchmaking/cancel',
    'matchmaking/join',
    'matchmaking/status',
    'media/upload',
    'messages',
    'missions/claim',
    'missions/daily-bonus',
    'missions/voucher',
    'onboarding/claim',
    'onboarding/progress',
    'vault',
    'onboarding/referral',
    'profile/ecdh',
    'push/subscribe',
    'push/test',
    'social/moderation',
    'social/poke',
    'spectator-bets',
    'wallet-links',
]);

/** Look up the rule for a `/api` path. Returns null when unlimited. */
export function ruleFor(apiPath: string): LimitRule | null {
    const key = apiPath.replace(/^\/+|\/+$/g, '');
    if (!key) return null;
    if (NEVER_LIMIT.has(key)) return null;
    const rule = RATE_LIMITS[key];
    if (!rule) return null;
    return rule;
}

/** Does this rule apply to this HTTP method? */
export function ruleAppliesTo(rule: LimitRule, method: string): boolean {
    if (!rule.methods || rule.methods.length === 0) return true;
    return rule.methods.includes(method.toUpperCase());
}

export const NATIVE_BINDING_FOR_LIMIT: Record<number, string> = {
    10: 'RL_MUT10',
    20: 'RL_MUT20',
    30: 'RL_MUT30',
    40: 'RL_MUT40',
    60: 'RL_MUT60',
    120: 'RL_MUT120',
};

/**
 * Native Cloudflare Rate Limiting binding for a rule, or null when the rule
 * stays in-process (`memory`) or is already enforced by `RateLimitDO` (`strict_do`).
 */
export function nativeBindingFor(rule: LimitRule): string | null {
    if (rule.tier !== 'native') return null;
    return NATIVE_BINDING_FOR_LIMIT[rule.limit] ?? null;
}
