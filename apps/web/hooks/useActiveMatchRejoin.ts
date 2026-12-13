'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveMatchSummary } from '@/app/api/matches/active/route';
import type { Player } from '@/hooks/useGameEngine';
import type { BotDifficulty, ColorCorner, GameState } from '@3077/engine/types';
import {
    clearActiveOnlineMatch,
    clearOfflineMatchSnapshot,
    isKickedMatchDismissed,
    markKickedMatchDismissed,
    offlineSnapshotToActiveSummary,
    readActiveOnlineMatch,
    readOfflineMatchSnapshot,
} from '@3077/client/activeMatchStorage';
import { RoomClient } from '@3077/client/netcode/roomClient';

interface UseActiveMatchRejoinParams {
    isConnected: boolean;
    onboarded: boolean;
    isGuest: boolean;
    appState: 'dashboard' | 'game' | 'spectating';
    address: string | undefined;
    peekAppSession: () => string | null;
    connectRoom: (matchId: string, seedPayload?: unknown) => void;
    toast: (message: string, tone?: 'info' | 'success' | 'error') => void;
    setSelectedMode: (mode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf') => void;
    setPlayerCount: (shape: '1v1' | '2v2' | '4P') => void;
    setIsBotMatch: (v: boolean) => void;
    setBotDifficulty: (d: BotDifficulty) => void;
    setBoardSeed: (seed: { players: Player[]; colorCorner: ColorCorner; isBotMatch: boolean } | null) => void;
    setBoardInstanceKey: React.Dispatch<React.SetStateAction<number>>;
    setAppState: (state: 'dashboard' | 'game' | 'spectating') => void;
}

export function useActiveMatchRejoin({
    isConnected,
    onboarded,
    isGuest,
    appState,
    address,
    peekAppSession,
    connectRoom,
    toast,
    setSelectedMode,
    setPlayerCount,
    setIsBotMatch,
    setBotDifficulty,
    setBoardSeed,
    setBoardInstanceKey,
    setAppState,
}: UseActiveMatchRejoinParams) {
    const [pendingRejoinMatch, setPendingRejoinMatch] = useState<ActiveMatchSummary | null>(null);
    const [resumedOfflineState, setResumedOfflineState] = useState<GameState | null>(null);
    const checkedActiveMatchForRef = useRef<string | null>(null);

    // Boot-time active match check: surface Rejoin / Kicked popup for BOTH offline and online matches.
    useEffect(() => {
        if (!isConnected || !onboarded || appState !== 'dashboard') return;
        const lowAddr = address?.toLowerCase() || '';
        const sid = isGuest ? null : peekAppSession();
        const checkKey = `${lowAddr}:${sid ?? 'offline'}:${isGuest ? '1' : '0'}`;
        if (checkedActiveMatchForRef.current === checkKey) return;
        checkedActiveMatchForRef.current = checkKey;

        let cancelled = false;

        // 1. Offline match snapshot (instant, works for both wallet and guest users)
        const offlineSnap = readOfflineMatchSnapshot();
        if (offlineSnap) {
            const offlineSummary = offlineSnapshotToActiveSummary(offlineSnap);
            if (offlineSummary.seatStatus === 'kicked' && isKickedMatchDismissed(offlineSummary.matchId)) {
                clearOfflineMatchSnapshot();
            } else {
                setPendingRejoinMatch(offlineSummary);
            }
        }

        // 2. Online active match check (when authenticated with an app session)
        if (!isGuest && lowAddr && sid) {
            const hintMatchId = readActiveOnlineMatch();
            const qs = new URLSearchParams({ walletAddress: lowAddr });
            if (hintMatchId) qs.set('matchId', hintMatchId);

            void fetch(`/api/matches/active?${qs.toString()}`, {
                headers: {
                    Authorization: `Bearer ${sid}`,
                    'x-session-id': sid,
                },
            })
                .then((res) => (res.ok ? res.json() : null))
                .then((data: { activeMatch?: ActiveMatchSummary | null } | null) => {
                    if (cancelled) return;
                    const found = data?.activeMatch ?? null;
                    if (!found) {
                        if (hintMatchId) clearActiveOnlineMatch(hintMatchId);
                        return;
                    }
                    if (found.seatStatus === 'kicked' && isKickedMatchDismissed(found.matchId)) {
                        clearActiveOnlineMatch(found.matchId);
                        return;
                    }
                    setPendingRejoinMatch(found);
                })
                .catch(() => {
                    // Non-fatal: dashboard stays usable if the check fails.
                });
        }

        return () => {
            cancelled = true;
        };
    }, [isConnected, onboarded, isGuest, appState, address, peekAppSession]);

    const handleRejoinActiveMatch = useCallback((match: ActiveMatchSummary) => {
        setPendingRejoinMatch(null);
        if (match.isOffline) {
            const snap = readOfflineMatchSnapshot();
            if (!snap) {
                toast('Offline match snapshot expired.', 'error');
                return;
            }
            setSelectedMode(snap.gameMode);
            setPlayerCount(snap.playerCount);
            setIsBotMatch(snap.isBotMatch);
            setBotDifficulty(snap.botDifficulty);
            setBoardSeed({
                players: snap.players as Player[],
                colorCorner: snap.colorCorner,
                isBotMatch: snap.isBotMatch,
            });
            setResumedOfflineState(snap.gameState);
            setBoardInstanceKey((k) => k + 1);
            setAppState('game');
            return;
        }

        setResumedOfflineState(null);
        setSelectedMode(match.gameMode);
        setPlayerCount(match.playerCount);
        setIsBotMatch(false);
        if (match.lifecycleStatus === 'forming') {
            connectRoom(match.matchId);
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('ludo-open-teamup'));
            }
            return;
        }
        if (match.initialBoardConfig?.players?.length && match.initialBoardConfig?.colorCorner) {
            setBoardSeed({
                players: match.initialBoardConfig.players as Player[],
                colorCorner: match.initialBoardConfig.colorCorner,
                isBotMatch: false,
            });
        }
        connectRoom(match.matchId);
        setAppState('game');
    }, [
        connectRoom,
        toast,
        setSelectedMode,
        setPlayerCount,
        setIsBotMatch,
        setBotDifficulty,
        setBoardSeed,
        setBoardInstanceKey,
        setAppState,
    ]);

    const handleDismissKickedModal = useCallback((match: ActiveMatchSummary) => {
        markKickedMatchDismissed(match.matchId);
        if (match.isOffline) {
            clearOfflineMatchSnapshot();
            setResumedOfflineState(null);
        } else {
            clearActiveOnlineMatch(match.matchId);
        }
        setPendingRejoinMatch(null);
    }, []);

    const handleExitActiveMatch = useCallback(async (match: ActiveMatchSummary) => {
        markKickedMatchDismissed(match.matchId);
        if (match.isOffline) {
            clearOfflineMatchSnapshot();
            setResumedOfflineState(null);
            setPendingRejoinMatch(null);
            return;
        }
        clearActiveOnlineMatch(match.matchId);
        try {
            const sid = peekAppSession();
            if (sid) {
                // T2-B11: For joining/active matches, authenticate and send CMD_LEAVE_MATCH
                // to MatchRoom DO BEFORE calling /api/lobby/leave so /api/auth/match still sees
                // an active seat and does not 403.
                if (match.lifecycleStatus !== 'forming') {
                    const authRes = await fetch('/api/auth/match', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${sid}`,
                            'x-session-id': sid,
                        },
                        body: JSON.stringify({ matchId: match.matchId, as: 'match' }),
                    });
                    if (authRes.ok) {
                        const authData = (await authRes.json().catch(() => ({}))) as { token?: string; ticket?: string };
                        await new Promise<void>((resolve) => {
                            const client = new RoomClient({
                                matchId: match.matchId,
                                ticket: authData.ticket,
                                inBandToken: authData.token,
                                onState: () => {},
                                onStatusChange: (st) => {
                                    if (st === 'connected') {
                                        void Promise.race([
                                            client.sendIntent('CMD_LEAVE_MATCH', {}),
                                            new Promise((r) => setTimeout(r, 1500)),
                                        ]).finally(() => {
                                            client.disconnect();
                                            resolve();
                                        });
                                    }
                                },
                                onError: () => {
                                    client.disconnect();
                                    resolve();
                                },
                                onReconnectExhausted: () => {
                                    client.disconnect();
                                    resolve();
                                },
                            });
                            client.connect();
                            setTimeout(() => {
                                client.disconnect();
                                resolve();
                            }, 3000);
                        });
                    }
                }
                await fetch('/api/lobby/leave', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${sid}`,
                        'x-session-id': sid,
                    },
                    body: JSON.stringify({ matchId: match.matchId }),
                }).catch(() => null);
            }
        } catch {
            // Best-effort server leave; local dismissal already completed.
        }
        setPendingRejoinMatch(null);
    }, [peekAppSession]);

    return {
        pendingRejoinMatch,
        resumedOfflineState,
        setResumedOfflineState,
        handleRejoinActiveMatch,
        handleDismissKickedModal,
        handleExitActiveMatch,
    };
}
