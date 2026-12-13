import { fallback, http, type Transport } from 'viem';
import { CircuitOpenError, getCircuitBreaker } from './circuitBreaker';
import { getPublicEnv } from '@3077/protocol/env';

function envUrl(...keys: string[]): string[] {
    const out: string[] = [];
    for (const k of keys) {
        const val = typeof process !== 'undefined' ? process.env?.[k] : undefined;
        if (val && typeof val === 'string' && /^https?:\/\//i.test(val.trim())) {
            out.push(val.trim());
        }
    }
    return out;
}

function publicRpcUrl(val: string | undefined): string[] {
    if (val && /^https?:\/\//i.test(val.trim())) {
        return [val.trim()];
    }
    return [];
}

/** Public-safe RPC URLs (safe to expose via `/api/config` and browser clients). */
export const PUBLIC_BASE_SEPOLIA_RPC_FALLBACKS: readonly string[] = [
    ...publicRpcUrl(getPublicEnv('MISSION_RPC_URL')),
    'https://sepolia.base.org',
    'https://base-sepolia-rpc.publicnode.com',
].filter((url, idx, arr) => arr.indexOf(url) === idx);

export const PUBLIC_BASE_MAINNET_RPC_FALLBACKS: readonly string[] = [
    ...publicRpcUrl(getPublicEnv('BASE_RPC_URL')),
    'https://mainnet.base.org',
    'https://base-rpc.publicnode.com',
].filter((url, idx, arr) => arr.indexOf(url) === idx);

/** Server-side RPC URLs (may include private paid RPC keys — never expose publicly). */
export const BASE_SEPOLIA_RPC_FALLBACKS: readonly string[] = [
    ...envUrl('BASE_SEPOLIA_RPC_URL', 'SEPOLIA_RPC'),
    ...PUBLIC_BASE_SEPOLIA_RPC_FALLBACKS,
].filter((url, idx, arr) => arr.indexOf(url) === idx);

export const BASE_MAINNET_RPC_FALLBACKS: readonly string[] = [
    ...envUrl('BASE_MAINNET_RPC_URL'),
    ...PUBLIC_BASE_MAINNET_RPC_FALLBACKS,
].filter((url, idx, arr) => arr.indexOf(url) === idx);

/**
 * Wraps fetch with a per-endpoint circuit breaker (3 consecutive 5xx/timeouts
 * trips OPEN for 30s) so viem's fallback transport skips degraded RPC nodes
 * immediately instead of paying an 8s timeout on every call.
 */
export function createCircuitProtectedFetch(
    url: string,
    baseFetch: typeof fetch = fetch,
): typeof fetch {
    const breaker = getCircuitBreaker(`rpc:${url}`, {
        failureThreshold: 3,
        cooldownMs: 30_000,
    });
    return (async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
        const gate = breaker.acquire();
        if (!gate.allowed) {
            throw new CircuitOpenError(breaker.name, gate.retryAfterMs);
        }
        try {
            const res = await baseFetch(input, init);
            if (res.status >= 500 || res.status === 429) {
                breaker.recordFailure(new Error(`RPC HTTP ${res.status}`));
            } else {
                breaker.recordSuccess();
            }
            return res;
        } catch (err) {
            breaker.recordFailure(err);
            throw err;
        }
    }) as typeof fetch;
}

/**
 * Multi-endpoint RPC transport (`rank: false`) with per-endpoint circuit
 * breaking, preventing single-RPC stalls or flaky public-endpoint failures
 * on reads and preflight simulations.
 */
export function createFallbackRpcTransport(
    chainId: number = 84532,
    baseFetch?: typeof fetch,
): Transport {
    const urls = chainId === 8453 ? BASE_MAINNET_RPC_FALLBACKS : BASE_SEPOLIA_RPC_FALLBACKS;
    return fallback(
        urls.map((url) =>
            http(url, {
                retryCount: 1,
                timeout: 8_000,
                fetchFn: createCircuitProtectedFetch(url, baseFetch),
            }),
        ),
        { rank: false },
    );
}
