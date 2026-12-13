/**
 * Auth session proofs:
 * - A: EIP-712 match session (one sign per match → moves/powers without popups)
 * - B: SIWE app session (chat / profile / settings — not match moves)
 * - C: Smart wallets sign the same EIP-712 grant once (no extra path required)
 */

import {
    DEFAULT_CHAIN_ID,
    parseChainId,
    type SupportedChainId,
} from './chains';

export const SESSION_TTL_MS = 30 * 60 * 1000;
export const APP_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * EIP-712 match-session domain for a supported chain.
 * Throws on any other chain id — callers must fail closed, never coerce.
 * Client and Edge must build byte-identical domains or verification fails.
 */
export function buildSessionDomain(chainId: number = DEFAULT_CHAIN_ID): {
    name: string;
    version: string;
    chainId: SupportedChainId;
} {
    const parsed = parseChainId(chainId);
    if (parsed === null) {
        throw new Error(`Unsupported signing chain: ${String(chainId)}`);
    }
    return { name: 'Ludo Base', version: '1', chainId: parsed };
}

export const LUDO_SESSION_DOMAIN = {
    name: 'Ludo Base',
    version: '1',
    chainId: 84532,
    // NOTE: no verifyingContract by design — there is no onchain verifier
    // contract, and a 0x0 placeholder renders as a scam signal in wallets
    // (Coinbase flags the Review screen). EIP-712 treats it as optional.
    // Changing this invalidates outstanding match sessions (30min TTL);
    // they fail closed and the user signs once more.
} as const;

export const LUDO_SESSION_TYPES = {
    LudoMatchSession: [
        { name: 'wallet', type: 'address' },
        { name: 'matchId', type: 'string' },
        { name: 'roomCode', type: 'string' },
        { name: 'expiresAt', type: 'uint256' },
        { name: 'nonce', type: 'string' },
    ],
} as const;

export interface MatchSessionTypedMessage {
    wallet: `0x${string}`;
    matchId: string;
    roomCode: string;
    expiresAt: bigint;
    nonce: string;
}

export interface MatchSessionPayload {
    wallet: string;
    matchId: string;
    roomCode: string;
    expiresAt: number;
    nonce: string;
}

export function buildMatchSessionPayload(params: {
    wallet: string;
    matchId: string;
    roomCode: string;
    ttlMs?: number;
}): MatchSessionPayload {
    return {
        wallet: params.wallet.toLowerCase(),
        matchId: params.matchId,
        roomCode: params.roomCode,
        expiresAt: Date.now() + (params.ttlMs ?? SESSION_TTL_MS),
        nonce: crypto.randomUUID(),
    };
}

export interface ParsedSiweMessage {
    domain: string;
    address: string;
    issuedAt: string;
    expirationTime: string;
    nonce: string;
    chainId: SupportedChainId;
}

/**
 * Domains this deployment will issue a session for.
 * Shared across `/api/siwe/verify`, `/api/auth/verify`, and CSRF origin checks.
 */
export function allowedAuthDomains(host: string): Set<string> {
    const set = new Set<string>();
    if (host) {
        const lower = host.toLowerCase();
        set.add(lower);
        const hostWithoutPort = lower.replace(/:\d+$/, '');
        set.add(hostWithoutPort);
    }
    for (const d of (process.env.SIWE_ALLOWED_DOMAINS || '').split(',')) {
        const t = d.trim().toLowerCase();
        if (t) {
            set.add(t);
            const dWithoutPort = t.replace(/:\d+$/, '');
            set.add(dWithoutPort);
            const dWithoutScheme = dWithoutPort.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/.*$/, '');
            if (dWithoutScheme) {
                set.add(dWithoutScheme);
            }
        }
    }
    return set;
}

/** SIWE-style app session for chat / profile / settings (not match moves).
 * Short custom copy (not strict EIP-4361 prose) so wallets show plain text
 * instead of a wall of fields. Single source of truth — client and server
 * build the identical text, so restyle freely here only. Nonce stays: the
 * server requires it present and unique per session. */
export function buildSiweMessage(params: {
    domain: string;
    address: string;
    issuedAt: string;
    expirationTime: string;
    nonce: string;
    /** Signing chain. Defaults to Base Sepolia (84532) until mainnet launch. */
    chainId?: number;
}): string {
    const parsed = parseChainId(params.chainId ?? DEFAULT_CHAIN_ID);
    if (parsed === null) {
        throw new Error(`Unsupported signing chain: ${String(params.chainId)}`);
    }
    const uri = /^ludo3077:\/\//i.test(params.domain) ? params.domain : `https://${params.domain}`;
    return [
        'You are signing in with your Base account:',
        params.address,
        '',
        'This signs you in for profile, chat and settings. Signing in never makes any transaction.',
        '',
        `URI: ${uri}`,
        `Chain ID: ${parsed}`,
        `Nonce: ${params.nonce}`,
        `Issued At: ${params.issuedAt}`,
        `Expiration Time: ${params.expirationTime}`,
    ].join('\n');
}

/**
 * Strictly parses a SIWE message produced by `buildSiweMessage` and verifies
 * byte-for-byte round-trip equality so arbitrary signed text can never be
 * replayed into session issuance.
 */
export function parseSiweMessage(message: string): ParsedSiweMessage | null {
    if (typeof message !== 'string' || !message) return null;
    const lines = message.split('\n');
    if (lines.length !== 10) return null;
    if (lines[0] !== 'You are signing in with your Base account:') return null;
    if (lines[2] !== '' || lines[4] !== '') return null;
    if (lines[3] !== 'This signs you in for profile, chat and settings. Signing in never makes any transaction.') {
        return null;
    }

    const address = lines[1];
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
    if (!lines[5].startsWith('URI: https://') && !lines[5].startsWith('URI: ludo3077://')) return null;
    if (!lines[6].startsWith('Chain ID: ')) return null;
    if (!lines[7].startsWith('Nonce: ')) return null;
    if (!lines[8].startsWith('Issued At: ')) return null;
    if (!lines[9].startsWith('Expiration Time: ')) return null;

    const domain = lines[5].startsWith('URI: https://')
        ? lines[5].slice('URI: https://'.length)
        : lines[5].slice('URI: '.length);
    const chainIdRaw = Number(lines[6].slice('Chain ID: '.length));
    const chainId = parseChainId(chainIdRaw);
    const nonce = lines[7].slice('Nonce: '.length);
    const issuedAt = lines[8].slice('Issued At: '.length);
    const expirationTime = lines[9].slice('Expiration Time: '.length);

    if (!domain || !nonce || !issuedAt || !expirationTime || chainId === null) {
        return null;
    }
    if (!Number.isFinite(Date.parse(issuedAt)) || !Number.isFinite(Date.parse(expirationTime))) {
        return null;
    }

    const parsed: ParsedSiweMessage = {
        domain,
        address,
        issuedAt,
        expirationTime,
        nonce,
        chainId,
    };

    try {
        if (buildSiweMessage(parsed) !== message) return null;
    } catch {
        return null;
    }

    return parsed;
}
