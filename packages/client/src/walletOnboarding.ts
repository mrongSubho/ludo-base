"use client";

/**
 * Post-create onboarding state (SMART_WALLET_PLANNING §5).
 * Tracks first-time vs returning in-game wallets on this device via StorageAdapter.
 */

import { getStorageAdapter } from "./platformAdapters";

const READY_KEY = "ludo-ingame-onboarded-v1";
const PROTECT_KEY = "ludo-ingame-protect-nudged-v1";
const THEME_KEY = "ludo-theme-nudge-v1";

export function markWalletCreated(address: string): void {
    getStorageAdapter().setItem(READY_KEY, address.toLowerCase());
}

/** True when this device has already seen the “wallet ready” step for this address. */
export function hasSeenWalletReady(address: string | undefined): boolean {
    if (!address) return false;
    return getStorageAdapter().getItem(READY_KEY) === address.toLowerCase();
}

export function markProtectNudged(address: string): void {
    getStorageAdapter().setItem(PROTECT_KEY, address.toLowerCase());
}

export function hasSeenProtectNudge(address: string | undefined): boolean {
    if (!address) return false;
    return getStorageAdapter().getItem(PROTECT_KEY) === address.toLowerCase();
}

export function markThemeNudged(): void {
    getStorageAdapter().setItem(THEME_KEY, "1");
}

export function hasSeenThemeNudge(): boolean {
    return getStorageAdapter().getItem(THEME_KEY) === "1";
}

/** Ladder state for the lobby chip: Wallet → Protect → Play. */
export type LadderState = {
    wallet: boolean;
    protect: boolean;
    play: boolean;
};

export function readLadder(address: string | undefined, hasPasskey: boolean): LadderState {
    return {
        wallet: hasSeenWalletReady(address),
        protect: hasPasskey || hasSeenProtectNudge(address),
        play: false,
    };
}
