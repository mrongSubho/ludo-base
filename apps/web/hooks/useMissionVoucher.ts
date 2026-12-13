"use client";

import { useCallback, useState } from "react";
import { useAccount, useWriteContract, usePublicClient, useSwitchChain } from "wagmi";
import type { Address, Hex } from "viem";
import { encodeFunctionData } from "viem";
import { MISSION_CLAIM_ABI, missionClaimAddress } from "@3077/web3/missionVoucher";
import { missionSystemAddress, missionIdBytes32, MISSION_SYSTEM_ABI } from "@3077/web3/missionSystem";
import { useAppSession } from "@/hooks/useAppSession";
import { usePlayerSigner } from "@/hooks/usePlayerSigner";
import { useCdpUserOp } from "@/hooks/useCdpUserOp";
import { showTxPrompt, updateAuthPromptStatus } from "@/hooks/useAuthPrompt";
import { formatWeb3Error } from "@3077/web3/web3Error";
import { ACTIVE_CHAIN_ID } from "@3077/web3/chains";
import { DATA_SUFFIX } from "@3077/web3/builderCode";
import { ensureActiveChain } from "@3077/web3/ensureActiveChain";

export { MISSION_CLAIM_ABI };

/** Issue voucher from API then pull MissionClaim.claim on-chain. */
export function useMissionVoucherClaim() {
    const { address: wagmiAddress, chainId: walletChainId } = useAccount();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const address = player.address ?? wagmiAddress;
    const { switchChainAsync } = useSwitchChain();
    const { writeContractAsync, isPending: isWritePending } = useWriteContract();
    const publicClient = usePublicClient();
    const { ensureAppSession } = useAppSession();
    const [step, setStep] = useState<"idle" | "voucher" | "claim" | "done" | "error">("idle");
    const [error, setError] = useState<string | null>(null);

    const isPending = isWritePending || cdpUserOp.status === "pending";

    const claim = useCallback(
        async (missionId: string) => {
            const sysAddr = missionSystemAddress();
            const claimAddr = missionClaimAddress();
            if (!address || (!sysAddr && !claimAddr)) {
                const msg = "Wallet or Mission contract not configured";
                setError(msg);
                setStep("error");
                throw new Error(msg);
            }
            setError(null);
            let hidePrompt: (() => void) | undefined;
            try {
                // If on-chain MissionSystem is active, pull claim directly from contract
                if (sysAddr) {
                    setStep("claim");
                    hidePrompt = showTxPrompt({
                        context: "mission-claim",
                        title: "CLAIM MISSION REWARD",
                        statusText: "Please approve the transaction in your wallet to claim your CHIPS reward directly on-chain.",
                    });
                    const midBytes32 = missionIdBytes32(missionId);
                    if (publicClient) {
                        await publicClient.simulateContract({
                            address: sysAddr,
                            abi: MISSION_SYSTEM_ABI,
                            functionName: "claimMission",
                            args: [midBytes32],
                            account: address as Address,
                        });
                    }
                    const callData = encodeFunctionData({
                        abi: MISSION_SYSTEM_ABI,
                        functionName: "claimMission",
                        args: [midBytes32],
                    });

                    let tx: string | undefined;
                    if (player.mode === "ingame" && cdpUserOp.isInGame) {
                        tx = await cdpUserOp.sendCallsAndWait([{ to: sysAddr, data: callData }]);
                    } else {
                        await ensureActiveChain(walletChainId, switchChainAsync);
                        const hash = await writeContractAsync({
                            address: sysAddr,
                            abi: MISSION_SYSTEM_ABI,
                            functionName: "claimMission",
                            args: [midBytes32],
                            chainId: ACTIVE_CHAIN_ID,
                            dataSuffix: DATA_SUFFIX,
                        });
                        tx = hash;
                        if (publicClient && hash) {
                            updateAuthPromptStatus("Transaction broadcast! Confirming reward on-chain...", "Confirming On-Chain");
                            const receipt = await publicClient.waitForTransactionReceipt({ hash });
                            if (receipt.status !== "success") throw new Error("Mission claim reverted on-chain");
                        }
                    }
                    setStep("done");
                    return tx;
                }

                // Fallback: Voucher-based MissionClaim
                setStep("voucher");
                const sessionId = await ensureAppSession({ context: 'missions' });
                if (!sessionId) {
                    const msg = "Sign in to claim";
                    setError(msg);
                    setStep("error");
                    throw new Error(msg);
                }
                const chainId = ACTIVE_CHAIN_ID;
                const res = await fetch("/api/missions/voucher", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        walletAddress: address,
                        sessionId,
                        missionId,
                        chainId,
                    }),
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data?.error || "voucher failed");

                setStep("claim");
                hidePrompt = showTxPrompt({
                    context: "mission-claim",
                    title: "CLAIM MISSION REWARD",
                    statusText: "Please approve the claim transaction in your wallet to withdraw your voucher reward.",
                });
                const v = data.voucher;
                const claimArgs = [
                    v.wallet as Address,
                    v.missionId as Hex,
                    BigInt(v.amount),
                    v.periodId as Hex,
                    BigInt(v.deadline),
                    BigInt(v.nonce),
                    data.signature as Hex,
                ] as const;
                if (publicClient) {
                    await publicClient.simulateContract({
                        address: claimAddr!,
                        abi: MISSION_CLAIM_ABI,
                        functionName: "claim",
                        args: claimArgs,
                        account: address as Address,
                    });
                }
                const callData = encodeFunctionData({
                    abi: MISSION_CLAIM_ABI,
                    functionName: "claim",
                    args: claimArgs,
                });

                let tx: string | undefined;
                if (player.mode === "ingame" && cdpUserOp.isInGame) {
                    tx = await cdpUserOp.sendCallsAndWait([{ to: claimAddr!, data: callData }]);
                } else {
                    await ensureActiveChain(walletChainId, switchChainAsync);
                    const hash = await writeContractAsync({
                        address: claimAddr!,
                        abi: MISSION_CLAIM_ABI,
                        functionName: "claim",
                        args: [
                            v.wallet as Address,
                            v.missionId as Hex,
                            BigInt(v.amount),
                            v.periodId as Hex,
                            BigInt(v.deadline),
                            BigInt(v.nonce),
                            data.signature as Hex,
                        ],
                        chainId: ACTIVE_CHAIN_ID,
                        dataSuffix: DATA_SUFFIX,
                    });
                    tx = hash;
                    if (publicClient && hash) {
                        updateAuthPromptStatus("Transaction broadcast! Confirming voucher on-chain...", "Confirming On-Chain");
                        const receipt = await publicClient.waitForTransactionReceipt({ hash });
                        if (receipt.status !== "success") throw new Error("Mission voucher claim reverted on-chain");
                    }
                }
                setStep("done");
                return tx;
            } catch (e) {
                const formatted = formatWeb3Error(e);
                setError(formatted);
                setStep("error");
                throw new Error(formatted);
            } finally {
                hidePrompt?.();
            }
        },
        [address, walletChainId, ensureAppSession, writeContractAsync, publicClient, switchChainAsync, player.mode, cdpUserOp],
    );

    return { claim, step, isPending, error };
}
