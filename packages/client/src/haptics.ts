/**
 * Unified Haptics Utility (`lib/haptics.ts` / `@3077/client`)
 *
 * Shared across TactilePressProvider, SoundEngine, Native Mobile, and lobby tactile
 * decks so all hardware vibrations respect user preferences, visibility, and a single
 * 50ms anti-double-fire cooldown lock via `platformAdapters`.
 */

import type { TactilePressProfile } from '@3077/engine/tactilePress';
import {
    getHapticsAdapter,
    getLifecycleAdapter,
    getStorageAdapter,
} from './platformAdapters';

/** Minimum interval (ms) between consecutive hardware haptic calls. */
export const HAPTIC_COOLDOWN_MS = 50;

let lastHapticAt = -Infinity;

export function getLastHapticAt(): number {
    return lastHapticAt;
}

export function resetHapticCooldownForTest(): void {
    lastHapticAt = -Infinity;
}

function readPrefValue(key: 'ludo-haptic' | 'ludo-press-haptic', fallback: 'on' | 'off'): 'on' | 'off' {
    const store = getStorageAdapter();
    try {
        const prefVal = store.getPreference?.(key);
        if (prefVal === 'on' || prefVal === 'off') return prefVal;
        const stored = store.getItem(key);
        if (stored === 'on' || stored === 'off') return stored;
    } catch {
        /* ignore storage restrictions */
    }
    return fallback;
}

/** Master haptics preference (`ludo-haptic`, defaults to `true`). */
export function isHapticsEnabled(): boolean {
    return readPrefValue('ludo-haptic', 'on') !== 'off';
}

/**
 * Release micro-tick preference (`ludo-press-haptic`, defaults to `true`).
 * Automatically disabled when master `ludo-haptic` is `'off'`.
 */
export function isPressHapticsEnabled(): boolean {
    if (!isHapticsEnabled()) return false;
    return readPrefValue('ludo-press-haptic', 'on') !== 'off';
}

export type HapticOverride = 'pulse' | 'tick' | 'off';

/**
 * Resolve release micro-tick duration in milliseconds for a tactile profile
 * and optional `data-haptic` attribute override.
 */
export function resolvePressHapticMs(
    profile: TactilePressProfile,
    overrideAttr?: string | null,
): number {
    if (overrideAttr === 'off') return 0;
    if (overrideAttr === 'pulse') return 10;
    if (overrideAttr === 'tick') return 5;
    if (profile === 'hero') return 10;
    if (profile === 'tactile') return 5;
    return 0;
}

export interface FireHapticOptions {
    /** Skip the 50ms anti-double-fire cooldown (rare; defaults to false). */
    bypassCooldown?: boolean;
    /** Explicit timestamp override for deterministic tests. */
    nowMs?: number;
}

/**
 * Low-level cooldown-guarded haptic call via `HapticsAdapter`.
 * Returns `true` if the adapter invoked hardware vibration, `false` otherwise.
 */
export function fireHaptic(
    pattern: number | number[],
    opts: FireHapticOptions = {},
): boolean {
    if (getLifecycleAdapter().isHidden()) {
        return false;
    }
    const haptics = getHapticsAdapter();
    if (!haptics.isSupported()) {
        return false;
    }

    const now = opts.nowMs ?? Date.now();
    if (!opts.bypassCooldown && now - lastHapticAt < HAPTIC_COOLDOWN_MS) {
        return false;
    }

    if (haptics.vibrate(pattern)) {
        lastHapticAt = now;
        return true;
    }
    return false;
}

/**
 * Trigger a release micro-tick on a committed Touch-Up-Inside pointer release.
 *
 * - Touch/stylus only (`pointerType !== 'mouse'`).
 * - Respects `ludo-haptic` and `ludo-press-haptic` (independent of `ludo-sfx`).
 * - Shares the 50ms anti-double-fire lock with `SoundEngine` and lobby decks.
 */
export function triggerPressHaptic(
    profile: TactilePressProfile,
    targetOrOverride: { getAttribute?: (name: string) => string | null } | string | null | undefined,
    pointerType: string,
    opts?: FireHapticOptions,
): boolean {
    if (pointerType === 'mouse') return false;
    if (!isPressHapticsEnabled()) return false;

    const overrideAttr =
        typeof targetOrOverride === 'string'
            ? targetOrOverride
            : targetOrOverride?.getAttribute?.('data-haptic') ?? null;

    const ms = resolvePressHapticMs(profile, overrideAttr);
    if (ms <= 0) return false;

    return fireHaptic(ms, opts);
}
