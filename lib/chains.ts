/**
 * Environment-driven chain source of truth (Base Sepolia 84532 / Base Mainnet 8453).
 *
 * Wave 9.4: Reads `NEXT_PUBLIC_CHAIN_ID` (default `84532`) so staging (Base
 * Sepolia) and production (Base Mainnet) deploy from the exact same artifact
 * while maintaining strict single-chain signature isolation per deployment.
 */
import { base, baseSepolia } from 'viem/chains';

export type SupportedChainId = 8453 | 84532;

function resolveActiveChainId(): SupportedChainId {
    const raw = (typeof process !== 'undefined' ? process.env?.NEXT_PUBLIC_CHAIN_ID : undefined)?.trim();
    if (!raw || raw === '84532') return 84532;
    if (raw === '8453') return 8453;
    throw new Error(`Unsupported NEXT_PUBLIC_CHAIN_ID="${raw}". Expected "8453" (Base) or "84532" (Base Sepolia).`);
}

export const ACTIVE_CHAIN_ID: SupportedChainId = resolveActiveChainId();
export const IS_MAINNET: boolean = ACTIVE_CHAIN_ID === 8453;
export const ACTIVE_CHAIN = IS_MAINNET ? base : baseSepolia;
export const ACTIVE_CHAIN_NAME = IS_MAINNET ? 'Base' : 'Base Sepolia';

/** Chain IDs wallet signatures are accepted on for this deployment. No others, ever. */
export const SUPPORTED_CHAIN_IDS = [ACTIVE_CHAIN_ID] as const;

/** Default / active signing chain for this deployment. */
export const DEFAULT_CHAIN_ID: SupportedChainId = ACTIVE_CHAIN_ID;

/** Strict allowlist check. Accepts numbers and numeric strings; rejects all else. */
export function parseChainId(input: unknown): SupportedChainId | null {
    const n =
        typeof input === 'number'
            ? input
            : typeof input === 'string' && input.trim() !== ''
              ? Number(input.trim())
              : NaN;
    if (n === ACTIVE_CHAIN_ID) return ACTIVE_CHAIN_ID;
    return null;
}

export function isSupportedChainId(id: unknown): id is SupportedChainId {
    return parseChainId(id) !== null;
}

/** viem chain object for a supported chain id (for public clients). */
export function viemChainFor(chainId: SupportedChainId) {
    return chainId === 84532 ? baseSepolia : base;
}

/**
 * Backend RPC URL for signature verification on a chain.
 * 8453 → SIWE_VERIFY_RPC_URL · 84532 → SIWE_VERIFY_RPC_URL_SEPOLIA.
 * Empty string = fall back to public endpoint (dev/test only).
 */
export function verifyRpcUrl(chainId: SupportedChainId): string {
    if (typeof process === 'undefined' || !process.env) return '';
    const v =
        chainId === 84532
            ? process.env.SIWE_VERIFY_RPC_URL_SEPOLIA
            : process.env.SIWE_VERIFY_RPC_URL;
    return (v || '').trim();
}

/**
 * Extract the `Chain ID: N` line from a SIWE-style personal-sign message.
 * Returns null when the message carries no chain line (legacy match-action
 * messages are bound by match/session DB rows + TTL instead).
 */
export function extractMessageChainId(message: string): number | null {
    const m = /Chain ID:\s*(\d+)/.exec(message);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isSafeInteger(n) ? n : null;
}
