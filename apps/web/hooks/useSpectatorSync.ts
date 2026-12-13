"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@3077/client/supabase';
import { GameState, BetWindowPayload, BetWindowClosedPayload } from '@3077/engine/types';
import { resyncMatch } from '@3077/client/netcode/resync';
import { RoomClient } from '@3077/client/netcode/roomClient';

// ═══════════════════════════════════════════════════════════════════════
// useSpectatorSync — Spectator-side state synchronization (Wave 2 DO WS)
//
// Connects a read-only `RoomClient` (`as: 'spectator'`) directly to the
// authoritative MatchRoom Durable Object WebSocket once `matchId` resolves,
// while retaining `game-room-${roomCode}` for bet window events and a fallback
// `/api/match/state` poll strictly when the room WebSocket is not connected.
// ═══════════════════════════════════════════════════════════════════════

export interface ActiveBettingWindow {
    windowId: string;
    betType: string;
    expiresAt: number;
    openedAt?: number;
    windowClosedAt: string | null;   // null while open
}

interface SpectatorSyncState {
    matchId: string | null;
    gameState: GameState | null;
    isConnected: boolean;
    activeBetWindow: ActiveBettingWindow | null;
    /** Highest authoritative seq applied. */
    seq: number;
    getServerNow: () => number;
}

const EMPTY_STATE: SpectatorSyncState = {
    matchId: null,
    gameState: null,
    isConnected: false,
    activeBetWindow: null,
    seq: 0,
    getServerNow: () => Date.now(),
};

export function useSpectatorSync(roomCode: string | null) {
    const [state, setState] = useState<SpectatorSyncState>(EMPTY_STATE);
    const stateRef = useRef<SpectatorSyncState>(EMPTY_STATE);
    const roomWsConnectedRef = useRef(false);
    const roomClientRef = useRef<RoomClient | null>(null);

    const updateState = useCallback((patch: Partial<SpectatorSyncState>) => {
        const next = { ...stateRef.current, ...patch };
        stateRef.current = next;
        setState(next);
    }, []);

    // S5: Spectators never apply state or betting mutations from the untrusted
    // public Supabase Realtime broadcast relay (DO WS + /api/match/state only).

    useEffect(() => {
        if (!roomCode) return;

        console.log(`👁️ [Spectator] Subscribing to live room ${roomCode}`);
        let matchId: string | null = null;
        let cancelled = false;
        roomWsConnectedRef.current = false;

        const applySnapshot = (id: string, snap: GameState, seq: number, allowEqual = false) => {
            const hasSnap = Boolean(stateRef.current.gameState);
            if (hasSnap && (allowEqual ? seq < stateRef.current.seq : seq <= stateRef.current.seq)) {
                return;
            }
            const closedNow =
                (snap.winner || snap.abortReason) &&
                stateRef.current.activeBetWindow &&
                !stateRef.current.activeBetWindow.windowClosedAt
                    ? { ...stateRef.current.activeBetWindow, windowClosedAt: new Date().toISOString() }
                    : stateRef.current.activeBetWindow;
            updateState({
                matchId: id,
                gameState: { ...snap, lastUpdate: Date.now() },
                isConnected: true,
                seq: Math.max(stateRef.current.seq, seq),
                activeBetWindow: closedNow,
            });
        };

        const bootstrap = async () => {
            const { data } = await supabase
                .from('live_matches')
                .select('match_id, bet_window_status, current_bet_type, created_at')
                .eq('room_code', roomCode)
                .maybeSingle();
            if (cancelled) return;
            matchId = data?.match_id || null;
            if (!matchId) return;

            const openedAt = data?.created_at ? Date.parse(data.created_at) : Date.now();
            const safeOpenedAt = Number.isFinite(openedAt) ? openedAt : Date.now();
            const expiresAt = safeOpenedAt + 90_000;
            const isOpenNow = data?.bet_window_status === 'open' && Date.now() < expiresAt;

            updateState({
                matchId,
                activeBetWindow: {
                    windowId: `live-${matchId}`,
                    betType: data?.current_bet_type || 'winner',
                    expiresAt,
                    openedAt: safeOpenedAt,
                    windowClosedAt: isOpenNow ? null : new Date(expiresAt).toISOString(),
                },
            });

            // Connect read-only RoomClient (`as: 'spectator'`) to the MatchRoom DO.
            const liveMatchId = matchId;
            try {
                const client = new RoomClient({
                    matchId: liveMatchId,
                    as: 'spectator',
                    onState: (snap, seq, _lastIntentId, resync) => {
                        if (cancelled) return;
                        applySnapshot(liveMatchId, snap, seq, Boolean(resync) || !stateRef.current.gameState);
                    },
                    onStatusChange: (status) => {
                        if (cancelled) return;
                        const connected = status === 'connected';
                        roomWsConnectedRef.current = connected;
                        if (connected) {
                            updateState({
                                isConnected: true,
                                getServerNow: () => client.getServerNow(),
                            });
                        }
                    },
                    onError: () => {
                        roomWsConnectedRef.current = false;
                    },
                    onReconnectExhausted: () => {
                        roomWsConnectedRef.current = false;
                    },
                });
                roomClientRef.current = client;
                client.connect();
            } catch (err) {
                console.warn('👁️ [Spectator] RoomClient init warning:', err);
                roomWsConnectedRef.current = false;
            }

            // Initial HTTP snapshot pull for instant first render while WS connects.
            await resyncMatch({
                matchId: liveMatchId,
                currentSeq: stateRef.current.seq,
                allowEqual: true,
                fetchSnapshot: async (id) => {
                    const res = await fetch(`/api/match/state?matchId=${encodeURIComponent(id)}`);
                    if (res.status === 404) return { ok: false, code: 'MATCH_NOT_FOUND' };
                    if (!res.ok) return { ok: false, code: 'FETCH_FAIL' };
                    const body = (await res.json()) as { seq?: number; state?: GameState };
                    if (!body?.state || !Number.isFinite(Number(body.seq))) {
                        return { ok: false, code: 'BAD_SNAPSHOT' };
                    }
                    return { ok: true, seq: Number(body.seq), state: body.state };
                },
                apply: (snap, seq) => {
                    applySnapshot(liveMatchId, snap, seq, true);
                },
            });
        };
        void bootstrap();

        // S5: Do not subscribe to untrusted public Supabase Broadcast `game-action`
        // frames for board state or betting windows; authoritative state flows strictly
        // from MatchRoom DO WebSocket (`as: 'spectator'`) and `/api/match/state` polling.

        // HTTP polling fallback only runs when DO WebSocket is disconnected.
        const poll = setInterval(() => {
            if (cancelled || !matchId || roomWsConnectedRef.current) return;
            const liveMatchId = matchId;
            void resyncMatch({
                matchId: liveMatchId,
                currentSeq: stateRef.current.seq,
                fetchSnapshot: async (id) => {
                    const res = await fetch(`/api/match/state?matchId=${encodeURIComponent(id)}`);
                    if (res.status === 404) return { ok: false, code: 'MATCH_NOT_FOUND' };
                    if (!res.ok) return { ok: false, code: 'FETCH_FAIL' };
                    const body = (await res.json()) as { seq?: number; state?: GameState };
                    if (!body?.state || !Number.isFinite(Number(body.seq))) {
                        return { ok: false, code: 'BAD_SNAPSHOT' };
                    }
                    return { ok: true, seq: Number(body.seq), state: body.state };
                },
                apply: (snap, seq) => {
                    applySnapshot(liveMatchId, snap, seq);
                },
            });
        }, 2500);

        return () => {
            cancelled = true;
            clearInterval(poll);
            roomWsConnectedRef.current = false;
            roomClientRef.current?.disconnect();
            roomClientRef.current = null;
            console.log(`🚪 [Spectator] Leaving game-room-${roomCode}`);
            setState(EMPTY_STATE);
            stateRef.current = EMPTY_STATE;
        };
    }, [roomCode, updateState]);

    return state;
}

export type { BetWindowPayload, BetWindowClosedPayload };
