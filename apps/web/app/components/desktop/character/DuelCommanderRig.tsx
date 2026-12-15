'use client';

import React from 'react';
import type { BoardPlayer, GameState, PlayerColor, PowerItem, PowerType } from '@3077/engine/types';
import type { Corner } from '@3077/engine/boardLayout';
import type { TurnRollEntry } from '@3077/tokens/diceVisuals';
import type { EmoteEvent, ProjectileId } from '@3077/tokens/emotes';
import type { ChatEvent } from '@3077/client/chat';
import { computeQuickyScore, getBoardProfile, resolveBoardVariant } from '@3077/engine/core';
import { SNAKES_FINISH_TILE } from '@3077/engine/engine/snakes';
import type { Player } from '@/hooks/useGameEngine';
import { AnchoredDiceBay } from '../../AnchoredDiceBay';
import { CyberSticker } from '../../emotes/CyberStickers';
import { ChatContent } from '../../EmojiPicker';
import { PowerArmory } from '../PowerArmory';
import { CharacterActorRig } from './CharacterActorRig';
import { CharacterQuickThrowBar } from './CharacterQuickThrowBar';
import { SEAT_VARS, type ResolvedCharacterVisual } from './characterVisuals';
import type { CharacterReactionSignal } from './useCharacterReactionEngine';

export interface DuelCommanderRigProps {
    player: Player | BoardPlayer;
    corner: Corner;
    side: 'left' | 'right';
    visual: ResolvedCharacterVisual;
    localGameState: GameState;
    gameMode: string;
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
    /** True when flank >= 196px and gameMode === 'power' on local commander. */
    showDockedArmoryGrid: boolean;
    armoryItems: PowerItem[];
    canUsePowers: boolean;
    targetingType: PowerType | null;
    onUsePower?: (type: PowerType) => void;
    turnProgress: number | null;
    pageHidden: boolean;
    breathePhaseIndex: number;
    parallax?: { x: number; y: number };
}

/**
 * Plan C — Full-Height 1v1 Duel Commander (ALL 3 themes: 3077, Retro, Daybreak 'light').
 * Matches approved preview `/workspace/deliverables/ludo-3077-plan-c-1v1-fixed-preview.jpg`:
 * Vertically centered 3-zone stack with ZERO dead vertical space and ZERO UI overlap:
 *   Zone 1: Sculpted 45° CNC angled holo-shield (~240-264px tall) + break-out bust +
 *           3D elliptical orbital floor ring + active AnchoredDiceBay floating OUTSIDE upper-inner shoulder.
 *   Zone 2: Clean unobstructed Callsign · LV · YOU/AI · TURN/Clock · Pips · Objective Plaque.
 *   Zone 3: Local -> solid 2x2 PowerArmory (when >= 196px & Power Arena);
 *           Rival -> balanced 4-button Quick-Throw reaction bar (EMP · GHOST · CRYO · PIE).
 */
export function DuelCommanderRig({
    player,
    corner,
    side,
    visual,
    localGameState,
    gameMode,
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
    showDockedArmoryGrid,
    armoryItems,
    canUsePowers,
    targetingType,
    onUsePower,
    turnProgress,
    pageHidden,
    breathePhaseIndex,
    parallax,
}: DuelCommanderRigProps) {
    const color = player.color as PlayerColor;
    const seat = SEAT_VARS[color];

    const variant =
        localGameState.boardVariant ??
        resolveBoardVariant(localGameState.gameMode, localGameState.playerCount);
    const isSnakes = variant === 'snakes10' || gameMode === 'snakes';
    const isQuicky = gameMode === 'quicky';
    const isCtf = gameMode === 'ctf';
    const finishIndex = isSnakes ? SNAKES_FINISH_TILE : getBoardProfile(variant).finishIndex;
    const positions = (localGameState.positions?.[color] as number[]) || [];
    const homeCount = positions.filter((p) => Number(p) === finishIndex).length;
    const snakesTile = isSnakes ? Math.max(0, Number(positions[0] ?? 0)) : 0;
    const quickyScore = isQuicky
        ? computeQuickyScore(localGameState.positions, localGameState.matchStats, color, variant)
        : null;
    const ctfSteals = isCtf ? localGameState.ctfState?.stealsByColor?.[color] ?? 0 : 0;

    const objectiveText = isSnakes
        ? `TILE ${snakesTile}/${SNAKES_FINISH_TILE}`
        : isQuicky && quickyScore
          ? `SCORE ${quickyScore.total}/3`
          : isCtf
            ? `STEALS ${ctfSteals}`
            : `HOME ${homeCount}/${positions.length || 4}`;

    const isWinner = Boolean(localGameState.winner && localGameState.winner === color);
    const isDefeated = Boolean(localGameState.winner && localGameState.winner !== color);
    const hasOnlineClock = Boolean(localGameState.deadlineAt);
    const timeLeft = typeof localGameState.timeLeft === 'number' ? Math.max(0, Math.ceil(localGameState.timeLeft)) : 0;
    const isUrgent = isActive && hasOnlineClock && timeLeft > 0 && timeLeft <= 5;
    const shielded = (localGameState.activeShields ?? []).some((s) => s.color === color);
    const boostArmed = localGameState.activeBoost === color;
    const carryingFlag =
        isCtf &&
        localGameState.ctfState?.status === 'carried' &&
        localGameState.ctfState?.carrier === color;

    const canInspect = Boolean(
        onOpenProfile && player.walletAddress && !player.isAi && player.walletAddress.startsWith('0x'),
    );

    return (
        <div
            data-character-anchor={corner}
            data-seat-color={color}
            data-active={isActive ? 'true' : 'false'}
            className="plan-c-commander-column relative flex flex-col items-center justify-center gap-3 w-full select-none"
            style={
                {
                    '--seat-color': seat.colorVar,
                    '--seat-rgb': seat.rgbVar,
                } as React.CSSProperties
            }
        >
            {/* ── ZONE 1: Proportioned 45° CNC Holo-Shield + Break-Out Bust + Floating Outer-Shoulder Die ── */}
            <div className="plan-c-shield-stage relative w-full h-[228px] xl:h-[256px] flex items-end justify-center">
                {/* 45° Chamfered CNC Holo-Shield SVG Frame */}
                <svg
                    viewBox="0 0 220 250"
                    preserveAspectRatio="none"
                    className="plan-c-shield-svg absolute inset-0 w-full h-full pointer-events-none"
                    fill="none"
                    aria-hidden="true"
                >
                    {/* Outer opacity-animated glow border */}
                    <polygon
                        points="26,8 194,8 214,28 214,218 194,240 26,240 6,218 6,28"
                        stroke={isUrgent ? 'var(--warn)' : seat.colorVar}
                        strokeWidth={isActive ? 5 : 2}
                        opacity={isActive || isWinner ? 0.3 : 0.1}
                        className="transition-opacity duration-200"
                    />
                    {/* Main chamfered glass plate */}
                    <polygon
                        points="27,10 193,10 212,29 212,217 193,238 27,238 8,217 8,29"
                        fill="var(--surface-panel)"
                        fillOpacity="0.86"
                        stroke={isUrgent ? 'var(--warn)' : seat.colorVar}
                        strokeWidth={isActive || isWinner ? 2 : 1.25}
                        strokeOpacity={isActive || isWinner ? 0.92 : 0.45}
                    />
                    {/* Inner tactical hairline chamfer */}
                    <polygon
                        points="32,18 188,18 204,34 204,212 188,230 32,230 16,212 16,34"
                        stroke={seat.colorVar}
                        strokeWidth="0.8"
                        strokeOpacity={isActive ? 0.35 : 0.16}
                    />
                </svg>

                {/* Angled 3D Elliptical Orbital Floor Ring at Base of Shield */}
                <div
                    className={`plan-c-orbital-ring ${isActive || isWinner ? 'is-lit' : ''}`}
                    aria-hidden="true"
                />

                {/* Break-Out Character Actor (head rises cleanly above top chamfer rim; lower clips cleanly at bottom) */}
                <div className="plan-c-bust-slot absolute -top-7 inset-x-2 bottom-2.5 z-10">
                    <CharacterActorRig
                        color={color}
                        visual={visual}
                        isActive={isActive}
                        isWinner={isWinner}
                        isDefeated={isDefeated}
                        side={side}
                        mirrorCutout={side === 'right'}
                        size="commander"
                        reaction={reaction}
                        shielded={shielded}
                        boostArmed={boostArmed}
                        carryingFlag={carryingFlag}
                        pageHidden={pageHidden}
                        breathePhaseIndex={breathePhaseIndex}
                        parallax={parallax}
                    />
                </div>

                {/* Single Active AnchoredDiceBay — positioned cleanly OUTSIDE upper-inner shoulder (zero overlap!) */}
                {isActive && !localGameState.winner && (
                    <div
                        className={`plan-c-floating-dice ${
                            side === 'left' ? 'is-shoulder-right' : 'is-shoulder-left'
                        }`}
                    >
                        <AnchoredDiceBay
                            color={color}
                            corner={corner}
                            side={side}
                            rowEdge={side === 'left' ? 'bottom' : 'top'}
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

                {/* Transient Speech Callout */}
                {latestChat && (
                    <div
                        className={`character-speech-bubble ${
                            side === 'left' ? 'is-bubble-right' : 'is-bubble-left'
                        }`}
                    >
                        <ChatContent value={latestChat.text} />
                    </div>
                )}

                {/* Transient CyberSticker Float */}
                {latestEmote && (
                    <div
                        className={`character-emote-float ${
                            side === 'left' ? 'right-1' : 'left-1'
                        }`}
                    >
                        {latestEmote.emoteId?.startsWith('cyber-orb-') ? (
                            <CyberSticker id={latestEmote.emoteId as Parameters<typeof CyberSticker>[0]['id']} size={44} />
                        ) : latestEmote.customText ? (
                            <span className="px-2 py-1 rounded-lg bg-surface-panel border border-line-strong text-ludo-xs font-mono font-bold text-ink-strong">
                                {latestEmote.customText}
                            </span>
                        ) : null}
                    </div>
                )}
            </div>

            {/* ── ZONE 2: Dedicated Unobstructed Callsign, Status & Objective Plaque ── */}
            <div className="w-full flex flex-col items-center gap-1.5 px-1">
                <div className="flex items-center justify-center gap-1.5 max-w-full">
                    {canInspect && player.walletAddress ? (
                        <button
                            type="button"
                            onClick={() => onOpenProfile?.(player.walletAddress!)}
                            className="text-ludo-md font-extrabold uppercase tracking-wider truncate hover:underline cursor-pointer"
                            style={{ color: seat.colorVar }}
                        >
                            {player.name}
                        </button>
                    ) : (
                        <span
                            className="text-ludo-md font-extrabold uppercase tracking-wider truncate"
                            style={{ color: seat.colorVar }}
                        >
                            {player.name}
                        </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-ink-muted leading-none tabular-nums shrink-0">
                        LV.{player.level}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-semibold text-ink-faint leading-none shrink-0">
                        {isMe ? 'YOU' : player.isAi ? 'AI' : 'RIVAL'}
                    </span>
                </div>

                {/* Turn Badge + Pips + Objective Readout */}
                <div className="flex items-center justify-center gap-2 flex-wrap">
                    {isActive && !localGameState.winner && (
                        <span
                            className={`px-2 py-0.5 rounded text-ludo-xs font-mono font-bold leading-none tabular-nums ${
                                isUrgent ? 'bg-warn text-accent-ink' : 'bg-accent text-accent-ink'
                            }`}
                        >
                            {hasOnlineClock && timeLeft > 0 ? `${timeLeft}s` : 'TURN'}
                        </span>
                    )}

                    {!isSnakes && (
                        <div className="flex items-center gap-1" aria-label="Token progress">
                            {positions.map((rawPos, idx) => {
                                const pos = Number(rawPos);
                                const isHome = pos === finishIndex;
                                const isOnTrack = pos >= 0 && pos < finishIndex;
                                return (
                                    <span
                                        key={idx}
                                        className="w-2 h-2 rounded-full border"
                                        style={{
                                            backgroundColor: isHome || isOnTrack ? seat.colorVar : 'transparent',
                                            borderColor: isHome || isOnTrack ? seat.colorVar : 'var(--line-strong)',
                                            opacity: isHome ? 1 : isOnTrack ? 0.88 : 0.4,
                                        }}
                                    />
                                );
                            })}
                        </div>
                    )}

                    <span className="text-ludo-xs font-mono font-semibold text-ink-muted tabular-nums">
                        {objectiveText}
                    </span>
                </div>

                {/* Compositor-only Snakes progress bar OR online countdown rail */}
                {isSnakes && (
                    <div className="w-full h-1.5 rounded-full bg-surface-recessed overflow-hidden">
                        <div
                            className="h-full w-full origin-left rounded-full"
                            style={{
                                backgroundColor: seat.colorVar,
                                transform: `scaleX(${Math.max(0, Math.min(1, snakesTile / SNAKES_FINISH_TILE))})`,
                            }}
                        />
                    </div>
                )}

                {isActive && turnProgress !== null && !localGameState.winner && (
                    <div className="w-full h-1 rounded-full bg-surface-recessed overflow-hidden">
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

            {/* ── ZONE 3: Dedicated Below-Nameplate Dock (Power Armory on Local, Quick-Throw on Rival) ── */}
            {showDockedArmoryGrid && (
                <PowerArmory
                    variant="grid"
                    items={armoryItems}
                    canUsePowers={canUsePowers}
                    targetingType={targetingType}
                    onUsePower={onUsePower}
                    readOnly={spectatorMode}
                />
            )}

            {!isMe && !spectatorMode && onQuickThrow && (
                <CharacterQuickThrowBar
                    targetColor={color}
                    targetName={player.name}
                    variant="inline"
                    onThrow={onQuickThrow}
                />
            )}
        </div>
    );
}

export default DuelCommanderRig;
