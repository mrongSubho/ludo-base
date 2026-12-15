"use client";

import { useState, useCallback, useEffect, useRef } from 'react';
import { useTeamUpContext } from '@/hooks/TeamUpContext';
import { generateRoomCode } from '@3077/engine/gameLogic';
import { useGuestWall } from '@/hooks/GuestWallContext';
import { useAppSession } from '@/hooks/useAppSession';
import { useToast } from '@/app/components/Toast';
import { useArenaVault } from '@/hooks/useArenaVault';
import { useComplianceConsent } from '@/hooks/useComplianceConsent';
import type { PendingRematchSearch } from '@/app/components/GameLobby';

export const HUNT_TIMEOUT_S = 40;

export function useLobbyLaunch(params: {
    address: string | undefined;
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    setGameMode: (mode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf') => void;
    matchType: '1v1' | '2v2' | '4P';
    setMatchType: (type: '1v1' | '2v2' | '4P') => void;
    wager: number;
    setWager: (wager: number) => void;
    playSelect: () => void;
    onStartGame: (isBotMatch?: boolean, difficulty?: import('@3077/engine/types').BotDifficulty) => void;
    pendingRematchSearch?: PendingRematchSearch | null;
    onConsumeRematchSearch?: () => void;
}) {
    const {
        address,
        gameMode,
        setGameMode,
        matchType,
        setMatchType,
        wager,
        setWager,
        playSelect,
        onStartGame,
        pendingRematchSearch,
        onConsumeRematchSearch,
    } = params;

    const {
        roomId,
        isLobbyConnected,
        isHost,
        createLobbyRoom,
        joinLobbyRoom,
        startLobbyMatch,
        lobbyState,
        sendInvite,
        swapPlayers,
        kickPlayer,
        leaveGame,
        allowOpenJoins,
        lowerEntryFee,
    } = useTeamUpContext();

    const hostCreationInFlightRef = useRef(false);
    const vault = useArenaVault();
    const { guard } = useGuestWall();
    const { ensureAppSession } = useAppSession();
    const toast = useToast();
    const compliance = useComplianceConsent(address ?? undefined);
    const reservedTeamUpRef = useRef<Set<string>>(new Set());

    const [showTeamUpOptions, setShowTeamUpOptions] = useState(false);
    const [showOfflineOptions, setShowOfflineOptions] = useState(false);
    const [isQuickMatchActive, setIsQuickMatchActive] = useState(false);
    const [hybridParams, setHybridParams] = useState<{
        roomCode: string;
        slotsNeeded: number;
        matchType: '1v1' | '2v2' | '4P';
        partyWallets?: string[];
    } | null>(null);
    const [embeddedHunt, setEmbeddedHunt] = useState(false);
    const [huntExpired, setHuntExpired] = useState(false);
    const huntingRef = useRef(false);
    huntingRef.current = embeddedHunt;
    const huntTimers = useRef<{ stop?: ReturnType<typeof setTimeout>; back?: ReturnType<typeof setTimeout> }>({});

    const clearHuntTimers = useCallback(() => {
        if (huntTimers.current.stop) clearTimeout(huntTimers.current.stop);
        if (huntTimers.current.back) clearTimeout(huntTimers.current.back);
        huntTimers.current = {};
    }, []);
    useEffect(() => () => clearHuntTimers(), [clearHuntTimers]);

    const [searchId, setSearchId] = useState(0);
    const [pendingJoin, setPendingJoin] = useState<{ code: string; since: number } | null>(null);
    const [joinError, setJoinError] = useState<string | null>(null);
    const lastJoinRef = useRef<{ code: string; seat?: number; secret?: string | null } | null>(null);
    const joinedCodeRef = useRef<string | null>(null);

    useEffect(() => {
        if (!pendingRematchSearch) return;
        clearHuntTimers();
        if (pendingRematchSearch.mode === 'hybrid' && pendingRematchSearch.roomCode) {
            allowOpenJoins();
            setHybridParams({
                roomCode: pendingRematchSearch.roomCode,
                slotsNeeded: pendingRematchSearch.slotsNeeded ?? 1,
                matchType: pendingRematchSearch.matchType,
            });
        } else {
            setHybridParams(null);
        }
        setSearchId((prev) => prev + 1);
        setIsQuickMatchActive(true);
        onConsumeRematchSearch?.();
    }, [pendingRematchSearch, onConsumeRematchSearch, allowOpenJoins, clearHuntTimers]);

    const startPartyJoin = useCallback(async (code: string, seat?: number, secret?: string | null) => {
        guard('online-play', async () => {
            setJoinError(null);
            joinedCodeRef.current = code;
            lastJoinRef.current = { code, seat, secret };

            const session = await ensureAppSession({
                context: 'teamup',
                title: 'PARTY SIGN-IN REQUIRED',
                statusText: 'Please approve the sign-in request in your wallet to join this party.',
            });
            if (!session) {
                toast('Sign-in cancelled. Could not join party.', 'error');
                return;
            }

            setPendingJoin({ code, since: Date.now() });
            const res = await joinLobbyRoom({
                roomCode: code,
                secret: secret ?? undefined,
                desiredSeat: seat,
            });
            joinedCodeRef.current = null;
            setPendingJoin(null);
            if (res.ok) {
                setShowTeamUpOptions(true);
                return;
            }
            const errCode = res.error || '';
            if (errCode === 'PLAYER_ALREADY_IN_MATCH') {
                setJoinError('You already have an active match or lobby. Exit or finish it before joining another.');
            } else if (errCode === 'INSUFFICIENT_VAULT_BALANCE') {
                setJoinError('This paid lobby requires chips in your Match Vault. Deposit CHIPS first and retry.');
            } else if (errCode === 'INVITE_REQUIRED') {
                setJoinError('This room is invite-only. Use the full invite link with the room secret.');
            } else if (errCode === 'LOBBY_KICKED') {
                setJoinError('You were removed from this lobby by the host.');
            } else if (errCode === 'LOBBY_FULL') {
                setJoinError('This lobby is already full.');
            } else if (errCode === 'LOBBY_ALREADY_STARTED') {
                setJoinError('This match has already started.');
            } else if (errCode === 'LOBBY_EXPIRED' || errCode === 'LOBBY_CLOSED' || errCode === 'LOBBY_NOT_FOUND') {
                setJoinError('Room unavailable — it may have closed or expired.');
            } else {
                setJoinError("Couldn't join the room. Check the code or ask the host for a fresh invite.");
            }
        });
    }, [guard, joinLobbyRoom, ensureAppSession, toast]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const onOpenTeamUp = () => setShowTeamUpOptions(true);
        window.addEventListener('ludo-open-teamup', onOpenTeamUp);
        return () => window.removeEventListener('ludo-open-teamup', onOpenTeamUp);
    }, []);

    useEffect(() => {
        if (!lobbyState) return;
        const code = joinedCodeRef.current;
        if (!code) return;
        const me = address?.toLowerCase();
        if (
            lobbyState.roomCode?.toUpperCase() === code &&
            (lobbyState.slots || []).some((s) => s.status === 'joined' && s.playerId?.toLowerCase() === me)
        ) {
            joinedCodeRef.current = null;
            setPendingJoin(null);
            setJoinError(null);
            setShowTeamUpOptions(true);
        }
    }, [lobbyState, address]);

    useEffect(() => {
        if (!lobbyState || !address || isHost) return;
        if (lobbyState.status !== 'forming') return;
        const me = address.toLowerCase();
        const seated = (lobbyState.slots || []).some(
            (s) => s.status === 'joined' && s.playerId?.toLowerCase() === me,
        );
        if (seated) {
            setPendingJoin(null);
            setJoinError(null);
            setShowTeamUpOptions(true);

            const roomKey = `room:${lobbyState.roomCode}`;
            if (lobbyState.entryFee > 0 && !reservedTeamUpRef.current.has(roomKey)) {
                reservedTeamUpRef.current.add(roomKey);
                void (async () => {
                    const compliant = await compliance.ensureCompliance();
                    if (!compliant) {
                        reservedTeamUpRef.current.delete(roomKey);
                        toast('Age 18+ and Terms confirmation required to join paid room', 'error');
                        leaveGame();
                        setShowTeamUpOptions(false);
                        return;
                    }
                    await vault.ensureVaultAndReserve({
                        matchKey: roomKey,
                        entryFeeChips: lobbyState.entryFee,
                    });
                })().catch((err: unknown) => {
                    reservedTeamUpRef.current.delete(roomKey);
                    const msg = err instanceof Error ? err.message : undefined;
                    toast(msg || 'Match fee approval required to join paid room', 'error');
                    leaveGame();
                    setShowTeamUpOptions(false);
                });
            }
        }
    }, [lobbyState, address, isHost, vault, compliance, leaveGame, toast]);

    useEffect(() => {
        try {
            const params = new URLSearchParams(window.location.search);
            const code = params.get('room');
            if (!code || code.trim().length < 3) return;
            const seatRaw = params.get('seat');
            const seat = seatRaw !== null && /^\d+$/.test(seatRaw) ? parseInt(seatRaw, 10) : undefined;
            const secret = params.get('s');
            window.history.replaceState(null, '', window.location.pathname);
            void startPartyJoin(code.trim().toUpperCase(), seat, secret);
        } catch { /* no link — normal entry */ }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleStartQuickMatch = useCallback(
        (_overrideMode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf', _overrideMatchType?: '1v1' | '2v2' | '4P', overrideWager?: number) => {
            guard('online-play', async () => {
                const targetWager = typeof overrideWager === 'number' ? overrideWager : wager;
                const myAddr = address?.toLowerCase();
                if (!myAddr) return;

                const session = await ensureAppSession({ context: 'quick-match' });
                if (!session) {
                    toast('Sign-in cancelled. Please approve the wallet request to search for matches.', 'error');
                    return;
                }

                if (targetWager > 0) {
                    const compliant = await compliance.ensureCompliance(session);
                    if (!compliant) {
                        toast('Age 18+ and Terms confirmation required for paid matches.', 'error');
                        return;
                    }
                    try {
                        await vault.ensureVaultAndReserve({
                            matchKey: `qm:${myAddr}`,
                            entryFeeChips: targetWager,
                        });
                    } catch (err: unknown) {
                        const msg = err instanceof Error ? err.message : undefined;
                        toast(msg || 'Vault deposit cancelled. Match search aborted.', 'error');
                        return;
                    }
                }

                setSearchId((prev) => prev + 1);
                setIsQuickMatchActive(true);
            });
        },
        [guard, address, ensureAppSession, compliance, toast, wager, vault],
    );

    useEffect(() => {
        const handleJoinPool = (e: Event) => {
            const pool = (e as CustomEvent<{
                entryFee?: number;
                mode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
                matchType?: '1v1' | '2v2' | '4P';
            }>)?.detail;
            if (pool && pool.mode && pool.matchType) {
                console.log('📡 [Lobby] Joining pool from feed:', pool);
                const fee = Number(pool.entryFee ?? 0);
                setWager(fee);
                setGameMode(pool.mode);
                setMatchType(pool.matchType);
                setTimeout(() => {
                    handleStartQuickMatch(pool.mode, pool.matchType, fee);
                }, 100);
            }
        };
        window.addEventListener('join_pool', handleJoinPool);
        const handleJoinParty = (e: Event) => {
            const detail = (e as CustomEvent<{ roomCode?: string; seat?: number }>)?.detail;
            const code = detail?.roomCode;
            if (typeof code === 'string' && code.trim().length >= 3) {
                console.log('📡 [Lobby] Joining party from feed:', code);
                const seat = typeof detail?.seat === 'number' ? detail.seat : undefined;
                void startPartyJoin(code.trim().toUpperCase(), seat);
            }
        };
        window.addEventListener('join_party', handleJoinParty);
        return () => {
            window.removeEventListener('join_pool', handleJoinPool);
            window.removeEventListener('join_party', handleJoinParty);
        };
    }, [setWager, setGameMode, setMatchType, handleStartQuickMatch, startPartyJoin]);

    const handleStartTeamUp = useCallback(() => {
        guard('teamup', async () => {
            const session = await ensureAppSession({ context: 'teamup' });
            if (!session) {
                toast('Sign-in cancelled. You must approve the request to access Team Up.', 'error');
                return;
            }
            if (wager > 0) {
                const compliant = await compliance.ensureCompliance(session);
                if (!compliant) {
                    toast('Age 18+ and Terms confirmation required for paid matches.', 'error');
                    return;
                }
            }
            setShowTeamUpOptions(true);
        });
    }, [guard, ensureAppSession, wager, compliance, toast]);

    const handleCancelQuickMatch = useCallback(() => {
        clearHuntTimers();
        setIsQuickMatchActive(false);
        setHybridParams(null);
        setEmbeddedHunt(false);
        setHuntExpired(false);
    }, [clearHuntTimers]);

    const handleFillWithQuickMatch = useCallback(() => {
        if (!lobbyState || !isHost) return;
        const empty = lobbyState.slots.filter((s) => s.status === 'empty').length;
        if (empty === 0) return;
        const partyWallets = lobbyState.slots
            .filter((s) => s.status === 'joined' && s.playerId)
            .map((s) => String(s.playerId).toLowerCase());
        playSelect();
        allowOpenJoins();
        setHybridParams({ roomCode: lobbyState.roomCode, slotsNeeded: empty, matchType: lobbyState.matchType, partyWallets });
        setSearchId((prev) => prev + 1);
        setHuntExpired(false);
        setEmbeddedHunt(true);
        clearHuntTimers();
        huntTimers.current.stop = setTimeout(() => {
            if (!huntingRef.current) return;
            setHuntExpired(true);
            huntTimers.current.back = setTimeout(() => handleCancelQuickMatch(), 3500);
        }, HUNT_TIMEOUT_S * 1000);
    }, [lobbyState, isHost, playSelect, allowOpenJoins, clearHuntTimers, handleCancelQuickMatch]);

    useEffect(() => {
        if (!embeddedHunt || !lobbyState) return;
        const empty = lobbyState.slots.filter((s) => s.status === 'empty').length;
        if (empty === 0) handleCancelQuickMatch();
    }, [embeddedHunt, lobbyState, handleCancelQuickMatch]);

    const handleCloseTeamUp = useCallback(() => {
        const closingCode = lobbyState?.roomCode || roomId;
        if (closingCode && reservedTeamUpRef.current.has(`room:${closingCode}`)) {
            const key = `room:${closingCode}`;
            reservedTeamUpRef.current.delete(key);
            void vault.releaseMatchStake(key).then((released) => {
                if (released > 0) {
                    toast(
                        `${released.toLocaleString()} CHIPS returned to your Match Vault for your next match (0 gas).`,
                        'info',
                    );
                }
            });
        }
        leaveGame();
        setShowTeamUpOptions(false);
    }, [lobbyState?.roomCode, roomId, vault, toast, leaveGame]);

    const [isCreatingRoom, setIsCreatingRoom] = useState(false);

    const handleHostTeamUp = useCallback(() => {
        if (hostCreationInFlightRef.current || lobbyState?.matchId) return;
        hostCreationInFlightRef.current = true;
        setIsCreatingRoom(true);
        const code = generateRoomCode();
        void (async () => {
            try {
                if (wager > 0) {
                    const key = `room:${code}`;
                    reservedTeamUpRef.current.add(key);
                    await vault.ensureVaultAndReserve({ matchKey: key, entryFeeChips: wager });
                }
                const created = await createLobbyRoom({
                    roomCode: code,
                    matchType,
                    gameMode,
                    entryFee: wager,
                    joinPolicy: 'invite',
                });
                if (!created) {
                    const key = `room:${code}`;
                    if (reservedTeamUpRef.current.has(key)) {
                        reservedTeamUpRef.current.delete(key);
                        void vault.releaseMatchStake(key);
                    }
                    toast('Could not create TeamUp room. You may already have an active match.', 'error');
                }
            } catch (err: unknown) {
                const key = `room:${code}`;
                reservedTeamUpRef.current.delete(key);
                void vault.releaseMatchStake(key);
                const msg = err instanceof Error ? err.message : undefined;
                toast(msg || 'Match fee approval required to host a paid room.', 'error');
            } finally {
                hostCreationInFlightRef.current = false;
                setIsCreatingRoom(false);
            }
        })();
    }, [lobbyState?.matchId, wager, vault, createLobbyRoom, matchType, gameMode, toast]);

    const handleCreateAndHostTeamUp = useCallback(() => {
        if (hostCreationInFlightRef.current || lobbyState?.matchId) return;
        guard('teamup', async () => {
            if (hostCreationInFlightRef.current || lobbyState?.matchId) return;
            hostCreationInFlightRef.current = true;
            setIsCreatingRoom(true);
            const code = generateRoomCode();
            try {
                const session = await ensureAppSession({ context: 'teamup' });
                if (!session) {
                    toast('Sign-in cancelled. You must approve the request to host a squad room.', 'error');
                    return;
                }
                if (wager > 0) {
                    const compliant = await compliance.ensureCompliance(session);
                    if (!compliant) {
                        toast('Age 18+ and Terms confirmation required for paid matches.', 'error');
                        return;
                    }
                    const key = `room:${code}`;
                    reservedTeamUpRef.current.add(key);
                    await vault.ensureVaultAndReserve({ matchKey: key, entryFeeChips: wager });
                }
                setShowTeamUpOptions(true);
                const created = await createLobbyRoom({
                    roomCode: code,
                    matchType,
                    gameMode,
                    entryFee: wager,
                    joinPolicy: 'invite',
                });
                if (!created) {
                    const key = `room:${code}`;
                    if (reservedTeamUpRef.current.has(key)) {
                        reservedTeamUpRef.current.delete(key);
                        void vault.releaseMatchStake(key);
                    }
                    toast('Could not create TeamUp room. You may already have an active match.', 'error');
                }
            } catch (err: unknown) {
                const key = `room:${code}`;
                if (reservedTeamUpRef.current.has(key)) {
                    reservedTeamUpRef.current.delete(key);
                    void vault.releaseMatchStake(key);
                }
                const msg = err instanceof Error ? err.message : undefined;
                toast(msg || 'Match fee approval required to host a paid room.', 'error');
            } finally {
                hostCreationInFlightRef.current = false;
                setIsCreatingRoom(false);
            }
        });
    }, [guard, ensureAppSession, compliance, lobbyState?.matchId, wager, vault, createLobbyRoom, matchType, gameMode, toast]);

    const handleStartTeamUpMatch = useCallback(() => {
        void (async () => {
            if (lobbyState?.matchId) {
                const res = await startLobbyMatch();
                if (!res.ok) {
                    toast(res.error || 'Could not start match yet.', 'error');
                    return;
                }
            }
            setShowTeamUpOptions(false);
            onStartGame();
        })();
    }, [lobbyState?.matchId, startLobbyMatch, toast, onStartGame]);

    const handleLowerTeamUpFee = useCallback(() => {
        lowerEntryFee();
        const activeCode = lobbyState?.roomCode || roomId;
        const feeOrder = [10_000_000, 1_000_000, 500_000, 100_000, 10_000, 1_000, 500, 0];
        const cur = lobbyState?.entryFee ?? wager;
        const next = feeOrder.find((p) => p < cur);
        if (activeCode && next !== undefined) {
            const key = `room:${activeCode}`;
            if (next === 0) {
                reservedTeamUpRef.current.delete(key);
                void vault.releaseMatchStake(key).then((rel) => {
                    if (rel > 0) toast(`${rel.toLocaleString()} CHIPS returned to your Match Vault (0 gas).`, 'info');
                });
            } else {
                void vault.ensureVaultAndReserve({ matchKey: key, entryFeeChips: next });
            }
        }
    }, [lowerEntryFee, lobbyState?.roomCode, lobbyState?.entryFee, roomId, wager, vault, toast]);

    return {
        roomId,
        isLobbyConnected,
        isHost,
        isCreatingRoom,
        lobbyState,
        sendInvite,
        swapPlayers,
        kickPlayer,
        leaveGame,
        vault,
        compliance,
        showTeamUpOptions,
        setShowTeamUpOptions,
        showOfflineOptions,
        setShowOfflineOptions,
        isQuickMatchActive,
        hybridParams,
        embeddedHunt,
        huntExpired,
        searchId,
        pendingJoin,
        joinError,
        setJoinError,
        lastJoinRef,
        startPartyJoin,
        handleStartQuickMatch,
        handleStartTeamUp,
        handleCancelQuickMatch,
        handleFillWithQuickMatch,
        handleCloseTeamUp,
        handleHostTeamUp,
        handleCreateAndHostTeamUp,
        handleStartTeamUpMatch,
        handleLowerTeamUpFee,
    };
}
