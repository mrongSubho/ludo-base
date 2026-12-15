'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { BoardPlayer, GameState, PlayerColor } from '@3077/engine/types';
import type { Corner } from '@3077/engine/boardLayout';
import type { TurnRollEntry } from '@3077/tokens/diceVisuals';
import type { EmoteEvent, ProjectileId } from '@3077/tokens/emotes';
import type { ChatEvent } from '@3077/client/chat';
import { getBoardProfile, resolveBoardVariant } from '@3077/engine/core';
import { getTeam } from '@3077/engine/gameLogic';
import { SNAKES_FINISH_TILE } from '@3077/engine/engine/snakes';
import type { Player } from '@/hooks/useGameEngine';
import { AnchoredDiceBay } from '../../AnchoredDiceBay';
import { CyberSticker } from '../../emotes/CyberStickers';
import { ChatContent } from '../../EmojiPicker';
import { CharacterActorRig } from './CharacterActorRig';
import { CharacterHexPodiumSvg } from './CharacterHexPodiumSvg';
import { CharacterQuickThrowBar } from './CharacterQuickThrowBar';
import { SEAT_VARS, type ResolvedCharacterVisual } from './characterVisuals';
import type { CharacterReactionSignal } from './useCharacterReactionEngine';

export interface FlankSeatCardProps {
    player: Player | BoardPlayer;
    corner: Corner;
    side: 'left' | 'right';
    rowEdge: 'top' | 'bottom';
    visual: ResolvedCharacterVisual;
    localGameState: GameState;
    isMe: boolean;
    isActive: boolean;
    spectatorMode: boolean;
    canRollSeat: boolean;
    onRollDice?: () => void;
    turnRolls: TurnRollEntry[];
    bustKey: number;
    reaction?: CharacterReactionSignal;
    latestChat?: ChatEvent | null;
    latestEmote?: EmoteEvent | null;
    onQuickThrow?: (toColor: PlayerColor, projectileId: ProjectileId) => void;
    onOpenProfile?: (address: string) => void;
    /** Shared visibility-aware countdown progress 0..1 (null when offline/no deadline). */
    turnProgress: number | null;
    pageHidden: boolean;
    breathePhaseIndex: number;
    parallax?: { x: number; y: number };
}

/**
 * Plan A — Holographic Hexagonal Break-Out Podium (3077 theme · 4P / 2v2).
 * Matches approved concept: double-wall CNC hexagon, 2.5D head breakout,
 * levitating overhead turn halo, compositor-only scaleX countdown rail,
 * single active AnchoredDiceBay outside inner shoulder, and transient speech bubble.
 */
export function CharacterHoloPodium({
    player,
    corner,
    side,
    rowEdge,
    visual,
    localGameState,
    isMe,
    isActive,
    spectatorMode,
    canRollSeat,
    onRollDice,
    turnRolls,
    bustKey,
    reaction,
    latestChat,
    latestEmote,
    onQuickThrow,
    onOpenProfile,
    turnProgress,
    pageHidden,
    breathePhaseIndex,
    parallax,
}: FlankSeatCardProps) {
    const color = player.color as PlayerColor;
    const seat = SEAT_VARS[color];
    const [throwOpen, setThrowOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!throwOpen) return;
        const onDown = (ev: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
                setThrowOpen(false);
            }
        };
        const onKey = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') setThrowOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [throwOpen]);

    const variant =
        localGameState.boardVariant ??
        resolveBoardVariant(localGameState.gameMode, localGameState.playerCount);
    const isSnakes = variant === 'snakes10' || localGameState.gameMode === 'snakes';
    const finishIndex = isSnakes ? SNAKES_FINISH_TILE : getBoardProfile(variant).finishIndex;
    const positions = (localGameState.positions?.[color] as number[]) || [];
    const snakesTile = isSnakes ? Math.max(0, Number(positions[0] ?? 0)) : 0;

    const isWinner = Boolean(localGameState.winner && localGameState.winner === color);
    const isDefeated = Boolean(localGameState.winner && localGameState.winner !== color);
    const hasOnlineClock = Boolean(localGameState.deadlineAt);
    const timeLeft = typeof localGameState.timeLeft === 'number' ? Math.max(0, Math.ceil(localGameState.timeLeft)) : 0;
    const isUrgent = isActive && hasOnlineClock && timeLeft > 0 && timeLeft <= 5;
    const shielded = (localGameState.activeShields ?? []).some((s) => s.color === color);
    const boostArmed = localGameState.activeBoost === color;
    const carryingFlag =
        localGameState.gameMode === 'ctf' &&
        localGameState.ctfState?.status === 'carried' &&
        localGameState.ctfState?.carrier === color;

    const teamTag =
        localGameState.playerCount === '2v2'
            ? getTeam(color, '2v2') === 1
                ? 'TEAM A'
                : 'TEAM B'
            : null;
    const canQuickThrow = !spectatorMode && !isMe && Boolean(onQuickThrow);
    const canInspect = Boolean(
        onOpenProfile && player.walletAddress && !player.isAi && player.walletAddress.startsWith('0x'),
    );

    return (
        <div
            ref={rootRef}
            data-character-anchor={corner}
            data-seat-color={color}
            data-active={isActive ? 'true' : 'false'}
            className="plan-a-podium-unit relative flex flex-col items-center gap-1.5 w-full select-none"
            style={
                {
                    '--seat-color': seat.colorVar,
                    '--seat-rgb': seat.rgbVar,
                } as React.CSSProperties
            }
        >
            {/* Hexagonal Stage + 2.5D Break-Out Portrait */}
            <div
                className={`plan-a-hex-stage relative w-[124px] h-[134px] xl:w-[144px] xl:h-[154px] flex items-end justify-center ${
                    canQuickThrow ? 'cursor-pointer' : ''
                }`}
                onClick={canQuickThrow ? () => setThrowOpen((v) => !v) : undefined}
                title={canQuickThrow ? `${player.name} · Click to throw reaction` : player.name}
            >
                {/* Overhead levitating active-turn halo (Plan A signature, opacity-only) */}
                <div
                    className={`plan-a-overhead-halo ${isActive || isWinner ? 'is-lit' : ''}`}
                    aria-hidden="true"
                />

                {/* Precision Double-Wall Hexagon Frame */}
                <CharacterHexPodiumSvg isActive={isActive || isWinner} isUrgent={isUrgent} />

                {/* 2.5D Break-Out Character Container: lower body clips inside hex, head rises freely above top rim */}
                <div className="plan-a-hex-breakout absolute -top-4 inset-x-1 bottom-2 z-10">
                    <CharacterActorRig
                        color={color}
                        visual={visual}
                        isActive={isActive}
                        isWinner={isWinner}
                        isDefeated={isDefeated}
                        side={side}
                        mirrorCutout={side === 'right'}
                        size="podium"
                        reaction={reaction}
                        shielded={shielded}
                        boostArmed={boostArmed}
                        carryingFlag={carryingFlag}
                        pageHidden={pageHidden}
                        breathePhaseIndex={breathePhaseIndex}
                        parallax={parallax}
                    />
                </div>

                {/* Single Active AnchoredDiceBay — anchored cleanly OUTSIDE inner shoulder */}
                {isActive && !localGameState.winner && (
                    <div
                        className={`character-floating-dice ${
                            side === 'left' ? 'is-inner-right' : 'is-inner-left'
                        }`}
                    >
                        <AnchoredDiceBay
                            color={color}
                            corner={corner}
                            side={side}
                            rowEdge={rowEdge}
                            canRoll={canRollSeat}
                            isRolling={Boolean(localGameState.isRolling)}
                            diceValue={localGameState.diceValue}
                            boostActive={boostArmed}
                            boostPendingDice={localGameState.boostPendingDice}
                            bustKey={bustKey}
                            turnRolls={turnRolls}
                            dangerSixes={localGameState.consecutiveSixes >= 2}
                            onRoll={() => onRollDice?.()}
                        />
                    </div>
                )}

                {/* Transient Speech Callout Bubble pointing inward toward board */}
                {latestChat && (
                    <div
                        className={`character-speech-bubble ${
                            side === 'left' ? 'is-bubble-right' : 'is-bubble-left'
                        }`}
                    >
                        <ChatContent value={latestChat.text} />
                    </div>
                )}

                {/* Transient CyberSticker Emote Float */}
                {latestEmote && (
                    <div
                        className={`character-emote-float ${
                            side === 'left' ? 'right-0' : 'left-0'
                        }`}
                    >
                        {latestEmote.emoteId?.startsWith('cyber-orb-') ? (
                            <CyberSticker id={latestEmote.emoteId as Parameters<typeof CyberSticker>[0]['id']} size={40} />
                        ) : latestEmote.customText ? (
                            <span className="px-2 py-1 rounded-lg bg-surface-panel border border-line-strong text-ludo-xs font-mono font-bold text-ink-strong">
                                {latestEmote.customText}
                            </span>
                        ) : null}
                    </div>
                )}
            </div>

            {/* Quick-Throw Popover (Rivals only, hidden in spectator mode) */}
            {throwOpen && canQuickThrow && onQuickThrow && (
                <div className="absolute -bottom-11 z-40">
                    <CharacterQuickThrowBar
                        targetColor={color}
                        targetName={player.name}
                        variant="popover"
                        onThrow={onQuickThrow}
                        onClose={() => setThrowOpen(false)}
                    />
                </div>
            )}

            {/* Clean Metadata Cluster Below Podium (Zero Overlap) */}
            <div className="flex flex-col items-center gap-1 w-full max-w-[164px]">
                <div className="flex items-center justify-center gap-1.5 max-w-full">
                    {canInspect && player.walletAddress ? (
                        <button
                            type="button"
                            onClick={() => onOpenProfile?.(player.walletAddress!)}
                            className="text-ludo-xs font-extrabold uppercase tracking-wider truncate hover:underline cursor-pointer"
                            style={{ color: seat.colorVar }}
                        >
                            {player.name}
                        </button>
                    ) : (
                        <span
                            className="text-ludo-xs font-extrabold uppercase tracking-wider truncate"
                            style={{ color: seat.colorVar }}
                        >
                            {player.name}
                        </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-ink-muted leading-none tabular-nums shrink-0">
                        LV.{player.level}
                    </span>
                </div>

                {/* Active Turn / Team / Progress Row */}
                <div className="flex items-center justify-center gap-1.5 w-full">
                    {isActive && !localGameState.winner && (
                        <span
                            className={`px-1.5 py-0.5 rounded text-ludo-xs font-mono font-bold leading-none tabular-nums ${
                                isUrgent
                                    ? 'bg-warn text-accent-ink'
                                    : 'bg-accent text-accent-ink'
                            }`}
                        >
                            {hasOnlineClock && timeLeft > 0 ? `${timeLeft}s` : 'TURN'}
                        </span>
                    )}
                    {isMe && (
                        <span className="px-1 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-semibold text-ink-muted leading-none">
                            YOU
                        </span>
                    )}
                    {teamTag && (
                        <span className="px-1 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-faint leading-none">
                            {teamTag}
                        </span>
                    )}
                </div>

                {/* Token Pips OR Snakes 0..100 Progress Bar (Compositor-Only scaleX) */}
                {isSnakes ? (
                    <div className="w-full flex flex-col gap-0.5 px-1">
                        <div className="flex items-center justify-between text-ludo-xs font-mono text-ink-muted tabular-nums">
                            <span>{snakesTile === 0 ? 'STAGING' : 'TILE'}</span>
                            <span className="font-bold text-ink-strong">
                                {snakesTile}/{SNAKES_FINISH_TILE}
                            </span>
                        </div>
                        <div className="w-full h-1 rounded-full bg-surface-recessed overflow-hidden">
                            <div
                                className="h-full w-full origin-left rounded-full"
                                style={{
                                    backgroundColor: seat.colorVar,
                                    transform: `scaleX(${Math.max(0, Math.min(1, snakesTile / SNAKES_FINISH_TILE))})`,
                                }}
                            />
                        </div>
                    </div>
                ) : (
                    <div className="flex items-center justify-center gap-1.5" aria-label="Token progress">
                        {positions.map((rawPos, idx) => {
                            const pos = Number(rawPos);
                            const isHome = pos === finishIndex;
                            const isOnTrack = pos >= 0 && pos < finishIndex;
                            return (
                                <span
                                    key={idx}
                                    className="w-2.5 h-2.5 rounded-full border transition-opacity"
                                    style={{
                                        backgroundColor: isHome || isOnTrack ? seat.colorVar : 'transparent',
                                        borderColor: isHome || isOnTrack ? seat.colorVar : 'var(--line-strong)',
                                        opacity: isHome ? 1 : isOnTrack ? 0.85 : 0.4,
                                    }}
                                />
                            );
                        })}
                    </div>
                )}

                {/* Compositor-only online countdown rail (only rendered on active seat with server deadlineAt) */}
                {isActive && turnProgress !== null && !localGameState.winner && (
                    <div className="w-full h-1 rounded-full bg-surface-recessed overflow-hidden mt-0.5">
                        <div
                            className="h-full w-full origin-left rounded-full"
                            style={{
                                backgroundColor: isUrgent ? 'var(--warn)' : seat.colorVar,
                                transform: `scaleX(${turnProgress})`,
                            }}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}

export default CharacterHoloPodium;
