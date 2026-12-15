'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { PlayerColor } from '@3077/engine/types';
import { getBoardProfile, resolveBoardVariant } from '@3077/engine/core';
import { getTeam } from '@3077/engine/gameLogic';
import { SNAKES_FINISH_TILE } from '@3077/engine/engine/snakes';
import { AnchoredDiceBay } from '../../AnchoredDiceBay';
import { CyberSticker } from '../../emotes/CyberStickers';
import { ChatContent } from '../../EmojiPicker';
import { CharacterActorRig } from './CharacterActorRig';
import { CharacterQuickThrowBar } from './CharacterQuickThrowBar';
import { SEAT_VARS } from './characterVisuals';
import type { FlankSeatCardProps } from './CharacterHoloPodium';

/**
 * Plan B — Frosted Ceramic (Daybreak 'light') & Synth-Slate (Retro) Flank Totem (4P / 2v2).
 * Matches approved Daybreak concept: crisp vertical card with tinted portrait well,
 * active-turn dynamic breakout + opacity-only halo + floating die + YOUR TURN/ROLLING pill,
 * centered uppercase faction callsign, 4 clean token pips, and inward speech pill.
 */
export function CharacterFlankTotem({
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

    const statusPillLabel = localGameState.isRolling
        ? 'ROLLING'
        : hasOnlineClock && timeLeft > 0
          ? `${timeLeft}s`
          : isMe
            ? 'YOUR TURN'
            : 'TURN';

    return (
        <div
            ref={rootRef}
            data-character-anchor={corner}
            data-seat-color={color}
            data-active={isActive ? 'true' : 'false'}
            className="plan-b-totem-unit relative flex flex-col items-center gap-1.5 w-full select-none"
            style={
                {
                    '--seat-color': seat.colorVar,
                    '--seat-rgb': seat.rgbVar,
                } as React.CSSProperties
            }
        >
            {/* Vertical Frosted Ceramic (Daybreak) / Synth-Slate (Retro) Totem Card */}
            <div
                className={`plan-b-totem-card relative w-[134px] xl:w-[152px] rounded-2xl p-2 flex flex-col items-center gap-2 ${
                    isActive || isWinner ? 'is-active' : ''
                } ${canQuickThrow ? 'cursor-pointer' : ''}`}
                onClick={canQuickThrow ? () => setThrowOpen((v) => !v) : undefined}
                title={canQuickThrow ? `${player.name} · Click to throw reaction` : player.name}
            >
                {/* Tinted Inner Portrait Well — breaks out slightly above top edge on active turn */}
                <div className="plan-b-portrait-well relative w-full h-[106px] xl:h-[120px] rounded-xl flex items-end justify-center">
                    <div
                        className={`plan-b-portrait-breakout absolute inset-x-0 bottom-0 ${
                            isActive || isWinner ? '-top-5 scale-[1.07]' : '-top-2'
                        } transition-transform duration-200 z-10`}
                    >
                        <CharacterActorRig
                            color={color}
                            visual={visual}
                            isActive={isActive}
                            isWinner={isWinner}
                            isDefeated={isDefeated}
                            side={side}
                            mirrorCutout={side === 'right'}
                            size="totem"
                            reaction={reaction}
                            shielded={shielded}
                            boostArmed={boostArmed}
                            carryingFlag={carryingFlag}
                            pageHidden={pageHidden}
                            breathePhaseIndex={breathePhaseIndex}
                            parallax={parallax}
                        />
                    </div>
                </div>

                {/* Centered Uppercase Faction Callsign + Level */}
                <div className="flex flex-col items-center gap-1 w-full">
                    <div className="flex items-center justify-center gap-1 max-w-full">
                        {canInspect && player.walletAddress ? (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenProfile?.(player.walletAddress!);
                                }}
                                className="text-ludo-sm font-extrabold uppercase tracking-wide truncate hover:underline cursor-pointer"
                                style={{ color: seat.colorVar }}
                            >
                                {player.name}
                            </button>
                        ) : (
                            <span
                                className="text-ludo-sm font-extrabold uppercase tracking-wide truncate"
                                style={{ color: seat.colorVar }}
                            >
                                {player.name}
                            </span>
                        )}
                    </div>

                    {teamTag && (
                        <span className="text-ludo-xs font-mono text-ink-faint leading-none">
                            {teamTag} · LV.{player.level}
                        </span>
                    )}

                    {/* Token Pips OR Snakes 0..100 Bar */}
                    {isSnakes ? (
                        <div className="w-full flex flex-col gap-0.5 px-0.5">
                            <div className="flex items-center justify-between text-ludo-xs font-mono text-ink-muted tabular-nums">
                                <span>{snakesTile === 0 ? 'STAGING' : 'TILE'}</span>
                                <span className="font-bold text-ink-strong">
                                    {snakesTile}/{SNAKES_FINISH_TILE}
                                </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-surface-recessed overflow-hidden">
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
                                        className="w-2.5 h-2.5 rounded-full border"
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

                    {/* Compositor-only countdown bar on active online turn */}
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

                {/* Single Active AnchoredDiceBay — cleanly offset outside inner shoulder */}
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

                {/* Transient Inward Speech Callout */}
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

            {/* Active Status Micro-Pill Below Totem (Plan B signature: ROLLING / YOUR TURN / Ns) */}
            {isActive && !localGameState.winner && (
                <span
                    className="px-2.5 py-0.5 rounded-full border text-ludo-xs font-mono font-bold uppercase tracking-wider tabular-nums"
                    style={{
                        color: isUrgent ? 'var(--warn)' : seat.colorVar,
                        borderColor: isUrgent ? 'var(--warn)' : seat.colorVar,
                        backgroundColor: 'var(--surface-panel)',
                    }}
                >
                    {statusPillLabel}
                </span>
            )}

            {/* Quick-Throw Popover */}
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
        </div>
    );
}

export default CharacterFlankTotem;
