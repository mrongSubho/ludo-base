"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import type { PlayerColor } from '@3077/engine/types';
import type { Player } from '@/hooks/useGameEngine';
import type { RematchOverlayState } from '@/app/components/MatchStatsOverlay';
import { getDisplayNameHelper } from '@/app/components/PlayerInfoRow';
import {
    REMATCH_TIMEOUT_MS,
    evaluateRematchOutcome,
    parseRematchPayload,
    type RematchVote,
} from '@3077/engine/rematch';

export interface RematchResolutionPlan {
    action: 'rematch_all' | 'hybrid_quick_search' | 'solo_quick_search';
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    playerCount: '1v1' | '2v2' | '4P';
    wager: number;
    acceptedWallets: string[];
    slotsNeeded: number;
    proposalId: string;
    startedMatchId?: string;
}

export function useBoardRematch(params: {
    players: Player[];
    myPlayer: Player | undefined;
    ownColor: PlayerColor | undefined;
    address: string | undefined;
    roomId: string | null;
    serverSeq: number;
    isBotMatch: boolean;
    spectatorMode: boolean;
    winner: string | null | undefined;
    matchId: string | undefined;
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    playerCount: '1v1' | '2v2' | '4P';
    wager: number;
    broadcastSocial: (type: 'REMATCH' | 'PROJECTILE' | 'EMOTE' | 'CHAT', payload?: Record<string, unknown>) => boolean;
    resetGame: () => void;
    onRematchResolved?: (plan: RematchResolutionPlan) => void;
}): {
    handleRematchClick: () => void;
    rematchOverlayState: RematchOverlayState | null;
} {
    const {
        players,
        myPlayer,
        ownColor,
        address,
        roomId,
        serverSeq,
        isBotMatch,
        spectatorMode,
        winner,
        matchId,
        gameMode,
        playerCount,
        wager,
        broadcastSocial,
        resetGame,
        onRematchResolved,
    } = params;

    const humanPlayers = useMemo(() => players.filter((p) => !p.isAi), [players]);
    const isOnlineMultiplayer =
        !isBotMatch &&
        !spectatorMode &&
        Boolean(roomId || serverSeq > 0) &&
        humanPlayers.length >= 2;

    const [rematchProposalId, setRematchProposalId] = useState<string | null>(null);
    const [rematchProposer, setRematchProposer] = useState<{ name: string; color: PlayerColor } | null>(null);
    const [rematchVotes, setRematchVotes] = useState<Partial<Record<PlayerColor, RematchVote>>>({});
    const [rematchDeadlineAt, setRematchDeadlineAt] = useState<number | null>(null);
    const [rematchSecondsLeft, setRematchSecondsLeft] = useState(0);
    const [rematchStatusUI, setRematchStatusUI] = useState<'idle' | 'searching' | 'starting' | 'declined'>('idle');
    const [rematchStatusMsg, setRematchStatusMsg] = useState<string | null>(null);
    const rematchResolvedIdRef = useRef<string | null>(null);
    const rematchVotesRef = useRef<Partial<Record<PlayerColor, RematchVote>>>({});
    rematchVotesRef.current = rematchVotes;
    const rematchProposalIdRef = useRef<string | null>(null);
    rematchProposalIdRef.current = rematchProposalId;

    useEffect(() => {
        if (!winner) {
            setRematchProposalId(null);
            setRematchProposer(null);
            setRematchVotes({});
            setRematchDeadlineAt(null);
            setRematchSecondsLeft(0);
            setRematchStatusUI('idle');
            setRematchStatusMsg(null);
            rematchResolvedIdRef.current = null;
        }
    }, [winner]);

    useEffect(() => {
        if (!isOnlineMultiplayer || !winner) return;
        const onRematchSignal = (ev: Event) => {
            const sig = parseRematchPayload((ev as CustomEvent).detail);
            if (!sig) return;
            if (matchId && sig.matchId && sig.matchId !== matchId) return;

            if (sig.kind === 'started' && sig.newMatchId) {
                // Never redirect or launch a rematch unless the local player explicitly accepted.
                if (!ownColor || rematchVotesRef.current[ownColor] !== 'accepted') return;
                if (rematchProposalIdRef.current && sig.proposalId !== rematchProposalIdRef.current) return;
                const startKey = `${sig.proposalId}:started`;
                if (rematchResolvedIdRef.current === startKey) return;
                rematchResolvedIdRef.current = startKey;
                setRematchStatusUI('starting');
                setRematchStatusMsg('Starting rematch table...');
                onRematchResolved?.({
                    action: 'rematch_all',
                    gameMode,
                    playerCount,
                    wager,
                    acceptedWallets: [],
                    slotsNeeded: 0,
                    proposalId: sig.proposalId,
                    startedMatchId: sig.newMatchId,
                });
                return;
            }

            // Never allow any remote signal to spoof the local player's own vote.
            if (ownColor && sig.color === ownColor) return;

            if (sig.kind === 'propose') {
                setRematchProposalId((cur) => {
                    if (!cur) {
                        const seatPlayer = players.find((p) => p.color === sig.color);
                        setRematchProposer({
                            name: sig.actor || (seatPlayer ? getDisplayNameHelper(seatPlayer) : sig.color),
                            color: sig.color,
                        });
                        setRematchDeadlineAt(Date.now() + REMATCH_TIMEOUT_MS);
                        setRematchSecondsLeft(Math.ceil(REMATCH_TIMEOUT_MS / 1000));
                        setRematchStatusUI('idle');
                        setRematchStatusMsg(null);
                        return sig.proposalId;
                    }
                    return cur;
                });
                setRematchVotes((prev) => ({ ...prev, [sig.color]: 'accepted' }));
                return;
            }

            if (sig.kind === 'accept' || sig.kind === 'decline') {
                setRematchVotes((prev) => ({
                    ...prev,
                    [sig.color]: sig.kind === 'accept' ? 'accepted' : 'declined',
                }));
            }
        };

        window.addEventListener('ludo-rematch', onRematchSignal);
        return () => window.removeEventListener('ludo-rematch', onRematchSignal);
    }, [isOnlineMultiplayer, winner, matchId, ownColor, players, gameMode, playerCount, wager, onRematchResolved]);

    const rematchExpired = rematchDeadlineAt !== null && rematchSecondsLeft === 0;
    useEffect(() => {
        if (!rematchDeadlineAt) return;
        const update = () => {
            const left = Math.max(0, Math.ceil((rematchDeadlineAt - Date.now()) / 1000));
            setRematchSecondsLeft(left);
        };
        update();
        const timer = window.setInterval(update, 400);
        return () => window.clearInterval(timer);
    }, [rematchDeadlineAt]);

    useEffect(() => {
        if (!isOnlineMultiplayer || !winner || !rematchProposalId) return;
        if (rematchResolvedIdRef.current === rematchProposalId) return;

        const res = evaluateRematchOutcome({
            votes: rematchVotes,
            humanColors: humanPlayers.map((p) => p.color),
            myColor: ownColor,
            playerCount,
            expired: rematchExpired,
        });

        if (res.outcome === 'pending') return;
        rematchResolvedIdRef.current = rematchProposalId;

        const acceptedWallets = res.acceptedColors
            .map((c) => players.find((p) => p.color === c)?.walletAddress?.toLowerCase())
            .filter((w): w is string => Boolean(w));

        if (res.outcome === 'declined') {
            setRematchStatusUI('declined');
            setRematchStatusMsg('Rematch declined');
            return;
        }

        const resolvedAction: RematchResolutionPlan['action'] =
            res.outcome === 'all_accepted' ? 'rematch_all' : res.outcome;

        if (resolvedAction === 'rematch_all') {
            setRematchStatusUI('starting');
            setRematchStatusMsg('All players accepted · launching rematch...');
        } else {
            setRematchStatusUI('searching');
            setRematchStatusMsg(
                resolvedAction === 'hybrid_quick_search'
                    ? `Opponent declined · filling ${res.slotsNeeded} seat${res.slotsNeeded > 1 ? 's' : ''} (${gameMode.toUpperCase()} · ${playerCount})...`
                    : `Opponent declined · searching ${gameMode.toUpperCase()} ${playerCount}...`,
            );
        }

        const t = window.setTimeout(() => {
            onRematchResolved?.({
                action: resolvedAction,
                gameMode,
                playerCount,
                wager,
                acceptedWallets,
                slotsNeeded: res.slotsNeeded,
                proposalId: rematchProposalId,
            });
        }, 450);
        return () => window.clearTimeout(t);
    }, [
        isOnlineMultiplayer,
        winner,
        rematchProposalId,
        rematchVotes,
        rematchExpired,
        humanPlayers,
        ownColor,
        playerCount,
        players,
        gameMode,
        wager,
        onRematchResolved,
    ]);

    const handleRematchClick = useCallback(() => {
        if (!isOnlineMultiplayer) {
            resetGame();
            return;
        }
        if (!ownColor || rematchProposalId) return;
        const proposalId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `rematch-${Date.now()}`;
        const actor = myPlayer ? getDisplayNameHelper(myPlayer) : ownColor;
        setRematchProposalId(proposalId);
        setRematchProposer({ name: actor, color: ownColor });
        setRematchVotes({ [ownColor]: 'accepted' });
        setRematchDeadlineAt(Date.now() + REMATCH_TIMEOUT_MS);
        setRematchSecondsLeft(Math.ceil(REMATCH_TIMEOUT_MS / 1000));
        setRematchStatusUI('idle');
        setRematchStatusMsg(null);
        broadcastSocial('REMATCH', {
            kind: 'propose',
            proposalId,
            matchId,
            roomCode: roomId ?? undefined,
            color: ownColor,
            wallet: address?.toLowerCase(),
            actor,
            t: Date.now(),
        });
    }, [isOnlineMultiplayer, resetGame, ownColor, rematchProposalId, myPlayer, broadcastSocial, matchId, roomId, address]);

    const handleRespondRematch = useCallback(
        (accept: boolean) => {
            if (!rematchProposalId || !ownColor) return;
            setRematchVotes((prev) => ({ ...prev, [ownColor]: accept ? 'accepted' : 'declined' }));
            broadcastSocial('REMATCH', {
                kind: accept ? 'accept' : 'decline',
                proposalId: rematchProposalId,
                matchId,
                roomCode: roomId ?? undefined,
                color: ownColor,
                wallet: address?.toLowerCase(),
                actor: myPlayer ? getDisplayNameHelper(myPlayer) : ownColor,
                t: Date.now(),
            });
        },
        [rematchProposalId, ownColor, broadcastSocial, matchId, roomId, address, myPlayer],
    );

    const rematchOverlayState: RematchOverlayState | null = useMemo(() => {
        if (!isOnlineMultiplayer || !rematchProposalId) return null;
        const totalHumans = humanPlayers.length;
        const acceptedCount = humanPlayers.filter((p) => rematchVotes[p.color] === 'accepted').length;
        const myVote: 'pending' | 'accepted' | 'declined' = ownColor
            ? rematchVotes[ownColor] ?? 'pending'
            : 'pending';
        const status: RematchOverlayState['status'] =
            rematchStatusUI !== 'idle'
                ? rematchStatusUI
                : rematchProposer?.color === ownColor
                  ? 'proposing'
                  : 'invited';
        return {
            status,
            proposerName: rematchProposer?.name,
            secondsLeft: rematchSecondsLeft,
            acceptedCount,
            totalHumans,
            myVote,
            statusMessage: rematchStatusMsg ?? undefined,
            onAccept: () => handleRespondRematch(true),
            onDecline: () => handleRespondRematch(false),
        };
    }, [
        isOnlineMultiplayer,
        rematchProposalId,
        humanPlayers,
        rematchVotes,
        ownColor,
        rematchStatusUI,
        rematchProposer,
        rematchSecondsLeft,
        rematchStatusMsg,
        handleRespondRematch,
    ]);

    return { handleRematchClick, rematchOverlayState };
}
