/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- lint burn-down quarantine 2026-09-23 */
"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useAccount, useChainId, useSignTypedData } from 'wagmi';
import { usePlayerSigner } from '@/hooks/usePlayerSigner';
import { useGameData } from '@/hooks/GameDataContext';
import { useSupabaseRelay } from '@/hooks/useSupabaseRelay';
import { useGamePresence } from '@/hooks/useGamePresence';
import { useBettingController } from '@/hooks/useBettingController';
import { useAppSession } from '@/hooks/useAppSession';
import { useMatchStates } from '@/hooks/useMatchStates';
import { RoomClient } from '@/lib/netcode/roomClient';
import { clearActiveOnlineMatch, readActiveOnlineMatch, saveActiveOnlineMatch } from '@/lib/activeMatchStorage';
import { finishLatencyTrace, markLatencyStage, startLatencyTrace } from '@/lib/latencyTrace';
import { isRoomError, type RoomErrorCode, type RoomIntentResult } from '@/lib/roomCodes';
import { INITIAL_GAME_STATE } from '@/lib/gameLogic';
import { filterProfanity } from '@/lib/profanity';
import {
    GameState,
    PlayerColor,
    GameActionType,
    LobbyState,
    InvitePayload,
    BetType,
    GameIntentType,
    GameIntentPayloads,
    GameIntent,
    GameActionPayload,
} from '@/lib/types';
import {
    classifyAbandon,
    recordAbandonAttempt,
    abandonGraceRemainingMs,
    ABANDON_GRACE_MS,
    type AbandonOutcome,
} from '@/lib/netcode/abandon';
import { bumpNet, resetNetCounters } from '@/lib/netcode/counters';
import { track } from '@/lib/telemetry';
import { createMatchFsm, type MatchFsmEvent, type MatchPhase } from '@/lib/matchFsm';
import { ActiveBettingWindow } from './useSpectatorSync';
import type { MatchConnectionStatus } from '@/lib/matchProtocol';

// ─── types for the context ───

export interface TeamUpContextType {
    roomId: string;
    isLobbyConnected: boolean;
    isHost: boolean; // Creator / Host flag for UI controls
    isComputeHost: boolean; // Dynamic AFK/Bot Executor
    activePlayers: string[]; // Active presence list
    gameState: GameState;
    lobbyState: LobbyState | null;
    pendingInvite: InvitePayload | null;
    sendIntent: <T extends GameIntentType>(type: T, payload: GameIntentPayloads[T]) => void;
    broadcastAction: <T extends GameActionType>(type: T, payload?: GameActionPayload<T>, fullState?: GameState) => void;
    broadcastSocial: (type: 'EMOTE' | 'CHAT' | 'REMATCH' | 'PROJECTILE', payload?: Record<string, unknown>) => boolean;
    swapPlayers: (fromIdx: number, toIdx: number) => void;
    kickPlayer: (slotIdx: number) => void;
    sendInvite: (friendId: string, friendName?: string, role?: 'teammate' | 'opponent') => void;
    acceptInvite: () => void;
    rejectInvite: () => void;
    myAddress: string | undefined;
    updateGameState: (state: Partial<GameState>) => void;
    participants: Record<string, { address: string; username?: string; avatar_url?: string; color?: PlayerColor; lxp?: number; rxp?: number }>;
    /** Oldest unprocessed guest intent (head of the FIFO queue). */
    lastIntent: GameIntent | null;
    /** NET-04: the full FIFO queue — `lastIntent` is its head. */
    intentQueue: readonly GameIntent[];
    /** NET-04: drop the QUEUE HEAD only. Never clears a whole queue. */
    clearIntent: () => void;
    /**
     * NET-07: abandon classification. `classifyAndRecordAbandon` is the single
     * entry point for the disconnect path — it stamps nothing itself, it
     * reads the disconnect clock below and records the outcome for the audit
     * trail (no funds move while ABANDON_BURN_SPLIT_ENABLED is false).
     */
    recordDisconnect: (wallet: string | undefined) => void;
    clearDisconnect: (wallet: string | undefined) => void;
    classifyAndRecordAbandon: (params: {
        accusedSeat: string;
        hasEdgeSig: boolean;
        hasHostSig: boolean;
        matchEnded?: boolean;
    }) => AbandonOutcome;
    /** Remaining grace for a disconnected seat, or null if connected. */
    abandonGraceFor: (wallet: string | undefined) => number | null;
    leaveGame: () => void;
    validationToken?: string;
    /** Host join secret for invite links (`?s=`). Null when not hosting. */
    roomSecret: string | null;
    /** Hybrid public fill: guests arrive via matchmaking tokens — drop the room-secret gate. */
    allowOpenJoins: () => void;
    /** Host-only: step entry fee down one preset (never raises). Guests get LOBBY_SYNC. */
    lowerEntryFee: () => void;
    /** Host-only: update TeamUp visibility & spectator controls (public/open, allowInspect, allowBetting). */
    updateLobbyPrivacy: (patch: {
        joinPolicy?: 'open' | 'invite';
        allowInspect?: boolean;
        allowBetting?: boolean;
    }) => Promise<boolean>;
    activeBetWindow: ActiveBettingWindow | null;
    startBettingWindow: (betType: BetType) => Promise<string>;
    /** P4: monotonic match_states.seq known to this client. */
    serverSeq: number;
    /**
     * NET-02: the seq REF of record (same value as `serverSeq`, but a ref so
     * writers and readers never race React's render timing). Networked actions
     * read `serverSeqRef.current` for `expectedSeq`; `applyServerState` owns
     * the write. Exposed so useGameEngine holds no second copy.
     */
    serverSeqRef: React.MutableRefObject<number>;
    /** Apply a server-authoritative state (Edge / match_states). */
    applyServerState: (state: GameState, seq: number, allowEqual?: boolean) => void;
    /** True after a snapshot has been applied since the latest reconnect. */
    hasAuthoritativeSnapshot: boolean;
    matchConnectionStatus: MatchConnectionStatus;
    /** E5 match lifecycle phase (lobby→seating→live→resyncing→ended). */
    matchPhase: MatchPhase;
    /** Illegal FSM transitions observed (should stay 0 in healthy matches). */
    matchFsmIllegal: number;
    /**
     * TU-4: is the MatchRoom Durable Object the authority for this match?
     *
     * This is a TRANSPORT fact, not a build-time preference. It becomes true only
     * when a `/api/room/:matchId/ws` socket is open and has reported `connected`,
     * and it drops back to false the moment that socket closes. While it is false
     * the P2P host is the authority and guests use intents — the degraded path, not
     * the intended one.
     */
    roomAuthority: boolean;
    /** D2: room socket state — 'failed' means the room is unreachable, not merely absent. */
    roomStatus: 'idle' | 'connecting' | 'connected' | 'failed';
    /** D2: why it failed — 'not-deployed' needs a Cloudflare Workers deploy. */
    roomError: 'none' | 'not-deployed' | 'unreachable' | 'auth-expired' | 'protocol-mismatch';
    roomInstance: string | null;
    /** Increments whenever the room socket applies an authoritative resync snapshot. */
    roomResyncCount: number;
    /** S3: Server-owned room lifecycle phase from Postgres / MatchRoom DO. */
    roomPhase: 'forming' | 'joining' | 'active' | 'terminal' | null;
    /** S3: Server-owned TeamUp lobby creation / join / ready / start / clan war actions. */
    createLobbyRoom: (params: {
        matchType: '1v1' | '2v2' | '4P';
        gameMode?: 'classic' | 'power' | 'quicky';
        entryFee?: number;
        joinPolicy?: 'open' | 'invite';
        roomCode?: string;
    }) => Promise<LobbyState | null>;
    joinLobbyRoom: (params: {
        matchId?: string;
        roomCode?: string;
        secret?: string | null;
        desiredSeat?: number;
        inviteId?: string;
    }) => Promise<{ ok: boolean; error?: string; lobbyState?: LobbyState }>;
    startLobbyMatch: () => Promise<{ ok: boolean; matchId?: string; error?: string }>;
    toggleLobbyReady: (ready: boolean) => Promise<void>;
    deployClanWarFixture: (fixtureId: string) => Promise<{ ok: boolean; matchId?: string; roomCode?: string; error?: string }>;
    retryRoom: () => void;
    /** Send an intent to the room. Rejects when no room socket is open. */
    sendRoomIntent: (kind: string, payload?: unknown) => Promise<RoomIntentResult>;
    /** Connect to the match room DO. */
    connectRoom: (matchId: string, seedPayload?: unknown) => void;
    /** Server-aligned wall clock estimate (`Date.now() + clockOffsetMs`). */
    getRoomServerNow: () => number;
}

const TeamUpContext = createContext<TeamUpContextType | undefined>(undefined);

/**
 * S5: Server-only authority — verbs that advance match rules or lobby state
 * are NEVER honoured over the public Supabase Realtime relay. MatchRoom DO
 * and `/api/lobby/*` RPCs are the sole authorities.
 */
const STATE_VERBS = new Set([
    'START_GAME',
    'ROLL_DICE',
    'MOVE_TOKEN',
    'TURN_SWITCH',
    'ENGINE_STATE',
    'POWER_HAND',
    'LOBBY_SYNC',
    'GAME_ACTION',
    'GAME_INTENT',
    'GAME_INTENT_ACK',
]);

const TeamUpProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [roomId, setRoomId] = useState('');
    const [currentRoomCode, setCurrentRoomCode] = useState<string | null>(null);
    const [isLobbyConnected, setIsLobbyConnected] = useState(false);
    const [isHost, setIsHost] = useState(false);
    const [gameState, setGameState] = useState<GameState>(INITIAL_GAME_STATE);
    const [validationToken, setValidationToken] = useState<string | undefined>(undefined);

    const { address: wagmiAddress } = useAccount();
    const chainId = useChainId();
    const player = usePlayerSigner();
    const myAddress = player.address ?? wagmiAddress;
    const { signTypedDataAsync } = useSignTypedData();
    const { sessionId: appSessionId, ensureAppSession, peekAppSession } = useAppSession();
    const { myProfile } = useGameData();
    // NET-04: intents queue. The single-slot version dropped every intent
    // that arrived while the host was busy, so a fast guest's second roll or
    // move vanished with no ACK and no retry.
    const [intentQueue, setIntentQueue] = useState<GameIntent[]>([]);
    // Matchmaking validation token the host will require from guests (if set).
    const expectedValidationTokenRef = useRef<string | null>(null);
    // Host-only join secret for invite lobbies (not on the matchmaking path).
    // Embedded in invite links as `s=` and passed to joinLobbyRoom as secret.
    const [roomSecret, setRoomSecret] = useState<string | null>(null);
    /** P4: highest match_states.seq this client has applied. */
    const serverSeqRef = useRef(0);
    const [serverSeq, setServerSeq] = useState(0);
    const [matchConnectionStatus, setMatchConnectionStatus] = useState<MatchConnectionStatus>('offline');
    const [hasAuthoritativeSnapshot, setHasAuthoritativeSnapshot] = useState(false);
    // Mirror for readers that must not re-subscribe when the flag flips
    // (the resync effect below reads it inside a callback).
    const hasAuthoritativeSnapshotRef = useRef(false);
    hasAuthoritativeSnapshotRef.current = hasAuthoritativeSnapshot;

    // E5 — single match lifecycle machine (illegal transitions are metered).
    const fsmRef = useRef(createMatchFsm('idle'));
    const [matchPhase, setMatchPhase] = useState<MatchPhase>(fsmRef.current.phase);
    const [matchFsmIllegal, setMatchFsmIllegal] = useState(0);
    const sendMatchEvent = useCallback((event: MatchFsmEvent) => {
        const from = fsmRef.current.phase;
        const to = fsmRef.current.send(event);
        if (to !== from) setMatchPhase(to);
        setMatchFsmIllegal(fsmRef.current.illegalTransitions);
        if (fsmRef.current.illegalTransitions > 0 && to === from) {
            track('net_degraded', { reason: 'fsm_illegal', event: event.type, phase: from });
        }
    }, []);

    const processedSocialIdsRef = useRef<Set<string>>(new Set());
    const dispatchInboundSocial = useCallback((
        socialType: 'EMOTE' | 'CHAT' | 'REMATCH' | 'PROJECTILE',
        rawPayload: Record<string, unknown>,
        meta?: { fromColor?: string; wallet?: string },
    ) => {
        if (typeof window === 'undefined') return;
        const socialId = typeof rawPayload.socialId === 'string' && rawPayload.socialId ? rawPayload.socialId : null;
        if (socialId) {
            if (processedSocialIdsRef.current.has(socialId)) return;
            processedSocialIdsRef.current.add(socialId);
            if (processedSocialIdsRef.current.size > 512) {
                const first = processedSocialIdsRef.current.values().next().value;
                if (first) processedSocialIdsRef.current.delete(first);
            }
        }

        const receivedAt = Date.now();
        if (socialType === 'EMOTE') {
            const customText =
                typeof rawPayload.customText === 'string'
                    ? filterProfanity(rawPayload.customText)
                    : undefined;
            window.dispatchEvent(
                new CustomEvent('ludo-emote', {
                    detail: {
                        ...rawPayload,
                        t: receivedAt,
                        ...(meta?.fromColor ? { color: meta.fromColor } : {}),
                        ...(meta?.wallet ? { actor: meta.wallet } : {}),
                        ...(customText !== undefined ? { customText } : {}),
                    },
                }),
            );
            return;
        }
        if (socialType === 'CHAT') {
            const cleanText = typeof rawPayload.text === 'string' ? filterProfanity(rawPayload.text) : '';
            if (!cleanText.trim()) return;
            window.dispatchEvent(
                new CustomEvent('ludo-chat', {
                    detail: {
                        ...rawPayload,
                        text: cleanText,
                        t: receivedAt,
                        ...(meta?.fromColor ? { color: meta.fromColor } : {}),
                        ...(meta?.wallet ? { actor: meta.wallet } : {}),
                    },
                }),
            );
            return;
        }
        if (socialType === 'REMATCH') {
            window.dispatchEvent(
                new CustomEvent('ludo-rematch', {
                    detail: {
                        ...rawPayload,
                        t: receivedAt,
                        ...(meta?.fromColor ? { color: meta.fromColor } : {}),
                        ...(meta?.wallet ? { wallet: meta.wallet } : {}),
                    },
                }),
            );
            return;
        }
        if (socialType === 'PROJECTILE') {
            window.dispatchEvent(
                new CustomEvent('ludo-projectile', {
                    detail: {
                        ...rawPayload,
                        t: receivedAt,
                        ...(meta?.fromColor ? { fromColor: meta.fromColor } : {}),
                    },
                }),
            );
        }
    }, []);

    const applyServerState = useCallback((state: GameState, seq: number, allowEqual = false) => {
        if (!Number.isFinite(seq)) return;
        // A seq-0 frame IS the room's seed — `MatchRoomCore` self-seeds a fresh
        // room at `this.seq = 0`. `serverSeqRef` also starts at 0, so the old
        // `seq <= serverSeqRef.current` gate evaluated `0 <= 0` and dropped every
        // seed on every client. The board therefore never reached `gameState`,
        // `isStarted` stayed false, and matchmaking sat on "Still linking both
        // players…" forever with a healthy room on the other end.
        //
        // The first frame through the door is authoritative whatever its seq;
        // only later frames are gated, so a late snapshot still cannot rewind.
        const isFirstSnapshot = !hasAuthoritativeSnapshotRef.current;
        if (!isFirstSnapshot && (allowEqual ? seq < serverSeqRef.current : seq <= serverSeqRef.current)) return;
        serverSeqRef.current = Math.max(serverSeqRef.current, seq);
        setServerSeq(seq);
        setHasAuthoritativeSnapshot(true);
        if (state.roomId && typeof state.roomId === 'string') {
            setRoomId((prev) => prev || state.roomId!);
            setCurrentRoomCode((prev) => prev || state.roomId!);
        }
        setGameState(prev => {
            // NET-24: the wire strips authority-only power-tile types, so a
            // wholesale spread would destroy the HOST's own tile knowledge
            // (pickup logic needs `type`). Re-attach local types for tiles
            // that are still on the board at the same cell; tiles the server
            // respawned elsewhere correctly arrive typeless.
            const localTypes = new Map(
                (prev.powerTiles || []).map(t => [`${t.r},${t.c}`, (t as { type?: unknown }).type]),
            );
            const powerTiles = (state.powerTiles || []).map(t => {
                const type = localTypes.get(`${t.r},${t.c}`);
                return type === undefined ? t : { ...t, type };
            });

            // PW-2 fix: The wire strips opponent power types so opponent hands are masked on broadcast.
            // On a broadcast without viewerColor, state.playerPowers arrives with type: undefined.
            // Re-attach local power types from prev.playerPowers so the player's own hand is preserved.
            const playerPowers = { ...(state.playerPowers || prev.playerPowers) } as Record<PlayerColor, any[]>;
            if (prev.playerPowers) {
                for (const [color, items] of Object.entries(prev.playerPowers) as [PlayerColor, any[]][]) {
                    const serverItems = playerPowers[color];
                    if (!serverItems || !items) continue;
                    playerPowers[color] = serverItems.map((sItem: any, idx: number) => {
                        if (sItem.type !== undefined && sItem.type !== 'masked') return sItem;
                        const localMatch = items.find((l: any) => l.expiresAt === sItem.expiresAt && l.type !== undefined && l.type !== 'masked')
                            || (items[idx]?.type !== undefined && items[idx]?.type !== 'masked' ? items[idx] : undefined);
                        return localMatch ? { ...sItem, type: localMatch.type } : sItem;
                    });
                }
            }

            return {
                ...prev,
                ...state,
                powerTiles: powerTiles as GameState['powerTiles'],
                playerPowers: playerPowers as GameState['playerPowers'],
                lastUpdate: Date.now(),
            };
        });
        if (state.status === 'finished' || state.winner) {
            setMatchConnectionStatus('ended');
            sendMatchEvent({ type: 'FINISH' });
        } else if (state.isStarted) {
            sendMatchEvent({ type: 'START' });
            // RESYNC_APPLIED is only legal from resyncing — do not spam illegal events.
            if (fsmRef.current.phase === 'resyncing') {
                sendMatchEvent({ type: 'RESYNC_APPLIED' });
            }
        }
    }, [sendMatchEvent]);

    // ── MatchRoom transport (TU-4) ─────────────────────────────────────────────
    //
    // The server authority is already built: `src/room/MatchRoom.ts` is bound as
    // `MATCH_ROOM`, handles REQUEST_ROLL / REQUEST_MOVE / REQUEST_POWER in-process,
    // and commits atomically through `match_commit_action`. What was missing is a
    // consumer — `lib/netcode/roomClient.ts` existed with no caller, so the flag
    // that gated server authority was hardcoded false.
    //
    // Authority is now derived from the socket. Nothing here runs unless a room
    // actually opens, so a deployment without the DO behaves exactly as before and
    // a deployment with it stops using the host as the authority on its own.
    const roomClientRef = useRef<RoomClient | null>(null);
    const [roomAuthority, setRoomAuthority] = useState(false);
    /**
     * D2: the room socket's state, surfaced instead of collapsed to a boolean.
     *
     * `roomAuthority` alone cannot distinguish "not connected yet" from "cannot
     * connect" — so a room that 404s (the endpoint only exists on the Cloudflare
     * Worker deployment, not on a plain Next host) produced an indefinite
     * "Still linking both players…" with no error anywhere. D2 in the plan says
     * the silent fallback must go; this is the state that replaces it.
     */
    const [roomStatus, setRoomStatus] = useState<'idle' | 'connecting' | 'connected' | 'failed'>('idle');
    /**
     * D2: WHY the room failed. A bare 'failed' still leaves the player guessing, and
     * the causes need different fixes:
     *   'not-deployed'      /api/room/:id/ws returned 404 — Workers deploy needed.
     *   'unreachable'       network-level failure or reconnect ladder exhausted.
     *   'auth-expired'      match/app session expired — explicit user sign-in needed.
     *   'protocol-mismatch' wire protocol v1 mismatch — client reload needed.
     */
    const [roomError, setRoomError] = useState<'none' | 'not-deployed' | 'unreachable' | 'auth-expired' | 'protocol-mismatch'>('none');
    const roomErrorRef = useRef(roomError);
    useEffect(() => { roomErrorRef.current = roomError; }, [roomError]);
    const [roomInstance, setRoomInstance] = useState<string | null>(null);
    const [roomResyncCount, setRoomResyncCount] = useState(0);
    const [roomPhase, setRoomPhase] = useState<'forming' | 'joining' | 'active' | 'terminal' | null>(null);
    const lastRoomMatchIdRef = useRef<string | null>(null);
    /**
     * TU-4: the board the host owns at the moment the room becomes reachable. A
     * Durable Object starts empty, so the host must write its seed or the room has
     * nothing to resolve against. Held until the socket reports `connected`.
     */
    const pendingRoomSeedRef = useRef<unknown>(null);

    const teardownRoom = useCallback(() => {
        roomClientRef.current?.disconnect();
        roomClientRef.current = null;
        pendingRoomSeedRef.current = null;
        lastRoomMatchIdRef.current = null;
        setRoomAuthority(false);
        setRoomInstance(null);
        setRoomStatus('idle');
        setRoomError('none');
        setRoomPhase(null);
        setMatchConnectionStatus('offline');
        setHasAuthoritativeSnapshot(false);
        hasAuthoritativeSnapshotRef.current = false;
    }, []);

    const applyServerLobbyStateRef = useRef<
        (rawLobby: Record<string, unknown>, phase?: 'forming' | 'joining' | 'active' | 'terminal') => void
    >(() => {});

    const connectRoom = useCallback((matchId: string, seedPayload?: unknown) => {
        if (!matchId || matchId === 'local' || matchId.startsWith('local-')) return;
        saveActiveOnlineMatch(matchId);
        if (roomClientRef.current) {
            if (lastRoomMatchIdRef.current === matchId) return;
            roomClientRef.current.disconnect();
            roomClientRef.current = null;
        }
        if (lastRoomMatchIdRef.current !== matchId) {
            serverSeqRef.current = 0;
            setServerSeq(0);
            setRoomInstance(null);
            setHasAuthoritativeSnapshot(false);
            hasAuthoritativeSnapshotRef.current = false;
        }
        lastRoomMatchIdRef.current = matchId;
        setRoomStatus('connecting');
        pendingRoomSeedRef.current = seedPayload ?? null;

        const doConnect = async () => {
            const connectTrace = startLatencyTrace('quickmatch_to_board');
            let firstSnapshotRecorded = false;
            const probeRoomDeploymentOnFailure = async () => {
                try {
                    const probe = await fetch(`/api/room/${encodeURIComponent(matchId)}/ws`);
                    if (probe.status === 404) {
                        console.error('🏟️ [Room] /api/room/:id/ws returned 404 — this deployment does not serve the game room');
                        setRoomError('not-deployed');
                        return;
                    }
                    const probeInstance = probe.headers.get('X-Room-Instance');
                    if (probeInstance) setRoomInstance(probeInstance);
                } catch {
                    // Network-level failure keeps 'unreachable'
                }
            };

            // Fast-path admission: skip blocking GET /ws preflight on the happy path
            // (cuts 1 full RTT) while keeping full Session v2 match-token auth intact.
            // If WS connect fails, probeRoomDeploymentOnFailure classifies 404 vs unreachable.
            let inBandToken: string | undefined;
            const sid = appSessionId || peekAppSession();
            if (!sid && myAddress) {
                setRoomError('auth-expired');
                setRoomStatus('failed');
                return;
            }
            try {
                const headers: Record<string, string> = {
                    'Content-Type': 'application/json',
                    'X-Trace-Id': connectTrace.traceId,
                };
                if (sid) headers['authorization'] = `Bearer ${sid}`;
                const res = await fetch('/api/auth/match', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ matchId, as: 'match' }),
                });
                if (res.status === 401) {
                    if (myAddress && sid) {
                        const { invalidateAppSession } = await import('@/hooks/useAppSession');
                        invalidateAppSession(myAddress, sid);
                    }
                    setRoomError('auth-expired');
                    setRoomStatus('failed');
                    return;
                }
                if (res.ok) {
                    const data = await res.json();
                    inBandToken = data.token;
                }
            } catch (e) {
                console.warn('[Room] Could not pre-fetch match token:', e);
            }
            if (lastRoomMatchIdRef.current !== matchId) return;

            markLatencyStage(connectTrace.traceId, 'ws_connect_start');
            try {
                const client = new RoomClient({
                    matchId,
                    inBandToken,
                    as: 'seat',
                    onState: (state, seq, _lastIntentId, resync) => {
                        if (!firstSnapshotRecorded) {
                            firstSnapshotRecorded = true;
                            finishLatencyTrace(connectTrace.traceId, 'first_snapshot');
                        }
                        if (resync) {
                            setRoomResyncCount((n) => n + 1);
                        }
                        // The room's fan-out is the authority stream; seq-gate it like any
                        // other snapshot so a late frame cannot rewind the board.
                        applyServerState(state, seq, Boolean(resync));
                    },
                    onLobby: (lobbyObj, phase) => {
                        applyServerLobbyStateRef.current(lobbyObj, phase);
                    },
                    onSuperseded: () => {
                        setRoomAuthority(false);
                        setRoomStatus('failed');
                        setRoomError('unreachable');
                        setMatchConnectionStatus('offline');
                    },
                    onSocial: (msg) => {
                        dispatchInboundSocial(
                            msg.socialType,
                            msg.payload || {},
                            { fromColor: msg.fromColor, wallet: msg.wallet },
                        );
                    },
                    onRoomInstance: (inst) => {
                        setRoomInstance(inst);
                    },
                    onStatusChange: (status) => {
                        const connected = status === 'connected';
                        setRoomAuthority(connected);
                        if (connected) {
                            markLatencyStage(connectTrace.traceId, 'ws_joined');
                            setRoomError('none');
                            setRoomStatus('connected');
                            setMatchConnectionStatus('connected');
                        } else if (status === 'disconnected') {
                            setMatchConnectionStatus(roomClientRef.current ? 'reconnecting' : 'offline');
                        } else if (status === 'connecting' || status === 'resyncing') {
                            if (status === 'connecting') setRoomStatus('connecting');
                            setMatchConnectionStatus('reconnecting');
                        }
                        // The host seeds on connect; guests skip this — the room already
                        // holds the board and the fan-out above brings them level.
                        if (connected && isHost && pendingRoomSeedRef.current) {
                            void client
                                .seedState(pendingRoomSeedRef.current)
                                .catch((err) => console.warn('🏟️ [Room] seed failed:', err));
                            pendingRoomSeedRef.current = null;
                        }
                    },
                    onReconnectAttempt: () => {
                        setRoomError((prev) => (prev === 'none' ? 'unreachable' : prev));
                        setRoomStatus('failed');
                        setMatchConnectionStatus('reconnecting');
                        void probeRoomDeploymentOnFailure();
                    },
                    onReconnectExhausted: () => {
                        setRoomAuthority(false);
                        setRoomError((prev) => (prev === 'none' ? 'unreachable' : prev));
                        setRoomStatus('failed');
                        setMatchConnectionStatus('offline');
                        void probeRoomDeploymentOnFailure();
                    },
                    onAuthExpired: () => {
                        setRoomAuthority(false);
                        setRoomError('auth-expired');
                        setRoomStatus('failed');
                        setMatchConnectionStatus('offline');
                    },
                    onRejected: (err) => {
                        console.warn('🏟️ [Room] intent rejected:', err.code, err.reason);
                    },
                    onError: (err) => {
                        console.warn('🏟️ [Room] transport error:', err);
                        setRoomStatus('failed');
                        if (isRoomError(err) && err.code === 'PROTOCOL_MISMATCH') {
                            setRoomError('protocol-mismatch');
                        } else {
                            setRoomError((prev) => (prev === 'none' ? 'unreachable' : prev));
                        }
                    },
                });
                roomClientRef.current = client;
                client.connect();
            } catch (err) {
                // D2: previously this logged "host remains the authority" and carried
                // on, which is the silent second authority the plan removed. Surface it.
                console.error('🏟️ [Room] unavailable — cannot start a networked match:', err);
                setRoomAuthority(false);
                setRoomStatus('failed');
                setRoomError((prev) => (prev === 'none' ? 'unreachable' : prev));
                roomClientRef.current = null;
            }
        };

        void doConnect();
    }, [applyServerState, isHost, appSessionId, peekAppSession, myAddress]);

    const getRoomServerNow = useCallback(() => roomClientRef.current?.getServerNow() ?? Date.now(), []);

    /**
     * Explicit user-gesture room reconnect (or session refresh on auth-expired).
     * Automatic socket reconnects are owned exclusively by RoomClient's 3s x 10 ladder.
     */
    const retryRoom = useCallback(() => {
        const id = lastRoomMatchIdRef.current;
        if (!id) return;
        try { roomClientRef.current?.disconnect(); } catch { /* already gone */ }
        roomClientRef.current = null;
        setRoomAuthority(false);
        if (roomErrorRef.current === 'auth-expired') {
            void ensureAppSession()
                .catch(() => null)
                .finally(() => {
                    setRoomError('none');
                    connectRoom(id);
                });
            return;
        }
        setRoomError('none');
        connectRoom(id);
    }, [connectRoom, ensureAppSession]);

    const sendRoomIntent = useCallback(async (kind: string, payload?: unknown): Promise<RoomIntentResult> => {
        const client = roomClientRef.current;
        if (!client) {
            return {
                ok: false,
                code: 'NO_ROOM',
                error: 'Room is not connected',
                data: {
                    code: 'NO_ROOM',
                    error: 'Room is not connected',
                },
            };
        }
        try {
            const res = await client.sendIntent(kind, payload ?? {});
            return {
                ok: true,
                data: res.data,
                roomInstance: client.getRoomInstance() ?? undefined,
            };
        } catch (err) {
            const rejected = err as Error & {
                code?: RoomErrorCode;
                reason?: string;
                seq?: number;
                roomInstance?: string;
            };
            const code: RoomErrorCode = rejected.code || 'ROOM_INTENT_FAILED';
            const error = rejected.reason || rejected.message || 'Room intent failed';
            const roomInst = rejected.roomInstance ?? client.getRoomInstance() ?? undefined;
            return {
                ok: false,
                code,
                error,
                seq: rejected.seq,
                roomInstance: roomInst,
                data: {
                    code: rejected.code || 'ROOM_INTENT_FAILED',
                    error,
                    seq: rejected.seq,
                    roomInstance: roomInst,
                },
            };
        }
    }, []);

    // P4: clients render match_states (postgres realtime + initial pull)
    useMatchStates({
        matchId: gameState.matchId,
        enabled: isLobbyConnected || roomAuthority,
        onServerState: applyServerState,
        getSeq: () => serverSeqRef.current,
        refreshState: async (matchId) => {
            // PW-1/R3: read the snapshot through our own session-aware route, not the
            // orphaned edge `move-auth get`. That endpoint is unauthenticated and
            // returns `match_states.state` verbatim — `pickPersistedState` keeps
            // `playerPowers` WITH types, so it handed every opponent's hand to any
            // caller holding a matchId. `/api/match/state` resolves the viewer from
            // the session and redacts everyone else's hand.
            try {
                const sid = appSessionId || peekAppSession();
                const res = await fetch(`/api/match/state?matchId=${encodeURIComponent(matchId)}`, {
                    ...(sid ? { headers: { Authorization: `Bearer ${sid}`, 'x-session-id': sid } } : {}),
                    signal: AbortSignal.timeout(8000),
                });
                if (!res.ok) {
                    const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
                    return {
                        ok: false,
                        code: body.code || `HTTP_${res.status}`,
                        error: body.error,
                    };
                }
                const body = (await res.json()) as { seq?: number; state?: GameState };
                if (!body.state || !Number.isFinite(Number(body.seq))) {
                    return { ok: false, code: 'MALFORMED_SNAPSHOT' };
                }
                return { ok: true, seq: Number(body.seq), state: body.state };
            } catch (err) {
                return { ok: false, code: 'TRANSPORT', error: (err as Error).message };
            }
        },
        onStatus: (status) => {
            if (roomAuthority || roomClientRef.current) return;
            setMatchConnectionStatus(status);
        },
        // NET-05: a client that already holds a snapshot must not be paused by
        // a flap. Read through a ref-free state read — the effect re-runs when
        // the value flips, which is exactly when the gate should change.
        hasAuthoritativeSnapshot: () => hasAuthoritativeSnapshotRef.current,
    });

    useEffect(() => {
        if (matchConnectionStatus === 'reconnecting' || matchConnectionStatus === 'syncing') {
            if (!roomAuthority) {
                setHasAuthoritativeSnapshot(false);
            }
            sendMatchEvent({ type: 'RESYNC_NEEDED' });
        }
        if (matchConnectionStatus === 'connected' && fsmRef.current.phase === 'resyncing') {
            sendMatchEvent({ type: 'RESYNC_APPLIED' });
        }
        if (matchConnectionStatus === 'ended') {
            sendMatchEvent({ type: 'FINISH' });
        }
    }, [matchConnectionStatus, roomAuthority, sendMatchEvent]);

    const gameStateRef = useRef(gameState);
    useEffect(() => { gameStateRef.current = gameState; }, [gameState]);

    // Server-owned lobby state & room metadata (no PeerJS / local P2P lobby manager).
    const [lobbyState, setLobbyState] = useState<LobbyState | null>(null);
    const lobbyStateRef = useRef<LobbyState | null>(null);
    useEffect(() => { lobbyStateRef.current = lobbyState; }, [lobbyState]);
    const [pendingInvite, setPendingInvite] = useState<InvitePayload | null>(null);
    const [participants, setParticipants] = useState<
        Record<string, { address: string; username?: string; avatar_url?: string; color?: PlayerColor; lxp?: number; rxp?: number }>
    >({});

    const applyServerLobbyState = useCallback((rawLobby: Record<string, unknown>, phase?: 'forming' | 'joining' | 'active' | 'terminal') => {
        if (!rawLobby || typeof rawLobby !== 'object') return;
        const normalized = rawLobby as unknown as LobbyState;
        const effectivePhase = phase ?? (
            normalized.lifecycleStatus === 'forming'
                ? 'forming'
                : normalized.lifecycleStatus === 'active'
                    ? 'active'
                    : normalized.lifecycleStatus === 'aborted' || normalized.lifecycleStatus === 'expired' || normalized.lifecycleStatus === 'finished'
                        ? 'terminal'
                        : 'joining'
        );
        setRoomPhase(effectivePhase);

        if (effectivePhase === 'terminal') {
            if (normalized.matchId) clearActiveOnlineMatch(normalized.matchId);
            setLobbyState(null);
            lobbyStateRef.current = null;
            setIsLobbyConnected(false);
            return;
        }

        setLobbyState(normalized);
        lobbyStateRef.current = normalized;
        if (normalized.roomCode) {
            setRoomId(normalized.roomCode);
            setCurrentRoomCode(normalized.roomCode);
        }
        if (normalized.roomSecret) {
            expectedValidationTokenRef.current = normalized.roomSecret;
            setRoomSecret(normalized.roomSecret);
        }
        const me = myAddress?.toLowerCase();
        if (me && normalized.hostId) {
            setIsHost(normalized.hostId.toLowerCase() === me);
        }
        if (Array.isArray(normalized.slots)) {
            const nextParticipants: Record<string, { address: string; username?: string; avatar_url?: string; color?: PlayerColor }> = {};
            for (const slot of normalized.slots) {
                if (slot.status === 'joined' && slot.playerId) {
                    nextParticipants[slot.playerId.toLowerCase()] = {
                        address: slot.playerId,
                        username: slot.playerName,
                        avatar_url: slot.playerAvatar,
                        color: slot.color,
                    };
                }
            }
            setParticipants(nextParticipants);
        }
        setIsLobbyConnected(true);
    }, [myAddress, setLobbyState, lobbyStateRef, setParticipants]);
    applyServerLobbyStateRef.current = applyServerLobbyState;

    const postLobbyApi = useCallback(async (path: string, body: Record<string, unknown>, keepalive = false) => {
        const sid = appSessionId || peekAppSession() || await ensureAppSession().catch(() => null);
        const res = await fetch(path, {
            method: 'POST',
            ...(keepalive ? { keepalive: true } : {}),
            headers: {
                'Content-Type': 'application/json',
                ...(sid ? { Authorization: `Bearer ${sid}`, 'x-session-id': sid } : {}),
            },
            body: JSON.stringify({
                ...body,
                ...(myAddress ? { walletAddress: myAddress } : {}),
                ...(sid ? { sessionId: sid } : {}),
            }),
        });
        const data = await res.json().catch(() => ({})) as Record<string, unknown>;
        return { ok: res.ok && data.ok !== false, status: res.status, data };
    }, [appSessionId, peekAppSession, ensureAppSession, myAddress]);

    const createLobbyRoom = useCallback(async (params: {
        matchType: '1v1' | '2v2' | '4P';
        gameMode?: 'classic' | 'power' | 'quicky';
        entryFee?: number;
        joinPolicy?: 'open' | 'invite';
        roomCode?: string;
    }): Promise<LobbyState | null> => {
        const idemKey = `create:${myAddress || 'anon'}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
        const { ok, data } = await postLobbyApi('/api/lobby/create', {
            roomCode: params.roomCode,
            matchType: params.matchType,
            matchShape: params.matchType,
            gameMode: params.gameMode || 'power',
            entryFee: params.entryFee ?? 0,
            joinPolicy: params.joinPolicy || 'invite',
            idempotencyKey: idemKey,
        });
        if (!ok || !data.lobbyState) {
            const error = typeof data.error === 'string' ? data.error : 'LOBBY_CREATE_FAILED';
            if (error === 'PLAYER_ALREADY_IN_MATCH') {
                const activeRoomCode =
                    typeof data.activeRoomCode === 'string' && data.activeRoomCode
                        ? ` (room ${data.activeRoomCode})`
                        : '';
                throw new Error(`You already have an active match${activeRoomCode}. Rejoin or exit it before creating another room.`);
            }
            throw new Error(`Could not create TeamUp room (${error}).`);
        }
        const serverLobby = data.lobbyState as Record<string, unknown>;
        applyServerLobbyState(serverLobby, 'forming');
        const createdMatchId = String(data.matchId || serverLobby.matchId || '');
        if (createdMatchId) {
            setGameState((prev) => ({
                ...prev,
                matchId: createdMatchId,
                gameMode: params.gameMode || 'power',
                playerCount: params.matchType,
                isStarted: false,
            }));
            connectRoom(createdMatchId);
        }
        return serverLobby as unknown as LobbyState;
    }, [myAddress, postLobbyApi, applyServerLobbyState, connectRoom]);

    const joinLobbyRoom = useCallback(async (params: {
        matchId?: string;
        roomCode?: string;
        secret?: string | null;
        desiredSeat?: number;
        inviteId?: string;
    }): Promise<{ ok: boolean; error?: string; lobbyState?: LobbyState }> => {
        const idemKey = `join:${myAddress || 'anon'}:${params.matchId || params.roomCode || 'x'}:${Date.now()}`;
        const { ok, data } = await postLobbyApi('/api/lobby/join', {
            matchId: params.matchId,
            roomCode: params.roomCode,
            secret: params.secret ?? undefined,
            desiredSeat: params.desiredSeat,
            inviteId: params.inviteId,
            idempotencyKey: idemKey,
        });
        if (!ok) {
            return {
                ok: false,
                error: typeof data.error === 'string' ? data.error : 'Unable to join room',
            };
        }
        const serverLobby = data.lobbyState as Record<string, unknown> | undefined;
        const lifecycle = String(data.lifecycleStatus || serverLobby?.lifecycleStatus || 'forming');
        const nextPhase: 'forming' | 'joining' | 'active' =
            lifecycle === 'active' ? 'active' : lifecycle === 'joining' || data.alreadyStarted ? 'joining' : 'forming';
        if (serverLobby) {
            applyServerLobbyState(serverLobby, nextPhase);
        }
        const joinedMatchId = String(data.matchId || serverLobby?.matchId || '');
        if (joinedMatchId) {
            setGameState((prev) => ({
                ...prev,
                matchId: joinedMatchId,
                gameMode: (serverLobby?.gameMode as GameState['gameMode']) || prev.gameMode,
                playerCount: (serverLobby?.matchType as GameState['playerCount']) || prev.playerCount,
                isStarted: nextPhase !== 'forming',
            }));
            connectRoom(joinedMatchId);
            roomClientRef.current?.sendLobbyRefresh();
        }
        return {
            ok: true,
            lobbyState: serverLobby as unknown as LobbyState | undefined,
        };
    }, [myAddress, postLobbyApi, applyServerLobbyState, connectRoom]);

    const startLobbyMatch = useCallback(async (): Promise<{ ok: boolean; matchId?: string; error?: string }> => {
        const currentMatchId = lobbyStateRef.current?.matchId || gameStateRef.current?.matchId;
        if (!currentMatchId) {
            return { ok: false, error: 'Lobby matchId missing' };
        }
        const idemKey = `start:${currentMatchId}:${myAddress || 'host'}`;
        const { ok, data } = await postLobbyApi('/api/lobby/start', {
            matchId: currentMatchId,
            idempotencyKey: idemKey,
        });
        if (!ok) {
            return {
                ok: false,
                error: typeof data.error === 'string' ? data.error : 'Could not start match',
            };
        }
        const serverLobby = data.lobbyState as Record<string, unknown> | undefined;
        if (serverLobby) {
            applyServerLobbyState(serverLobby, 'joining');
        }
        setGameState((prev) => ({ ...prev, matchId: currentMatchId, isStarted: true }));
        connectRoom(currentMatchId);
        roomClientRef.current?.sendLobbyRefresh();
        return { ok: true, matchId: currentMatchId };
    }, [lobbyStateRef, myAddress, postLobbyApi, applyServerLobbyState, connectRoom]);

    const toggleLobbyReady = useCallback(async (ready: boolean) => {
        const currentMatchId = lobbyStateRef.current?.matchId;
        if (!currentMatchId) return;
        const { ok, data } = await postLobbyApi('/api/lobby/ready', {
            matchId: currentMatchId,
            ready,
        });
        if (ok && data.lobbyState) {
            applyServerLobbyState(data.lobbyState as Record<string, unknown>, 'forming');
            roomClientRef.current?.sendLobbyRefresh();
        }
    }, [lobbyStateRef, postLobbyApi, applyServerLobbyState]);

    const deployClanWarFixture = useCallback(async (fixtureId: string): Promise<{ ok: boolean; matchId?: string; roomCode?: string; error?: string }> => {
        const { ok, data } = await postLobbyApi('/api/clans/war/fixture', {
            fixtureId,
            action: 'deploy',
        });
        if (!ok) {
            return {
                ok: false,
                error: typeof data.error === 'string' ? data.error : 'Failed to deploy clan war fixture',
            };
        }
        const serverLobby = data.lobbyState as Record<string, unknown> | undefined;
        const deployedMatchId = String(data.matchId || serverLobby?.matchId || '');
        const lifecycle = String(data.lifecycleStatus || serverLobby?.lifecycleStatus || 'forming');
        const nextPhase: 'forming' | 'joining' | 'active' =
            lifecycle === 'active' ? 'active' : lifecycle === 'joining' ? 'joining' : 'forming';
        if (serverLobby) {
            applyServerLobbyState(serverLobby, nextPhase);
        }
        if (deployedMatchId) {
            setGameState((prev) => ({
                ...prev,
                matchId: deployedMatchId,
                gameMode: (serverLobby?.gameMode as GameState['gameMode']) || 'classic',
                playerCount: (serverLobby?.matchType as GameState['playerCount']) || prev.playerCount,
                isStarted: nextPhase !== 'forming',
            }));
            connectRoom(deployedMatchId);
            roomClientRef.current?.sendLobbyRefresh();
        }
        return {
            ok: true,
            matchId: deployedMatchId,
            roomCode: typeof data.roomCode === 'string' ? data.roomCode : undefined,
        };
    }, [postLobbyApi, applyServerLobbyState, connectRoom]);

    const swapPlayers = useCallback((fromIdx: number, toIdx: number) => {
        const currentMatchId = lobbyStateRef.current?.matchId;
        if (!currentMatchId) return;
        void postLobbyApi('/api/lobby/options', {
            matchId: currentMatchId,
            swapFrom: fromIdx,
            swapTo: toIdx,
        }).then(({ ok, data }) => {
            if (ok && data.lobbyState) {
                applyServerLobbyState(data.lobbyState as Record<string, unknown>, 'forming');
                roomClientRef.current?.sendLobbyRefresh();
            }
        });
    }, [postLobbyApi, applyServerLobbyState]);

    const kickPlayer = useCallback((slotIdx: number) => {
        const currentMatchId = lobbyStateRef.current?.matchId;
        if (!currentMatchId) return;
        void postLobbyApi('/api/lobby/kick', {
            matchId: currentMatchId,
            slotIndex: slotIdx,
        }).then(({ ok, data }) => {
            if (ok && data.lobbyState) {
                applyServerLobbyState(data.lobbyState as Record<string, unknown>, 'forming');
                roomClientRef.current?.sendLobbyRefresh();
            }
        });
    }, [postLobbyApi, applyServerLobbyState]);

    const sendInvite = useCallback((friendId: string, _friendName?: string, role?: 'teammate' | 'opponent') => {
        const currentLobby = lobbyStateRef.current;
        if (!currentLobby?.matchId) return;
        const targetSlot = role
            ? currentLobby.slots.find((s) => s.status === 'empty' && s.role === role)
            : currentLobby.slots.find((s) => s.status === 'empty');
        void postLobbyApi('/api/lobby/invite', {
            matchId: currentLobby.matchId,
            roomCode: currentLobby.roomCode,
            hostAddress: myAddress,
            guestAddress: friendId,
            matchType: currentLobby.matchType,
            entryFee: currentLobby.entryFee,
            seatColor: targetSlot?.color,
            validationToken: expectedValidationTokenRef.current ?? currentLobby.roomSecret ?? null,
        });
    }, [postLobbyApi, myAddress]);



    // 2. Supabase Relay (define relayViaSupabase early)
    const { relayViaSupabase, setRelayRoom, processedActionIds } = useSupabaseRelay({
        myAddress,
        lobbyState,
        currentRoomCode: currentRoomCode || gameState.roomId || null,
        processGameAction: (data: Record<string, unknown>) => processGameAction(data),
    });

    useEffect(() => {
        const code = currentRoomCode || lobbyState?.roomCode || gameState.roomId || null;
        if (code) setRelayRoom(code);
    }, [currentRoomCode, lobbyState?.roomCode, gameState.roomId, setRelayRoom]);

    // 2.5. Presence Manager (AFK Failsafe Baton Pass)
    // NET-21: production netcode metering. Presence sync is the match-path
    // heartbeat; a change of elected compute host is an authority switch and
    // drives a real HOST_ELECT through the match FSM (phase-gated — lobby
    // elections must not pollute the illegal-transition metric).
    const onPresenceNetEvent = useCallback((e: { type: 'heartbeat' } | { type: 'authority-switch'; prev: string | null; next: string }) => {
        if (e.type === 'heartbeat') {
            bumpNet('net_heartbeat_ok');
            return;
        }
        bumpNet('net_authority_switch');
        // P6: HOST_ELECT retired — server room authority owns the clock and lifecycle
    }, []);
    const { isComputeHost, activePlayers } = useGamePresence(currentRoomCode, myAddress, onPresenceNetEvent);

    // 3. Broadcast Helpers (Ephemeral social/spectator events only — MatchRoom DO owns all rules state)
    const broadcastAction = useCallback(<T extends GameActionType>(type: T, payload?: GameActionPayload<T>, _fullState?: GameState) => {
        if (!isHost) return;
        // S5: State-bearing verbs are never broadcast client-side. Keep only
        // non-authoritative spectator betting banner notifications cleanly scoped.
        if (type !== 'BET_WINDOW_OPEN' && type !== 'BET_WINDOW_CLOSED') {
            return;
        }
        const payloadRecord = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
        relayViaSupabase(
            'game-action',
            {
                type,
                ...payloadRecord,
                matchId: payloadRecord.matchId || gameStateRef.current.matchId,
            },
            lobbyStateRef,
        );
    }, [isHost, relayViaSupabase, gameStateRef]);

    const lastSocialAtRef = useRef<Record<string, number>>({});
    /**
     * Broadcasts ephemeral social actions (EMOTE / CHAT / REMATCH / PROJECTILE)
     * from ANY seated participant (both host and guest — never blocked by `!isHost`).
     */
    const broadcastSocial = useCallback(
        (type: 'EMOTE' | 'CHAT' | 'REMATCH' | 'PROJECTILE', payload: Record<string, unknown> = {}): boolean => {
            const now = Date.now();
            const bucket = type === 'EMOTE' || type === 'PROJECTILE' ? 'reaction' : type;
            const cooldownMs = bucket === 'reaction' ? 800 : type === 'CHAT' ? 600 : 300;
            const prevAt = lastSocialAtRef.current[bucket] ?? 0;
            if (now - prevAt < cooldownMs) {
                return false;
            }
            lastSocialAtRef.current[bucket] = now;

            const stamped: Record<string, unknown> = {
                ...payload,
                actor: payload.actor ?? myAddress,
                senderName: payload.senderName ?? myProfile?.username,
                socialId: typeof payload.socialId === 'string' && payload.socialId
                    ? payload.socialId
                    : `${now}-${Math.random().toString(36).slice(2, 9)}`,
                t: typeof payload.t === 'number' ? payload.t : now,
            };
            if (type === 'CHAT' && typeof stamped.text === 'string') {
                stamped.text = filterProfanity(stamped.text);
            }
            if (type === 'EMOTE' && typeof stamped.customText === 'string') {
                stamped.customText = filterProfanity(stamped.customText);
            }

            // Dual-path ephemeral social delivery:
            // 1. Primary authenticated seat channel over MatchRoom DO WebSocket.
            // 2. Ephemeral Supabase Broadcast channel (`game-room-${roomCode}`) so
            //    forming-room peers, reconnecting sockets, and spectators never miss
            //    a reaction, deduplicated via `socialId` on receive.
            roomClientRef.current?.sendSocial(type, stamped);
            relayViaSupabase('game-action', { type, ...stamped }, lobbyStateRef);
            return true;
        },
        [myAddress, myProfile?.username, relayViaSupabase],
    );

    // 4. Betting Window Controller (extracted)
    const { activeBetWindow, startBettingWindow } = useBettingController({
        isHost,
        matchId: gameState.matchId,
        broadcastAction,
    });

    // 6. Ephemeral Social Action Processor (all rules/lobby state goes through MatchRoom DO)
    const roomKeyRef = useRef<string | null>(null);
    useEffect(() => {
        const room = currentRoomCode || lobbyState?.roomCode || null;
        if (roomKeyRef.current === room) return;
        roomKeyRef.current = room;
        if (room === null) return;
        processedActionIds.current.clear();
        setIntentQueue([]);
    }, [currentRoomCode, lobbyState?.roomCode]);

    /**
     * S5: The Supabase Realtime topic is strictly for non-authoritative ephemeral
     * social events (EMOTE / CHAT / REMATCH / PROJECTILE). Every state-bearing
     * or legacy intent verb is dropped unconditionally regardless of origin.
     */
    const processGameAction = useCallback((data: Record<string, unknown>) => {
        const type = typeof data.type === 'string' ? data.type : '';
        const actionId = typeof data.actionId === 'string' ? data.actionId : undefined;
        if (actionId && processedActionIds.current.has(actionId)) return;
        if (actionId) processedActionIds.current.add(actionId);

        if (STATE_VERBS.has(type)) {
            bumpNet('net_schema_drop');
            track('schema_drop', { via: 'relay', kind: type, reason: 'room_only_authority' });
            console.warn('🛰️ [S5] Dropping state/legacy verb received on public relay:', type);
            return;
        }

        if (type === 'EMOTE' || type === 'CHAT' || type === 'REMATCH' || type === 'PROJECTILE') {
            const payload = { ...((data.payload ?? data.action ?? data) as Record<string, unknown>) };
            dispatchInboundSocial(type, payload);
        }
    }, [processedActionIds, dispatchInboundSocial]);

    /** Public-pool fill helper (cleared when joining via matchmaking queue). */
    const allowOpenJoins = useCallback(() => {
        expectedValidationTokenRef.current = null;
        setRoomSecret(null);
    }, []);

    /**
     * Host-only: step the lobby entry fee DOWN to the next preset (or Free).
     * Never raises. Updates flow from `/api/lobby/options` + MatchRoom lobby_refresh.
     */
    const lowerEntryFee = useCallback(() => {
        if (!isHost) return;
        const cur = lobbyStateRef.current;
        if (!cur?.matchId) return;
        const presets = [10_000_000, 1_000_000, 500_000, 100_000, 10_000, 1_000, 500, 0];
        const next = presets.find(p => p < cur.entryFee);
        if (next === undefined || next >= cur.entryFee) return;
        void postLobbyApi('/api/lobby/options', {
            matchId: cur.matchId,
            entryFee: next,
        }).then(({ ok, data }) => {
            if (ok && data.lobbyState) {
                applyServerLobbyState(data.lobbyState as Record<string, unknown>, 'forming');
                roomClientRef.current?.sendLobbyRefresh();
            }
        });
    }, [isHost, postLobbyApi, applyServerLobbyState]);

    const updateLobbyPrivacy = useCallback(async (patch: {
        joinPolicy?: 'open' | 'invite';
        allowInspect?: boolean;
        allowBetting?: boolean;
    }): Promise<boolean> => {
        if (!isHost) return false;
        const cur = lobbyStateRef.current;
        if (!cur?.matchId) return false;
        const { ok, data } = await postLobbyApi('/api/lobby/options', {
            matchId: cur.matchId,
            ...(patch.joinPolicy !== undefined ? { joinPolicy: patch.joinPolicy } : {}),
            ...(patch.allowInspect !== undefined ? { allowInspect: patch.allowInspect } : {}),
            ...(patch.allowBetting !== undefined ? { allowBetting: patch.allowBetting } : {}),
        });
        if (ok && data.lobbyState) {
            applyServerLobbyState(data.lobbyState as Record<string, unknown>, 'forming');
            roomClientRef.current?.sendLobbyRefresh();
            return true;
        }
        return false;
    }, [isHost, postLobbyApi, applyServerLobbyState]);

    const leaveGame = useCallback(() => {
        const leavingLobby = lobbyStateRef.current;
        const leavingMatchId =
            leavingLobby?.matchId ||
            gameStateRef.current.matchId ||
            (roomStatus === 'failed' ? readActiveOnlineMatch() : null);
        if (leavingMatchId) {
            void postLobbyApi('/api/lobby/leave', { matchId: leavingMatchId }, true).catch(() => {});
        }
        clearActiveOnlineMatch();
        // TU-4: drop the room socket so a stale authority cannot outlive the match.
        teardownRoom();
        setRoomPhase(null);
        setIsHost(false);
        setIsLobbyConnected(false);
        setRoomId('');
        // REA-22: force a fresh identity on reset. INITIAL_GAME_STATE is a
        // shared module object — spreading it reuses nested arrays by
        // reference, so a previous match's positions could leak into the next
        // match's "initial" state. Structured-clone the arrays that move.
        setGameState({
            ...INITIAL_GAME_STATE,
            positions: Object.fromEntries(
                Object.entries(INITIAL_GAME_STATE.positions).map(([c, ps]) => [c, [...(ps as number[])]]),
            ) as GameState['positions'],
            winners: [],
            lastUpdate: Date.now(),
        });
        setLobbyState(null);
        setParticipants({});
        expectedValidationTokenRef.current = null;
        setRoomSecret(null);
        setValidationToken(undefined);
        serverSeqRef.current = 0;
        setServerSeq(0);
        setHasAuthoritativeSnapshot(false);
        hasAuthoritativeSnapshotRef.current = false;
        processedActionIds.current.clear();
        setIntentQueue([]);

        if (myAddress) {
            void Promise.resolve(appSessionId || peekAppSession()).then(sessionId => sessionId ? fetch('/api/presence', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ walletAddress: myAddress, sessionId, status: 'Online' })
            }) : null);
        }
    }, [teardownRoom, setIsHost, setIsLobbyConnected, setRoomId, setGameState, setLobbyState, setParticipants, myAddress, roomStatus, postLobbyApi, processedActionIds]);

    const acceptInvite = useCallback(() => {
        if (!pendingInvite) return;
        const inv = pendingInvite as InvitePayload & { matchId?: string; validationToken?: string };
        void joinLobbyRoom({
            matchId: inv.matchId,
            roomCode: inv.roomCode,
            secret: inv.validationToken,
        });
        setPendingInvite(null);
    }, [pendingInvite, joinLobbyRoom, setPendingInvite]);
    const rejectInvite = useCallback(() => setPendingInvite(null), [setPendingInvite]);
    const updateGameState = useCallback((s: Partial<GameState>) => setGameState(p => ({ ...p, ...s, lastUpdate: Date.now() })), [setGameState]);
    
    /**
     * NET-07: the abandon path.
     *
     * `lib/netcode/abandon.ts` was fully implemented and had ZERO call sites —
     * its grace window, dual-sign classification and refund/burn policy were
     * unobservable. Disconnect timestamps are recorded here and
     * `classifyAndRecordAbandon` is the single entry point a caller uses to
     * produce an AbandonOutcome. No funds move: ABANDON_BURN_SPLIT_ENABLED is
     * false, so this is classification + evidence only (which is the artifact
     * the settlement path will later need).
     */
    const disconnectSinceRef = useRef<Map<string, number>>(new Map());
    const recordDisconnect = useCallback((wallet: string | undefined) => {
        if (!wallet) return;
        disconnectSinceRef.current.set(String(wallet).toLowerCase(), Date.now());
    }, []);
    const clearDisconnect = useCallback((wallet: string | undefined) => {
        if (!wallet) return;
        disconnectSinceRef.current.delete(String(wallet).toLowerCase());
    }, []);
    const classifyAndRecordAbandon = useCallback((params: {
        accusedSeat: string;
        hasEdgeSig: boolean;
        hasHostSig: boolean;
        matchEnded?: boolean;
    }): AbandonOutcome => {
        const seat = String(params.accusedSeat || '').toLowerCase();
        const since = disconnectSinceRef.current.get(seat);
        const sinceMs = since === undefined ? ABANDON_GRACE_MS + 1 : Date.now() - since;
        const outcome = classifyAbandon({
            hasEdgeSig: params.hasEdgeSig,
            hasHostSig: params.hasHostSig,
            sinceDisconnectMs: sinceMs,
            matchEnded: params.matchEnded,
        });
        recordAbandonAttempt(outcome, gameStateRef.current.matchId);
        return outcome;
    }, []);
    /** Remaining grace for a disconnected seat (UI countdown). */
    const abandonGraceFor = useCallback((wallet: string | undefined): number | null => {
        if (!wallet) return null;
        const since = disconnectSinceRef.current.get(String(wallet).toLowerCase());
        if (since === undefined) return null;
        return abandonGraceRemainingMs(Date.now() - since);
    }, []);

    /**
     * S5: All online gameplay intents go directly to MatchRoom DO via sendRoomIntent.
     * Legacy PeerJS / Supabase GAME_INTENT fallback has been removed.
     */
    const sendIntent = useCallback(<T extends GameIntentType>(type: T, payload: GameIntentPayloads[T]) => {
        if (roomClientRef.current) {
            void roomClientRef.current.sendIntent(type, payload);
            return;
        }
        track('net_degraded', { reason: 'sendIntent_without_room_socket', kind: type });
    }, []);

    const clearIntent = useCallback(() => setIntentQueue(q => q.slice(1)), []);


    const value = useMemo(() => ({
        roomId, isLobbyConnected, isHost, isComputeHost, activePlayers, gameState, lobbyState,
        pendingInvite, sendIntent, broadcastAction, broadcastSocial,
        swapPlayers, kickPlayer, sendInvite, acceptInvite, rejectInvite, myAddress, updateGameState,
        participants, intentQueue, lastIntent: intentQueue[0] ?? null, clearIntent, leaveGame, validationToken,
        recordDisconnect, clearDisconnect, classifyAndRecordAbandon, abandonGraceFor,
        roomSecret, allowOpenJoins, lowerEntryFee, updateLobbyPrivacy, serverSeq, serverSeqRef, applyServerState, matchConnectionStatus, hasAuthoritativeSnapshot,
        matchPhase, matchFsmIllegal, roomAuthority, roomStatus, roomError, retryRoom, roomInstance, sendRoomIntent, connectRoom, getRoomServerNow,
        activeBetWindow, startBettingWindow, roomResyncCount, roomPhase,
        createLobbyRoom, joinLobbyRoom, startLobbyMatch, toggleLobbyReady, deployClanWarFixture
    }), [
        roomId, isLobbyConnected, isHost, isComputeHost, activePlayers, gameState, lobbyState, pendingInvite,
        sendIntent, broadcastAction, broadcastSocial, swapPlayers, kickPlayer, sendInvite, acceptInvite, rejectInvite,
        myAddress, updateGameState, participants, intentQueue, clearIntent, leaveGame, validationToken,
        recordDisconnect, clearDisconnect, classifyAndRecordAbandon, abandonGraceFor,
        roomSecret, allowOpenJoins, lowerEntryFee, updateLobbyPrivacy, serverSeq, serverSeqRef, applyServerState, matchConnectionStatus, hasAuthoritativeSnapshot, matchPhase, matchFsmIllegal,
        roomAuthority, roomStatus, roomError, retryRoom, roomInstance, sendRoomIntent, connectRoom, getRoomServerNow,
        activeBetWindow, startBettingWindow, roomResyncCount, roomPhase,
        createLobbyRoom, joinLobbyRoom, startLobbyMatch, toggleLobbyReady, deployClanWarFixture
    ]);

    return (
        <TeamUpContext.Provider value={value}>
            {children}
        </TeamUpContext.Provider>
    );
};

export { TeamUpProvider };

export const useTeamUpContext = () => {
    const context = useContext(TeamUpContext);
    if (!context) {
        throw new Error('useTeamUpContext must be used within a TeamUpProvider');
    }
    return context;
};
