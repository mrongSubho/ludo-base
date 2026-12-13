/**
 * Wallet mode for dual-path (SMART_WALLET_PLANNING.md).
 * 'external' — Base / MM / Phantom / WalletConnect (wagmi / Reown)
 * 'ingame'   — CDP Smart Account (in-game wallet)
 */

import { getPublicEnv } from "@3077/protocol/env";
import { dispatchBrowserCompatEvent, getStorageAdapter } from "./platformAdapters";

export type WalletMode = "external" | "ingame";

const KEY = "ludo-wallet-mode";
const EVENT = "ludo-wallet-mode-change";

const walletModeListeners = new Set<() => void>();

function notifyWalletModeListeners(mode: WalletMode | null): void {
    for (const fn of walletModeListeners) {
        try {
            fn();
        } catch {
            /* ignore listener error */
        }
    }
    dispatchBrowserCompatEvent(EVENT, mode);
}

export function isWalletMode(v: unknown): v is WalletMode {
    return v === "external" || v === "ingame";
}

export function readWalletMode(): WalletMode | null {
    const raw = getStorageAdapter().getItem(KEY);
    return isWalletMode(raw) ? raw : null;
}

export function writeWalletMode(mode: WalletMode | null): void {
    const store = getStorageAdapter();
    if (mode) store.setItem(KEY, mode);
    else store.removeItem(KEY);
    notifyWalletModeListeners(mode);
}

export function subscribeWalletMode(fn: () => void): () => void {
    walletModeListeners.add(fn);
    return () => {
        walletModeListeners.delete(fn);
    };
}

/**
 * Resolve the **active** wallet from live connection state.
 * Stored mode is only a preference / tiebreaker — live sources always win,
 * so users never have to hand-switch modes when one side lapses.
 */
export function resolveActiveMode(
    stored: WalletMode | null,
    lives: { ingame: boolean; external: boolean },
): WalletMode | null {
    if (stored === "ingame" && lives.ingame) return "ingame";
    if (stored === "external" && lives.external) return "external";
    if (lives.ingame && lives.external) return stored ?? "ingame";
    if (lives.ingame) return "ingame";
    if (lives.external) return "external";
    return null;
}

/**
 * Gate CTA visibility for the in-game wallet.
 * On when explicitly `=1`, or when CDP is configured and the flag is not `=0`.
 */
export function isInGameWalletEnabled(): boolean {
    const flag = getPublicEnv("WALLET_INGAME");
    if (flag === "1") return true;
    if (flag === "0") return false;
    return Boolean(getPublicEnv("CDP_PROJECT_ID"));
}
