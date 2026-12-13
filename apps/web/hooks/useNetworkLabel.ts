"use client";

/**
 * Live wallet network label for UI (SMART_WALLET_PLANNING §5).
 * App is **Base Sepolia only** until mainnet launch.
 */

import { useAccount } from "wagmi";
import { ACTIVE_CHAIN_ID, parseChainId } from "@3077/web3/chains";

export type NetworkLabel = {
    chainId: number;
    /** Chip text: "Base Sepolia" | "Base Mainnet" | "Unknown" */
    label: string;
    /** Longer copy */
    long: string;
    isTestnet: boolean;
};

export function useNetworkLabel(): NetworkLabel {
    // T3-B3: Read live wallet chain from useAccount().chainId (useChainId() returns the static config chain).
    const { chainId: walletChainId } = useAccount();
    const raw = walletChainId ?? ACTIVE_CHAIN_ID;
    const chainId = parseChainId(raw) ?? raw;

    if (chainId === 84532) {
        return { chainId: 84532, label: "Base Sepolia", long: "Base Sepolia testnet", isTestnet: true };
    }
    if (chainId === 8453) {
        return { chainId: 8453, label: "Base Mainnet", long: "Base mainnet", isTestnet: false };
    }
    return {
        chainId: typeof chainId === "number" ? chainId : 0,
        label: "Unknown",
        long: `Unknown network (${String(raw)})`,
        isTestnet: false,
    };
}
