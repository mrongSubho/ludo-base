'use client';

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import {
    clearLifetimeCompliance,
    onLifetimeComplianceChange,
    readLifetimeCompliance,
    setAnalyticsConsent,
    writeLifetimeCompliance,
    type CachedLifetimeCompliance,
} from '@3077/client/complianceClient';
import { useAppSession } from './useAppSession';

export interface ComplianceStatusPayload {
    compliant: boolean;
    country: string;
    isBlocked: boolean;
    isEuDma: boolean;
    missing: string[];
    requiredTosVersion: string;
    requiredPrivacyVersion: string;
    consent?: {
        analytics_consent?: boolean;
        tos_version?: string;
        privacy_version?: string;
        age_18_confirmed?: boolean;
        eu_dma_acknowledged?: boolean;
    } | null;
}

export interface SubmitComplianceInput {
    age18Confirmed: boolean;
    tosAccepted: boolean;
    privacyAccepted: boolean;
    euDmaAcknowledged: boolean;
    analyticsConsent: boolean;
}

interface WalletComplianceEntry {
    status: ComplianceStatusPayload | null;
    isChecking: boolean;
    isSubmitting: boolean;
    error: string | null;
    modalOpen: boolean;
}

const DEFAULT_ENTRY: WalletComplianceEntry = {
    status: null,
    isChecking: false,
    isSubmitting: false,
    error: null,
    modalOpen: false,
};

const walletEntries = new Map<string, WalletComplianceEntry>();
const pendingResolvers = new Map<string, ((ok: boolean) => void)[]>();
const pendingSessions = new Map<string, string | undefined>();
const inflightFetches = new Map<string, Promise<ComplianceStatusPayload | null>>();
const storeListeners = new Set<() => void>();

function emitStore() {
    for (const cb of storeListeners) {
        try {
            cb();
        } catch {
            /* ignore listener error */
        }
    }
}

function getEntry(wallet: string): WalletComplianceEntry {
    if (!wallet) return DEFAULT_ENTRY;
    return walletEntries.get(wallet) ?? DEFAULT_ENTRY;
}

function patchEntry(wallet: string, patch: Partial<WalletComplianceEntry>) {
    if (!wallet) return;
    const prev = getEntry(wallet);
    walletEntries.set(wallet, { ...prev, ...patch });
    emitStore();
}

function resolvePending(wallet: string, ok: boolean) {
    const list = pendingResolvers.get(wallet);
    if (!list || list.length === 0) return;
    pendingResolvers.delete(wallet);
    for (const fn of list) {
        try {
            fn(ok);
        } catch {
            /* ignore */
        }
    }
}

function toSynthesizedStatus(cached: CachedLifetimeCompliance): ComplianceStatusPayload {
    return {
        compliant: true,
        country: cached.country || 'XX',
        isBlocked: false,
        isEuDma: false,
        missing: [],
        requiredTosVersion: cached.tosVersion,
        requiredPrivacyVersion: cached.privacyVersion,
        consent: {
            analytics_consent: cached.analyticsConsent,
            tos_version: cached.tosVersion,
            privacy_version: cached.privacyVersion,
            age_18_confirmed: true,
            eu_dma_acknowledged: cached.euDmaAcknowledged,
        },
    };
}

function persistPayload(wallet: string, data: ComplianceStatusPayload) {
    if (data.consent && typeof data.consent.analytics_consent === 'boolean') {
        setAnalyticsConsent(data.consent.analytics_consent);
    }
    if (data.compliant && !data.isBlocked) {
        writeLifetimeCompliance(wallet, {
            tosVersion: data.consent?.tos_version || data.requiredTosVersion || 'v1',
            privacyVersion: data.consent?.privacy_version || data.requiredPrivacyVersion || 'v1',
            age18Confirmed: true,
            euDmaAcknowledged: Boolean(data.consent?.eu_dma_acknowledged),
            analyticsConsent: Boolean(data.consent?.analytics_consent),
            country: data.country || 'XX',
            acceptedAt: Date.now(),
        });
    } else if (data.isBlocked || (data.missing && data.missing.length > 0)) {
        clearLifetimeCompliance(wallet);
    }
}

function subscribeStore(cb: () => void): () => void {
    storeListeners.add(cb);
    const unsubStorage = onLifetimeComplianceChange(cb);
    return () => {
        storeListeners.delete(cb);
        unsubStorage();
    };
}

export function useComplianceConsent(walletAddress?: string) {
    const { peekAppSession, ensureAppSession } = useAppSession();
    const normalizedWallet = walletAddress?.trim().toLowerCase() || '';

    useSyncExternalStore(
        subscribeStore,
        () => {
            const entry = getEntry(normalizedWallet);
            const cached = normalizedWallet ? readLifetimeCompliance(normalizedWallet) : null;
            return `${normalizedWallet}|${entry.status?.compliant ? 1 : 0}|${entry.status?.isBlocked ? 1 : 0}|${entry.isChecking ? 1 : 0}|${entry.isSubmitting ? 1 : 0}|${entry.modalOpen ? 1 : 0}|${entry.error || ''}|${cached ? `${cached.tosVersion}:${cached.privacyVersion}` : ''}`;
        },
        () => '',
    );

    const entry = getEntry(normalizedWallet);
    const cachedRecord = normalizedWallet ? readLifetimeCompliance(normalizedWallet) : null;
    const effectiveStatus =
        entry.status ?? (cachedRecord ? toSynthesizedStatus(cachedRecord) : null);

    const peekRef = useRef(peekAppSession);
    const ensureSessionRef = useRef(ensureAppSession);
    peekRef.current = peekAppSession;
    ensureSessionRef.current = ensureAppSession;

    const fetchStatus = useCallback(
        async (sessionId?: string): Promise<ComplianceStatusPayload | null> => {
            if (!normalizedWallet) return null;
            const sid = sessionId || peekRef.current() || undefined;
            const existing = inflightFetches.get(normalizedWallet);
            if (existing) return existing;

            patchEntry(normalizedWallet, { isChecking: true, error: null });

            const job = (async (): Promise<ComplianceStatusPayload | null> => {
                try {
                    const headers: Record<string, string> = {};
                    if (sid) headers['x-session-id'] = sid;
                    const res = await fetch(
                        `/api/compliance/consent?walletAddress=${encodeURIComponent(normalizedWallet)}`,
                        { method: 'GET', headers, credentials: 'same-origin' },
                    );
                    if (!res.ok) {
                        return null;
                    }
                    const data = (await res.json()) as ComplianceStatusPayload;
                    patchEntry(normalizedWallet, { status: data });
                    persistPayload(normalizedWallet, data);
                    return data;
                } catch {
                    return null;
                } finally {
                    inflightFetches.delete(normalizedWallet);
                    patchEntry(normalizedWallet, { isChecking: false });
                }
            })();

            inflightFetches.set(normalizedWallet, job);
            return job;
        },
        [normalizedWallet],
    );

    // Passive background sync when wallet connects or a session is granted (never pops wallet prompts)
    useEffect(() => {
        if (!normalizedWallet) return;
        const cached = readLifetimeCompliance(normalizedWallet);
        if (cached && !getEntry(normalizedWallet).status) {
            patchEntry(normalizedWallet, { status: toSynthesizedStatus(cached) });
        }
        const sid = peekRef.current();
        if (sid && !getEntry(normalizedWallet).status?.compliant) {
            void fetchStatus(sid);
        }
        const onGranted = (ev: Event) => {
            const detail = (ev as CustomEvent<{ sessionId?: string; address?: string }>).detail;
            if (detail?.address?.toLowerCase() === normalizedWallet && detail?.sessionId) {
                void fetchStatus(detail.sessionId);
            }
        };
        window.addEventListener('ludo-session-granted', onGranted);
        return () => {
            window.removeEventListener('ludo-session-granted', onGranted);
        };
    }, [normalizedWallet, fetchStatus]);

    const closeModal = useCallback(() => {
        if (!normalizedWallet) return;
        patchEntry(normalizedWallet, { modalOpen: false, error: null });
        resolvePending(normalizedWallet, false);
    }, [normalizedWallet]);

    const ensureCompliance = useCallback(
        async (sessionId?: string): Promise<boolean> => {
            if (!normalizedWallet) return false;
            const currentEntry = getEntry(normalizedWallet);
            const cached = readLifetimeCompliance(normalizedWallet);
            const sid = sessionId || peekRef.current() || undefined;
            pendingSessions.set(normalizedWallet, sid);

            if (currentEntry.status?.isBlocked) {
                patchEntry(normalizedWallet, { modalOpen: true });
                return new Promise<boolean>((resolve) => {
                    const list = pendingResolvers.get(normalizedWallet) ?? [];
                    list.push(resolve);
                    pendingResolvers.set(normalizedWallet, list);
                });
            }

            if (currentEntry.status?.compliant || cached) {
                if (!currentEntry.status && cached) {
                    patchEntry(normalizedWallet, { status: toSynthesizedStatus(cached) });
                }
                return true;
            }

            let fresh = await fetchStatus(sid);
            if (!fresh && !sid) {
                const acquiredSid = await ensureSessionRef.current({ context: 'general' }).catch(() => null);
                if (acquiredSid) {
                    pendingSessions.set(normalizedWallet, acquiredSid);
                    fresh = await fetchStatus(acquiredSid);
                }
            }

            if (fresh?.compliant) {
                return true;
            }

            patchEntry(normalizedWallet, { modalOpen: true });
            return new Promise<boolean>((resolve) => {
                const list = pendingResolvers.get(normalizedWallet) ?? [];
                list.push(resolve);
                pendingResolvers.set(normalizedWallet, list);
            });
        },
        [normalizedWallet, fetchStatus],
    );

    const submitConsent = useCallback(
        async (input: SubmitComplianceInput): Promise<boolean> => {
            if (!normalizedWallet) {
                return false;
            }
            patchEntry(normalizedWallet, { isSubmitting: true, error: null });
            try {
                let sid =
                    pendingSessions.get(normalizedWallet) ||
                    peekRef.current() ||
                    undefined;
                if (!sid) {
                    sid = (await ensureSessionRef.current({ context: 'general' }).catch(() => null)) || undefined;
                    if (sid) pendingSessions.set(normalizedWallet, sid);
                }

                const headers: Record<string, string> = { 'Content-Type': 'application/json' };
                if (sid) headers['x-session-id'] = sid;

                const res = await fetch('/api/compliance/consent', {
                    method: 'POST',
                    headers,
                    credentials: 'same-origin',
                    body: JSON.stringify({
                        walletAddress: normalizedWallet,
                        sessionId: sid,
                        tosAccepted: input.tosAccepted,
                        privacyAccepted: input.privacyAccepted,
                        age18Confirmed: input.age18Confirmed,
                        euDmaAcknowledged: input.euDmaAcknowledged,
                        analyticsConsent: input.analyticsConsent,
                    }),
                });
                const body = (await res.json().catch(() => ({}))) as {
                    error?: string;
                    status?: ComplianceStatusPayload;
                    compliant?: boolean;
                };
                if (!res.ok) {
                    patchEntry(normalizedWallet, {
                        error: body.error || 'Failed to save compliance confirmation.',
                    });
                    return false;
                }

                const updated: ComplianceStatusPayload =
                    body.status ??
                    (typeof body.compliant === 'boolean'
                        ? (body as unknown as ComplianceStatusPayload)
                        : {
                              compliant: true,
                              country: getEntry(normalizedWallet).status?.country || 'XX',
                              isBlocked: false,
                              isEuDma: Boolean(getEntry(normalizedWallet).status?.isEuDma),
                              missing: [],
                              requiredTosVersion: 'v1',
                              requiredPrivacyVersion: 'v1',
                              consent: {
                                  analytics_consent: input.analyticsConsent,
                                  tos_version: 'v1',
                                  privacy_version: 'v1',
                                  age_18_confirmed: true,
                                  eu_dma_acknowledged: input.euDmaAcknowledged,
                              },
                          });

                persistPayload(normalizedWallet, updated);
                patchEntry(normalizedWallet, {
                    status: updated,
                    modalOpen: false,
                    error: null,
                });
                resolvePending(normalizedWallet, true);
                return true;
            } catch (err: unknown) {
                patchEntry(normalizedWallet, {
                    error: err instanceof Error ? err.message : 'Network error',
                });
                return false;
            } finally {
                patchEntry(normalizedWallet, { isSubmitting: false });
            }
        },
        [normalizedWallet],
    );

    return {
        status: effectiveStatus,
        isChecking: entry.isChecking,
        isSubmitting: entry.isSubmitting,
        error: entry.error,
        modalOpen: entry.modalOpen,
        openModal: () => {
            if (normalizedWallet) patchEntry(normalizedWallet, { modalOpen: true });
        },
        closeModal,
        fetchStatus,
        ensureCompliance,
        submitConsent,
    };
}
