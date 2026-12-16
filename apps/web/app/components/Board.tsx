/* eslint-disable @typescript-eslint/no-explicit-any -- lint burn-down quarantine 2026-09-23 */
import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion, useMotionValue, animate } from 'framer-motion';
import { LuSend } from 'react-icons/lu';
import Leaderboard from './Leaderboard';
import PlayerProfileSheet from './PlayerProfileSheet';
import { PlayerColor, PowerType, PowerItem, type GameState } from '@3077/engine/types';
import { getTeammateColor } from '@3077/engine/gameLogic';
import { getBoardProfile, getLegalTokenIndices, isHomeGateLocked, isTop2PodiumMode, resolveBoardVariant, type EngineGameState } from '@3077/engine/core';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import {
    assignCornersForShape,
    buildPathCellsDynamic,
    shufflePlayers, ColorCorner
} from '@3077/engine/boardLayout';
import { useGameEngine, Player } from '@/hooks/useGameEngine';
import { useTeamUp } from '@/hooks/useTeamUp';
import { useElementSize } from '@/hooks/useElementSize';
import { useStableBoardBox } from '@/hooks/useStableBoardBox';
import { usePresentedGameState } from '@/hooks/usePresentedGameState';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { usePreferences } from '@/hooks/usePreferences';
import { resolveDiceThemeId } from '@3077/tokens/diceVisuals';

// Modular Components
import { HomeBlock } from './BoardHome';
import { BoardTokens, type BoardTransitStatus } from './BoardTokens';
import { BoardGrid } from './BoardGrid';
import { SnakesBoard } from './snakes/SnakesBoard';
import type { SnakesVisualTheme } from './snakes/SnakesOverlaySvg';
import {
    AfkReclaimBar,
    FirstPlacePodiumBanner,
    KickedAlertModal,
    NameOverlay,
} from './BoardOverlays';
import { BoardTerminalHud, useBoardLayoutRotation } from './board/BoardTerminalHud';
import { BoardReconnectOverlay } from './board/BoardReconnectOverlay';
import { isSeatInTier1Afk, isSeatPermanentlyLocked } from '@3077/engine/afkPolicy';
import { useClientPresence } from '@/hooks/useClientPresence';
import { ChatIcon } from './icons';
import { MatchStatsOverlay } from './MatchStatsOverlay';
import {
    deriveMatchFeedEvent,
    formatPrimaryTurnLine,
    type CombatFeedLine,
} from '@3077/engine/matchFeed';
import { derivePowerVfxEvents, type PowerVfxEvent } from '@3077/engine/powerVfx';
import {
    resolveDisplayedTurnRolls,
    updateTurnRollHistory,
    type TurnRollHistoryState,
} from '@3077/tokens/diceVisuals';
import {
    computeMovePreview,
    computeSingleLegalMovePreview,
    type MovePreviewTarget,
} from '@3077/engine/movePreview';
import { prefersReducedMotion } from '@3077/client/motion';
import { usePoolClaim } from '@/hooks/useChipsPool';
import { EmoteTray } from './EmoteTray';
import { PowerInventoryDock } from './PowerInventoryDock';
import { EmojiPickerPopover } from './EmojiPicker';
import { RichChatField } from './RichChatField';
import { encodeChatDraft, insertDraftEmote, retainChatDraftEmotes, isEmoteId, type ChatDraftEmote, type EmoteEvent, type EmoteId } from '@3077/tokens/emotes';
import { BoardProjectileLayer } from './BoardProjectileLayer';
import type { ChatEvent } from '@3077/client/chat';
import { clampChatText } from '@3077/client/chat';
import { getHopSamples } from '@3077/client/perf/budget';
import { installPerfDebugHook } from '@3077/client/perf/report';
import { PlayerRow, getDisplayNameHelper } from './PlayerInfoRow';
import dynamic from 'next/dynamic';
import type { CombatLogEvent } from './desktop/CommandDeckRightWing';
import { useIsDesktop } from '@/hooks/useIsDesktop';

const CommandDeckShell = dynamic(() => import('./desktop/CommandDeckShell'), { ssr: false });

export interface DesktopDeckBridgeProps {
    roomCode?: string | null;
    matchId?: string | null;
    spectators?: number;
    matchConnectionStatus?: string;
    onReturnToLanding?: () => void;
    onOpenSettings?: () => void;
    onRequestExit?: () => void;
    streamNode?: React.ReactNode;
    externalRightWing?: React.ReactNode;
}

// Modular Hooks
import { useBoardLayout } from '@/hooks/useBoardLayout';
import { useBoardAudio } from '@/hooks/useBoardAudio';
import { useBoardRematch, type RematchResolutionPlan } from '@/hooks/useBoardRematch';
import { useBoardSocialEvents } from '@/hooks/useBoardSocialEvents';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { computeTransitionLandingDelays } from '@3077/engine/audio/boardAudioState';

export type { RematchResolutionPlan };

export default function Board({
    showLeaderboard = false,
    onToggleLeaderboard,
    playerCount = '4P',
    gameMode = 'power',
    isBotMatch = false,
    onOpenProfile,
    initialPlayers,
    initialColorCorner,
    initialGameState,
    spectatorMode = false,
    externalGameState,
    wager = 0,
    poolId = null,
    botDifficulty = 'pro',
    onExitMatch,
    onInspectInLiveArena,
    onOpenChat: _onOpenChat,
    onRematchResolved,
    desktopDeck,
}: {
    showLeaderboard?: boolean;
    onToggleLeaderboard?: (show: boolean) => void;
    playerCount?: '1v1' | '4P' | '2v2';
    gameMode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    isBotMatch?: boolean;
    onOpenProfile?: (address: string) => void;
    initialPlayers?: Player[];
    initialColorCorner?: ColorCorner;
    initialGameState?: import('@3077/engine/types').GameState;
    spectatorMode?: boolean;
    externalGameState?: import('@3077/engine/types').GameState;
    wager?: number;
    /** MatchPool id for paid online matches (CHIPS claim). */
    poolId?: `0x${string}` | null;
    botDifficulty?: import('@3077/engine/types').BotDifficulty;
    onExitMatch?: () => void;
    /** Jump straight to Live Arena spectator view when a seat is permanently kicked. */
    onInspectInLiveArena?: () => void;
    /** Open in-match chat / messages. */
    onOpenChat?: () => void;
    /** Online post-match rematch vote resolved (all accepted or quick-search fallback). */
    onRematchResolved?: (plan: RematchResolutionPlan) => void;
    desktopDeck?: DesktopDeckBridgeProps;
}) {
    const isDesktop = useIsDesktop();
    // Effective identity (wallet or guest id) so guests resolve as human.
    const { address } = useCurrentUser();
    const { roomId, participants, broadcastSocial, serverSeq, roomStatus, roomError, matchConnectionStatus, retryRoom, leaveGame, roomResyncCount } = useTeamUp();
    const { preferences } = usePreferences();
    const themeId = resolveDiceThemeId(preferences?.theme);
    const reduced = useReducedMotion();
    const {
        claim: claimChips,
        claimable: onchainClaimable,
        isPending: claimBusy,
        error: claimError,
        configured: claimConfigured,
        secondsLeft,
    } = usePoolClaim(poolId);
    // In-match lobby chat: compact composer + seat bubbles
    const [chatOpen, setChatOpen] = React.useState(false);
    const [chatDraft, setChatDraft] = React.useState('');
    const [chatDraftEmotes, setChatDraftEmotes] = React.useState<ChatDraftEmote[]>([]);
    const [chatEmojiOpen, setChatEmojiOpen] = React.useState(false);
    const [teamChatOnly, setTeamChatOnly] = React.useState(false);

    // Q2 device-pass hook on the live board: `await __ludoPerf.markdown()`
    React.useEffect(() => {
        installPerfDebugHook(getHopSamples);
    }, []);

    const [boardConfig, setBoardConfig] = useState(() => {
        if (initialPlayers && initialColorCorner) {
            return {
                players: initialPlayers,
                colorCorner: initialColorCorner
            };
        }
        const cc = assignCornersForShape(playerCount as '1v1' | '2v2' | '4P', gameMode);
        // MM-15: `shufflePlayers` is the OFFLINE seeding path — it invents a
        // random table. Reaching it in a networked match means the roster never
        // arrived, and the old code silently rendered that invented table: one
        // device showed the real players, the other showed random bots, and
        // neither could reconcile a turn. Say so instead of hiding it.
        console.warn(
            `🎲 [Board] no roster supplied — seeding a local table (isBotMatch=${isBotMatch}). ` +
            'In a networked match this means START_GAME arrived without initialBoardConfig.',
        );
        const generatedPlayers = shufflePlayers(playerCount, isBotMatch, cc) as Player[];
        return {
            players: generatedPlayers,
            colorCorner: cc
        };
    });

    useEffect(() => {
        if (initialPlayers && initialColorCorner) {
            setBoardConfig({
                players: initialPlayers,
                colorCorner: initialColorCorner
            });
        }
    }, [initialPlayers, initialColorCorner]);

    const { players, colorCorner } = boardConfig;
    const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
    const [watchingAfterFirstPlace, setWatchingAfterFirstPlace] = useState(false);
    const [isShaking, setIsShaking] = useState(false);
    const [nukeShaking, setNukeShaking] = useState(false);
    const [feedEvent, setFeedEvent] = useState<CombatFeedLine | null>(null);
    const [powerVfxEvents, setPowerVfxEvents] = useState<PowerVfxEvent[]>([]);
    const [bustState, setBustState] = useState<{ color: PlayerColor; key: number } | null>(null);
    const [turnRollHistory, setTurnRollHistory] = useState<TurnRollHistoryState>(() => ({
        player: 'green',
        rolls: [],
        nextId: 0,
    }));
    const prevStateRef = useRef<GameState | null>(null);
    const feedSeqRef = useRef(0);
    const vfxSeqRef = useRef(0);
    const feedTimerRef = useRef<number | null>(null);
    const pendingTimeoutsRef = useRef<number[]>([]);

    const initialBoardVariant = initialGameState?.boardVariant ?? resolveBoardVariant(gameMode, playerCount);
    const pathCells = React.useMemo(() => buildPathCellsDynamic(colorCorner, initialBoardVariant), [colorCorner, initialBoardVariant]);

    const engine = useGameEngine({
        initialPlayers: players,
        playerCount,
        gameMode,
        isBotMatch,
        botDifficulty,
        colorCorner,
        pathCells,
        setBoardConfig,
        wager,
        initialGameState,
    });

    const authoritativeGameState = (spectatorMode && externalGameState) ? externalGameState : engine.gameState;
    const { presentedState: localGameState, barrier: animationBarrier } = usePresentedGameState({
        authoritativeState: authoritativeGameState,
        colorCorner,
        themeId,
        resyncVersion: roomResyncCount,
    });
    const liveBoardVariant = localGameState.boardVariant ?? resolveBoardVariant(gameMode, playerCount);
    const liveProfile = getBoardProfile(liveBoardVariant);
    const renderedPathCells = React.useMemo(() => buildPathCellsDynamic(colorCorner, liveBoardVariant), [colorCorner, liveBoardVariant]);
    const {
        handleRoll,
        handleTokenClick,
        handleUsePower,
        resetGame,
        cancelAfk,
        updateLocalPresence,
        sendRoomIntent,
        roomAuthority,
        getRoomServerNow,
        matchAuthorityMode,
        lxpGain,
    } = engine;

    // Sync board roster & corner mapping whenever authoritative online state delivers initialBoardConfig.
    useEffect(() => {
        if (isBotMatch) return;
        const authCfg = authoritativeGameState?.initialBoardConfig;
        if (!authCfg?.players?.length || !authCfg?.colorCorner) return;
        setBoardConfig((cur) => {
            const sameCorners =
                cur.colorCorner.green === authCfg.colorCorner.green &&
                cur.colorCorner.red === authCfg.colorCorner.red &&
                cur.colorCorner.yellow === authCfg.colorCorner.yellow &&
                cur.colorCorner.blue === authCfg.colorCorner.blue;
            const sameRoster =
                cur.players.length === authCfg.players.length &&
                cur.players.every(
                    (p, i) =>
                        p.color === authCfg.players[i]?.color &&
                        (p.walletAddress ?? '') === (authCfg.players[i]?.walletAddress ?? '') &&
                        Boolean(p.isAi) === Boolean(authCfg.players[i]?.isAi),
                );
            if (sameCorners && sameRoster) return cur;
            return {
                players: authCfg.players as Player[],
                colorCorner: authCfg.colorCorner,
            };
        });
    }, [isBotMatch, authoritativeGameState?.initialBoardConfig]);

    const canUsePowers = matchAuthorityMode === 'room' || (engine as any).isAuthority !== false;
    const [targeting, setTargeting] = useState<{ type: PowerType } | null>(null);

    const { boardRotationDeg, counterRotationDeg, uiSlots } = useBoardLayout({
        players,
        colorCorner,
        address: spectatorMode ? undefined : address,
        participants,
        setBoardConfig
    });

    useEffect(() => {
        return () => {
            if (feedTimerRef.current !== null) window.clearTimeout(feedTimerRef.current);
            pendingTimeoutsRef.current.forEach((id) => window.clearTimeout(id));
            pendingTimeoutsRef.current = [];
        };
    }, []);

    useEffect(() => {
        const prev = prevStateRef.current;
        prevStateRef.current = localGameState;
        if (!prev) return;

        setTurnRollHistory((cur) => updateTurnRollHistory(cur, prev, localGameState));

        const ownPlayerColor =
            (players.find((p) => address && p.walletAddress?.toLowerCase() === address.toLowerCase()) ||
                players.find((p) => !p.isAi))?.color;

        const nextFeed = deriveMatchFeedEvent(prev, localGameState, {
            myColor: ownPlayerColor,
            playerCount,
            colorCorner,
            spectatorMode,
        });
        if (nextFeed) {
            const nextId = ++feedSeqRef.current;
            setFeedEvent({ ...nextFeed, id: nextId });
            if (feedTimerRef.current !== null) window.clearTimeout(feedTimerRef.current);
            feedTimerRef.current = window.setTimeout(() => {
                setFeedEvent((cur) => (cur?.id === nextId ? null : cur));
            }, 4600);

            if (nextFeed.tone === 'capture' && !prefersReducedMotion()) {
                const captureDelay = computeTransitionLandingDelays(
                    prev,
                    localGameState,
                    colorCorner,
                    themeId,
                    false,
                ).captureDelayMs;
                const triggerShake = () => {
                    setIsShaking(true);
                    const t = window.setTimeout(() => setIsShaking(false), 480);
                    pendingTimeoutsRef.current.push(t);
                };
                if (captureDelay <= 0) {
                    triggerShake();
                } else {
                    const startT = window.setTimeout(triggerShake, captureDelay);
                    pendingTimeoutsRef.current.push(startT);
                }
            }
            if (nextFeed.tone === 'bust') {
                setBustState((cur) => ({ color: prev.currentPlayer, key: (cur?.key ?? 0) + 1 }));
            }
        }

        const vfxItems = derivePowerVfxEvents(prev, localGameState, colorCorner, playerCount);
        if (vfxItems.length > 0) {
            const stamped = vfxItems.map((item) => ({ ...item, id: ++vfxSeqRef.current }) as PowerVfxEvent);
            setPowerVfxEvents((cur) => [...cur, ...stamped]);
            stamped.forEach((ev) => {
                const ttl = ev.kind === 'nuke' ? 2500 : ev.kind === 'teleport' ? 1500 : 1200;
                const clearTimer = window.setTimeout(() => {
                    setPowerVfxEvents((cur) => cur.filter((x) => x.id !== ev.id));
                }, ttl);
                pendingTimeoutsRef.current.push(clearTimer);

                if (ev.kind === 'nuke' && !prefersReducedMotion()) {
                    const startShake = window.setTimeout(() => {
                        setNukeShaking(true);
                        const endShake = window.setTimeout(() => setNukeShaking(false), 540);
                        pendingTimeoutsRef.current.push(endShake);
                    }, 880);
                    pendingTimeoutsRef.current.push(startShake);
                }
            });
        }
    }, [localGameState, players, address, playerCount, colorCorner, spectatorMode, themeId]);

    // Timer Animation Logic
    const turnTotalSecs = Math.max(1, Math.round((localGameState.turnDurationMs ?? 15000) / 1000));
    const smoothProgress = useMotionValue(Math.min(1, Math.max(0, localGameState.timeLeft / turnTotalSecs)));
    const prevPhaseKeyRef = useRef(`${localGameState.currentPlayer}|${localGameState.turnPhaseKind ?? ''}|${turnTotalSecs}`);
    const pointRotation = useBoardLayoutRotation(smoothProgress);

    useEffect(() => {
        const phaseKey = `${localGameState.currentPlayer}|${localGameState.turnPhaseKind ?? ''}|${turnTotalSecs}`;
        if (prevPhaseKeyRef.current !== phaseKey) {
            smoothProgress.set(Math.min(1, Math.max(0, localGameState.timeLeft / turnTotalSecs)));
            prevPhaseKeyRef.current = phaseKey;
        }
        animate(smoothProgress, Math.min(1, Math.max(0, localGameState.timeLeft / turnTotalSecs)), { duration: 1, ease: "linear" });
    }, [localGameState.timeLeft, localGameState.currentPlayer, localGameState.turnPhaseKind, turnTotalSecs, smoothProgress]);

    const activeColor = {
        green: 'var(--ludo-green)',
        red: 'var(--ludo-red)',
        blue: 'var(--ludo-blue)',
        yellow: 'var(--ludo-yellow)'
    }[localGameState.currentPlayer] || 'var(--ludo-muted)';

    const baseMyPlayer = players.find(p => address && p.walletAddress?.toLowerCase() === address.toLowerCase()) || players.find(p => !p.isAi);
    const isPassAndPlay =
        !spectatorMode &&
        !isBotMatch &&
        matchAuthorityMode === 'offline' &&
        players.length > 1 &&
        players.every((p) => !p.isAi);
    const myPlayer = isPassAndPlay
        ? (players.find((p) => p.color === localGameState.currentPlayer) ?? baseMyPlayer)
        : baseMyPlayer;
    const isPresentationSynced =
        spectatorMode ||
        (localGameState.currentPlayer === authoritativeGameState.currentPlayer &&
            localGameState.gamePhase === authoritativeGameState.gamePhase &&
            (localGameState.diceValue ?? null) === (authoritativeGameState.diceValue ?? null) &&
            Boolean(localGameState.isRolling) === Boolean(authoritativeGameState.isRolling));
    const myAfk = myPlayer?.color ? localGameState.afkStats?.[myPlayer.color] : undefined;
    const isMeTier1Afk = Boolean(
        !spectatorMode &&
            !localGameState.winner &&
            !localGameState.abortReason &&
            myPlayer?.color &&
            isSeatInTier1Afk(myAfk),
    );
    const isMeKicked = Boolean(
        !spectatorMode &&
            !localGameState.winner &&
            !localGameState.abortReason &&
            myPlayer?.color &&
            isSeatPermanentlyLocked(myAfk),
    );

    useClientPresence({
        enabled: Boolean(
            !spectatorMode &&
                !localGameState.winner &&
                !localGameState.abortReason &&
                myPlayer?.color &&
                !isMeKicked,
        ),
        myColor: myPlayer?.color,
        matchAuthorityMode,
        roomAuthority,
        sendRoomIntent,
        onLocalPresenceChange: updateLocalPresence,
    });

    useBoardAudio({
        gameState: localGameState,
        players,
        myColor: myPlayer?.color,
        playerCount,
        colorCorner,
        spectatorMode,
        isPassAndPlay,
        getServerNow: getRoomServerNow,
    });

    const [areaRef, areaSize] = useElementSize<HTMLDivElement>();
    const stableBox = useStableBoardBox(areaSize);
    const boardSquarePx = stableBox?.square;
    const turnColor = localGameState.currentPlayer as PlayerColor;
    const ownColor = myPlayer?.color;

    const {
        emoteFloats,
        setEmoteFloats,
        projectiles,
        chatBubbles,
        setChatBubbles,
        handleThrowProjectile,
    } = useBoardSocialEvents({
        ownColor,
        address,
        broadcastSocial,
    });

    const sendChat = React.useCallback(() => {
        const text = clampChatText(encodeChatDraft(chatDraft, chatDraftEmotes));
        if (!text || !ownColor) return;
        const ev: ChatEvent = { text, color: ownColor, audience: teamChatOnly ? 'team' : 'all', t: Date.now() };
        setChatDraftEmotes([]);
        setChatBubbles((b) => [...b.slice(-3), ev]);
        broadcastSocial('CHAT', {
            text,
            color: ownColor,
            audience: teamChatOnly ? 'team' : 'all',
            t: ev.t,
        });
        setChatDraft('');
        setChatOpen(false);
    }, [chatDraft, chatDraftEmotes, ownColor, teamChatOnly, broadcastSocial, setChatBubbles]);

    const opponentSeats = React.useMemo(
        () =>
            players
                .filter((p) => Boolean(ownColor) && p.color !== ownColor)
                .map((p) => ({ color: p.color, name: getDisplayNameHelper(p) })),
        [players, ownColor],
    );
    const isMyTurn = !!ownColor && turnColor === ownColor;
    const showInventory = gameMode === 'power' && !spectatorMode && !!ownColor && canUsePowers;
    const liveInventory: PowerItem[] = showInventory
        ? ((localGameState.playerPowers?.[ownColor!] || []).filter((p: PowerItem) => p.expiresAt > Date.now()))
        : [];
    const groupedInventory = (['boost', 'shield', 'teleport', 'nuke'] as PowerType[])
        .map(t => {
            const items = liveInventory.filter(p => p.type === t);
            return {
                type: t,
                count: items.length,
                soonest: items.length ? Math.min(...items.map(p => p.expiresAt)) : 0,
            };
        });
    const canSpend = showInventory && isMyTurn && localGameState.gamePhase === 'rolling' && !localGameState.powerSpentThisTurn;
    useEffect(() => {
        setTargeting(null);
    }, [localGameState.currentPlayer, localGameState.gamePhase]);

    const { handleRematchClick, rematchOverlayState } = useBoardRematch({
        players,
        myPlayer,
        ownColor,
        address,
        roomId,
        serverSeq,
        isBotMatch,
        spectatorMode,
        winner: localGameState.winner,
        matchId: localGameState.matchId,
        gameMode,
        playerCount,
        wager,
        broadcastSocial,
        resetGame,
        onRematchResolved,
    });

    const effectiveMyDice =
        ownColor && localGameState.diceValue !== null && localGameState.diceValue !== undefined
            ? Number(localGameState.diceValue)
            : null;
    const myTokensInHome = ownColor
        ? (localGameState.positions?.[ownColor] || []).filter((pos: number) => Number(pos) === -1).length
        : 0;
    const primaryTurnLine = React.useMemo(
        () =>
            formatPrimaryTurnLine({
                currentPlayer: localGameState.currentPlayer,
                gamePhase: localGameState.gamePhase,
                diceValue: localGameState.diceValue ?? null,
                myColor: ownColor,
                spectatorMode,
                targeting: targeting?.type ?? null,
                activeBoost: localGameState.activeBoost,
                boostPendingDice: localGameState.boostPendingDice ?? null,
                winner: localGameState.winner ?? null,
                myTokensInHome,
                effectiveMyDice,
            }),
        [
            localGameState.currentPlayer,
            localGameState.gamePhase,
            localGameState.diceValue,
            ownColor,
            spectatorMode,
            targeting,
            localGameState.activeBoost,
            localGameState.boostPendingDice,
            localGameState.winner,
            myTokensInHome,
            effectiveMyDice,
        ],
    );
    const spendPower = (type: PowerType) => {
        if (!canSpend || !ownColor) return;
        if (type === 'nuke' || type === 'teleport') {
            setTargeting(cur => {
                const next = cur?.type === type ? null : { type };
                getSoundEngine().play(next ? 'power_arm_target' : 'power_disarm');
                return next;
            });
            return;
        }
        setTargeting(null);
        handleUsePower(ownColor, type);
    };
    const spendTargeted = (color: PlayerColor, idx: number) => {
        if (targeting && ownColor && color === ownColor) {
            handleUsePower(ownColor, targeting.type, idx);
        }
        setTargeting(null);
    };

    const [hoveredMoveToken, setHoveredMoveToken] = useState<{ color: PlayerColor; index: number } | null>(null);
    const [transitStatus, setTransitStatus] = useState<BoardTransitStatus>({ finishingKeys: [], returningYardKeys: [] });
    useEffect(() => {
        setHoveredMoveToken(null);
    }, [localGameState.gamePhase, localGameState.currentPlayer, localGameState.diceValue, targeting]);

    const activeMovePreview: MovePreviewTarget | null = React.useMemo(() => {
        if (spectatorMode || targeting || localGameState.gamePhase !== 'moving') return null;
        if (hoveredMoveToken) {
            return computeMovePreview({
                state: localGameState,
                color: hoveredMoveToken.color,
                tokenIndex: hoveredMoveToken.index,
                colorCorner,
                playerCount,
            });
        }
        return computeSingleLegalMovePreview({
            state: localGameState,
            myColor: ownColor,
            colorCorner,
            playerCount,
        });
    }, [spectatorMode, targeting, localGameState, hoveredMoveToken, colorCorner, playerCount, ownColor]);

    const displayedTurnRolls = resolveDisplayedTurnRolls(
        turnRollHistory.player === localGameState.currentPlayer ? turnRollHistory.rolls : [],
        localGameState.consecutiveSixes,
    );

    // ─── Desktop Command Deck Bridge (live game loop ↔ 3-column cockpit) ───
    const teammateTurn = playerCount === '2v2' ? getTeammateColor(turnColor, '2v2') : null;
    const selfAllHome = (localGameState.positions?.[turnColor] || []).every((p: number) => Number(p) === liveProfile.finishIndex);
    const activeControlColor: PlayerColor =
        liveBoardVariant !== 'snakes10' && selfAllHome && teammateTurn ? teammateTurn : turnColor;
    const effectiveDeckDice =
        localGameState.diceValue !== null && localGameState.diceValue !== undefined
            ? Number(localGameState.diceValue)
            : null;
    const legalTokenIndices = React.useMemo(() => {
        if (!isMyTurn || localGameState.gamePhase !== 'moving' || effectiveDeckDice === null) return [];
        const gateLocked =
            liveBoardVariant === 'snakes10'
                ? false
                : isHomeGateLocked(localGameState as unknown as EngineGameState, activeControlColor);
        return getLegalTokenIndices(
            localGameState.positions,
            activeControlColor,
            effectiveDeckDice,
            colorCorner,
            liveBoardVariant,
            gateLocked,
        );
    }, [isMyTurn, localGameState, activeControlColor, effectiveDeckDice, colorCorner, liveBoardVariant]);

    const canRollDesktop =
        isMyTurn &&
        !myPlayer?.isAi &&
        !localGameState.afkStats?.[turnColor]?.isKicked &&
        localGameState.gamePhase === 'rolling' &&
        localGameState.diceValue === null &&
        !localGameState.isRolling;

    const [combatEvents, setCombatEvents] = React.useState<CombatLogEvent[]>([
        { id: 'init', type: 'turn', message: 'Arena match engine initialized', time: Date.now() },
    ]);
    const prevLogSnapRef = React.useRef<{
        turn?: string;
        dice?: number | null;
        capture?: string | null;
        winner?: string | null;
        snakesKey?: string | null;
        ctfSeq?: number | null;
    }>({});

    React.useEffect(() => {
        const prev = prevLogSnapRef.current;
        const nextEntries: CombatLogEvent[] = [];
        const now = Date.now();
        if (prev.turn && prev.turn !== localGameState.currentPlayer) {
            nextEntries.push({
                id: `turn-${now}-${localGameState.currentPlayer}`,
                type: 'turn',
                message: `Turn passed to ${localGameState.currentPlayer.toUpperCase()}`,
                time: now,
            });
        }
        if (localGameState.diceValue !== null && localGameState.diceValue !== prev.dice) {
            nextEntries.push({
                id: `roll-${now}-${localGameState.currentPlayer}-${localGameState.diceValue}`,
                type: 'roll',
                message: `${localGameState.currentPlayer.toUpperCase()} rolled ${localGameState.diceValue}`,
                time: now,
            });
        }
        if (localGameState.captureMessage && localGameState.captureMessage !== prev.capture) {
            nextEntries.push({
                id: `cap-${now}`,
                type: 'capture',
                message: localGameState.captureMessage,
                time: now,
            });
        }
        const sj = localGameState.lastSnakesJump;
        const snakesKey = sj ? `${sj.color}:${sj.fromPos}:${sj.landedTile}:${sj.finalTile}:${sj.kind}` : null;
        if (sj && snakesKey !== prev.snakesKey && (sj.kind === 'ladder' || sj.kind === 'snake')) {
            nextEntries.push({
                id: `snakes-${now}-${snakesKey}`,
                type: sj.kind === 'ladder' ? 'move' : 'capture',
                message: `${sj.color.toUpperCase()} ${sj.kind === 'ladder' ? 'climbed ladder' : 'slid down snake'} ${sj.landedTile} → ${sj.finalTile}`,
                time: now,
            });
        }
        const ctfEv = localGameState.ctfState?.lastEvent;
        if (ctfEv && ctfEv.seq !== prev.ctfSeq) {
            nextEntries.push({
                id: `ctf-${now}-${ctfEv.seq}`,
                type: ctfEv.kind === 'steal' || ctfEv.kind === 'extract' ? 'capture' : 'power',
                message: `CTF: ${ctfEv.actor.toUpperCase()} ${ctfEv.kind}${ctfEv.victim ? ` vs ${ctfEv.victim.toUpperCase()}` : ''} (@${ctfEv.tileIndex})`,
                time: now,
            });
        }
        if (localGameState.winner && localGameState.winner !== prev.winner) {
            nextEntries.push({
                id: `win-${now}`,
                type: 'turn',
                message: `Victory claimed by ${String(localGameState.winner).toUpperCase()}!`,
                time: now,
            });
        }
        prevLogSnapRef.current = {
            turn: localGameState.currentPlayer,
            dice: localGameState.diceValue,
            capture: localGameState.captureMessage,
            winner: localGameState.winner,
            snakesKey,
            ctfSeq: ctfEv?.seq ?? prev.ctfSeq ?? null,
        };
        if (nextEntries.length > 0) {
            setCombatEvents((list) => [...list.slice(-36), ...nextEntries]);
        }
    }, [
        localGameState.currentPlayer,
        localGameState.diceValue,
        localGameState.captureMessage,
        localGameState.winner,
        localGameState.lastSnakesJump,
        localGameState.ctfState,
    ]);

    const sendDesktopChat = React.useCallback(
        (rawText: string, audience: 'all' | 'team') => {
            const text = clampChatText(rawText);
            if (!text || !ownColor) return;
            const ev: ChatEvent = { text, color: ownColor, audience, t: Date.now() };
            setChatBubbles((b) => [...b.slice(-3), ev]);
            window.dispatchEvent(new CustomEvent('ludo-chat', { detail: ev }));
            broadcastSocial('CHAT', {
                text,
                color: ownColor,
                audience,
                t: ev.t,
            });
        },
        [ownColor, broadcastSocial, setChatBubbles],
    );

    const sendDesktopEmote = React.useCallback(
        (rawEmoteId: string, glyph: string, assetUrl?: string) => {
            if (!ownColor) return;
            const resolvedId: EmoteId = isEmoteId(rawEmoteId) ? rawEmoteId : 'custom';
            const t = Date.now();
            const ev: EmoteEvent = {
                emoteId: resolvedId,
                color: ownColor,
                customText: glyph,
                assetUrl,
                t,
            };
            setEmoteFloats((f) => [...f.slice(-4), ev]);
            window.dispatchEvent(new CustomEvent('ludo-emote', { detail: ev }));
            broadcastSocial('EMOTE', {
                emoteId: resolvedId,
                color: ownColor,
                customText: glyph,
                assetUrl,
                t,
            });
        },
        [ownColor, broadcastSocial, setEmoteFloats],
    );

    const isDesktopDeck = Boolean(isDesktop && desktopDeck);

    const boardOuter = (
        <div
            data-theme="default"
            className="board-outer board-match-theme-wrapper w-full h-full"
            onPointerDown={() => {
                if (isMeTier1Afk && myPlayer?.color) {
                    cancelAfk(myPlayer.color);
                }
            }}
        >
            {!isDesktopDeck && (
                <PlayerRow
                    corners={['TL', 'TR']}
                    uiSlots={uiSlots}
                    players={players}
                    localGameState={localGameState}
                    handleRoll={handleRoll}
                    spectatorMode={spectatorMode}
                    isPassAndPlay={isPassAndPlay}
                    playerCount={playerCount}
                    myPlayerColor={myPlayer?.color}
                    canInteract={isPresentationSynced}
                    bustState={bustState}
                    turnRolls={displayedTurnRolls}
                    onQuickThrow={(toColor, projectileId) => handleThrowProjectile(projectileId, toColor)}
                    showMicroName={liveBoardVariant === 'snakes10'}
                />
            )}

            <BoardTerminalHud line1={primaryTurnLine} line2={feedEvent} />

            <motion.div
                className={`board-area${stableBox ? ' is-locked' : ''}`}
                ref={areaRef}
                animate={
                    reduced
                        ? {}
                        : nukeShaking
                          ? { x: [-5, 5, -4, 4, -2, 2, 0], y: [3, -3, 2, -2, 0] }
                          : isShaking
                            ? { x: [-2, 2, -2, 2, 0] }
                            : {}
                }
                transition={{ duration: nukeShaking ? 0.5 : 0.4 }}
                style={{
                    position: 'relative', width: '100%', cursor: 'pointer',
                    ...(stableBox ? { '--board-area-h': `${stableBox.height}px` } as React.CSSProperties : {}),
                }}
            >
                {!spectatorMode && !localGameState.winner && !localGameState.abortReason && matchAuthorityMode === 'room' && (matchConnectionStatus === 'reconnecting' || roomStatus === 'connecting' || roomStatus === 'failed') && (
                    <BoardReconnectOverlay
                        roomStatus={roomStatus}
                        roomError={roomError}
                        onRetry={retryRoom}
                        onExit={() => {
                            leaveGame();
                            onExitMatch?.();
                        }}
                    />
                )}
                <div
                    className="board-wrapper"
                    data-press-scope="none"
                    style={{
                        position: 'relative',
                        transform: liveBoardVariant !== 'snakes10' && boardRotationDeg !== 0 ? `rotate(${boardRotationDeg}deg)` : undefined,
                        transition: 'transform 0.6s cubic-bezier(0.4, 0, 0.2, 1)',
                        '--active-faction-color': activeColor,
                    } as React.CSSProperties}
                >
                    {liveBoardVariant === 'snakes10' ? (
                        <SnakesBoard
                            squarePx={boardSquarePx}
                            players={players}
                            uiSlots={uiSlots}
                            gameState={localGameState}
                            myColor={myPlayer?.color}
                            spectatorMode={spectatorMode}
                            isPassAndPlay={isPassAndPlay}
                            playerCount={playerCount}
                            canInteract={isPresentationSynced && !spectatorMode}
                            theme={(preferences?.theme === 'light' ? 'daybreak' : preferences?.theme === 'retro' ? 'retro' : '3077') as SnakesVisualTheme}
                            onTokenClick={(c, idx) => handleTokenClick(c, idx, localGameState.diceValue)}
                            animationBarrier={animationBarrier}
                        />
                    ) : (
                    <BoardGrid
                        squarePx={boardSquarePx}
                        pathCells={renderedPathCells}
                        colorCorner={colorCorner}
                        localGameState={localGameState}
                        players={players}
                        activeColor={activeColor}
                        sweepProgress={smoothProgress}
                        pointRotation={pointRotation}
                        counterRotationDeg={counterRotationDeg}
                        powerVfxEvents={powerVfxEvents}
                        movePreview={activeMovePreview}
                        boardVariant={liveBoardVariant}
                        playerCount={playerCount}
                    >
                        {(['green', 'red', 'yellow', 'blue'] as const).map((color) => {
                            const corner = colorCorner[color];
                            if (!liveProfile.activeCorners.includes(corner)) return null;
                            const isActivePlayer = players.some(p => p.color === color);
                            if (playerCount === '1v1' && !isActivePlayer) return null;
                            const finishingSet = new Set(transitStatus.finishingKeys);
                            const returningSet = new Set(transitStatus.returningYardKeys);
                            const rawPositions = localGameState.positions?.[color] as number[] | undefined;
                            const tokensInHome = isActivePlayer && rawPositions
                                ? rawPositions
                                      .map((pos: number, idx: number) =>
                                          Number(pos) === -1 && !returningSet.has(`${color}-${idx}`) ? idx : -1,
                                      )
                                      .filter((idx: number) => idx !== -1)
                                : [];
                            const finishedTokens = isActivePlayer && rawPositions
                                ? rawPositions
                                      .map((pos: number, idx: number) =>
                                          Number(pos) === liveProfile.finishIndex && !finishingSet.has(`${color}-${idx}`) ? idx : -1,
                                      )
                                      .filter((idx: number) => idx !== -1)
                                : [];
                            const positions = rawPositions
                                ? rawPositions.map((pos: number, idx: number) =>
                                      Number(pos) === liveProfile.finishIndex && finishingSet.has(`${color}-${idx}`) ? liveProfile.finishIndex - 1 : pos,
                                  )
                                : undefined;
                            const actingColor = localGameState.currentPlayer as PlayerColor;
                            const isAssistTarget =
                                playerCount === '2v2' &&
                                localGameState.positions[actingColor]?.every((p: number) => Number(p) === liveProfile.finishIndex) &&
                                getTeammateColor(actingColor, '2v2') === color;
                            const isControllableHome = localGameState.currentPlayer === color || isAssistTarget;
                            const effectiveHomeDice =
                                localGameState.diceValue !== null && localGameState.diceValue !== undefined
                                    ? Number(localGameState.diceValue)
                                    : null;
                            const isOwnControllableTurn =
                                !spectatorMode &&
                                isPresentationSynced &&
                                Boolean(myPlayer?.color) &&
                                (actingColor === myPlayer?.color || isPassAndPlay);
                            const cornerSlot = liveProfile.cornerSlots[corner];
                            return (
                                <HomeBlock
                                    key={color}
                                    color={color}
                                    corner={corner}
                                    gridRow={cornerSlot.gridRow}
                                    gridCol={cornerSlot.gridCol}
                                    tokensInHome={tokensInHome}
                                    finishedTokens={finishedTokens}
                                    positions={positions}
                                    colorCorner={colorCorner}
                                    viewerColor={uiSlots.BL ?? undefined}
                                    onTokenClick={(idx) => handleTokenClick(color, idx, effectiveHomeDice)}
                                    onTokenHover={(idx) => setHoveredMoveToken(idx === null ? null : { color, index: idx })}
                                    isDraggable={isOwnControllableTurn && isActivePlayer && isControllableHome && localGameState.gamePhase === 'moving' && effectiveHomeDice === 6}
                                    counterRotationDeg={counterRotationDeg}
                                    diceValue={effectiveHomeDice}
                                    gamePhase={localGameState.gamePhase}
                                    currentPlayer={isControllableHome ? color : localGameState.currentPlayer}
                                    showHotkeys={isDesktop && !spectatorMode && isMyTurn && isControllableHome && color === activeControlColor}
                                    boardVariant={liveBoardVariant}
                                    hasChamferedChassis
                                />
                            );
                        })}
                        <BoardTokens
                            players={players}
                            localGameState={localGameState}
                            colorCorner={colorCorner}
                            address={address}
                            myColorOverride={myPlayer?.color}
                            spectatorMode={spectatorMode}
                            isPassAndPlay={isPassAndPlay}
                            canInteract={isPresentationSynced && !spectatorMode}
                            playerCount={playerCount}
                            handleTokenClick={(c, idx) => handleTokenClick(c, idx, localGameState.diceValue)}
                            counterRotationDeg={counterRotationDeg}
                            targetingColor={targeting ? ownColor ?? null : null}
                            onTargetToken={spendTargeted}
                            onTokenHover={setHoveredMoveToken}
                            onTransitStatusChange={setTransitStatus}
                            animationBarrier={animationBarrier}
                        />
                    </BoardGrid>
                    )}

                    <NameOverlay
                        uiSlots={uiSlots}
                        players={players}
                        getDisplayName={getDisplayNameHelper}
                        counterRotationDeg={liveBoardVariant === 'snakes10' ? 0 : counterRotationDeg}
                        chatBubbles={isDesktopDeck ? [] : chatBubbles}
                        emoteFloats={isDesktopDeck ? [] : emoteFloats}
                        viewerColor={ownColor}
                        playerCount={playerCount}
                        boardVariant={liveBoardVariant}
                        gameMode={gameMode}
                        positions={localGameState.positions}
                        matchStats={localGameState.matchStats}
                    />

                    {!isDesktopDeck && (
                        <BoardProjectileLayer
                            projectiles={projectiles}
                            uiSlots={uiSlots}
                            counterRotationDeg={liveBoardVariant === 'snakes10' ? 0 : counterRotationDeg}
                        />
                    )}

                    {lxpGain !== null && (
                        <motion.div
                            initial={{ opacity: 0, y: 20, scale: 0.8 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -20, scale: 0.8 }}
                            className="absolute top-16 left-1/2 -translate-x-1/2 z-[50] px-4 py-2 bg-black/80 backdrop-blur-md border border-accent/40 rounded-full shadow-[0_0_20px_color-mix(in_srgb,var(--accent)_30%,transparent)] flex items-center gap-2"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
                                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                            </svg>
                            <span className="text-sm font-bold label-chrome text-warn">+{lxpGain} XP</span>
                        </motion.div>
                    )}
                </div>
            </motion.div>

            {isMeKicked && (
                <KickedAlertModal
                    kickReason={myAfk?.kickReason}
                    canWatchLiveArena={Boolean(onInspectInLiveArena)}
                    onWatchLiveArena={onInspectInLiveArena}
                    onReturnToLobby={() => onExitMatch?.()}
                />
            )}

            {!spectatorMode &&
                !localGameState.winner &&
                !watchingAfterFirstPlace &&
                isTop2PodiumMode(playerCount, gameMode, liveBoardVariant) &&
                Boolean(ownColor && localGameState.winners?.includes(ownColor)) && (
                    <FirstPlacePodiumBanner
                        gameMode={gameMode}
                        onWatchRest={() => setWatchingAfterFirstPlace(true)}
                        onLeaveBoard={() => onExitMatch?.()}
                    />
                )}

            <MatchStatsOverlay
                open={!!localGameState.winner && !spectatorMode}
                gameState={localGameState}
                players={players}
                seq={serverSeq || null}
                myPlayer={myPlayer}
                playerCount={playerCount}
                wager={wager}
                gameMode={gameMode}
                lxpGain={lxpGain}
                onRematch={handleRematchClick}
                rematchState={rematchOverlayState}
                onExit={onExitMatch}
                onOpenProfile={onOpenProfile}
                poolId={claimConfigured ? poolId : null}
                onClaimChips={claimConfigured ? () => void claimChips() : undefined}
                claimableChips={
                    onchainClaimable != null ? Number(onchainClaimable) / 1e18 : undefined
                }
                claimBusy={claimBusy}
                claimError={claimError}
                claimUnlocksInMin={secondsLeft > 0 ? Math.ceil(secondsLeft / 60) : undefined}
            />

            {!isDesktopDeck && (
                <PlayerRow
                    corners={['BL', 'BR']}
                    uiSlots={uiSlots}
                    players={players}
                    localGameState={localGameState}
                    handleRoll={handleRoll}
                    spectatorMode={spectatorMode}
                    isPassAndPlay={isPassAndPlay}
                    playerCount={playerCount}
                    myPlayerColor={myPlayer?.color}
                    canInteract={isPresentationSynced}
                    bustState={bustState}
                    turnRolls={displayedTurnRolls}
                    onQuickThrow={(toColor, projectileId) => handleThrowProjectile(projectileId, toColor)}
                    showMicroName={liveBoardVariant === 'snakes10'}
                    centerSlot={
                        <AnimatePresence>
                            {isMeTier1Afk && myAfk && myPlayer?.color && (
                                <AfkReclaimBar
                                    afkStats={myAfk}
                                    getNow={getRoomServerNow}
                                    onReclaim={() => cancelAfk(myPlayer.color)}
                                    reducedMotion={reduced}
                                />
                            )}
                        </AnimatePresence>
                    }
                />
            )}

            {!spectatorMode && (<div className={`match-footer ${chatOpen ? 'match-footer-chat' : ''}`}>
                {chatOpen ? (
                    <div className="match-chat-composer">
                        <div className="match-chat-composer-head">
                            <span className="chat-sheet-title">In-game chat</span>
                            <button
                                type="button"
                                className={`team-chat-toggle ${teamChatOnly ? 'on' : ''}`}
                                onClick={() => setTeamChatOnly((value) => !value)}
                                disabled={playerCount !== '2v2'}
                                aria-pressed={teamChatOnly}
                            >
                                {teamChatOnly ? 'Team only' : 'Everyone'}
                            </button>
                            <button type="button" className="chat-sheet-x" onClick={() => setChatOpen(false)} aria-label="Close chat">×</button>
                        </div>
                        <div className="match-chat-composer-row">
                            <RichChatField
                                value={chatDraft}
                                emotes={chatDraftEmotes}
                                onChange={(next) => {
                                    setChatDraft(next);
                                    setChatDraftEmotes((items) => retainChatDraftEmotes(next, items));
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        sendChat();
                                    }
                                    if (e.key === 'Escape') setChatOpen(false);
                                }}
                                placeholder={teamChatOnly ? 'Message your teammate…' : 'Message everyone…'}
                                maxLength={80}
                                autoFocus
                                ariaLabel="In-game chat message"
                            />
                            <EmojiPickerPopover
                                open={chatEmojiOpen}
                                onToggle={() => setChatEmojiOpen((value) => !value)}
                                onSelect={(emote) => {
                                    setChatDraft((draft) => {
                                        const next = insertDraftEmote(emote, draft, chatDraftEmotes, 80, 120, 1);
                                        setChatDraftEmotes(next.emotes);
                                        return next.value;
                                    });
                                    setChatEmojiOpen(false);
                                }}
                                label="Add emoji"
                            />
                            <button type="button" className="chat-composer-send" onClick={sendChat} disabled={!chatDraft.trim()}>
                                <LuSend className="w-3.5 h-3.5" />
                                <span>Send</span>
                            </button>
                        </div>
                    </div>
                ) : (
                <>
                <div className="match-footer-slot left">
                    {!spectatorMode && myPlayer && (
                        <EmoteTray
                            myColor={myPlayer.color}
                            opponents={opponentSeats}
                            onThrowProjectile={handleThrowProjectile}
                            onEmote={(event) => {
                                const sent = broadcastSocial('EMOTE', {
                                    emoteId: event.emoteId,
                                    color: event.color,
                                    actor: event.actor,
                                    customText: event.customText,
                                    assetUrl: event.assetUrl,
                                    t: event.t,
                                });
                                if (sent) {
                                    setEmoteFloats((f) => [...f.slice(-4), event]);
                                }
                            }}
                        />
                    )}
                </div>
                <div className="match-footer-slot center">
                    {showInventory && ownColor && (
                        <PowerInventoryDock
                            items={groupedInventory}
                            canSpend={canSpend}
                            isMyTurn={isMyTurn}
                            gamePhase={localGameState.gamePhase}
                            powerSpentThisTurn={Boolean(localGameState.powerSpentThisTurn)}
                            activeBoost={localGameState.activeBoost}
                            activeShields={localGameState.activeShields}
                            ownColor={ownColor}
                            targeting={targeting}
                            chatOpen={chatOpen}
                            matchFinished={Boolean(localGameState.winner)}
                            onSpendPower={spendPower}
                        />
                    )}
                </div>
                <div className="match-footer-slot right flex items-center gap-2">
                    <button
                        type="button"
                        className={`match-foot-pill ${chatOpen ? 'on' : ''}`}
                        onClick={() => setChatOpen((v) => !v)}
                        aria-label="Chat"
                        aria-expanded={chatOpen}
                    >
                        <ChatIcon className="w-3.5 h-3.5 mr-1.5" active={chatOpen} />
                        <span>Chat</span>
                    </button>
                </div>
                </>
                )}
            </div>)}

            <Leaderboard isOpen={showLeaderboard} onClose={() => onToggleLeaderboard?.(false)} onOpenProfile={onOpenProfile || (() => { })} />
            {selectedPlayer && (
                <PlayerProfileSheet
                    player={selectedPlayer}
                    wins={localGameState.positions[selectedPlayer.color].filter((p: number) => p === liveProfile.finishIndex).length}
                    onClose={() => setSelectedPlayer(null)}
                />
            )}
        </div>
    );

    if (isDesktopDeck && desktopDeck) {
        const afkReclaimNode =
            isMeTier1Afk && myAfk && myPlayer?.color ? (
                <AfkReclaimBar
                    afkStats={myAfk}
                    getNow={getRoomServerNow}
                    onReclaim={() => cancelAfk(myPlayer.color)}
                    reducedMotion={reduced}
                />
            ) : null;

        return (
            <CommandDeckShell
                players={players}
                colorCorner={colorCorner}
                uiSlots={uiSlots}
                localGameState={localGameState}
                myPlayer={myPlayer}
                playerCount={playerCount}
                gameMode={gameMode}
                roomCode={desktopDeck.roomCode}
                matchId={desktopDeck.matchId}
                wager={wager}
                spectators={desktopDeck.spectators}
                spectatorMode={spectatorMode}
                matchConnectionStatus={desktopDeck.matchConnectionStatus}
                onExitMatch={(localGameState.winner || spectatorMode) ? onExitMatch : (desktopDeck.onRequestExit ?? onExitMatch)}
                onReturnToLanding={desktopDeck.onReturnToLanding}
                onOpenSettings={desktopDeck.onOpenSettings}
                onOpenProfile={onOpenProfile}
                onRollDice={handleRoll}
                onSelectToken={(tokenIdx) => {
                    if (!isMyTurn || localGameState.gamePhase !== 'moving') return;
                    handleTokenClick(activeControlColor, tokenIdx, localGameState.diceValue);
                }}
                onUsePower={spendPower}
                onSendChat={sendDesktopChat}
                onSendEmote={sendDesktopEmote}
                streamNode={desktopDeck.streamNode}
                canRoll={canRollDesktop}
                legalTokenIndices={legalTokenIndices}
                canUsePowers={canSpend}
                targetingType={targeting?.type ?? null}
                combatEvents={combatEvents}
                externalRightWing={desktopDeck.externalRightWing}
                stageFeed={{
                    turnRolls: displayedTurnRolls,
                    bustState,
                    chatBubbles,
                    emoteFloats,
                    projectiles,
                    powerVfxEvents,
                    canInteract: isPresentationSynced,
                    onQuickThrow: (toColor, projectileId) =>
                        handleThrowProjectile(projectileId, toColor),
                    afkReclaimNode,
                }}
            >
                <main className="board-main has-top-back">
                    {boardOuter}
                </main>
            </CommandDeckShell>
        );
    }

    return boardOuter;
}
