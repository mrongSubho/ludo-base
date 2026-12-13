"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
    useAccount,
    usePublicClient,
    useReadContract,
    useSendCalls,
    useWriteContract,
    useSwitchChain,
} from "wagmi";
import { encodeFunctionData, formatUnits, parseUnits, type Address, type Hex } from "viem";
import {
    CHIPS_ERC20_ABI,
    CLAIM_HUB_ABI,
    MATCH_POOL_ABI,
    claimHubAddress,
    chipsAddress,
    isChipsConfigured,
    matchPoolAddress,
} from "@3077/web3/chips";
import { readAllowanceDirect, DEFAULT_TACTICAL_ALLOWANCE, CHIPS_CHAIN_ID } from "@/hooks/useChipsAllowance";
import { usePlayerSigner } from "@/hooks/usePlayerSigner";
import { useCdpUserOp } from "@/hooks/useCdpUserOp";
import { showTxPrompt, updateAuthPromptStatus } from "@/hooks/useAuthPrompt";
import { DATA_SUFFIX } from "@3077/web3/builderCode";
import { ensureActiveChain } from "@3077/web3/ensureActiveChain";

function useClaimClock(claimUnlockAt: bigint | undefined) {
    const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
    useEffect(() => {
        const t = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000);
        return () => clearInterval(t);
    }, []);
    const unlock = claimUnlockAt ?? BigInt(0);
    const secondsLeft = unlock > now ? Number(unlock - now) : 0;
    const ready = claimUnlockAt != null && secondsLeft === 0;
    return { secondsLeft, ready, mmss: formatMmSs(secondsLeft) };
}

function formatMmSs(s: number) {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
}

/**
 * Paid-pool join: EIP-5792 batch approve+join when available, else two txs.
 * Builder-code dataSuffix is applied globally in Providers.tsx.
 */
export function usePoolJoin(poolId: `0x${string}` | null | undefined, entryFeeHuman: string) {
    const { address: wagmiAddress, chainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const publicClient = usePublicClient();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const address = player.address ?? wagmiAddress;
    const chips = chipsAddress();
    const pool = matchPoolAddress();
    const configured = isChipsConfigured() && Boolean(poolId);
    const { writeContractAsync, isPending } = useWriteContract();
    const { sendCallsAsync, isPending: batchPending } = useSendCalls();
    const [step, setStep] = useState<"idle" | "approve" | "join" | "done" | "error">("idle");
    const [error, setError] = useState<string | null>(null);
    const [batched, setBatched] = useState(false);

    const join = useCallback(async () => {
        if (!address || !chips || !pool || !poolId) {
            setError("Wallet or CHIPS pool not configured");
            setStep("error");
            return;
        }
        setError(null);
        let hidePrompt: (() => void) | undefined;
        try {
            const amount = parseUnits(entryFeeHuman || "0", 18);
            const currentAllowance = address && pool
                ? await readAllowanceDirect(address as Address, pool as Address)
                : BigInt(0);
            const hasAllowance = currentAllowance >= amount;

            const approveData = encodeFunctionData({
                abi: CHIPS_ERC20_ABI,
                functionName: "approve",
                args: [pool, amount],
            });
            const joinData = encodeFunctionData({
                abi: MATCH_POOL_ABI,
                functionName: "joinPool",
                args: [poolId],
            });

            hidePrompt = showTxPrompt({
                context: "pool-join",
                title: "ENTER RANKED POOL",
                statusText: `Please approve the transaction in your wallet to enter the ${entryFeeHuman ? `${entryFeeHuman} CHIPS ` : ''}ranked pool.`,
            });

            // In-game CDP: one UserOp batch + dataSuffix (W4).
            if (player.mode === "ingame" && cdpUserOp.isInGame) {
                const calls = hasAllowance
                    ? [{ to: pool, data: joinData }]
                    : [
                          { to: chips, data: approveData },
                          { to: pool, data: joinData },
                      ];
                setStep(hasAllowance ? "join" : "approve");
                await cdpUserOp.sendCallsAndWait(calls);
                setBatched(true);
                setStep("done");
                return;
            }

            // T3-B3: Fail-closed ChainGate before executing transactions.
            await ensureActiveChain(chainId, switchChainAsync);

            // External: If allowance is already sufficient, SKIP approve entirely! (1 popup only)
            if (hasAllowance) {
                setStep("join");
                const joinHash = await writeContractAsync({
                    address: pool,
                    abi: MATCH_POOL_ABI,
                    functionName: "joinPool",
                    args: [poolId],
                    chainId: CHIPS_CHAIN_ID,
                    dataSuffix: DATA_SUFFIX,
                });
                updateAuthPromptStatus("Transaction submitted! Confirming entry on-chain...", "Confirming On-Chain");
                if (publicClient && joinHash) {
                    const receipt = await publicClient.waitForTransactionReceipt({ hash: joinHash });
                    if (receipt.status !== "success") throw new Error("Pool join reverted on-chain");
                }
                setStep("done");
                return;
            }

            // External without allowance: EIP-5792 batch when available, else two txs.
            const tacticalApproveAmount = DEFAULT_TACTICAL_ALLOWANCE > amount ? DEFAULT_TACTICAL_ALLOWANCE : amount;
            const tacticalApproveData = encodeFunctionData({
                abi: CHIPS_ERC20_ABI,
                functionName: "approve",
                args: [pool, tacticalApproveAmount],
            });

            try {
                setStep("approve");
                await sendCallsAsync({
                    chainId: CHIPS_CHAIN_ID,
                    calls: [
                        { to: chips, data: tacticalApproveData },
                        { to: pool, data: joinData },
                    ],
                    capabilities: { dataSuffix: { value: DATA_SUFFIX, optional: true } },
                });
                setBatched(true);
                setStep("done");
                return;
            } catch {
                setBatched(false);
            }

            setStep("approve");
            updateAuthPromptStatus("Please approve token allowance in your wallet...", "Awaiting Approval");
            const approveHash = await writeContractAsync({
                address: chips,
                abi: CHIPS_ERC20_ABI,
                functionName: "approve",
                args: [pool, tacticalApproveAmount],
                chainId: CHIPS_CHAIN_ID,
                dataSuffix: DATA_SUFFIX,
            });
            if (publicClient && approveHash) {
                updateAuthPromptStatus("Allowance submitted! Waiting for confirmation...", "Confirming Approval");
                const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
                if (approveReceipt.status !== "success") throw new Error("Token approval reverted on-chain");
            }
            setStep("join");
            updateAuthPromptStatus("Approval confirmed! Please approve pool entry in your wallet...", "Awaiting Entry");
            const joinHash = await writeContractAsync({
                address: pool,
                abi: MATCH_POOL_ABI,
                functionName: "joinPool",
                args: [poolId],
                chainId: CHIPS_CHAIN_ID,
                dataSuffix: DATA_SUFFIX,
            });
            updateAuthPromptStatus("Transaction submitted! Confirming entry on-chain...", "Confirming On-Chain");
            if (publicClient && joinHash) {
                const joinReceipt = await publicClient.waitForTransactionReceipt({ hash: joinHash });
                if (joinReceipt.status !== "success") throw new Error("Pool join reverted on-chain");
            }
            setStep("done");
        } catch (e) {
            setError(e instanceof Error ? e.message : "Join failed");
            setStep("error");
        } finally {
            hidePrompt?.();
        }
    }, [address, chips, pool, poolId, entryFeeHuman, writeContractAsync, sendCallsAsync, player.mode, cdpUserOp, chainId, switchChainAsync, publicClient]);

    return { join, step, isPending: isPending || batchPending, error, configured, batched };
}

/**
 * On-chain pool facts, read straight from MatchPool.
 *
 * ECO-02: the settlement UI used to *guess* the prize fund as
 * `wager * seats * 0.93` in IEEE-754 doubles and then `BigInt(...)`-ed the
 * result. At CHIPS scale that double is already quantised to ~256 wei, so the
 * reconstructed amount never matched the contract and `settlePool` reverted
 * SumMismatch. The fund must come from the chain.
 */
export interface PoolSummaryView {
    status: number;
    maxSeats: number;
    filledSeats: number;
    shape: number;
    authority: `0x${string}` | undefined;
    entryFee: bigint;
    gross: bigint;
    /** Authoritative. Use this for any payout plan; never re-derive it. */
    prizeFund: bigint;
    hostBond: bigint;
    settleBy: bigint;
    claimUnlockAt: bigint | undefined;
    settleNonce: bigint;
}

export function usePoolSummary(poolId: `0x${string}` | null | undefined) {
    const pool = matchPoolAddress();
    const { data } = useReadContract({
        address: pool,
        abi: MATCH_POOL_ABI,
        functionName: "getPoolSummary",
        args: poolId ? [poolId] : undefined,
        query: { enabled: Boolean(pool && poolId) },
    });

    return useMemo<PoolSummaryView | null>(() => {
        if (!data) return null;
        // getPoolSummary: [status,maxSeats,filled,shape,auth,entry,gross,prize,bond,settleBy,claimUnlockAt,settleNonce]
        const a = data as unknown as readonly unknown[];
        return {
            status: Number(a[0] ?? 0),
            maxSeats: Number(a[1] ?? 0),
            filledSeats: Number(a[2] ?? 0),
            shape: Number(a[3] ?? 0),
            authority: a[4] as `0x${string}` | undefined,
            entryFee: (a[5] as bigint) ?? BigInt(0),
            gross: (a[6] as bigint) ?? BigInt(0),
            prizeFund: (a[7] as bigint) ?? BigInt(0),
            hostBond: (a[8] as bigint) ?? BigInt(0),
            settleBy: (a[9] as bigint) ?? BigInt(0),
            claimUnlockAt: (a[10] as bigint) ?? undefined,
            settleNonce: (a[11] as bigint) ?? BigInt(0),
        };
    }, [data]);
}

/** Post-match prize claim (pull) with dispute countdown + gas/net. */
export function usePoolClaim(poolId: `0x${string}` | null | undefined) {
    const { address: wagmiAddress, chainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const address = player.address ?? wagmiAddress;
    const pool = matchPoolAddress();
    const client = usePublicClient();
    const configured = isChipsConfigured() && Boolean(poolId);
    const { writeContractAsync, isPending } = useWriteContract();
    const [error, setError] = useState<string | null>(null);
    const [gasEst, setGasEst] = useState<bigint | null>(null);

    const { data: claimable, refetch: refetchClaimable } = useReadContract({
        address: pool,
        abi: MATCH_POOL_ABI,
        functionName: "claimable",
        args: address && poolId ? [poolId, address as `0x${string}`] : undefined,
        query: { enabled: Boolean(address && pool && poolId) },
    });

    const { data: summary } = useReadContract({
        address: pool,
        abi: MATCH_POOL_ABI,
        functionName: "getPoolSummary",
        args: poolId ? [poolId] : undefined,
        query: { enabled: Boolean(pool && poolId) },
    });

    const claimUnlockAt = useMemo(() => {
        if (!summary) return undefined;
        // getPoolSummary: [status,maxSeats,filled,shape,auth,entry,gross,prize,bond,settleBy,claimUnlockAt,settleNonce]
        const arr = summary as unknown as readonly unknown[];
        return arr[10] as bigint | undefined;
    }, [summary]);

    const { secondsLeft, ready, mmss } = useClaimClock(claimUnlockAt);

    // Gas estimate for claim (net = claimable - gas*price, display only).
    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!client || !pool || !poolId || !address || !ready) {
                setGasEst(null);
                return;
            }
            try {
                const gas = await client.estimateContractGas({
                    address: pool,
                    abi: MATCH_POOL_ABI,
                    functionName: "claimMatch",
                    args: [poolId],
                    account: address as `0x${string}`,
                });
                if (!cancelled) setGasEst(gas);
            } catch {
                if (!cancelled) setGasEst(null);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [client, pool, poolId, address, ready]);

    const gasCostWei = useMemo(() => {
        if (gasEst == null) return null;
        // ~ Base Sepolia fee display: gas * 0.01 gwei placeholder if no client fee
        return gasEst * BigInt(10_000_000); // 0.01 gwei * gas (display-only floor)
    }, [gasEst]);

    const claim = useCallback(async () => {
        if (!pool || !poolId) return;
        setError(null);
        let hidePrompt: (() => void) | undefined;
        try {
            hidePrompt = showTxPrompt({
                context: "pool-claim",
                title: "CLAIM POOL WINNINGS",
                statusText: "Please approve the transaction in your wallet to transfer your winnings to your wallet.",
            });
            const claimData = encodeFunctionData({
                abi: MATCH_POOL_ABI,
                functionName: "claimMatch",
                args: [poolId],
            });
            if (player.mode === "ingame" && cdpUserOp.isInGame) {
                await cdpUserOp.sendCallsAndWait([{ to: pool, data: claimData }]);
            } else {
                await ensureActiveChain(chainId, switchChainAsync);
                const claimHash = await writeContractAsync({
                    address: pool,
                    abi: MATCH_POOL_ABI,
                    functionName: "claimMatch",
                    args: [poolId],
                    chainId: CHIPS_CHAIN_ID,
                    dataSuffix: DATA_SUFFIX,
                });
                updateAuthPromptStatus("Claim submitted! Confirming on-chain...", "Confirming On-Chain");
                if (client && claimHash) {
                    const receipt = await client.waitForTransactionReceipt({ hash: claimHash });
                    if (receipt.status !== "success") throw new Error("Claim reverted on-chain");
                }
            }
            void refetchClaimable();
        } catch (e) {
            setError(e instanceof Error ? e.message : "Claim failed");
        } finally {
            hidePrompt?.();
        }
    }, [pool, poolId, writeContractAsync, refetchClaimable, player.mode, cdpUserOp, chainId, switchChainAsync, client]);

    return {
        claim,
        claimable,
        isPending,
        error,
        configured,
        claimUnlockAt,
        secondsLeft,
        ready,
        mmss,
        gasEst,
        gasCostWei,
        gasEth: gasCostWei != null ? formatUnits(gasCostWei, 18) : null,
    };
}

/** Paginated claimAll via ClaimHub (MAX_CLAIM_REFS=25). */
export function useClaimAll() {
    const { address: wagmiAddress, chainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const publicClient = usePublicClient();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const address = player.address ?? wagmiAddress;
    const hub = claimHubAddress();
    const configured = isChipsConfigured() && Boolean(hub);
    const { writeContractAsync, isPending } = useWriteContract();
    const [error, setError] = useState<string | null>(null);

    const claimMany = useCallback(
        async (poolIds: Hex[]) => {
            if (!hub || !poolIds.length) return;
            setError(null);
            let hidePrompt: (() => void) | undefined;
            try {
                hidePrompt = showTxPrompt({
                    context: "pool-claim",
                    title: "CLAIM ALL POOL REWARDS",
                    statusText: `Please approve the transaction in your wallet to batch claim ${poolIds.length} pool reward${poolIds.length === 1 ? '' : 's'}.`,
                });
                // Chunk to MAX_CLAIM_REFS
                const chunkSize = 25;
                if (player.mode === "ingame" && cdpUserOp.isInGame) {
                    for (let i = 0; i < poolIds.length; i += chunkSize) {
                        const chunk = poolIds.slice(i, i + chunkSize);
                        const data = encodeFunctionData({
                            abi: CLAIM_HUB_ABI,
                            functionName: "claimMany",
                            args: [chunk],
                        });
                        await cdpUserOp.sendCallsAndWait([{ to: hub, data }]);
                    }
                } else {
                    await ensureActiveChain(chainId, switchChainAsync);
                    for (let i = 0; i < poolIds.length; i += chunkSize) {
                        const chunk = poolIds.slice(i, i + chunkSize);
                        const hash = await writeContractAsync({
                            address: hub,
                            abi: CLAIM_HUB_ABI,
                            functionName: "claimMany",
                            args: [chunk],
                            chainId: CHIPS_CHAIN_ID,
                            dataSuffix: DATA_SUFFIX,
                        });
                        if (publicClient && hash) {
                            const receipt = await publicClient.waitForTransactionReceipt({ hash });
                            if (receipt.status !== "success") throw new Error("Batch claim reverted on-chain");
                        }
                    }
                }
                updateAuthPromptStatus("Claim submitted! Confirming batch on-chain...", "Confirming On-Chain");
            } catch (e) {
                setError(e instanceof Error ? e.message : "claimAll failed");
            } finally {
                hidePrompt?.();
            }
        },
        [hub, writeContractAsync, chainId, switchChainAsync, player.mode, cdpUserOp, publicClient],
    );

    return { claimMany, isPending, error, configured, address };
}

/** Cancel/timeout refund pull. */
export function usePoolRefund(poolId: `0x${string}` | null | undefined) {
    const { chainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const publicClient = usePublicClient();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const pool = matchPoolAddress();
    const configured = isChipsConfigured() && Boolean(poolId);
    const { writeContractAsync, isPending } = useWriteContract();
    const [error, setError] = useState<string | null>(null);
    const refund = useCallback(async () => {
        if (!pool || !poolId) return;
        setError(null);
        let hidePrompt: (() => void) | undefined;
        try {
            hidePrompt = showTxPrompt({
                context: "contract-call",
                title: "REFUND POOL ENTRY",
                statusText: "Please approve the refund transaction in your wallet.",
            });
            if (player.mode === "ingame" && cdpUserOp.isInGame) {
                const data = encodeFunctionData({
                    abi: MATCH_POOL_ABI,
                    functionName: "refundJoin",
                    args: [poolId],
                });
                await cdpUserOp.sendCallsAndWait([{ to: pool, data }]);
            } else {
                await ensureActiveChain(chainId, switchChainAsync);
                const hash = await writeContractAsync({
                    address: pool,
                    abi: MATCH_POOL_ABI,
                    functionName: "refundJoin",
                    args: [poolId],
                    chainId: CHIPS_CHAIN_ID,
                    dataSuffix: DATA_SUFFIX,
                });
                if (publicClient && hash) {
                    const receipt = await publicClient.waitForTransactionReceipt({ hash });
                    if (receipt.status !== "success") throw new Error("Pool refund reverted on-chain");
                }
            }
            updateAuthPromptStatus("Refund submitted! Confirming on-chain...", "Confirming On-Chain");
        } catch (e) {
            setError(e instanceof Error ? e.message : "Refund failed");
        } finally {
            hidePrompt?.();
        }
    }, [pool, poolId, writeContractAsync, chainId, switchChainAsync, player.mode, cdpUserOp, publicClient]);
    return { refund, isPending, error, configured };
}

/** Display helper: CHIPS wei -> human string. */
export function formatChipsWei(v: bigint | undefined | null) {
    if (v == null) return "—";
    return formatUnits(v, 18);
}

export type { Address };
