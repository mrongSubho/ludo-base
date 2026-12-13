/**
 * Motion preference — the JS-side contract for `prefers-reduced-motion`.
 *
 * Backed by `AppLifecycleAdapter` + `StorageAdapter` so Web (`matchMedia` +
 * cookie/localStorage) and Native iOS/Android (`AccessibilityInfo` + `MMKV`)
 * share a single reduced-motion contract.
 */

import {
    getLifecycleAdapter,
    getStorageAdapter,
    type OsPlatformId,
} from './platformAdapters';

/** The one media query every motion path must respect. */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export type MotionMode = 'system' | 'full' | 'reduced';
export type OsPlatform = OsPlatformId;

export const OS_REDUCED_MOTION_HINTS: Record<
    Exclude<OsPlatform, 'other'>,
    { label: string; steps: string }
> = {
    macos: {
        label: 'macOS',
        steps: 'System Settings → Accessibility → Display → Reduce motion',
    },
    windows: {
        label: 'Windows',
        steps: 'Settings → Accessibility → Visual effects → Animation effects',
    },
    ios: {
        label: 'iOS / iPadOS',
        steps: 'Settings → Accessibility → Motion → Reduce Motion',
    },
    android: {
        label: 'Android',
        steps: 'Settings → Accessibility → Color and motion → Remove animations',
    },
};

/** Read the raw OS-level `prefers-reduced-motion: reduce` state. */
export function osPrefersReducedMotion(): boolean {
    return getLifecycleAdapter().prefersReducedMotion();
}

/** Read the user's in-app motion override (`system` | `full` | `reduced`). */
export function getMotionMode(): MotionMode {
    const store = getStorageAdapter();
    try {
        const raw = store.getPreference?.('ludo-motion') || store.getItem('ludo-motion');
        if (raw === 'full' || raw === 'reduced') return raw;
    } catch {
        /* ignore storage errors */
    }
    return 'system';
}

/** Best-effort client OS detection for showing relevant Accessibility steps. */
export function detectOsPlatform(): OsPlatform {
    return getLifecycleAdapter().detectOsPlatform();
}

/**
 * Current effective reduced-motion state. Honors the in-app `ludo-motion`
 * override (`full` / `reduced`) when set, otherwise falls back to the OS
 * reduced-motion setting. SSR-safe (returns false on server).
 */
export function prefersReducedMotion(): boolean {
    const mode = getMotionMode();
    if (mode === 'full') return false;
    if (mode === 'reduced') return true;
    return osPrefersReducedMotion();
}

/**
 * Subscribe to effective reduced-motion changes (both OS accessibility changes
 * and in-app `ludo-motion` preference updates).
 */
export function onReducedMotionChange(listener: (reduced: boolean) => void): () => void {
    return getLifecycleAdapter().subscribeReducedMotion(() => {
        listener(prefersReducedMotion());
    });
}
