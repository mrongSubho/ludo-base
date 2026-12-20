'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BoardPlayer, GameState, PlayerColor, PowerItem, PowerType } from '@3077/engine/types';
import type { ColorCorner, Corner } from '@3077/engine/boardLayout';
import { EMOTE_TTL_MS, type EmoteEvent } from '@3077/tokens/emotes';
import { chatTtlMs, type ChatEvent } from '@3077/client/chat';
import type { Player } from '@/hooks/useGameEngine';
import { usePreferences } from '@/hooks/usePreferences';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { BoardProjectileLayer } from '../../BoardProjectileLayer';
import { PowerArmory } from '../PowerArmory';
import {
    resolveCharacterStageVariant,
    resolveCharacterVisualTheme,
    resolveMatchCharacterVisuals,
    type DesktopStageFeed,
} from './characterVisuals';
import { useCharacterReactionEngine } from './useCharacterReactionEngine';
import { CharacterHoloPodium, type FlankSeatCardProps } from './CharacterHoloPodium';
import { CharacterFlankTotem } from './CharacterFlankTotem';
import { DuelCommanderRig } from './DuelCommanderRig';
import { DuelVsTetherSvg } from './DuelVsTetherSvg';
import { Avatar3DStageProvider } from './three/Avatar3DStageContext';

export interface DesktopCharacterStageProps {
    children: React.ReactNode;
    consoleNode?: React.ReactNode;
    players: (Player | BoardPlayer)[];
    colorCorner: ColorCorner;
    uiSlots?: Partial<Record<Corner, PlayerColor | null>>;
    localGameState: GameState;
    myPlayer?: Player | BoardPlayer | null;
    playerCount: string | number;
    gameMode?: string;
    spectatorMode?: boolean;
    canRoll?: boolean;
    onRollDice?: () => void;
    canUsePowers?: boolean;
    targetingType?: PowerType | null;
    onUsePower?: (type: PowerType) => void;
    onOpenProfile?: (address: string) => void;
    stageFeed?: DesktopStageFeed;
}

const EMPTY_FEED: DesktopStageFeed = {
    turnRolls: [],
    bustState: null,
    chatBubbles: [],
    emoteFloats: [],
    projectiles: [],
    powerVfxEvents: [],
    canInteract: false,
};

function resolveSeatByCorner(
    players: (Player | BoardPlayer)[],
    colorCorner: ColorCorner,
    uiSlots: Partial<Record<Corner, PlayerColor | null>> | undefined,
    corner: Corner,
): Player | BoardPlayer | null {
    const slotColor = uiSlots?.[corner];
    if (slotColor) {
        return players.find((p) => p.color === slotColor) ?? null;
    }
    return players.find((p) => colorCorner[p.color] === corner) ?? null;
}

export function DesktopCharacterStage({
    children,
    consoleNode,
    players,
    colorCorner,
    uiSlots,
    localGameState,
    myPlayer,
    playerCount,
    gameMode = 'classic',
    spectatorMode = false,
    canRoll = false,
    onRollDice,
    canUsePowers = false,
    targetingType = null,
    onUsePower,
    onOpenProfile,
    stageFeed,
}: DesktopCharacterStageProps) {
    const { preferences } = usePreferences();
    const reduced = useReducedMotion();
    const feed = stageFeed ?? EMPTY_FEED;

    const stageCanvasRef = useRef<HTMLDivElement>(null);
    const leftFlankRef = useRef<HTMLDivElement>(null);

    const [pageHidden, setPageHidden] = useState<boolean>(
        () => typeof document !== 'undefined' && document.hidden,
    );
    const [leftFlankWidth, setLeftFlankWidth] = useState<number>(216);
    const [turnProgress, setTurnProgress] = useState<number | null>(null);
    const [parallax, setParallax] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [socialNow, setSocialNow] = useState(() => Date.now());

    const variant = resolveCharacterStageVariant(playerCount, preferences.theme);
    const is1v1 = variant === 'plan-c-1v1-commander';
    const ownColor = myPlayer?.color;
    const activeColor = localGameState.currentPlayer as PlayerColor;

    // Visibility pause listener — suspends idle CSS animations, rAF countdown, and GSAP parallax when hidden
    useEffect(() => {
        if (typeof document === 'undefined') return;
        const onVis = () => setPageHidden(document.hidden);
        document.addEventListener('visibilitychange', onVis);
        return () => document.removeEventListener('visibilitychange', onVis);
    }, []);

    // Measure Left Flank width so 1v1 PowerArmory falls back to 'strip' cleanly when < 196px (1024px–1279px)
    useEffect(() => {
        const el = leftFlankRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const measure = () => {
            const w = Math.round(el.getBoundingClientRect().width);
            if (w > 0) setLeftFlankWidth(w);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, [variant]);

    // ONE shared visibility-aware rAF countdown clock for the single active seat (idle when offline/no deadlineAt)
    useEffect(() => {
        const deadline = localGameState.deadlineAt;
        const duration = localGameState.turnDurationMs;
        if (
            pageHidden ||
            Boolean(localGameState.winner) ||
            typeof deadline !== 'number' ||
            typeof duration !== 'number' ||
            duration <= 0
        ) {
            setTurnProgress(null);
            return;
        }

        let rafId = 0;
        let lastTick = 0;
        const tick = (ts: number) => {
            if (ts - lastTick >= 66) {
                lastTick = ts;
                const remaining = Math.max(0, deadline - Date.now());
                setTurnProgress(Math.max(0, Math.min(1, remaining / duration)));
            }
            rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);
        return () => window.cancelAnimationFrame(rafId);
    }, [localGameState.deadlineAt, localGameState.turnDurationMs, localGameState.winner, pageHidden]);

    // Periodic expiry tick strictly when transient speech bubbles or emotes are present
    useEffect(() => {
        if (feed.chatBubbles.length === 0 && feed.emoteFloats.length === 0) return;
        setSocialNow(Date.now());
        const iv = window.setInterval(() => setSocialNow(Date.now()), 500);
        return () => window.clearInterval(iv);
    }, [feed.chatBubbles.length, feed.emoteFloats.length]);

    // Lightweight stage pointer parallax (skipped under reduced motion or hidden tab)
    const handlePointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (reduced || pageHidden) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
            const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
            setParallax({ x: Math.max(-1, Math.min(1, nx)), y: Math.max(-1, Math.min(1, ny)) });
        },
        [reduced, pageHidden],
    );

    const handlePointerLeave = useCallback(() => {
        setParallax({ x: 0, y: 0 });
    }, []);

    // Deterministic unique-per-match character visuals & transient combat reaction engine
    const visualsByColor = useMemo(() => resolveMatchCharacterVisuals(players), [players]);
    const reactions = useCharacterReactionEngine({
        localGameState,
        bustState: feed.bustState,
        powerVfxEvents: feed.powerVfxEvents,
        projectiles: feed.projectiles,
    });

    // Latest unexpired transient speech bubble & emote per seat
    const latestChatByColor = useMemo(() => {
        const map: Partial<Record<PlayerColor, ChatEvent>> = {};
        for (const msg of feed.chatBubbles) {
            if (socialNow - msg.t <= chatTtlMs(msg.text)) {
                map[msg.color as PlayerColor] = msg;
            }
        }
        return map;
    }, [feed.chatBubbles, socialNow]);

    const latestEmoteByColor = useMemo(() => {
        const map: Partial<Record<PlayerColor, EmoteEvent>> = {};
        for (const em of feed.emoteFloats) {
            if (socialNow - em.t <= EMOTE_TTL_MS) {
                map[em.color as PlayerColor] = em;
            }
        }
        return map;
    }, [feed.emoteFloats, socialNow]);

    // Seat corner assignments (2v2 teammates are diagonal: BL+TR vs TL+BR — flanks stay strictly neutral)
    const tlPlayer = resolveSeatByCorner(players, colorCorner, uiSlots, 'TL');
    const blPlayer = resolveSeatByCorner(players, colorCorner, uiSlots, 'BL');
    const trPlayer = resolveSeatByCorner(players, colorCorner, uiSlots, 'TR');
    const brPlayer = resolveSeatByCorner(players, colorCorner, uiSlots, 'BR');

    // 1v1 commander seats: Left = BL (local player), Right = TR (rival)
    const leftDuelPlayer = blPlayer ?? players[0] ?? null;
    const rightDuelPlayer =
        trPlayer ?? players.find((p) => p.color !== leftDuelPlayer?.color) ?? null;

    // Power Armory placement rules (Decision 1):
    // - 1v1 + Power Arena + flank >= 196px -> docked 2×2 grid below local commander
    // - 4P/2v2 Power Arena OR 1v1 flank < 196px -> horizontal strip above CommandDeckConsole
    const rawPowers: PowerItem[] =
        gameMode === 'power' && ownColor ? localGameState.playerPowers?.[ownColor] ?? [] : [];
    const dockArmoryIn1v1Flank = is1v1 && gameMode === 'power' && !spectatorMode && leftFlankWidth >= 196;
    const showArmoryStripAboveConsole =
        gameMode === 'power' && !spectatorMode && !dockArmoryIn1v1Flank;

    const normalizedUiSlots = useMemo<Record<string, PlayerColor | null>>(
        () => ({
            TL: tlPlayer?.color ?? null,
            TR: trPlayer?.color ?? null,
            BL: blPlayer?.color ?? null,
            BR: brPlayer?.color ?? null,
        }),
        [tlPlayer, trPlayer, blPlayer, brPlayer],
    );

    const buildFlankCardProps = (
        seatPlayer: Player | BoardPlayer,
        corner: Corner,
        side: 'left' | 'right',
        rowEdge: 'top' | 'bottom',
        phaseIdx: number,
    ): FlankSeatCardProps => {
        const isSeatActive = activeColor === seatPlayer.color && !localGameState.winner;
        const isMe = Boolean(ownColor && seatPlayer.color === ownColor);
        return {
            player: seatPlayer,
            corner,
            side,
            rowEdge,
            visual: visualsByColor[seatPlayer.color],
            localGameState,
            isMe,
            isActive: isSeatActive,
            spectatorMode,
            canRollSeat: Boolean(
                !spectatorMode &&
                    canRoll &&
                    isSeatActive &&
                    isMe &&
                    feed.canInteract &&
                    localGameState.gamePhase === 'rolling',
            ),
            onRollDice,
            turnRolls: isSeatActive ? feed.turnRolls : [],
            bustKey: feed.bustState?.color === seatPlayer.color ? feed.bustState.key : 0,
            reaction: reactions[seatPlayer.color],
            latestChat: latestChatByColor[seatPlayer.color] ?? null,
            latestEmote: latestEmoteByColor[seatPlayer.color] ?? null,
            onQuickThrow: spectatorMode ? undefined : feed.onQuickThrow,
            onOpenProfile,
            turnProgress: isSeatActive ? turnProgress : null,
            pageHidden,
            breathePhaseIndex: phaseIdx,
            parallax,
        };
    };

    const SeatCardComponent =
        variant === 'plan-a-holo-hex' ? CharacterHoloPodium : CharacterFlankTotem;
    const hasAny3dSeat = Object.values(visualsByColor).some((v) => Boolean(v?.model3dUrl));
    const avatar3dEnabled = hasAny3dSeat && preferences.avatars3d !== 'off' && !reduced;
    const avatar3dQuality: 'auto' | 'high' = preferences.avatars3d === 'high' ? 'high' : 'auto';
    const visualTheme = resolveCharacterVisualTheme(preferences.theme);

    return (
        <div
            ref={stageCanvasRef}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            data-stage-variant={variant}
            data-page-hidden={pageHidden ? 'true' : 'false'}
            className="command-deck-stage relative"
        >
            <Avatar3DStageProvider
                stageRef={stageCanvasRef}
                enabled={avatar3dEnabled}
                qualityMode={avatar3dQuality}
                maxActiveSeats={4}
                theme={visualTheme}
                pageHidden={pageHidden}
                isRolling={Boolean(localGameState.isRolling)}
                parallax={parallax}
            >
            {/* Main 3-Column Arena Canvas: [Left Flank] — [Square Board] — [Right Flank] */}
            <div
                className={`character-stage-row ${is1v1 ? 'is-duel' : 'is-quad'}`}
                data-stage-variant={variant}
            >
                {/* Left Flank */}
                <div
                    ref={leftFlankRef}
                    className={`character-flank character-flank-left ${
                        is1v1 ? 'justify-center' : 'justify-between py-2'
                    }`}
                >
                    {is1v1 ? (
                        leftDuelPlayer && (
                            <DuelCommanderRig
                                player={leftDuelPlayer}
                                corner={colorCorner[leftDuelPlayer.color] || 'BL'}
                                side="left"
                                visual={visualsByColor[leftDuelPlayer.color]}
                                localGameState={localGameState}
                                gameMode={gameMode}
                                isMe={Boolean(ownColor && leftDuelPlayer.color === ownColor)}
                                isActive={activeColor === leftDuelPlayer.color && !localGameState.winner}
                                spectatorMode={spectatorMode}
                                canRollSeat={Boolean(
                                    !spectatorMode &&
                                        canRoll &&
                                        activeColor === leftDuelPlayer.color &&
                                        ownColor === leftDuelPlayer.color &&
                                        feed.canInteract &&
                                        localGameState.gamePhase === 'rolling',
                                )}
                                onRollDice={onRollDice}
                                turnRolls={activeColor === leftDuelPlayer.color ? feed.turnRolls : []}
                                bustKey={
                                    feed.bustState?.color === leftDuelPlayer.color ? feed.bustState.key : 0
                                }
                                reaction={reactions[leftDuelPlayer.color]}
                                latestChat={latestChatByColor[leftDuelPlayer.color] ?? null}
                                latestEmote={latestEmoteByColor[leftDuelPlayer.color] ?? null}
                                onQuickThrow={spectatorMode ? undefined : feed.onQuickThrow}
                                onOpenProfile={onOpenProfile}
                                showDockedArmoryGrid={
                                    dockArmoryIn1v1Flank && ownColor === leftDuelPlayer.color
                                }
                                armoryItems={rawPowers}
                                canUsePowers={canUsePowers}
                                targetingType={targetingType}
                                onUsePower={onUsePower}
                                turnProgress={
                                    activeColor === leftDuelPlayer.color ? turnProgress : null
                                }
                                pageHidden={pageHidden}
                                breathePhaseIndex={0}
                                parallax={parallax}
                            />
                        )
                    ) : (
                        <>
                            {tlPlayer ? (
                                <SeatCardComponent
                                    {...buildFlankCardProps(tlPlayer, 'TL', 'left', 'top', 0)}
                                />
                            ) : (
                                <div className="h-4" aria-hidden="true" />
                            )}
                            {blPlayer ? (
                                <SeatCardComponent
                                    {...buildFlankCardProps(blPlayer, 'BL', 'left', 'bottom', 1)}
                                />
                            ) : (
                                <div className="h-4" aria-hidden="true" />
                            )}
                        </>
                    )}
                </div>

                {/* Center Square Game Board */}
                <div className="character-board-center min-w-0 min-h-0 flex-1 h-full flex flex-col items-center justify-center">
                    {children}
                </div>

                {/* Right Flank */}
                <div
                    className={`character-flank character-flank-right ${
                        is1v1 ? 'justify-center' : 'justify-between py-2'
                    }`}
                >
                    {is1v1 ? (
                        rightDuelPlayer && (
                            <DuelCommanderRig
                                player={rightDuelPlayer}
                                corner={colorCorner[rightDuelPlayer.color] || 'TR'}
                                side="right"
                                visual={visualsByColor[rightDuelPlayer.color]}
                                localGameState={localGameState}
                                gameMode={gameMode}
                                isMe={Boolean(ownColor && rightDuelPlayer.color === ownColor)}
                                isActive={activeColor === rightDuelPlayer.color && !localGameState.winner}
                                spectatorMode={spectatorMode}
                                canRollSeat={Boolean(
                                    !spectatorMode &&
                                        canRoll &&
                                        activeColor === rightDuelPlayer.color &&
                                        ownColor === rightDuelPlayer.color &&
                                        feed.canInteract &&
                                        localGameState.gamePhase === 'rolling',
                                )}
                                onRollDice={onRollDice}
                                turnRolls={activeColor === rightDuelPlayer.color ? feed.turnRolls : []}
                                bustKey={
                                    feed.bustState?.color === rightDuelPlayer.color
                                        ? feed.bustState.key
                                        : 0
                                }
                                reaction={reactions[rightDuelPlayer.color]}
                                latestChat={latestChatByColor[rightDuelPlayer.color] ?? null}
                                latestEmote={latestEmoteByColor[rightDuelPlayer.color] ?? null}
                                onQuickThrow={spectatorMode ? undefined : feed.onQuickThrow}
                                onOpenProfile={onOpenProfile}
                                showDockedArmoryGrid={false}
                                armoryItems={[]}
                                canUsePowers={false}
                                targetingType={null}
                                turnProgress={
                                    activeColor === rightDuelPlayer.color ? turnProgress : null
                                }
                                pageHidden={pageHidden}
                                breathePhaseIndex={2}
                                parallax={parallax}
                            />
                        )
                    ) : (
                        <>
                            {trPlayer ? (
                                <SeatCardComponent
                                    {...buildFlankCardProps(trPlayer, 'TR', 'right', 'top', 2)}
                                />
                            ) : (
                                <div className="h-4" aria-hidden="true" />
                            )}
                            {brPlayer ? (
                                <SeatCardComponent
                                    {...buildFlankCardProps(brPlayer, 'BR', 'right', 'bottom', 3)}
                                />
                            ) : (
                                <div className="h-4" aria-hidden="true" />
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Plan C Dual-Faction VS Plasma Tether (1v1 duels only) */}
            {is1v1 && leftDuelPlayer && rightDuelPlayer && (
                <DuelVsTetherSvg
                    leftColor={leftDuelPlayer.color}
                    rightColor={rightDuelPlayer.color}
                    activeColor={activeColor}
                />
            )}

            {/* Hoisted AFK Reclaim Bar (keeps Tier-1 AFK recovery clickable when desktop PlayerRow is hidden) */}
            {feed.afkReclaimNode && (
                <div className="w-full max-w-xl mx-auto flex justify-center shrink-0">
                    {feed.afkReclaimNode}
                </div>
            )}

            {/* Horizontal Power Armory Strip (4P/2v2 Power Arena OR 1v1 < 196px flank fallback) */}
            {showArmoryStripAboveConsole && (
                <PowerArmory
                    variant="strip"
                    items={rawPowers}
                    canUsePowers={canUsePowers}
                    targetingType={targetingType}
                    onUsePower={onUsePower}
                    readOnly={spectatorMode}
                    isMyTurn={Boolean(ownColor && activeColor === ownColor)}
                    gamePhase={localGameState.gamePhase}
                    powerSpentThisTurn={Boolean(localGameState.powerSpentThisTurn)}
                />
            )}

            {/* Bottom Minimalist Action Console (ROLL [SPACE] / P1-P4 / Hotkeys) */}
            {consoleNode}

            {/* Character-to-Character Projectile Layer targeting [data-character-anchor] with safe fallback */}
            <BoardProjectileLayer
                projectiles={feed.projectiles}
                uiSlots={normalizedUiSlots}
                counterRotationDeg={0}
                anchorRootRef={stageCanvasRef}
            />
            </Avatar3DStageProvider>
        </div>
    );
}

export default DesktopCharacterStage;
