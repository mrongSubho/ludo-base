'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLobbyLaunch } from './useLobbyLaunch';
import { useMatchmaking, type MatchmakingStatus } from './useMatchmaking';
import { useCurrentUser } from './useCurrentUser';
import { useAppSession } from './useAppSession';
import { useTeamUpContext } from './TeamUpContext';
import { useToast } from '@/app/components/Toast';
import { supabase } from '@3077/client/supabase';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { ENTRY_FEE_TIERS } from '@3077/engine/entryFeeDial';
import type { PendingRematchSearch } from '@/app/components/GameLobby';
import type { BotDifficulty, PlayerColor } from '@3077/engine/types';

export type DesktopGameMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
export type DesktopMatchShape = '1v1' | '2v2' | '4P';

/** Default-ready pre-match Table Lock-In beat (fits cleanly inside server 8s Turn-1 boot grace). */
export const TABLE_LOCK_IN_SECS = 5;

export interface MatchedSeatProfile {
    address: string;
    color: PlayerColor;
    username: string;
    avatarUrl?: string;
    lxp: number;
    rxp: number;
    totalWins: number;
    totalGames: number;
    isAi?: boolean;
    isSelf?: boolean;
    connected: boolean;
}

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
    /** Server-assigned match UUID once matched or bot-backfilled. */
    matchedMatchId: string | null;
    /** Assigned board color for the current player once matched. */
    mySeatColor: PlayerColor | null;
    /** Hydrated pilot profiles seated live on the Play showpiece board once matched. */
    matchedPlayers: MatchedSeatProfile[];
    /** Seconds left in the 5-second default-ready Table Lock-In beat (null when inactive). */
    lockInSecondsLeft: number | null;
    /** True while the matched table is in its 5-second interactive pre-match beat. */
    isLockInActive: boolean;
    /** Server-assigned seat deadline once the queue reports `matched`. */
    joinDeadlineAt: string | null;
    /** Seconds left to enter the assigned room (null until matched). */
    secondsToJoin: number | null;
    cancelActiveQueue: () => void;
    extendActiveQueue: (seconds?: number) => void;
    switchQueueWager: (nextWager: number) => Promise<void>;
    triggerBotBackfill: () => Promise<void>;
    /** Skip the remaining Table Lock-In countdown and enter the live match immediately. */
    enterMatchedTableNow: () => void;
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
    /** Called ~10s before the assigned seat deadline (or on match lock) so the shell can surface Play. */
    onJoinDeadlineNear?: () => void;
    children: React.ReactNode;
}

interface RunnerSnapshot {
    status: MatchmakingStatus;
    searchTime: number;
    activeWager: number;
    nearbyPools: { wager: number; waiters: number }[];
    error: string | null;
    isBackfillingBots: boolean;
    joinDeadlineAt: string | null;
    matchedMatchId: string | null;
    mySeatColor: PlayerColor | null;
    matchedPlayers: MatchedSeatProfile[];
    lockInSecondsLeft: number | null;
    isLockInActive: boolean;
    cancel: () => void;
    extend: (seconds?: number) => void;
    switchWager: (nextWager: number) => Promise<void>;
    backfillBots: () => Promise<void>;
    enterNow: () => void;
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
    onSurfacePlay?: () => void;
    onSyncState: (snapshot: RunnerSnapshot) => void;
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
    onSurfacePlay,
    onSyncState,
}: BackgroundQueueRunnerProps) {
    const normalizedAddress = address.toLowerCase();
    const { profile } = useCurrentUser();
    const { ensureAppSession } = useAppSession();
    const { connectRoom, gameState, serverSeq, participants, activePlayers } = useTeamUpContext();
    const toast = useToast();

    const [activeWager, setActiveWager] = useState(() => snapFee(wager));
    const [isBackfillingBots, setIsBackfillingBots] = useState(false);
    const [backfillMatchId, setBackfillMatchId] = useState<string | null>(null);
    const [hydratedProfiles, setHydratedProfiles] = useState<
        Record<
            string,
            {
                username?: string;
                avatar_url?: string;
                lxp: number;
                rxp: number;
                total_wins: number;
                total_games: number;
            }
        >
    >({});
    const [lockInDeadlineMs, setLockInDeadlineMs] = useState<number | null>(null);
    const [lockInSecondsLeft, setLockInSecondsLeft] = useState<number | null>(null);

    const matchedSoundFiredRef = useRef(false);
    const lockInArmedForMatchRef = useRef<string | null>(null);
    const launchedMatchIdRef = useRef<string | null>(null);
    const fetchedMatchProfilesRef = useRef<string | null>(null);

    useEffect(() => {
        setActiveWager(snapFee(wager));
    }, [wager]);

    const {
        status,
        searchTime,
        matchId: hookMatchId,
        seatColor,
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
            onSurfacePlay?.();
        },
    });

    const resolvedMatchedId =
        status === 'matched'
            ? hookMatchId || gameState?.matchId || null
            : backfillMatchId && gameState?.matchId === backfillMatchId
              ? backfillMatchId
              : backfillMatchId;

    const isMatchedOrBackfilled = Boolean(
        status === 'matched' || (backfillMatchId && gameState?.matchId === backfillMatchId),
    );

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

    // Fetch real pilot profiles for all matched participants once matched
    useEffect(() => {
        if (!isMatchedOrBackfilled || !resolvedMatchedId) {
            fetchedMatchProfilesRef.current = null;
            setHydratedProfiles({});
            return;
        }
        const boardPlayers = gameState?.initialBoardConfig?.players ?? [];
        const walletSet = new Set<string>();
        for (const bp of boardPlayers) {
            const w = bp.walletAddress?.toLowerCase();
            if (w && !bp.isAi && !w.startsWith('bot:')) walletSet.add(w);
        }
        for (const key of Object.keys(participants || {})) {
            const w = key.toLowerCase();
            if (w && !w.startsWith('bot:')) walletSet.add(w);
        }
        const fetchKey = `${resolvedMatchedId}:${Array.from(walletSet).sort().join(',')}`;
        if (fetchedMatchProfilesRef.current === fetchKey) return;
        fetchedMatchProfilesRef.current = fetchKey;

        let cancelled = false;
        const hydrate = async () => {
            try {
                let wallets = Array.from(walletSet);
                if (wallets.length === 0) {
                    const { data: matchRow } = await supabase
                        .from('matches')
                        .select('participants')
                        .eq('id', resolvedMatchedId)
                        .maybeSingle();
                    if (Array.isArray(matchRow?.participants)) {
                        wallets = matchRow.participants
                            .map((w: unknown) => String(w || '').toLowerCase())
                            .filter((w: string) => Boolean(w) && !w.startsWith('bot:'));
                    }
                }
                if (cancelled || wallets.length === 0) return;

                const { data: rows } = await supabase
                    .from('players')
                    .select('wallet_address, username, avatar_url, lxp, rxp, total_wins, total_games')
                    .in('wallet_address', wallets);

                if (cancelled || !Array.isArray(rows)) return;
                const nextMap: Record<
                    string,
                    {
                        username?: string;
                        avatar_url?: string;
                        lxp: number;
                        rxp: number;
                        total_wins: number;
                        total_games: number;
                    }
                > = {};
                for (const row of rows) {
                    const w = String(row.wallet_address || '').toLowerCase();
                    if (!w) continue;
                    nextMap[w] = {
                        username: row.username || undefined,
                        avatar_url: row.avatar_url || undefined,
                        lxp: Number(row.lxp ?? 0),
                        rxp: Number(row.rxp ?? 0),
                        total_wins: Number(row.total_wins ?? 0),
                        total_games: Number(row.total_games ?? 0),
                    };
                }
                setHydratedProfiles(nextMap);
            } catch {
                // Non-fatal: seats still render with fallback callsigns
            }
        };
        void hydrate();
        return () => {
            cancelled = true;
        };
    }, [isMatchedOrBackfilled, resolvedMatchedId, gameState?.initialBoardConfig?.players, participants]);

    const matchedPlayers = useMemo<MatchedSeatProfile[]>(() => {
        if (!isMatchedOrBackfilled) return [];
        const boardPlayers = gameState?.initialBoardConfig?.players ?? [];
        const activeSet = new Set((activePlayers || []).map((a) => a.toLowerCase()));

        if (boardPlayers.length > 0) {
            return boardPlayers.map((bp) => {
                const wallet = (bp.walletAddress || '').toLowerCase();
                const isSelf = Boolean(wallet && wallet === normalizedAddress);
                const isAi = Boolean(bp.isAi) || wallet.startsWith('bot:');
                const hydrated = wallet ? hydratedProfiles[wallet] : undefined;
                const part = wallet ? participants?.[wallet] : undefined;
                const fallbackName = isSelf
                    ? profile?.username || `Pilot ${normalizedAddress.slice(-4).toUpperCase()}`
                    : isAi
                      ? bp.name || 'Arena AI'
                      : bp.name && !bp.name.startsWith('Player 0x')
                        ? bp.name
                        : wallet
                          ? `Pilot ${wallet.slice(-4).toUpperCase()}`
                          : 'Rival';

                return {
                    address: wallet || bp.color,
                    color: bp.color,
                    username:
                        hydrated?.username ||
                        (isSelf ? profile?.username : undefined) ||
                        part?.username ||
                        fallbackName,
                    avatarUrl:
                        hydrated?.avatar_url ||
                        (isSelf ? profile?.avatar_url : undefined) ||
                        part?.avatar_url ||
                        bp.avatar ||
                        undefined,
                    lxp: hydrated?.lxp ?? (isSelf ? Number(profile?.lxp ?? 0) : Number(bp.lxp ?? part?.lxp ?? 0)),
                    rxp: hydrated?.rxp ?? (isSelf ? Number(profile?.rxp ?? 0) : Number(bp.rxp ?? part?.rxp ?? 0)),
                    totalWins: hydrated?.total_wins ?? (isSelf ? Number(profile?.total_wins ?? 0) : 0),
                    totalGames: hydrated?.total_games ?? (isSelf ? Number(profile?.total_games ?? 0) : 0),
                    isAi,
                    isSelf,
                    connected: isSelf || isAi || (wallet ? activeSet.has(wallet) : true),
                };
            });
        }

        // Before initialBoardConfig arrives, seat the player and any hydrated participants
        const fallbackSeats: MatchedSeatProfile[] = [];
        const myColor: PlayerColor =
            seatColor === 'green' || seatColor === 'yellow' || seatColor === 'blue' || seatColor === 'red'
                ? seatColor
                : 'green';
        fallbackSeats.push({
            address: normalizedAddress,
            color: myColor,
            username: profile?.username || `Pilot ${normalizedAddress.slice(-4).toUpperCase()}`,
            avatarUrl: profile?.avatar_url || undefined,
            lxp: Number(profile?.lxp ?? 0),
            rxp: Number(profile?.rxp ?? 0),
            totalWins: Number(profile?.total_wins ?? 0),
            totalGames: Number(profile?.total_games ?? 0),
            isSelf: true,
            connected: true,
        });
        const rivalColors: PlayerColor[] = (['yellow', 'blue', 'red', 'green'] as PlayerColor[]).filter(
            (c) => c !== myColor,
        );
        let rivalIdx = 0;
        for (const [wallet, info] of Object.entries(hydratedProfiles)) {
            if (wallet === normalizedAddress) continue;
            const color = participants?.[wallet]?.color || rivalColors[rivalIdx % rivalColors.length];
            rivalIdx += 1;
            fallbackSeats.push({
                address: wallet,
                color,
                username: info.username || `Pilot ${wallet.slice(-4).toUpperCase()}`,
                avatarUrl: info.avatar_url,
                lxp: info.lxp,
                rxp: info.rxp,
                totalWins: info.total_wins,
                totalGames: info.total_games,
                isSelf: false,
                connected: activeSet.has(wallet),
            });
        }
        return fallbackSeats;
    }, [
        isMatchedOrBackfilled,
        gameState?.initialBoardConfig?.players,
        activePlayers,
        normalizedAddress,
        hydratedProfiles,
        participants,
        profile,
        seatColor,
    ]);

    const mySeatColor = useMemo<PlayerColor | null>(() => {
        const selfSeat = matchedPlayers.find((p) => p.isSelf);
        if (selfSeat) return selfSeat.color;
        if (seatColor === 'green' || seatColor === 'yellow' || seatColor === 'blue' || seatColor === 'red') {
            return seatColor;
        }
        return null;
    }, [matchedPlayers, seatColor]);

    const commitEnterMatch = useCallback(() => {
        const targetId = resolvedMatchedId || gameState?.matchId || 'matched';
        if (launchedMatchIdRef.current === targetId) return;
        launchedMatchIdRef.current = targetId;
        setLockInDeadlineMs(null);
        setLockInSecondsLeft(null);
        onStartGame(false);
    }, [resolvedMatchedId, gameState?.matchId, onStartGame]);

    // 5-second default-ready Table Lock-In beat when server room reports started
    useEffect(() => {
        if (!isMatchedOrBackfilled || !gameState?.isStarted) {
            lockInArmedForMatchRef.current = null;
            setLockInDeadlineMs(null);
            setLockInSecondsLeft(null);
            return;
        }
        const targetId = resolvedMatchedId || gameState.matchId || 'matched';
        if (launchedMatchIdRef.current === targetId) return;

        // If gameplay already advanced past turn 0 (e.g., opponent already rolled), enter immediately
        if (serverSeq > 0) {
            commitEnterMatch();
            return;
        }

        // Hybrid Squad autofill enters directly without extra delay; Online Quick Match gets the 5s Lock-In beat
        if (isHybrid) {
            commitEnterMatch();
            return;
        }

        if (lockInArmedForMatchRef.current !== targetId) {
            lockInArmedForMatchRef.current = targetId;
            const deadline = Date.now() + TABLE_LOCK_IN_SECS * 1000;
            setLockInDeadlineMs(deadline);
            setLockInSecondsLeft(TABLE_LOCK_IN_SECS);
            onSurfacePlay?.();
        }
    }, [
        isMatchedOrBackfilled,
        gameState?.isStarted,
        gameState?.matchId,
        resolvedMatchedId,
        serverSeq,
        isHybrid,
        commitEnterMatch,
        onSurfacePlay,
    ]);

    // Wall-clock tick for the 5-second Table Lock-In timer (throttle-safe)
    useEffect(() => {
        if (lockInDeadlineMs === null) return;
        const tick = () => {
            const remMs = lockInDeadlineMs - Date.now();
            if (remMs <= 0) {
                commitEnterMatch();
                return;
            }
            setLockInSecondsLeft(Math.max(1, Math.ceil(remMs / 1000)));
        };
        tick();
        const id = window.setInterval(tick, 200);
        return () => window.clearInterval(id);
    }, [lockInDeadlineMs, commitEnterMatch]);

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
            const data = (await res.json().catch(() => ({}))) as {
                matchId?: string;
                match_id?: string;
                error?: string;
            };
            const createdMatchId = data.matchId || data.match_id;
            if (!res.ok || !createdMatchId) {
                toast(data.error || 'Could not launch server AI table.', 'error');
                return;
            }
            void cancelSearch();
            setBackfillMatchId(createdMatchId);
            connectRoom(createdMatchId);
        } catch {
            toast('Could not connect to server AI table.', 'error');
        } finally {
            setIsBackfillingBots(false);
        }
    }, [
        activeWager,
        isBackfillingBots,
        normalizedAddress,
        ensureAppSession,
        gameMode,
        matchType,
        roomCode,
        partyWallets,
        cancelSearch,
        connectRoom,
        toast,
    ]);

    const isLockInActive = lockInDeadlineMs !== null && lockInSecondsLeft !== null;

    useEffect(() => {
        onSyncState({
            status,
            searchTime,
            activeWager,
            nearbyPools,
            error: matchError,
            isBackfillingBots,
            joinDeadlineAt,
            matchedMatchId: resolvedMatchedId,
            mySeatColor,
            matchedPlayers,
            lockInSecondsLeft,
            isLockInActive,
            cancel: handleCancel,
            extend: extendSearch,
            switchWager: handleSwitchWager,
            backfillBots: handleBotBackfill,
            enterNow: commitEnterMatch,
        });
    }, [
        status,
        searchTime,
        activeWager,
        nearbyPools,
        matchError,
        isBackfillingBots,
        joinDeadlineAt,
        resolvedMatchedId,
        mySeatColor,
        matchedPlayers,
        lockInSecondsLeft,
        isLockInActive,
        handleCancel,
        extendSearch,
        handleSwitchWager,
        handleBotBackfill,
        commitEnterMatch,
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
        matchedMatchId: string | null;
        mySeatColor: PlayerColor | null;
        matchedPlayers: MatchedSeatProfile[];
        lockInSecondsLeft: number | null;
        isLockInActive: boolean;
    }>({
        status: 'idle',
        searchTime: 0,
        activeWager: snapFee(wager),
        nearbyPools: [],
        error: null,
        isBackfillingBots: false,
        joinDeadlineAt: null,
        matchedMatchId: null,
        mySeatColor: null,
        matchedPlayers: [],
        lockInSecondsLeft: null,
        isLockInActive: false,
    });

    const actionsRef = useRef<{
        cancel: () => void;
        extend: (seconds?: number) => void;
        switchWager: (nextWager: number) => Promise<void>;
        backfillBots: () => Promise<void>;
        enterNow: () => void;
    }>({
        cancel: () => launch.handleCancelQuickMatch(),
        extend: () => undefined,
        switchWager: async () => undefined,
        backfillBots: async () => undefined,
        enterNow: () => onStartGame(false),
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
                matchedMatchId: null,
                mySeatColor: null,
                matchedPlayers: [],
                lockInSecondsLeft: null,
                isLockInActive: false,
            });
            actionsRef.current = {
                cancel: () => launch.handleCancelQuickMatch(),
                extend: () => undefined,
                switchWager: async () => undefined,
                backfillBots: async () => undefined,
                enterNow: () => onStartGame(false),
            };
        }
    }, [shouldRunBackgroundQueue, wager, launch, onStartGame]);

    const handleSyncRunner = useCallback((snap: RunnerSnapshot) => {
        actionsRef.current = {
            cancel: snap.cancel,
            extend: snap.extend,
            switchWager: snap.switchWager,
            backfillBots: snap.backfillBots,
            enterNow: snap.enterNow,
        };
        setRunnerState((prev) =>
            prev.status === snap.status &&
            prev.searchTime === snap.searchTime &&
            prev.activeWager === snap.activeWager &&
            prev.error === snap.error &&
            prev.isBackfillingBots === snap.isBackfillingBots &&
            prev.joinDeadlineAt === snap.joinDeadlineAt &&
            prev.nearbyPools === snap.nearbyPools &&
            prev.matchedMatchId === snap.matchedMatchId &&
            prev.mySeatColor === snap.mySeatColor &&
            prev.matchedPlayers === snap.matchedPlayers &&
            prev.lockInSecondsLeft === snap.lockInSecondsLeft &&
            prev.isLockInActive === snap.isLockInActive
                ? prev
                : {
                      status: snap.status,
                      searchTime: snap.searchTime,
                      activeWager: snap.activeWager,
                      nearbyPools: snap.nearbyPools,
                      error: snap.error,
                      isBackfillingBots: snap.isBackfillingBots,
                      joinDeadlineAt: snap.joinDeadlineAt,
                      matchedMatchId: snap.matchedMatchId,
                      mySeatColor: snap.mySeatColor,
                      matchedPlayers: snap.matchedPlayers,
                      lockInSecondsLeft: snap.lockInSecondsLeft,
                      isLockInActive: snap.isLockInActive,
                  },
        );
    }, []);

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

    const enterMatchedTableNow = useCallback(() => {
        actionsRef.current.enterNow();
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
            matchedMatchId: runnerState.matchedMatchId,
            mySeatColor: runnerState.mySeatColor,
            matchedPlayers: runnerState.matchedPlayers,
            lockInSecondsLeft: runnerState.lockInSecondsLeft,
            isLockInActive: runnerState.isLockInActive,
            joinDeadlineAt: runnerState.joinDeadlineAt,
            secondsToJoin,
            cancelActiveQueue,
            extendActiveQueue,
            switchQueueWager,
            triggerBotBackfill,
            enterMatchedTableNow,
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
            enterMatchedTableNow,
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
                    onSurfacePlay={onJoinDeadlineNear}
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
