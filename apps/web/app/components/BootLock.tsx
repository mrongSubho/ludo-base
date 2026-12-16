"use client";

/**
 * Boot lock — require passkey / device Face ID on **every page load**
 * when the user is signed in (SMART_WALLET_PLANNING §5).
 * Unlock is per document only (no sessionStorage — reload is a new boot).
 * After 5 failed tries, sign out so the user can sign in again cleanly.
 */

import { useCallback, useState, useSyncExternalStore } from "react";
import {
    useCurrentUser,
    useIsSignedIn,
    useListPasskeys,
    useSignOut,
    useVerifyPasskey,
} from "@coinbase/cdp-hooks";
import { resolvePlayerIdentity } from "@3077/tokens/playerIdentity";
import Button from "./Button";
import { useSecurityPrefs } from "@/hooks/useSecurityPrefs";
import { useWalletMode } from "@/hooks/useWalletMode";
import { useAppSession } from "@/hooks/useAppSession";
import { getSoundEngine } from "@3077/client/audio/SoundEngine";

/** Reset on every full navigation / refresh — one unlock per boot. */
let unlockedThisLoad = false;
const bootLockListeners = new Set<() => void>();

function setUnlockedThisLoad(next: boolean): void {
    if (unlockedThisLoad === next) return;
    unlockedThisLoad = next;
    bootLockListeners.forEach((fn) => fn());
}

function subscribeBootLock(fn: () => void): () => void {
    bootLockListeners.add(fn);
    return () => {
        bootLockListeners.delete(fn);
    };
}

/**
 * Call after a successful sign-in / create in this document so we do not
 * immediately re-lock a user who just proved themselves.
 */
export function markBootUnlocked(): void {
    setUnlockedThisLoad(true);
}

/** True while a passkey BootLock overlay is currently blocking an in-game CDP boot. */
export function useBootLockPending(): boolean {
    const { isSignedIn } = useIsSignedIn();
    const { currentUser } = useCurrentUser();
    const { data: passkeys } = useListPasskeys();
    const walletMode = useWalletMode();
    const { bootLock } = useSecurityPrefs();
    const unlocked = useSyncExternalStore(
        subscribeBootLock,
        () => unlockedThisLoad,
        () => true,
    );
    const id = resolvePlayerIdentity(currentUser);
    const hasPasskey = Boolean((passkeys || []).length || currentUser?.mfaMethods?.passkey?.length);
    return (
        bootLock &&
        walletMode === "ingame" &&
        isSignedIn &&
        Boolean(id.address) &&
        hasPasskey &&
        !unlocked
    );
}

const MAX_ATTEMPTS = 5;

const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

function friendlyError(e: unknown): string {
    const raw = e instanceof Error ? e.message : String(e);
    const msg = raw.toLowerCase();
    if (msg.includes("localhost") || msg.includes("passkey verification failed")) {
        return isLocalhost
            ? "This passkey was saved on ludobase.live (not localhost). Use the production site, or skip lock in dev."
            : "This device has no passkey for this site. Use the device or browser where you enrolled (Google / iCloud sync).";
    }
    if (msg.includes("not allowed") || msg.includes("denied") || msg.includes("security")) {
        return "Biometric prompt was cancelled or blocked. Try Unlock again.";
    }
    if (msg.includes("timeout") || msg.includes("timed out")) {
        return "No response from Face ID / Touch ID. Tap Unlock when ready.";
    }
    if (msg.includes("not available") || msg.includes("not supported")) {
        return "This device has no Face ID / Touch ID. Use a device with biometrics, or sign out.";
    }
    if (msg.includes("already") && msg.includes("pending")) {
        return "Unlock already in progress — finish the prompt.";
    }
    return "Unlock failed. Try again.";
}

export default function BootLock() {
    const { isSignedIn } = useIsSignedIn();
    const { currentUser } = useCurrentUser();
    const { data: passkeys } = useListPasskeys();
    const { verifyPasskeyAsync } = useVerifyPasskey();
    const { signOut } = useSignOut();
    const walletMode = useWalletMode();
    const { bootLock } = useSecurityPrefs();
    const { clearAppSession, peekAppSession } = useAppSession();
    const unlocked = useSyncExternalStore(
        subscribeBootLock,
        () => unlockedThisLoad,
        () => true,
    );
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [attempts, setAttempts] = useState(0);

    const id = resolvePlayerIdentity(currentUser);
    const hasPasskey = Boolean((passkeys || []).length || currentUser?.mfaMethods?.passkey?.length);
    const left = Math.max(0, MAX_ATTEMPTS - attempts);
    const lockedOut = attempts >= MAX_ATTEMPTS;

    // **In-game CDP only** — external wallets use their own extension security.
    // Gate is **server-side only**: CDP reports an enrolled passkey (never
    // localStorage). markBootUnlocked() only covers the create → ready handoff.
    const required =
        bootLock &&
        walletMode === "ingame" &&
        isSignedIn &&
        Boolean(id.address) &&
        hasPasskey &&
        !unlocked;

    const signOutNow = useCallback(async () => {
        // T3-A5: Revoke server session & clear local SIWE token on sign-out / 5-failure lockout.
        try {
            const sid = peekAppSession();
            await fetch("/api/auth/logout", {
                method: "POST",
                headers: sid ? { Authorization: `Bearer ${sid}` } : undefined,
            });
        } catch {
            /* best-effort server revocation */
        }
        clearAppSession();
        try {
            await signOut();
        } catch {
            /* ignore */
        }
        setUnlockedThisLoad(false);
    }, [signOut, clearAppSession, peekAppSession]);

    const fail = useCallback(
        (e: unknown) => {
            getSoundEngine().play("biometric_lock");
            const next = attempts + 1;
            setAttempts(next);
            if (next >= MAX_ATTEMPTS) {
                setError("Too many failed attempts. Signing out…");
                void signOutNow();
            } else {
                setError(friendlyError(e));
            }
        },
        [attempts, signOutNow],
    );

    /**
     * CDP MFA is the **source of truth** for an enrolled passkey (works with
     * iCloud / Google sync). Local WebAuthn is the device fallback when CDP
     * MFA is unavailable. Fail closed if neither completes.
     */
    const unlock = useCallback(async () => {
        if (lockedOut || busy) return;
        setBusy(true);
        setError(null);
        try {
            // T3-A6: Rely strictly on CDP server-verified passkey MFA (never unverified navigator.credentials.get fallback).
            if (!hasPasskey) {
                fail(new Error("Passkey verification unavailable"));
                return;
            }
            await verifyPasskeyAsync();
            setUnlockedThisLoad(true);
            getSoundEngine().play("biometric_unlock");
        } catch (e) {
            fail(e);
        } finally {
            setBusy(false);
        }
    }, [busy, lockedOut, fail, hasPasskey, verifyPasskeyAsync]);

    if (!required) return null;

    return (
        <div className="boot-lock" role="dialog" aria-modal="true" aria-label="Unlock">
            <div className="boot-lock-card">
                <div className="mx-auto mb-3 flex h-[52px] w-[52px] items-center justify-center rounded-2xl bg-accent-soft text-accent" aria-hidden>
                    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="5" y="10" width="14" height="10" rx="2" />
                        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                    </svg>
                </div>
                <h2 className="boot-lock-title">Welcome back</h2>
                <p className="boot-lock-sub">
                    {hasPasskey
                        ? "Unlock with your passkey or Face ID"
                        : "Unlock with Face ID / Touch ID"}
                </p>

                {error && (
                    <div className="boot-lock-alert" role="alert">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                            <circle cx="12" cy="12" r="9" />
                            <path d="M12 8v5M12 16h.01" />
                        </svg>
                        <span>{error}</span>
                    </div>
                )}

                {!lockedOut && attempts > 0 && (
                    <p className="boot-lock-tally">
                        {left} attempt{left === 1 ? "" : "s"} left
                    </p>
                )}

                <Button
                    variant="primary"
                    fullWidth
                    disabled={busy || lockedOut}
                    onClick={unlock}
                >
                    {busy ? "Waiting for Face ID…" : lockedOut ? "Signed out" : "Unlock"}
                </Button>
                <Button
                    variant="ghost"
                    fullWidth
                    disabled={busy}
                    onClick={() => void signOutNow()}
                >
                    Sign out instead
                </Button>
                {isLocalhost && (
                    <Button
                        variant="ghost"
                        fullWidth
                        disabled={busy}
                        onClick={() => {
                            markBootUnlocked();
                        }}
                    >
                        Skip lock (localhost dev)
                    </Button>
                )}
            </div>
        </div>
    );
}
