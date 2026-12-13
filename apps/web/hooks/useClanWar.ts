/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useState, useEffect, useCallback } from "react";
import { useAccount, useWriteContract, useSwitchChain, usePublicClient } from "wagmi";
import { encodeFunctionData, keccak256, parseUnits, toBytes, type Address } from "viem";
import { useAppSession } from "@/hooks/useAppSession";
import { usePlayerSigner } from "@/hooks/usePlayerSigner";
import { useCdpUserOp } from "@/hooks/useCdpUserOp";
import { showTxPrompt, updateAuthPromptStatus } from "@/hooks/useAuthPrompt";
import { readAllowanceDirect } from "@/hooks/useChipsAllowance";
import {
    CHIPS_ERC20_ABI,
    CLAN_CLAIM_DEPOSIT_ABI,
    DEFAULT_CLAN_CLAIM_ADDRESS,
    chipsAddress,
    clanClaimAddress,
} from "@3077/web3/chips";
import { ACTIVE_CHAIN_ID, IS_MAINNET } from "@3077/web3/chains";
import { DATA_SUFFIX } from "@3077/web3/builderCode";
import { ensureActiveChain } from "@3077/web3/ensureActiveChain";
import { createPrivateChannel, supabase } from "@3077/client/supabase";
import type {
    ClanWarCall,
    ClanWarStake,
    ClanWar,
    ClanWarFixture,
} from "@3077/protocol/clan/types";

const DEFAULT_CHIPS_ADDRESS: Address = "0xB200000000000000000000821408122b9Ed3d05B";

export function useClanWar(clanId: string | null | undefined) {
    const { address: wagmiAddress, chainId } = useAccount();
    const { switchChainAsync } = useSwitchChain();
    const { writeContractAsync } = useWriteContract();
    const publicClient = usePublicClient();
    const player = usePlayerSigner();
    const cdpUserOp = useCdpUserOp();
    const address = (player.address ?? wagmiAddress) as Address | undefined;
    const { sessionId, ensureAppSession, peekAppSession, clearAppSession } = useAppSession();

    const [warCall, setWarCall] = useState<ClanWarCall | null>(null);
    const [stakes, setStakes] = useState<ClanWarStake[]>([]);
    const [totalCommitted, setTotalCommitted] = useState<number>(0);
    const [activeWar, setActiveWar] = useState<ClanWar | null>(null);
    const [fixtures, setFixtures] = useState<ClanWarFixture[]>([]);
    const [warBoard, setWarBoard] = useState<Array<ClanWarCall & { clan: any }>>([]);
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        if (!clanId) {
            setWarCall(null);
            setStakes([]);
            setTotalCommitted(0);
            setActiveWar(null);
            setFixtures([]);
            return;
        }

        const sid = sessionId || peekAppSession();
        if (!sid) return;

        setIsLoading(true);
        setError(null);

        try {
            const headers: Record<string, string> = {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sid}`,
                "x-session-id": sid,
            };

            const noticeRes = await fetch(`/api/clans/war/notice?clanId=${clanId}`, {
                headers,
                cache: "no-store",
            });

            if (noticeRes.status === 401) {
                clearAppSession();
                return;
            }

            if (noticeRes.ok) {
                const noticeData = await noticeRes.json();
                setWarCall(noticeData.warCall || null);
                setStakes(noticeData.stakes || []);
                setTotalCommitted(noticeData.totalCommitted || 0);
                setActiveWar(noticeData.activeWar || null);
                setFixtures(noticeData.fixtures || []);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn("[useClanWar:refresh]", msg);
            setError(msg);
        } finally {
            setIsLoading(false);
        }
    }, [clanId, sessionId, peekAppSession, clearAppSession]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    // Private Realtime broadcast subscription for live war scoreboard and fixtures
    useEffect(() => {
        if (!activeWar?.id) return;
        const topic = `clan-war-${activeWar.id}`;
        const channel = createPrivateChannel(topic);

        channel
            .on("broadcast", { event: "fixture_completed" }, () => {
                void refresh();
            })
            .on("broadcast", { event: "war_score_update" }, () => {
                void refresh();
            })
            .on("broadcast", { event: "war_settled" }, () => {
                void refresh();
            })
            .subscribe();

        return () => {
            void supabase.removeChannel(channel);
        };
    }, [activeWar?.id, refresh]);

    /**
     * Post a new War Notice (Commander / Officer).
     */
    const postNotice = useCallback(async (params: {
        bracket: 5 | 10 | 15 | 20;
        memberFee: number;
        stakersPct: number;
        treasuryPct: number;
        leaderPct: number;
        officersPct: number;
        treasurySubsidy?: number;
    }) => {
        if (!clanId || !address) return;
        const sessionId = await ensureAppSession();
        if (!sessionId) throw new Error("Session required");

        const res = await fetch("/api/clans/war/notice", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sessionId}`,
            },
            body: JSON.stringify({
                clanId,
                walletAddress: address,
                sessionId,
                ...params,
            }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to post war notice");

        await refresh();
        return data.warCall;
    }, [clanId, address, ensureAppSession, refresh]);

    /**
     * Cancel an open War Notice.
     */
    const cancelNotice = useCallback(async () => {
        if (!clanId || !address) return;
        const sessionId = await ensureAppSession();
        if (!sessionId) throw new Error("Session required");

        const res = await fetch("/api/clans/war/notice", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sessionId}`,
            },
            body: JSON.stringify({
                clanId,
                action: "cancel",
                walletAddress: address,
                sessionId,
            }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to cancel notice");

        await refresh();
    }, [clanId, address, ensureAppSession, refresh]);

    /**
     * Member fee buy-in / lock via on-chain ClanClaim.depositWarStake on Base Sepolia.
     */
    const buyIn = useCallback(async (stakeAmount: number) => {
        if (!clanId || !address) return;
        if (!warCall || warCall.status !== "notice_open") {
            throw new Error("War notice is not currently open for buy-in");
        }
        if (stakeAmount < warCall.member_fee) {
            throw new Error(`Required member fee is ${warCall.member_fee} CHIPS`);
        }

        const alreadyLocked = stakes.some(
            (s) => s.wallet_address.toLowerCase() === address.toLowerCase() && s.kind === "member_fee",
        );
        if (alreadyLocked) {
            throw new Error("You have already secured a war roster spot");
        }

        const sessionId = await ensureAppSession();
        if (!sessionId) throw new Error("Session required");

        const chipsToken = chipsAddress() || (IS_MAINNET ? undefined : DEFAULT_CHIPS_ADDRESS);
        const claimContract = clanClaimAddress() || (IS_MAINNET ? undefined : DEFAULT_CLAN_CLAIM_ADDRESS);
        if (!chipsToken || !claimContract) {
            throw new Error("Clan war contracts are not configured for this network");
        }
        const warIdBytes32 = keccak256(toBytes(warCall.id));
        const clanIdBytes32 = keccak256(toBytes(clanId));
        const stakeBaseUnits = parseUnits(String(stakeAmount), 18);

        let hidePrompt: (() => void) | undefined;
        let txHash: string | undefined;

        try {
            const currentAllowance = await readAllowanceDirect(address as Address, claimContract);
            const hasAllowance = currentAllowance >= stakeBaseUnits;

            hidePrompt = showTxPrompt({
                context: "clan-war-buyin",
                title: "LOCK WAR STAKE",
                statusText: hasAllowance
                    ? `Approve the ${stakeAmount.toLocaleString()} CHIPS war stake deposit in your wallet.`
                    : `Approve CHIPS allowance and deposit your ${stakeAmount.toLocaleString()} CHIPS war stake.`,
                explanationText:
                    "Stakes are locked non-custodially inside ClanClaim on Base and returned/rewarded via pull-claim.",
            });

            const depositData = encodeFunctionData({
                abi: CLAN_CLAIM_DEPOSIT_ABI,
                functionName: "depositWarStake",
                args: [warIdBytes32, clanIdBytes32, stakeBaseUnits],
            });

            if (player.mode === "ingame" && cdpUserOp.isInGame) {
                const calls = hasAllowance
                    ? [{ to: claimContract, data: depositData }]
                    : [
                          {
                              to: chipsToken,
                              data: encodeFunctionData({
                                  abi: CHIPS_ERC20_ABI,
                                  functionName: "approve",
                                  args: [claimContract, stakeBaseUnits],
                              }),
                          },
                          { to: claimContract, data: depositData },
                      ];
                txHash = await cdpUserOp.sendCallsAndWait(calls);
            } else {
                await ensureActiveChain(chainId, switchChainAsync);

                if (!hasAllowance) {
                    updateAuthPromptStatus(
                        `Step 1/2: Approve ${stakeAmount.toLocaleString()} CHIPS allowance in your wallet...`,
                        "Awaiting Approval",
                    );
                    const approveHash = await writeContractAsync({
                        address: chipsToken,
                        abi: CHIPS_ERC20_ABI,
                        functionName: "approve",
                        args: [claimContract, stakeBaseUnits],
                        chainId: ACTIVE_CHAIN_ID,
                        dataSuffix: DATA_SUFFIX,
                    });
                    if (publicClient && approveHash) {
                        updateAuthPromptStatus(
                            "Allowance submitted! Confirming on-chain...",
                            "Confirming Approval",
                        );
                        const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
                        if (approveReceipt.status !== "success") {
                            throw new Error("CHIPS approval transaction reverted on-chain");
                        }
                    }
                }

                updateAuthPromptStatus(
                    `${hasAllowance ? "" : "Step 2/2: "}Confirm ${stakeAmount.toLocaleString()} CHIPS war stake in your wallet...`,
                    "Awaiting Stake",
                );
                const depositHash = await writeContractAsync({
                    address: claimContract,
                    abi: CLAN_CLAIM_DEPOSIT_ABI,
                    functionName: "depositWarStake",
                    args: [warIdBytes32, clanIdBytes32, stakeBaseUnits],
                    chainId: ACTIVE_CHAIN_ID,
                    dataSuffix: DATA_SUFFIX,
                });
                txHash = depositHash;

                if (publicClient && depositHash) {
                    updateAuthPromptStatus(
                        "War stake broadcast! Confirming on-chain...",
                        "Confirming On-Chain",
                    );
                    const depositReceipt = await publicClient.waitForTransactionReceipt({ hash: depositHash });
                    if (depositReceipt.status !== "success") {
                        throw new Error("War stake deposit transaction reverted on-chain");
                    }
                }
            }
        } finally {
            hidePrompt?.();
        }

        if (!txHash) {
            throw new Error("War stake transaction was cancelled or failed");
        }

        const res = await fetch("/api/clans/war/buyin", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sessionId}`,
            },
            body: JSON.stringify({
                clanId,
                stakeAmount,
                txHash,
                walletAddress: address,
                sessionId,
            }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Buy-in failed");

        await refresh();
        return data.stake;
    }, [
        clanId,
        address,
        warCall,
        stakes,
        ensureAppSession,
        player.mode,
        cdpUserOp,
        chainId,
        switchChainAsync,
        writeContractAsync,
        publicClient,
        refresh,
    ]);

    /**
     * Start search once roster is complete.
     */
    const startSearch = useCallback(async () => {
        if (!clanId || !address) return;
        const sessionId = await ensureAppSession();
        if (!sessionId) throw new Error("Session required");

        const res = await fetch("/api/clans/war/buyin", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sessionId}`,
            },
            body: JSON.stringify({
                clanId,
                action: "start_search",
                walletAddress: address,
                sessionId,
            }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Search start failed");

        await refresh();
    }, [clanId, address, ensureAppSession, refresh]);

    /**
     * Fetch Open War Board.
     */
    const fetchWarBoard = useCallback(async (bracket?: number) => {
        const sessionId = await ensureAppSession();
        if (!sessionId) return [];
        const url = bracket ? `/api/clans/war/board?bracket=${bracket}` : "/api/clans/war/board";
        const res = await fetch(url, {
            headers: { Authorization: `Bearer ${sessionId}` },
            cache: "no-store",
        });
        if (res.ok) {
            const data = await res.json();
            setWarBoard(data.board || []);
            return data.board;
        }
        return [];
    }, [ensureAppSession]);

    /**
     * Match two searching clans.
     */
    const matchOpponent = useCallback(async (callAId: string, callBId: string) => {
        if (!address) return;
        const sessionId = await ensureAppSession();
        if (!sessionId) throw new Error("Session required");

        const res = await fetch("/api/clans/war/board", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sessionId}`,
            },
            body: JSON.stringify({
                callAId,
                callBId,
                walletAddress: address,
                sessionId,
            }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Matching failed");

        setActiveWar(data.war);
        await refresh();
        return data.war;
    }, [address, ensureAppSession, refresh]);

    /**
     * Bilateral fixture time proposal / confirmation.
     */
    const scheduleFixture = useCallback(async (
        fixtureId: string,
        scheduledAt?: string,
        action: "propose" | "confirm" = "propose",
    ) => {
        if (!address) return;
        const sessionId = await ensureAppSession();
        if (!sessionId) throw new Error("Session required");

        const res = await fetch("/api/clans/war/fixture", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${sessionId}`,
            },
            body: JSON.stringify({
                fixtureId,
                scheduledAt,
                action,
                walletAddress: address,
                sessionId,
            }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Fixture schedule failed");

        await refresh();
        return data.fixture as ClanWarFixture;
    }, [address, ensureAppSession, refresh]);

    return {
        warCall,
        stakes,
        totalCommitted,
        activeWar,
        fixtures,
        warBoard,
        isLoading,
        error,
        refresh,
        postNotice,
        cancelNotice,
        buyIn,
        startSearch,
        fetchWarBoard,
        matchOpponent,
        scheduleFixture,
    };
}
