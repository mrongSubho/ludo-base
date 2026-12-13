'use client';

import { getStorageAdapter } from './platformAdapters';

export const ANALYTICS_CONSENT_KEY = 'ludo-analytics-consent-v1';
export const LIFETIME_COMPLIANCE_KEY = 'ludo-compliance-consent-v1';

export interface CachedLifetimeCompliance {
    tosVersion: string;
    privacyVersion: string;
    age18Confirmed: boolean;
    euDmaAcknowledged: boolean;
    analyticsConsent: boolean;
    country: string;
    acceptedAt: number;
}

const listeners = new Set<(enabled: boolean) => void>();
const complianceCacheListeners = new Set<() => void>();

function notifyComplianceCacheListeners() {
    for (const cb of complianceCacheListeners) {
        try {
            cb();
        } catch {
            /* ignore listener error */
        }
    }
}

function readAllLifetimeCompliance(): Record<string, CachedLifetimeCompliance> {
    try {
        const raw = getStorageAdapter().getItem(LIFETIME_COMPLIANCE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, CachedLifetimeCompliance>;
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

export function readLifetimeCompliance(walletAddress: string): CachedLifetimeCompliance | null {
    const key = walletAddress.trim().toLowerCase();
    if (!key) return null;
    const all = readAllLifetimeCompliance();
    const rec = all[key];
    if (!rec || rec.age18Confirmed !== true || !rec.tosVersion || !rec.privacyVersion) {
        return null;
    }
    return rec;
}

export function writeLifetimeCompliance(walletAddress: string, record: CachedLifetimeCompliance): void {
    const key = walletAddress.trim().toLowerCase();
    if (!key) return;
    const all = readAllLifetimeCompliance();
    all[key] = record;
    getStorageAdapter().setItem(LIFETIME_COMPLIANCE_KEY, JSON.stringify(all));
    notifyComplianceCacheListeners();
}

export function clearLifetimeCompliance(walletAddress: string): void {
    const key = walletAddress.trim().toLowerCase();
    if (!key) return;
    const all = readAllLifetimeCompliance();
    if (key in all) {
        delete all[key];
        getStorageAdapter().setItem(LIFETIME_COMPLIANCE_KEY, JSON.stringify(all));
    }
    notifyComplianceCacheListeners();
}

export function onLifetimeComplianceChange(cb: () => void): () => void {
    complianceCacheListeners.add(cb);
    const unsubStorage = getStorageAdapter().subscribeKey?.(LIFETIME_COMPLIANCE_KEY, () => cb());
    return () => {
        complianceCacheListeners.delete(cb);
        unsubStorage?.();
    };
}

export function hasAnalyticsConsent(): boolean {
    return getStorageAdapter().getItem(ANALYTICS_CONSENT_KEY) === 'true';
}

export function setAnalyticsConsent(enabled: boolean): void {
    const val = Boolean(enabled);
    getStorageAdapter().setItem(ANALYTICS_CONSENT_KEY, val ? 'true' : 'false');
    for (const cb of listeners) {
        try {
            cb(val);
        } catch {
            /* ignore listener error */
        }
    }
}

export function onAnalyticsConsentChange(cb: (enabled: boolean) => void): () => void {
    listeners.add(cb);
    const unsubStorage = getStorageAdapter().subscribeKey?.(ANALYTICS_CONSENT_KEY, (newValue) => {
        cb(newValue === 'true');
    });
    return () => {
        listeners.delete(cb);
        unsubStorage?.();
    };
}
