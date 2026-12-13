"use client";

import { useEffect } from "react";
import { useAccount, useReadContract, useSwitchChain } from "wagmi";
import { ACTIVE_CHAIN_ID } from "@3077/web3/chains";
import { usePlayerSigner } from "@/hooks/usePlayerSigner";
import {
    CHIPS_ERC20_ABI,
    chipsAddress,
    formatChips,
    isChipsConfigured,
    shortHex,
} from "@3077/web3/chips";

/** CHIPS B20 lives on Base Sepolia — pin reads even if the wallet is on mainnet. */
const CHIPS_CHAIN_ID = ACTIVE_CHAIN_ID;

export function useChipsBalance() {
    const { address: wagmiAddress, isConnected: isWalletConnected, chainId } = useAccount();
    // Active wallet = external (wagmi) or in-game CDP smart (same as wallet assets).
    const player = usePlayerSigner();
    // T3-B9: Prefer active player signer address over ambient wagmi connection.
    const address = (player.address ?? wagmiAddress) as `0x${string}` | undefined;
    const isConnected = isWalletConnected || Boolean(player.address);
    const token = chipsAddress();
    const enabled = Boolean(address) && Boolean(token);
    const chainMismatch = isConnected && chainId != null && chainId !== CHIPS_CHAIN_ID;
    const { switchChain, isPending: switching } = useSwitchChain();

    const { data, refetch, isFetching, error, dataUpdatedAt } = useReadContract({
        address: token,
        abi: CHIPS_ERC20_ABI,
        functionName: "balanceOf",
        args: address ? [address] : undefined,
        chainId: CHIPS_CHAIN_ID,
        query: {
            enabled,
            refetchInterval: 30_000,
            staleTime: 15_000,
            retry: 1,
        },
    });

    const balance = typeof data === "bigint" ? data : undefined;

    useEffect(() => {
        if (typeof window === "undefined" || !enabled) return;
        const onRefresh = () => {
            void refetch();
        };
        window.addEventListener("ludo-chips-refresh", onRefresh);
        window.addEventListener("ludo-arena-vault-updated", onRefresh);
        window.addEventListener("ludo-clan-claims-updated", onRefresh);
        return () => {
            window.removeEventListener("ludo-chips-refresh", onRefresh);
            window.removeEventListener("ludo-arena-vault-updated", onRefresh);
            window.removeEventListener("ludo-clan-claims-updated", onRefresh);
        };
    }, [enabled, refetch]);

    let friendlyError: string | null = null;
    if (error) {
        const raw = error instanceof Error ? error.message : String(error);
        friendlyError = raw.includes("reverted")
            ? "balanceOf call failed on-chain (check network / token)"
            : raw.slice(0, 160);
    }

    return {
        address,
        short: shortHex(address),
        token,
        balance,
        human: balance != null ? formatChips(balance) : isConnected ? "—" : "0",
        configured: isChipsConfigured(),
        isConnected,
        chainId,
        chipsChainId: CHIPS_CHAIN_ID,
        chainMismatch,
        switchToChipsChain: () => switchChain({ chainId: CHIPS_CHAIN_ID }),
        switching,
        refresh: () => refetch(),
        refreshing: isFetching,
        error: friendlyError,
        updatedAt: dataUpdatedAt,
    };
}

export default useChipsBalance;

/** CHIPS balance for any address (public profiles). Pinned to Base Sepolia. */
export function useChipsBalanceFor(address: string | null | undefined) {
    const token = chipsAddress();
    const enabled = Boolean(address) && Boolean(token) && /^0x[a-fA-F0-9]{40}$/.test(address || "");
    const { data, isFetching, error } = useReadContract({
        address: token,
        abi: CHIPS_ERC20_ABI,
        functionName: "balanceOf",
        args: enabled ? [(address as `0x${string}`)] : undefined,
        chainId: CHIPS_CHAIN_ID,
        query: { enabled, staleTime: 30_000, retry: 1 },
    });
    const balance = typeof data === "bigint" ? data : undefined;
    return {
        balance,
        human: balance != null ? formatChips(balance) : "—",
        loading: isFetching,
        error: error instanceof Error ? error.message : null,
        configured: isChipsConfigured(),
    };
}
