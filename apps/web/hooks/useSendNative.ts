"use client";

/**
 * R0 — native ETH send (SMART_WALLET_PLANNING §3.2).
 * Max branches by gas path (M): self-pay = balance − gas; paymaster smart = full.
 * External mode: wagmi sendTransaction. In-game: CDP UserOp (value transfer).
 */

import { useCallback, useState } from "react";
import { useSendTransaction, useAccount, useSwitchChain } from "wagmi";
import { parseEther, isAddress, type Address } from "viem";
import { usePlayerSigner } from "@/hooks/usePlayerSigner";
import { useCdpUserOp } from "@/hooks/useCdpUserOp";
import { showTxPrompt, updateAuthPromptStatus } from "@/hooks/useAuthPrompt";
import { ACTIVE_CHAIN_ID, ACTIVE_CHAIN_NAME } from "@3077/web3/chains";
import { DATA_SUFFIX } from "@3077/web3/builderCode";
import { ensureActiveChain } from "@3077/web3/ensureActiveChain";

export function useSendNative() {
    const { chainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const { sendTransactionAsync } = useSendTransaction();
    const [status, setStatus] = useState<"idle" | "pending" | "success" | "error">("idle");
    const [error, setError] = useState<string | null>(null);
    const [txHash, setTxHash] = useState<string | null>(null);

    /**
     * @param maxSelfPay when true and mode is external, caller used balance−gas.
     *        In-game paymaster path may send full balance.
     */
    const send = useCallback(
        async (params: { to: string; amountEth: string }) => {
            const to = params.to.trim();
            if (!isAddress(to)) {
                setError("Invalid recipient address");
                setStatus("error");
                return null;
            }
            if (!player.address) {
                setError("No wallet — reconnect first");
                setStatus("error");
                return null;
            }
            setStatus("pending");
            setError(null);
            let hidePrompt: (() => void) | undefined;
            try {
                const value = parseEther(params.amountEth || "0");
                if (value <= BigInt(0)) {
                    throw new Error("Amount must be greater than 0");
                }
                hidePrompt = showTxPrompt({
                    context: "contract-call",
                    title: "SEND ETH",
                    statusText: `Please approve the transfer in your wallet to send ${params.amountEth} ETH to ${to.slice(0, 6)}...${to.slice(-4)}.`,
                    explanationText: `Native ETH transfer of ${params.amountEth} ETH on ${ACTIVE_CHAIN_NAME}.`,
                });
                let resolvedHash: string;
                if (player.mode === "ingame" && cdpUserOp.isInGame) {
                    resolvedHash = await cdpUserOp.sendCallsAndWait([{ to: to as Address, value }]);
                } else {
                    await ensureActiveChain(chainId, switchChainAsync);
                    resolvedHash = await sendTransactionAsync({
                        account: player.address as `0x${string}`,
                        chainId: ACTIVE_CHAIN_ID,
                        to: to as Address,
                        value,
                        dataSuffix: DATA_SUFFIX,
                    });
                }
                setTxHash(resolvedHash);
                updateAuthPromptStatus("Transfer broadcast! Confirming on-chain...", "Confirming On-Chain");
                setStatus("success");
                return resolvedHash;
            } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
                setStatus("error");
                return null;
            } finally {
                hidePrompt?.();
            }
        },
        [player.address, player.mode, cdpUserOp, sendTransactionAsync, chainId, switchChainAsync],
    );

    /** Self-pay max for external EOA: leave ~0.0001 ETH gas buffer. */
    const maxSelfPay = useCallback((balanceWei: bigint, gasBufferEth = "0.0001") => {
        const buffer = parseEther(gasBufferEth);
        const max = balanceWei - buffer;
        return max > BigInt(0) ? max : BigInt(0);
    }, []);

    const reset = useCallback(() => {
        setStatus("idle");
        setError(null);
        setTxHash(null);
    }, []);

    return { send, status, error, txHash, maxSelfPay, reset, mode: player.mode, needsReconnect: player.needsReconnect };
}
