'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLobbyLaunch } from './useLobbyLaunch';
import { useMatchmaking, type MatchmakingStatus } from './useMatchmaking';
import { useCurrentUser } from './useCurrentUser';
import { useAppSession } from './useAppSession';
import { useTeamUpContext } from './TeamUpContext';
import { useToast } from '@/app/components/Toast';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { ENTRY_FEE_TIERS } from '@3077/engine/entryFeeDial';
import type { PendingRematchSearch } from '@/app/components/GameLobby';
import type { BotDifficulty } from '@3077/engine/types';

export type DesktopGameMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
export type DesktopMatchShape = '1v1' | '2v2' | '4P';

function snapFee(n: number): number {
    return ENTRY_FEE_TIERS.reduce(
        (best, p) => (Math.abs(p - n) < Math.abs(best - n) ? p : best),
        ENTRY_FEE_TIERS[0],
    );
}

export interface DesktopQueueValue {
    launch: ReturnType<typeof useLobbyLaunch>;
    mmStatus: MatchmakingStatus;
    searchTime: number;
    activeWager: number;
    nearbyPools: { wager: number; waiters: number }[];
    matchError: string | null;
    isBackfillingBots: boolean;
    isQueueActive: boolean;
    isPartyForming: boolean;
    /** Server-assigned seat deadline once the queue reports `matched`. */
    joinDeadlineAt: string | null;
    /** Seconds left to enter the assigned room (null until matched). */
    secondsToJoin: number | null;
    cancelActiveQueue: () => void;
    extendActiveQueue: (seconds?: number) => void;
    switchQueueWager: (nextWager: number) => Promise<void>;
    triggerBotBackfill: () => Promise<void>;
}

const MatchQueueContext = createContext<DesktopQueueValue | null>(null);

interface MatchQueueProviderProps {
    enabled: boolean;
    gameMode: DesktopGameMode;
    setGameMode: (mode: DesktopGameMode) => void;
    matchType: DesktopMatchShape;
    setMatchType: (type: DesktopMatchShape) => void;
    wager: number;
    setWager: (wager: number) => void;
    onStartGame: (isBotMatch?: boolean, difficulty?: BotDifficulty) => void;
    pendingRematchSearch?: PendingRematchSearch | null;
    onConsumeRematchSearch?: () => void;
    /** Called ~10s before the assigned seat deadline so the shell can surface Play. */
    onJoinDeadlineNear?: () => void;
    children: React.ReactNode;
}

interface BackgroundQueueRunnerProps {
    address: string;
    gameMode: DesktopGameMode;
    matchType: DesktopMatchShape;
    wager: number;
    isHybrid: boolean;
    roomCode?: string;
    slotsNeeded?: number;
    partyWallets?: string[];
    onStartGame: (isBotMatch?: boolean, difficulty?: BotDifficulty) => void;
    onCancelLaunch: () => void;
    onSyncState: (snapshot: {
        status: MatchmakingStatus;
        searchTime: number;
        activeWager: number;
        nearbyPools: { wager: number; waiters: number }[];
        error: string | null;
        isBackfillingBots: boolean;
        joinDeadlineAt: string | null;
        cancel: () => void;
        extend: (seconds?: number) => void;
        switchWager: (nextWager: number) => Promise<void>;
        backfillBots: () => Promise<void>;
    }) => void;
}

/**
 * Stays mounted inside DesktopAppShell for the entire duration of an active
 * Quick Match or Hybrid Party search — even while the player navigates across
 * Market, Clan, Rankings, Missions, or Live Arena.
 *
 * Lifecycle contract (B3):
 * - The provider outlives workspace switches, so a search survives navigation.
 * - A full page reload still cancels the ticket (`beforeunload` in
 *   `useMatchmaking`); recovery after reload goes through `/api/matches/active`
 *   + `RejoinMatchModal`, not this provider.
 * - Exactly one instance may mount: `DesktopPlayCenter` consumes the context,
 *   and `GameLobby` (which mounts its own `useLobbyLaunch`) only renders in the
 *   mobile branch, so two tickets can never diverge.
 */
function BackgroundQueueRunner({
    address,
    gameMode,
    matchType,
    wager,
    isHybrid,
    roomCode,
    slotsNeeded = 1,
    partyWallets,
    onStartGame,
    onCancelLaunch,
    onSyncState,
}: BackgroundQueueRunnerProps) {
    const normalizedAddress = address.toLowerCase();
    const { ensureAppSession } = useAppSession();
    const { connectRoom, gameState } = useTeamUpContext();
    const toast = useToast();

    const [activeWager, setActiveWager] = useState(() => snapFee(wager));
    const [isBackfillingBots, setIsBackfillingBots] = useState(false);
    const [backfillMatchId, setBackfillMatchId] = useState<string | null>(null);
    const matchedSoundFiredRef = useRef(false);

    useEffect(() => {
        setActiveWager(snapFee(wager));
    }, [wager]);

    const {
        status,
        searchTime,
        nearbyPools,
        error: matchError,
        startSearch,
        startHybridSearch,
        cancelSearch,
        extendSearch,
        joinDeadlineAt,
    } = useMatchmaking({
        playerId: normalizedAddress,
        gameMode,
        matchType,
        wager: activeWager,
        onMatchFound: (foundMatchId: string) => {
            connectRoom(foundMatchId);
        },
    });

    // Queueing BGM stem + Match Found stinger
    useEffect(() => {
        if (status === 'searching' || status === 'expanding') {
            const engine = getSoundEngine();
            engine.pushQueueing();
            return () => engine.popQueueing();
        }
    }, [status]);

    useEffect(() => {
        if (status === 'matched' && !matchedSoundFiredRef.current) {
            matchedSoundFiredRef.current = true;
            getSoundEngine().play('match_found');
        } else if (status !== 'matched') {
            matchedSoundFiredRef.current = false;
        }
    }, [status]);

    // Auto-transition to board when server room reports started
    useEffect(() => {
        if (
            (status === 'matched' || (backfillMatchId && gameState?.matchId === backfillMatchId)) &&
            gameState?.isStarted
        ) {
            onStartGame(false);
        }
    }, [status, backfillMatchId, gameState?.matchId, gameState?.isStarted, onStartGame]);

    // Kick off search on mount / criteria change
    useEffect(() => {
        if (!normalizedAddress) return;
        if (isHybrid && roomCode) {
            void startHybridSearch(roomCode, slotsNeeded, matchType, undefined, undefined, false, partyWallets);
        } else {
            void startSearch();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [normalizedAddress, isHybrid, roomCode, slotsNeeded, matchType, gameMode, activeWager]);

    const handleCancel = useCallback(() => {
        void cancelSearch();
        onCancelLaunch();
    }, [cancelSearch, onCancelLaunch]);

    const handleSwitchWager = useCallback(
        async (nextWager: number) => {
            const snapped = snapFee(nextWager);
            setActiveWager(snapped);
        },
        [],
    );

    const handleBotBackfill = useCallback(async () => {
        if (activeWager > 0 || isBackfillingBots || !normalizedAddress) return;
        setIsBackfillingBots(true);
        try {
            const sessionId = await ensureAppSession();
            if (!sessionId) {
                toast('Wallet session required to launch free server AI match.', 'error');
                return;
            }
            const res = await fetch('/api/matchmaking/backfill-bots', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-session-id': sessionId,
                    Authorization: `Bearer ${sessionId}`,
                },
                body: JSON.stringify({
                    playerId: normalizedAddress,
                    sessionId,
                    gameMode,
                    matchType,
                    wager: 0,
                    roomCode,
                    partyWallets,
                    botDifficulty: 'pro',
                }),
            });
            const data = (await res.json().catch(() => ({}))) as { matchId?: string; error?: string };
            if (!res.ok || !data.matchId) {
                toast(data.error || 'Could not launch server AI table.', 'error');
                return;
            }
            void cancelSearch();
            setBackfillMatchId(data.matchId);
            connectRoom(data.matchId);
        } catch {
            toast('Could not connect to server AI table.', 'error');
        } finally {
            setIsBackfillingBots(false);
        }
    }, [activeWager, isBackfillingBots, normalizedAddress, ensureAppSession, gameMode, matchType, roomCode, partyWallets, cancelSearch, connectRoom, toast]);

    useEffect(() => {
        onSyncState({
            status,
            searchTime,
            activeWager,
            nearbyPools,
            error: matchError,
            isBackfillingBots,
            joinDeadlineAt,
            cancel: handleCancel,
            extend: extendSearch,
            switchWager: handleSwitchWager,
            backfillBots: handleBotBackfill,
        });
    }, [
        status,
        searchTime,
        activeWager,
        nearbyPools,
        matchError,
        isBackfillingBots,
        joinDeadlineAt,
        handleCancel,
        extendSearch,
        handleSwitchWager,
        handleBotBackfill,
        onSyncState,
    ]);

    return null;
}

export function MatchQueueProvider({
    enabled,
    gameMode,
    setGameMode,
    matchType,
    setMatchType,
    wager,
    setWager,
    onStartGame,
    pendingRematchSearch,
    onConsumeRematchSearch,
    onJoinDeadlineNear,
    children,
}: MatchQueueProviderProps) {
    const { address } = useCurrentUser();
    const playSelect = useCallback(() => {
        getSoundEngine().play('ui_select');
    }, []);

    const launch = useLobbyLaunch({
        address,
        gameMode,
        setGameMode,
        matchType,
        setMatchType,
        wager,
        setWager,
        playSelect,
        onStartGame,
        pendingRematchSearch: enabled ? pendingRematchSearch : null,
        onConsumeRematchSearch: enabled ? onConsumeRematchSearch : undefined,
    });

    const [runnerState, setRunnerState] = useState<{
        status: MatchmakingStatus;
        searchTime: number;
        activeWager: number;
        nearbyPools: { wager: number; waiters: number }[];
        error: string | null;
        isBackfillingBots: boolean;
        joinDeadlineAt: string | null;
    }>({
        status: 'idle',
        searchTime: 0,
        activeWager: snapFee(wager),
        nearbyPools: [],
        error: null,
        isBackfillingBots: false,
        joinDeadlineAt: null,
    });

    const actionsRef = useRef<{
        cancel: () => void;
        extend: (seconds?: number) => void;
        switchWager: (nextWager: number) => Promise<void>;
        backfillBots: () => Promise<void>;
    }>({
        cancel: () => launch.handleCancelQuickMatch(),
        extend: () => undefined,
        switchWager: async () => undefined,
        backfillBots: async () => undefined,
    });

    const shouldRunBackgroundQueue = Boolean(
        enabled &&
            address &&
            !address.startsWith('guest_') &&
            (launch.isQuickMatchActive || launch.embeddedHunt),
    );

    useEffect(() => {
        if (!shouldRunBackgroundQueue) {
            setRunnerState({
                status: 'idle',
                searchTime: 0,
                activeWager: snapFee(wager),
                nearbyPools: [],
                error: null,
                isBackfillingBots: false,
                joinDeadlineAt: null,
            });
            actionsRef.current = {
                cancel: () => launch.handleCancelQuickMatch(),
                extend: () => undefined,
                switchWager: async () => undefined,
                backfillBots: async () => undefined,
            };
        }
    }, [shouldRunBackgroundQueue, wager, launch]);

    const handleSyncRunner = useCallback(
        (snap: {
            status: MatchmakingStatus;
            searchTime: number;
            activeWager: number;
            nearbyPools: { wager: number; waiters: number }[];
            error: string | null;
            isBackfillingBots: boolean;
            joinDeadlineAt: string | null;
            cancel: () => void;
            extend: (seconds?: number) => void;
            switchWager: (nextWager: number) => Promise<void>;
            backfillBots: () => Promise<void>;
        }) => {
            actionsRef.current = {
                cancel: snap.cancel,
                extend: snap.extend,
                switchWager: snap.switchWager,
                backfillBots: snap.backfillBots,
            };
            setRunnerState((prev) =>
                prev.status === snap.status &&
                prev.searchTime === snap.searchTime &&
                prev.activeWager === snap.activeWager &&
                prev.error === snap.error &&
                prev.isBackfillingBots === snap.isBackfillingBots &&
                prev.joinDeadlineAt === snap.joinDeadlineAt &&
                prev.nearbyPools === snap.nearbyPools
                    ? prev
                    : {
                          status: snap.status,
                          searchTime: snap.searchTime,
                          activeWager: snap.activeWager,
                          nearbyPools: snap.nearbyPools,
                          error: snap.error,
                          isBackfillingBots: snap.isBackfillingBots,
                          joinDeadlineAt: snap.joinDeadlineAt,
                      },
            );
        },
        [],
    );

    const cancelActiveQueue = useCallback(() => {
        actionsRef.current.cancel();
        launch.handleCancelQuickMatch();
    }, [launch]);

    const extendActiveQueue = useCallback((seconds?: number) => {
        actionsRef.current.extend(seconds);
    }, []);

    const switchQueueWager = useCallback(
        async (nextWager: number) => {
            setWager(nextWager);
            await actionsRef.current.switchWager(nextWager);
        },
        [setWager],
    );

    const triggerBotBackfill = useCallback(async () => {
        await actionsRef.current.backfillBots();
    }, []);

    const isPartyForming = Boolean(
        launch.lobbyState &&
            (launch.lobbyState.status === 'forming' || launch.lobbyState.lifecycleStatus === 'forming'),
    );

    // B3: once the server assigns a seat, `join_deadline_at` keeps ticking even
    // while the player browses another workspace. Escalate instead of letting
    // the seat (and its reserved vault stake) expire silently: warn at 15s and
    // pull the shell back to Play at 10s. The pill renders the countdown.
    const [clockTick, setClockTick] = useState(0);
    const joinDeadlineMs = useMemo(() => {
        if (!runnerState.joinDeadlineAt) return null;
        const ms = Date.parse(runnerState.joinDeadlineAt);
        return Number.isFinite(ms) ? ms : null;
    }, [runnerState.joinDeadlineAt]);

    useEffect(() => {
        if (runnerState.status !== 'matched' || joinDeadlineMs === null) return;
        setClockTick(Date.now());
        const id = window.setInterval(() => setClockTick(Date.now()), 1000);
        return () => window.clearInterval(id);
    }, [runnerState.status, joinDeadlineMs]);

    const secondsToJoin = useMemo(() => {
        if (joinDeadlineMs === null) return null;
        const now = clockTick || Date.now();
        return Math.max(0, Math.ceil((joinDeadlineMs - now) / 1000));
    }, [joinDeadlineMs, clockTick]);

    const deadlineAlertedRef = useRef(false);
    const toast = useToast();
    useEffect(() => {
        if (secondsToJoin === null) {
            deadlineAlertedRef.current = false;
            return;
        }
        if (secondsToJoin <= 15 && !deadlineAlertedRef.current) {
            deadlineAlertedRef.current = true;
            toast('Match locked in — return to Play before your seat expires.', 'info');
        }
        if (secondsToJoin <= 10) {
            onJoinDeadlineNear?.();
        }
    }, [secondsToJoin, onJoinDeadlineNear, toast]);

    const value = useMemo<DesktopQueueValue>(
        () => ({
            launch,
            mmStatus: runnerState.status,
            searchTime: runnerState.searchTime,
            activeWager: runnerState.activeWager,
            nearbyPools: runnerState.nearbyPools,
            matchError: runnerState.error,
            isBackfillingBots: runnerState.isBackfillingBots,
            isQueueActive: shouldRunBackgroundQueue,
            isPartyForming,
            joinDeadlineAt: runnerState.joinDeadlineAt,
            secondsToJoin,
            cancelActiveQueue,
            extendActiveQueue,
            switchQueueWager,
            triggerBotBackfill,
        }),
        [
            launch,
            runnerState,
            shouldRunBackgroundQueue,
            isPartyForming,
            secondsToJoin,
            cancelActiveQueue,
            extendActiveQueue,
            switchQueueWager,
            triggerBotBackfill,
        ],
    );

    return (
        <MatchQueueContext.Provider value={value}>
            {shouldRunBackgroundQueue && address && (
                <BackgroundQueueRunner
                    address={address}
                    gameMode={gameMode}
                    matchType={launch.hybridParams?.matchType ?? matchType}
                    wager={wager}
                    isHybrid={Boolean(launch.hybridParams)}
                    roomCode={launch.hybridParams?.roomCode}
                    slotsNeeded={launch.hybridParams?.slotsNeeded}
                    partyWallets={launch.hybridParams?.partyWallets}
                    onStartGame={onStartGame}
                    onCancelLaunch={launch.handleCancelQuickMatch}
                    onSyncState={handleSyncRunner}
                />
            )}
            {children}
        </MatchQueueContext.Provider>
    );
}

export function useMatchQueue(): DesktopQueueValue | null {
    return useContext(MatchQueueContext);
}
