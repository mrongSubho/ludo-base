"use client";

import { useCallback, useState } from "react";
import { useAccount, usePublicClient, useSignTypedData, useWriteContract, useSwitchChain } from "wagmi";
import { encodeFunctionData, type Address, type Hex } from "viem";
import {
    buildSettleTypedData,
    payoutPlanHash,
    type PayoutEntry,
} from "@3077/web3/chipsSettle";
import { buildPayoutPlan, type MatchShape, type RankedWinner } from "@3077/web3/payoutPlan";
import { MATCH_POOL_ABI, isChipsConfigured, matchPoolAddress } from "@3077/web3/chips";
import { ACTIVE_CHAIN_ID, type SupportedChainId } from "@3077/web3/chains";
import { DATA_SUFFIX } from "@3077/web3/builderCode";
import { ensureActiveChain } from "@3077/web3/ensureActiveChain";
import { useAppSession } from "@/hooks/useAppSession";
import { usePlayerSigner } from "@/hooks/usePlayerSigner";
import { useCdpUserOp } from "@/hooks/useCdpUserOp";
import { showAuthPrompt, showTxPrompt, updateAuthPromptStatus } from "@/hooks/useAuthPrompt";

/**
 * Post-match settle: Edge co-sign via API → host signTypedData → settlePool.
 * Mode B: hostSig empty after effective settleBy (Edge-only).
 */
export function useSettlePool() {
    const { address: wagmiAddress, chainId: walletChainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const publicClient = usePublicClient();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const address = (player.address ?? wagmiAddress) as Address | undefined;
    const { signTypedDataAsync } = useSignTypedData();
    const { writeContractAsync, isPending } = useWriteContract();
    const { ensureAppSession } = useAppSession();
    const [step, setStep] = useState<"idle" | "propose" | "sign" | "submit" | "done" | "error">("idle");
    const [error, setError] = useState<string | null>(null);
    const [lastTx, setLastTx] = useState<Hex | null>(null);

    const configured = isChipsConfigured();

    const settle = useCallback(
        async (args: {
            poolId: Hex;
            plan?: PayoutEntry[];
            authority: Address;
            participants?: Address[];
            winnerAddresses?: Address[];
            winners?: Address[];
            nonce?: bigint;
            deadline?: bigint;
            matchId?: string;
            roomCode?: string;
            /** After effective settleBy — Edge-only Mode B. */
            modeB?: boolean;
        }) => {
            const pool = matchPoolAddress();
            if (!address || !pool || !configured) {
                setError("Wallet or MatchPool not configured");
                setStep("error");
                return null;
            }
            setError(null);
            let hidePrompt: (() => void) | undefined;
            try {
                const chainId = ACTIVE_CHAIN_ID as SupportedChainId;
                const sessionId = await ensureAppSession();
                if (!sessionId) {
                    setError("Sign in to settle");
                    setStep("error");
                    return null;
                }

                setStep("propose");
                const nonce = args.nonce ?? BigInt(1);
                const deadline =
                    args.deadline ?? BigInt(Math.floor(Date.now() / 1000) + 3600);

                const winnersResolved = args.winnerAddresses ?? args.winners ?? args.plan?.map((p) => p.addr) ?? [];

                const res = await fetch("/api/chips/settle/propose", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        walletAddress: address,
                        sessionId,
                        chainId,
                        poolId: args.poolId,
                        authority: args.authority,
                        participants: args.participants ?? args.plan?.map((p) => p.addr),
                        winnerAddresses: winnersResolved,
                        winners: winnersResolved,
                        payoutPlan: args.plan?.map((p) => ({
                            addr: p.addr,
                            amount: p.amount.toString(),
                        })),
                        nonce: nonce.toString(),
                        deadline: deadline.toString(),
                        mode: args.modeB ? "edge-only" : "dual",
                    }),
                });
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data?.error || "settle propose failed");
                }

                // CHAIN-03: Use canonical server plan that was signed by edgeSig
                const serverPlan: PayoutEntry[] = Array.isArray(data.plan) && data.plan.length > 0
                    ? data.plan.map((p: { addr: Address; amount: string | bigint }) => ({
                        addr: p.addr,
                        amount: BigInt(p.amount),
                    }))
                    : (args.plan ?? []);

                const localPlanHash = payoutPlanHash(serverPlan);
                const planHash = (data.planHash ?? localPlanHash) as Hex;

                if (data.planHash && localPlanHash.toLowerCase() !== String(data.planHash).toLowerCase()) {
                    throw new Error("Plan integrity check failed: local hash does not match server signature");
                }

                const edgeSig = data.edgeSig as Hex;
                const n = BigInt(data.nonce ?? nonce);
                const dl = BigInt(data.deadline ?? deadline);
                const authority = (data.authority ?? args.authority) as Address;

                setStep("sign");
                // Mode B: host signature unused by contract — skip wallet pop when possible.
                // Host may be EOA (ECDSA) or a deployed smart wallet (ERC-1271 on-chain).
                // Counterfactual ERC-6492 wrappers are not unwrapped in MatchPool — deploy the wallet first.
                let hostSig: Hex = "0x";
                if (!args.modeB) {
                    const typed = buildSettleTypedData({
                        poolId: args.poolId,
                        planHash,
                        nonce: n,
                        deadline: dl,
                        authority,
                        matchPool: pool,
                        chainId,
                    });
                    hidePrompt = showAuthPrompt({
                        context: "betting",
                        title: "SIGN SETTLEMENT PLAN",
                        badgeText: "Awaiting Signature",
                        statusText: "Please approve the typed payout plan in your wallet.",
                        explanationText: "Zero gas fee. Signs the cryptographically validated payout plan.",
                    });
                    hostSig = await signTypedDataAsync({
                        domain: typed.domain,
                        types: typed.types,
                        primaryType: typed.primaryType,
                        message: typed.message,
                    });
                    hidePrompt();
                    hidePrompt = undefined;
                }

                setStep("submit");
                hidePrompt = showTxPrompt({
                    context: "pool-settle",
                    title: "SETTLE MATCH POOL",
                    statusText: "Approve the settlement transaction in your wallet to distribute winnings according to the verified match outcome.",
                });
                let tx: Hex;
                if (player.mode === "ingame" && cdpUserOp.isInGame) {
                    const data = encodeFunctionData({
                        abi: MATCH_POOL_ABI,
                        functionName: "settlePool",
                        args: [
                            args.poolId,
                            serverPlan.map((p) => ({ addr: p.addr, amount: p.amount })),
                            dl,
                            n,
                            hostSig,
                            edgeSig,
                        ],
                    });
                    tx = (await cdpUserOp.sendCallsAndWait([{ to: pool, data }])) as Hex;
                } else {
                    await ensureActiveChain(walletChainId, switchChainAsync);
                    tx = await writeContractAsync({
                        address: pool,
                        abi: MATCH_POOL_ABI,
                        functionName: "settlePool",
                        args: [
                            args.poolId,
                            serverPlan.map((p) => ({ addr: p.addr, amount: p.amount })),
                            dl,
                            n,
                            hostSig,
                            edgeSig,
                        ],
                        chainId: ACTIVE_CHAIN_ID,
                        dataSuffix: DATA_SUFFIX,
                    });
                    updateAuthPromptStatus("Settlement submitted! Confirming on-chain...", "Confirming On-Chain");
                    if (publicClient && tx) {
                        const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
                        if (receipt.status !== "success") {
                            throw new Error("Settlement transaction reverted on-chain");
                        }
                    }
                }
                setLastTx(tx);
                setStep("done");
                return tx;
            } catch (e) {
                setError(e instanceof Error ? e.message : "Settle failed");
                setStep("error");
                return null;
            } finally {
                hidePrompt?.();
            }
        },
        [
            address,
            configured,
            ensureAppSession,
            walletChainId,
            signTypedDataAsync,
            writeContractAsync,
            switchChainAsync,
            player.mode,
            cdpUserOp,
            publicClient,
        ],
    );

    /** Multi-winner helper: 2v2 50/50 · 4P top-2 75/25 · 1v1 100% (lib/payoutPlan). */
    const settleFromWinners = useCallback(
        async (args: {
            poolId: Hex;
            shape: MatchShape;
            prizeFund: bigint;
            winners: RankedWinner[];
            authority: Address;
            participants?: Address[];
            nonce?: bigint;
            deadline?: bigint;
            modeB?: boolean;
        }) => {
            const plan = buildPayoutPlan({
                shape: args.shape,
                prizeFund: args.prizeFund,
                winners: args.winners,
            });
            return settle({
                poolId: args.poolId,
                plan,
                authority: args.authority,
                participants: args.participants,
                winnerAddresses: args.winners.map((w) => w.addr),
                nonce: args.nonce,
                deadline: args.deadline,
                modeB: args.modeB,
            });
        },
        [settle],
    );

    return { settle, settleFromWinners, step, isPending, error, lastTx, configured };
}

export default useSettlePool;
