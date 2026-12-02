'use client';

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
    if (typeof window === 'undefined') return {};
    try {
        const raw = window.localStorage.getItem(LIFETIME_COMPLIANCE_KEY);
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
    if (!key || typeof window === 'undefined') return;
    try {
        const all = readAllLifetimeCompliance();
        all[key] = record;
        window.localStorage.setItem(LIFETIME_COMPLIANCE_KEY, JSON.stringify(all));
    } catch {
        /* storage unavailable */
    }
    notifyComplianceCacheListeners();
}

export function clearLifetimeCompliance(walletAddress: string): void {
    const key = walletAddress.trim().toLowerCase();
    if (!key || typeof window === 'undefined') return;
    try {
        const all = readAllLifetimeCompliance();
        if (key in all) {
            delete all[key];
            window.localStorage.setItem(LIFETIME_COMPLIANCE_KEY, JSON.stringify(all));
        }
    } catch {
        /* storage unavailable */
    }
    notifyComplianceCacheListeners();
}

export function onLifetimeComplianceChange(cb: () => void): () => void {
    complianceCacheListeners.add(cb);
    if (typeof window === 'undefined') {
        return () => {
            complianceCacheListeners.delete(cb);
        };
    }
    const onStorage = (e: StorageEvent) => {
        if (e.key === LIFETIME_COMPLIANCE_KEY) cb();
    };
    window.addEventListener('storage', onStorage);
    return () => {
        complianceCacheListeners.delete(cb);
        window.removeEventListener('storage', onStorage);
    };
}

export function hasAnalyticsConsent(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        return window.localStorage.getItem(ANALYTICS_CONSENT_KEY) === 'true';
    } catch {
        return false;
    }
}

export function setAnalyticsConsent(enabled: boolean): void {
    const val = Boolean(enabled);
    if (typeof window !== 'undefined') {
        try {
            window.localStorage.setItem(ANALYTICS_CONSENT_KEY, val ? 'true' : 'false');
        } catch {
            /* storage unavailable */
        }
    }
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
    if (typeof window === 'undefined') {
        return () => {
            listeners.delete(cb);
        };
    }
    const onStorage = (e: StorageEvent) => {
        if (e.key === ANALYTICS_CONSENT_KEY) {
            cb(e.newValue === 'true');
        }
    };
    window.addEventListener('storage', onStorage);
    return () => {
        listeners.delete(cb);
        window.removeEventListener('storage', onStorage);
    };
}
