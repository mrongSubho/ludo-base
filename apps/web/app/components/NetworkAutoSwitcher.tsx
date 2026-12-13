"use client";

import { useEffect, useRef } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { ACTIVE_CHAIN_ID, ACTIVE_CHAIN_NAME } from "@3077/web3/chains";
import { useWalletMode } from "@/hooks/useWalletMode";
import { getSoundEngine } from "@3077/client/audio/SoundEngine";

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
                        },
                        onError: (err) => {
                            console.warn("[NetworkAutoSwitcher] Chain switch rejected or deferred by user:", err);
                        },
                    }
                );
            } catch (err) {
                console.warn("[NetworkAutoSwitcher] Failed to initiate chain switch:", err);
            }
        } else {
            lastAttemptedChainRef.current = null;
        }
    }, [isConnected, chainId, connector, walletMode, switchChain]);

    return null;
}
