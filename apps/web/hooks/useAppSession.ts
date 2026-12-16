"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useAccount, useChainId } from 'wagmi';
import { usePlayerSigner } from '@/hooks/usePlayerSigner';
import { readSecurityPrefs } from '@/hooks/useSecurityPrefs';
import { buildSiweMessage, APP_SESSION_TTL_MS } from '@3077/web3/sessionProof';
import { parseChainId, DEFAULT_CHAIN_ID } from '@3077/web3/chains';
import { AppSessionGuard } from '@3077/client/appSessionGuard';
import { showAuthPrompt, AuthPromptContext } from '@/hooks/useAuthPrompt';

const STORAGE_KEY = 'ludo-siwe-session';

/** Bound for one wallet-sign attempt (see the sign callback below). */
const SIGN_TIMEOUT_MS = 60_000;

/**
 * Short-lived handoff marker set by sign-in modals when an external wallet
 * connect is explicitly requested. Persisted in sessionStorage (not a
 * module-level variable) so it survives the modal unmounting and any module
 * duplication between chunks. Set at click time, not only in wagmi onSuccess:
 * an already-connected wallet never fires onSuccess, and that used to skip
 * SIWE entirely.
 */
const EXTERNAL_CONNECT_PENDING_KEY = 'ludo-external-connect-pending';
const EXTERNAL_CONNECT_PENDING_TTL_MS = 2 * 60 * 1000;
let externalConnectPendingAt = 0;

export function markExternalConnectPending(): void {
    externalConnectPendingAt = Date.now();
    try {
        window.sessionStorage.setItem(EXTERNAL_CONNECT_PENDING_KEY, String(externalConnectPendingAt));
    } catch {
        /* storage unavailable — the module value still covers same-chunk use */
    }
}

/** Consume the external-connect handoff marker once the external signer is ready. */
export function consumeExternalConnectPending(): boolean {
    let at = externalConnectPendingAt;
    try {
        const raw = window.sessionStorage.getItem(EXTERNAL_CONNECT_PENDING_KEY);
        if (raw) at = Math.max(at, Number(raw) || 0);
        window.sessionStorage.removeItem(EXTERNAL_CONNECT_PENDING_KEY);
    } catch {
        /* storage unavailable */
    }
    externalConnectPendingAt = 0;
    const fresh = at > 0 && Date.now() - at <= EXTERNAL_CONNECT_PENDING_TTL_MS;
    return fresh;
}

/** Last guard-level failure reason for an address ('rejected', 'verify-failed', …). */
export function getLastAppSessionError(address?: string): string | null {
    if (!address) return null;
    return guard.getSnapshot(address).lastError;
}

function withSignTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`sign-timeout: wallet did not return a signature within ${ms}ms`)),
            ms,
        );
    });
    return Promise.race([p, timeout]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
    }) as Promise<T>;
}

type Stored = { sessionId: string; wallet: string; expiresAt: string; idleExpiresAt?: string };

export interface EnsureAppSessionOptions {
    force?: boolean;
    context?: AuthPromptContext;
    title?: string;
    statusText?: string;
}

/**
 * SIWE app session for chat / profile / settings.
 * Sign once per wallet (or after expiry). Not used for match moves.
 *
 * Storm-hardened: all hook instances share one module-level AppSessionGuard
 * (singleton store + shared in-flight promise keyed by address), with
 * exponential verify-failure backoff, a user-rejection cooldown, and a
 * terminal non-retrying state after repeated verify failures. Timer pollers
 * calling ensureAppSession() therefore cannot popup-loop a sessionless
 * wallet — they get null + a surfaced error instead.
 *
 * Return shape is backward compatible: `{ sessionId, ready,
 * ensureAppSession, clearAppSession }` plus additive `verifyFailed` /
 * `lastError` / `isSignerReady` / `walletMode` for UIs and lifecycle guards.
 * `ensureAppSession` accepts an optional `{ force: true }` for explicit
 * user-initiated retries (bypasses cooldown/backoff/terminal once).
 */
const guard = new AppSessionGuard();

/** Deduplicate boot-time GET /api/auth/session checks across all mounted hook instances. */
const validatedSessionTokens = new Set<string>();
const validatingSessionTokens = new Set<string>();

function readAnyStoredToken(): string | null {
    try {
        if (typeof window === 'undefined') return null;
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<Stored>;
        return typeof parsed.sessionId === 'string' && parsed.sessionId.length > 0
            ? parsed.sessionId
            : null;
    } catch {
        return null;
    }
}

/**
 * Invalidate a dead/revoked session (e.g. server returned 401 for `expectedSessionId`)
 * so the next user action re-authenticates instead of retrying a stale UUID.
 */
export function invalidateAppSession(address: string | undefined, expectedSessionId?: string | null): void {
    if (!address) return;
    const snap = guard.getSnapshot(address);
    if (expectedSessionId && snap.sessionId && snap.sessionId !== expectedSessionId) {
        return;
    }
    if (snap.sessionId) {
        validatedSessionTokens.delete(snap.sessionId);
        validatingSessionTokens.delete(snap.sessionId);
    }
    if (expectedSessionId) {
        validatedSessionTokens.delete(expectedSessionId);
        validatingSessionTokens.delete(expectedSessionId);
    }
    try {
        if (typeof window !== 'undefined') {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw) as Stored;
                if (parsed.wallet?.toLowerCase() === address.toLowerCase()) {
                    localStorage.removeItem(STORAGE_KEY);
                }
            }
        }
    } catch {
        /* best-effort */
    }
    guard.clear(address);
}

/**
 * Clear local SIWE storage + guard state and revoke the server-side session
 * cookie/row via POST /api/auth/logout (best-effort).
 */
export async function revokeServerSession(
    address?: string,
    explicitToken?: string | null,
): Promise<void> {
    const token =
        explicitToken ??
        (address ? guard.getSnapshot(address).sessionId : null) ??
        readAnyStoredToken();
    if (token) {
        validatedSessionTokens.delete(token);
        validatingSessionTokens.delete(token);
    }
    try {
        if (typeof window !== 'undefined') {
            localStorage.removeItem(STORAGE_KEY);
        }
    } catch {
        /* best-effort */
    }
    if (address) {
        guard.clear(address);
    }
    try {
        await fetch('/api/auth/logout', {
            method: 'POST',
            headers: token
                ? {
                      Authorization: `Bearer ${token}`,
                      'x-session-id': token,
                  }
                : undefined,
        });
    } catch {
        /* best-effort server revocation */
    }
}

function readStored(address: string | undefined): Stored | null {
    try {
        if (typeof window === 'undefined' || !address) return null;
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Stored;
        const now = Date.now();
        const absValid = new Date(parsed.expiresAt).getTime() > now;
        const idleValid =
            !parsed.idleExpiresAt || new Date(parsed.idleExpiresAt).getTime() > now;
        if (
            parsed.wallet.toLowerCase() === address.toLowerCase() &&
            absValid &&
            idleValid
        ) {
            return parsed;
        }
        localStorage.removeItem(STORAGE_KEY);
        return null;
    } catch {
        return null;
    }
}

export function useAppSession() {
    const { address: accountAddress } = useAccount();
    const player = usePlayerSigner();
    const address = player.address ?? accountAddress;
    const walletChainId = useChainId();
    const signMessageAsync = player.signMessageAsync;
    const [ready, setReady] = useState(() => {
        if (typeof window !== 'undefined' && address) {
            const cached = readStored(address);
            if (cached) guard.setCached(address, cached);
            return true;
        }
        return false;
    });

    // Re-render this instance whenever the shared guard state changes.
    useSyncExternalStore(
        guard.subscribe,
        () => {
            const s = guard.getSnapshot(address);
            return `${s.sessionId || ''}|${s.verifyFailed ? 1 : 0}|${s.lastError || ''}`;
        },
        () => '',
    );

    useEffect(() => {
        guard.setCached(address || '', readStored(address));
        setReady(true);
    }, [address]);

    const snap = guard.getSnapshot(address);
    const sessionId = snap.sessionId;

    // Validate a cached localStorage session once per token against the live
    // server store so idle-expired or revoked sessions never show as "active".
    useEffect(() => {
        if (!address || !sessionId) return;
        if (validatedSessionTokens.has(sessionId) || validatingSessionTokens.has(sessionId)) {
            return;
        }
        validatingSessionTokens.add(sessionId);
        let cancelled = false;
        void fetch('/api/auth/session', {
            headers: {
                Authorization: `Bearer ${sessionId}`,
                'x-session-id': sessionId,
            },
        })
            .then(async (res) => {
                if (cancelled) return;
                if (res.status === 401 || res.status === 403) {
                    invalidateAppSession(address, sessionId);
                    return;
                }
                if (!res.ok) return;
                const data = await res.json().catch(() => null);
                if (cancelled) return;
                if (
                    !data ||
                    data.authenticated === false ||
                    (typeof data.wallet === 'string' &&
                        data.wallet.toLowerCase() !== address.toLowerCase())
                ) {
                    invalidateAppSession(address, sessionId);
                    return;
                }
                validatedSessionTokens.add(sessionId);
            })
            .catch(() => {
                /* offline — keep cached session until a live check settles */
            })
            .finally(() => {
                validatingSessionTokens.delete(sessionId);
            });
        return () => {
            cancelled = true;
        };
    }, [address, sessionId]);

    /** Prompt SIWE if needed; returns sessionId or null (never throws). */
    const ensureAppSession = useCallback(async (opts?: EnsureAppSessionOptions): Promise<string | null> => {
        if (!address) return null;
        let cancelled = false;
        let cleanupModal: (() => void) | undefined;
        let verifiedIdleExpiresAt: string | undefined;

        try {
            const result = await guard.ensure(address, {
                sign: async () => {
                    // For CDP in-game wallets:
                    // - autoSign ON  -> 100% silent background signing (zero modal).
                    // - autoSign OFF -> useCdpParentSigner opens a single CDP passkey/approval modal.
                    // For external wallets -> open SignWaitModal while the extension prompts.
                    const isInGame = player.mode === 'ingame';
                    const silentInGame = isInGame && readSecurityPrefs().autoSign;
                    if (!isInGame && !silentInGame) {
                        cleanupModal = showAuthPrompt({
                            context: opts?.context || "general",
                            title: opts?.title,
                            statusText: opts?.statusText,
                            onCancel: () => {
                                cancelled = true;
                            },
                        });
                    }

                    const domain = window.location.hostname;
                    const issuedAt = new Date().toISOString();
                    const expirationTime = new Date(Date.now() + APP_SESSION_TTL_MS).toISOString();
                    const nonce = crypto.randomUUID();
                    // Sign on the active wallet chain when supported (Sepolia-first
                    // for Phase 1 testing), else mainnet default. Server enforces
                    // the allowlist and rebuilds the identical text.
                    const chainId = parseChainId(walletChainId) ?? DEFAULT_CHAIN_ID;
                    const message = buildSiweMessage({ domain, address, issuedAt, expirationTime, nonce, chainId });
                    // A parked signer used to hang this promise forever: no CDP
                    // popup, no error, UI stuck on "sending" with zero feedback and
                    // nothing in any log. Bound it so a stall surfaces as a loud,
                    // retryable error carrying the stage it died in.
                    console.error('[siwe-sign] stage=wallet-sign-start');
                    const signature = await withSignTimeout(
                        signMessageAsync({ account: address as `0x${string}`, message }),
                        SIGN_TIMEOUT_MS,
                    );
                    console.error('[siwe-sign] stage=wallet-sign-done');
                    return {
                        signature: signature as string,
                        body: { domain, address, nonce, issuedAt, expirationTime, signature, message, chainId },
                    };
                },
                verify: async (signed) => {
                    try {
                        const res = await fetch('/api/siwe/verify', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(signed.body),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok || !data.sessionId) {
                            console.error('SIWE verify failed', data);
                            const code =
                                typeof data?.code === 'string'
                                    ? data.code
                                    : res.status === 401
                                      ? 'signer-mismatch'
                                      : `http-${res.status}`;
                            return { ok: false as const, code };
                        }
                        if (typeof data.idleExpiresAt === 'string') {
                            verifiedIdleExpiresAt = data.idleExpiresAt;
                        }
                        validatedSessionTokens.add(data.sessionId as string);
                        return {
                            ok: true as const,
                            sessionId: data.sessionId as string,
                            expiresAt: data.expiresAt as string,
                        };
                    } catch (err) {
                        console.error('SIWE verify network error', err);
                        return { ok: false as const, code: 'network-error' };
                    }
                },
                persist: (stored: Stored) => {
                    try {
                        const payload: Stored = verifiedIdleExpiresAt
                            ? { ...stored, idleExpiresAt: verifiedIdleExpiresAt }
                            : stored;
                        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
                    } catch {
                        /* best-effort */
                    }
                },
            }, opts);

            if (cancelled) return null;
            if (result.sessionId && typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('ludo-session-granted', {
                    detail: { sessionId: result.sessionId, address }
                }));
            }
            return result.sessionId;
        } finally {
            cleanupModal?.();
        }
    }, [address, player.mode, signMessageAsync, walletChainId]);

    const clearAppSession = useCallback(() => {
        const cur = guard.getSnapshot(address).sessionId;
        if (cur) {
            validatedSessionTokens.delete(cur);
            validatingSessionTokens.delete(cur);
        }
        try {
            localStorage.removeItem(STORAGE_KEY);
        } catch {
            /* best-effort */
        }
        guard.clear(address || '');
    }, [address]);

    /**
     * Cached session only — **never** opens a wallet popup.
     * Background pollers (presence, inbox poll, notifications) must use this.
     * `ensureAppSession` is for explicit user gestures only (click send / match).
     */
    const peekAppSession = useCallback((): string | null => {
        return guard.getSnapshot(address).sessionId;
    }, [address]);

    return {
        sessionId,
        ready,
        isSignerReady: player.isReady,
        walletMode: player.mode,
        ensureAppSession,
        peekAppSession,
        clearAppSession,
        verifyFailed: snap.verifyFailed,
        lastError: snap.lastError,
    };
}
