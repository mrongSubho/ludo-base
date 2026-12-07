"use client";

/**
 * R5 — local biometrics gate before Wallet (device WebAuthn, not chain).
 * Optional lock: Face ID / Touch ID / Windows Hello. Never replaces wallet MFA.
 */

import { useCallback, useState } from "react";
import { useCurrentUser, useListPasskeys, useVerifyPasskey } from "@coinbase/cdp-hooks";

/**
 * T3-A6: Server-verified passkey MFA gate (never accepts bare unverified
 * `navigator.credentials.get()` without server signature verification).
 */
export function useBiometricGate() {
    const { currentUser } = useCurrentUser();
    const { data: passkeys } = useListPasskeys();
    const { verifyPasskeyAsync } = useVerifyPasskey();
    const [unlocked, setUnlocked] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [supported, setSupported] = useState<boolean | null>(null);

    const hasEnrolledPasskey = Boolean(
        (passkeys && passkeys.length > 0) ||
            (currentUser?.mfaMethods?.passkey && currentUser.mfaMethods.passkey.length > 0),
    );

    const checkSupport = useCallback(() => {
        const ok = typeof window !== "undefined" && !!window.PublicKeyCredential && hasEnrolledPasskey;
        setSupported(ok);
        return ok;
    }, [hasEnrolledPasskey]);

    const unlock = useCallback(async () => {
        if (!hasEnrolledPasskey) {
            setError("No enrolled passkey found. Enroll a passkey in Security settings first.");
            setSupported(false);
            return false;
        }
        setBusy(true);
        setError(null);
        try {
            await verifyPasskeyAsync();
            setUnlocked(true);
            return true;
        } catch (e) {
            setError(e instanceof Error ? e.message : "Passkey verification failed");
            return false;
        } finally {
            setBusy(false);
        }
    }, [hasEnrolledPasskey, verifyPasskeyAsync]);

    const lock = useCallback(() => setUnlocked(false), []);

    return { unlocked, busy, error, supported, checkSupport, unlock, lock };
}
