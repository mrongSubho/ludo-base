"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { ACTIVE_CHAIN_ID, ACTIVE_CHAIN_NAME } from "@3077/web3/chains";
import { useWalletMode } from "@/hooks/useWalletMode";
import { getSoundEngine } from "@3077/client/audio/SoundEngine";

// ── Pending switch store ────────────────────────────────────────────────────
// Lets the SIWE controller wait until the wallet is done switching chains:
// MetaMask rejects a personal_sign issued while its switch request is open
// with -32002, which the guard records as a sign failure.
let networkSwitchPending = false;
const networkSwitchListeners = new Set<() => void>();

function setNetworkSwitchPending(next: boolean): void {
    if (networkSwitchPending === next) return;
    networkSwitchPending = next;
    for (const listener of networkSwitchListeners) listener();
}

function subscribeNetworkSwitch(listener: () => void): () => void {
    networkSwitchListeners.add(listener);
    return () => networkSwitchListeners.delete(listener);
}

export function useNetworkSwitchPending(): boolean {
    return useSyncExternalStore(
        subscribeNetworkSwitch,
        () => networkSwitchPending,
        () => false,
    );
}

/**
 * NetworkAutoSwitcher
 *
 * Automatically detects when an external wallet (MetaMask, Base Account, etc.)
 * connects on a chain other than Base Sepolia (84532) and requests an immediate
 * network switch.
 */
export default function NetworkAutoSwitcher() {
    const { isConnected, chainId, connector } = useAccount();
    const { switchChain } = useSwitchChain();
    const walletMode = useWalletMode();
    const lastAttemptedChainRef = useRef<number | null>(null);

    useEffect(() => {
        // CDP in-game smart wallets operate via backend bundler and do not use browser network
        if (walletMode === "ingame") return;
        if (!isConnected || !chainId) return;

        // Target chain is Base Sepolia (84532)
        if (chainId !== ACTIVE_CHAIN_ID) {
            if (lastAttemptedChainRef.current === chainId) return;

            lastAttemptedChainRef.current = chainId;
            setNetworkSwitchPending(true);
            console.log(
                `[NetworkAutoSwitcher] Active chain (${chainId}) does not match target (${ACTIVE_CHAIN_ID}). Prompting switch to ${ACTIVE_CHAIN_NAME}...`
            );

            try {
                switchChain(
                    { chainId: ACTIVE_CHAIN_ID, connector },
                    {
                        onSuccess: () => {
                            console.log("[NetworkAutoSwitcher] Successfully switched to Base Sepolia (84532).");
                            getSoundEngine().play("net_chain_switch");
                            lastAttemptedChainRef.current = null;
                            setNetworkSwitchPending(false);
                        },
                        onError: (err) => {
                            console.warn("[NetworkAutoSwitcher] Chain switch rejected or deferred by user:", err);
                            setNetworkSwitchPending(false);
                        },
                    }
                );
            } catch (err) {
                setNetworkSwitchPending(false);
                console.warn("[NetworkAutoSwitcher] Failed to initiate chain switch:", err);
            }
        } else {
            lastAttemptedChainRef.current = null;
            setNetworkSwitchPending(false);
        }
    }, [isConnected, chainId, connector, walletMode, switchChain]);

    return null;
}
