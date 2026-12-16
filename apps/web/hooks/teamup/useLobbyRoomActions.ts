"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { clearActiveOnlineMatch } from '@3077/client/activeMatchStorage';
import type { RoomClient } from '@3077/client/netcode/roomClient';
import type { GameState, InvitePayload, LobbyState, PlayerColor } from '@3077/engine/types';

export type ParticipantEntry = {
    address: string;
    username?: string;
    avatar_url?: string;
    color?: PlayerColor;
    lxp?: number;
    rxp?: number;
};

interface UseLobbyRoomActionsParams {
    myAddress: string | undefined;
    isHost: boolean;
    appSessionId: string | null | undefined;
    peekAppSession: () => string | null;
    ensureAppSession: () => Promise<string | null>;
    roomClientRef: React.MutableRefObject<RoomClient | null>;
    gameStateRef: React.MutableRefObject<GameState>;
    expectedValidationTokenRef: React.MutableRefObject<string | null>;
    setRoomPhase: React.Dispatch<React.SetStateAction<'forming' | 'joining' | 'active' | 'terminal' | null>>;
    setRoomId: React.Dispatch<React.SetStateAction<string>>;
    setCurrentRoomCode: React.Dispatch<React.SetStateAction<string | null>>;
    setRoomSecret: React.Dispatch<React.SetStateAction<string | null>>;
    setIsHost: React.Dispatch<React.SetStateAction<boolean>>;
    setIsLobbyConnected: React.Dispatch<React.SetStateAction<boolean>>;
    setGameState: React.Dispatch<React.SetStateAction<GameState>>;
    connectRoom: (matchId: string, seedPayload?: unknown) => void;
    applyServerLobbyStateRef: React.MutableRefObject<
        (rawLobby: Record<string, unknown>, phase?: 'forming' | 'joining' | 'active' | 'terminal') => void
    >;
}

export function useLobbyRoomActions({
    myAddress,
    isHost,
    appSessionId,
    peekAppSession,
    ensureAppSession,
    roomClientRef,
    gameStateRef,
    expectedValidationTokenRef,
    setRoomPhase,
    setRoomId,
    setCurrentRoomCode,
    setRoomSecret,
    setIsHost,
    setIsLobbyConnected,
    setGameState,
    connectRoom,
    applyServerLobbyStateRef,
}: UseLobbyRoomActionsParams) {
    const [lobbyState, setLobbyState] = useState<LobbyState | null>(null);
    const lobbyStateRef = useRef<LobbyState | null>(null);
    useEffect(() => { lobbyStateRef.current = lobbyState; }, [lobbyState]);
    const [pendingInvite, setPendingInvite] = useState<InvitePayload | null>(null);
    const [participants, setParticipants] = useState<Record<string, ParticipantEntry>>({});

    const applyServerLobbyState = useCallback((
        rawLobby: Record<string, unknown>,
        phase?: 'forming' | 'joining' | 'active' | 'terminal',
    ) => {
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
    }, [myAddress, setRoomPhase, setIsLobbyConnected, setRoomId, setCurrentRoomCode, expectedValidationTokenRef, setRoomSecret, setIsHost]);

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
        gameMode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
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
    }, [myAddress, postLobbyApi, applyServerLobbyState, setGameState, connectRoom]);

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
    }, [myAddress, postLobbyApi, applyServerLobbyState, setGameState, connectRoom, roomClientRef]);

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
    }, [gameStateRef, myAddress, postLobbyApi, applyServerLobbyState, setGameState, connectRoom, roomClientRef]);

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
    }, [postLobbyApi, applyServerLobbyState, roomClientRef]);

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
    }, [postLobbyApi, applyServerLobbyState, setGameState, connectRoom, roomClientRef]);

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
    }, [postLobbyApi, applyServerLobbyState, roomClientRef]);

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
    }, [postLobbyApi, applyServerLobbyState, roomClientRef]);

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
    }, [postLobbyApi, myAddress, expectedValidationTokenRef]);

    const allowOpenJoins = useCallback(() => {
        expectedValidationTokenRef.current = null;
        setRoomSecret(null);
    }, [expectedValidationTokenRef, setRoomSecret]);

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
    }, [isHost, postLobbyApi, applyServerLobbyState, roomClientRef]);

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
    }, [isHost, postLobbyApi, applyServerLobbyState, roomClientRef]);

    const updateFreeRoomSettings = useCallback(async (patch: {
        turnTimerSecs?: 10 | 15 | 20;
        botDifficulty?: 'rookie' | 'pro' | 'master';
    }): Promise<boolean> => {
        if (!isHost) return false;
        const cur = lobbyStateRef.current;
        if (!cur?.matchId || cur.entryFee > 0) return false;
        const { ok, data } = await postLobbyApi('/api/lobby/options', {
            matchId: cur.matchId,
            ...(patch.turnTimerSecs !== undefined ? { turnTimerSecs: patch.turnTimerSecs } : {}),
            ...(patch.botDifficulty !== undefined ? { botDifficulty: patch.botDifficulty } : {}),
        });
        if (ok && data.lobbyState) {
            applyServerLobbyState(data.lobbyState as Record<string, unknown>, 'forming');
            roomClientRef.current?.sendLobbyRefresh();
            return true;
        }
        return false;
    }, [isHost, postLobbyApi, applyServerLobbyState, roomClientRef]);

    const fillEmptySeatsWithBots = useCallback(async (opts?: {
        slotIndex?: number;
        botDifficulty?: 'rookie' | 'pro' | 'master';
        clearBots?: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
        if (!isHost) return { ok: false, error: 'ONLY_HOST_CAN_EDIT' };
        const cur = lobbyStateRef.current;
        if (!cur?.matchId) return { ok: false, error: 'LOBBY_NOT_FOUND' };
        if (cur.entryFee > 0) return { ok: false, error: 'BOT_FILL_FREE_ONLY' };
        const { ok, data } = await postLobbyApi('/api/lobby/fill-bots', {
            matchId: cur.matchId,
            ...(opts?.slotIndex !== undefined ? { slotIndex: opts.slotIndex } : {}),
            ...(opts?.botDifficulty !== undefined ? { botDifficulty: opts.botDifficulty } : {}),
            ...(opts?.clearBots ? { clearBots: true } : {}),
        });
        if (ok && data.lobbyState) {
            applyServerLobbyState(data.lobbyState as Record<string, unknown>, 'forming');
            roomClientRef.current?.sendLobbyRefresh();
            return { ok: true };
        }
        return {
            ok: false,
            error: typeof data.error === 'string' ? data.error : 'BOT_FILL_FAILED',
        };
    }, [isHost, postLobbyApi, applyServerLobbyState, roomClientRef]);

    const acceptInvite = useCallback(() => {
        if (!pendingInvite) return;
        const inv = pendingInvite as InvitePayload & { matchId?: string; validationToken?: string };
        void joinLobbyRoom({
            matchId: inv.matchId,
            roomCode: inv.roomCode,
            secret: inv.validationToken,
        });
        setPendingInvite(null);
    }, [pendingInvite, joinLobbyRoom]);

    const rejectInvite = useCallback(() => setPendingInvite(null), []);

    return {
        lobbyState,
        setLobbyState,
        lobbyStateRef,
        pendingInvite,
        participants,
        setParticipants,
        postLobbyApi,
        createLobbyRoom,
        joinLobbyRoom,
        startLobbyMatch,
        toggleLobbyReady,
        deployClanWarFixture,
        swapPlayers,
        kickPlayer,
        sendInvite,
        allowOpenJoins,
        lowerEntryFee,
        updateLobbyPrivacy,
        updateFreeRoomSettings,
        fillEmptySeatsWithBots,
        acceptInvite,
        rejectInvite,
    };
}
