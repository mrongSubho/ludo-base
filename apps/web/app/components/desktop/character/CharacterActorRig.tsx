'use client';

/**
 * CharacterActorRig.tsx
 *
 * 5-layer compositor-only character actor:
 *  - CSS-only idle breathing & sway (zero JS at idle)
 *  - opacity/transform-only aura and rim layers (no animated filter)
 *  - GSAP strictly for short transient reaction bursts
 *  - the inner portrait image is the ONLY mirrored element on the right flank
 */

import React, { useEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import type { PlayerColor } from '@3077/engine/types';
import { getBoardProfile, resolveBoardVariant, type EngineGameMode } from '@3077/engine/core';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import {
    factionColorVar,
    type CharacterStatus,
    type FlankSide,
    type SeatCharacterVisual,
} from './characterVisuals';
import type { CharacterReaction } from './useCharacterReactionEngine';
import type { CharacterSeatProps } from './seatTypes';
import { AnchoredDiceBay } from '../../AnchoredDiceBay';
import { SNAKES_FINISH_TILE } from '@3077/engine/engine/snakes';
import {
    PROJECTILES,
    type EmoteEvent,
    type ProjectileId,
} from '@3077/tokens/emotes';
import {
    CtfFlagBeaconIcon,
    OverdriveBoltIcon,
    StickerOrbIcon,
    VaultShieldIcon,
} from '../../icons';

export interface CharacterActorRigProps {
    visual: SeatCharacterVisual;
    color: PlayerColor;
    side: FlankSide;
    isActive: boolean;
    name: string;
    reaction: CharacterReaction | null;
    delayMs?: number;
    className?: string;
    /** Plan A clips the lower body to the hexagon while the head breaks out. */
    clipVariant?: 'hex' | 'none';
    statuses?: CharacterStatus[];
}

export function CharacterActorRig({
    visual,
    color,
    side,
    isActive,
    name,
    reaction,
    delayMs = 0,
    className = '',
    clipVariant = 'none',
    statuses = [],
}: CharacterActorRigProps) {
    const reduced = useReducedMotion();
    const reactionRef = useRef<HTMLDivElement | null>(null);
    const sheenRef = useRef<HTMLDivElement | null>(null);
    const reactionId = reaction?.id;
    const reactionType = reaction?.type;
    const reactionDetail = reaction?.detail;

    useEffect(() => {
        const el = reactionRef.current;
        if (!el || !reactionType || reactionId === undefined || reduced) return;

        const timeline = gsap.timeline({ defaults: { overwrite: 'auto' } });
        const sheen = sheenRef.current;
        if (sheen && (reactionType === 'turn_start' || reactionType === 'rolled_six')) {
            timeline
                .fromTo(
                    sheen,
                    { xPercent: -160, opacity: 0 },
                    { xPercent: 160, opacity: 0.85, duration: 0.42, ease: 'power2.inOut' },
                    0,
                )
                .to(sheen, { opacity: 0, duration: 0.12 }, 0.36);
        }
        switch (reactionType) {
            case 'turn_start':
                timeline
                    .to(el, { scale: 1.06, duration: 0.18, ease: 'back.out(1.6)' })
                    .to(el, { scale: 1, duration: 0.2, ease: 'power2.out' });
                break;
            case 'rolling':
                timeline
                    .to(el, { y: 4, scaleY: 0.97, duration: 0.12 })
                    .to(el, { y: -5, scaleY: 1.02, duration: 0.16, ease: 'power2.out' })
                    .to(el, { y: 0, scaleY: 1, duration: 0.12 });
                break;
            case 'rolled_six':
                timeline
                    .to(el, { y: -10, scale: 1.12, duration: 0.24, ease: 'back.out(2)' })
                    .to(el, { y: 0, scale: 1, duration: 0.28, ease: 'power2.out' });
                break;
            case 'bust':
                timeline
                    .to(el, { y: 6, rotation: -3, duration: 0.16 })
                    .to(el, { x: -4, duration: 0.08 })
                    .to(el, { x: 4, duration: 0.08 })
                    .to(el, { x: 0, y: 0, rotation: 0, duration: 0.2 });
                break;
            case 'capture_attacker':
                timeline
                    .to(el, { x: side === 'left' ? 20 : -20, rotation: side === 'left' ? 4 : -4, scale: 1.1, duration: 0.13, ease: 'power3.out' })
                    .to(el, { x: 0, rotation: 0, scale: 1, duration: 0.32, ease: 'elastic.out(1, 0.45)' });
                break;
            case 'capture_victim':
            case 'nuke_hit':
                timeline
                    .to(el, { x: side === 'left' ? -14 : 14, rotation: side === 'left' ? -5 : 5, duration: 0.12 })
                    .to(el, { x: 5, duration: 0.07 })
                    .to(el, { x: -4, duration: 0.07 })
                    .to(el, { x: 0, rotation: 0, duration: 0.18 });
                break;
            case 'snakes_ladder':
                timeline
                    .to(el, { y: -14, scale: 1.1, duration: 0.24, ease: 'power2.out' })
                    .to(el, { y: 0, scale: 1, duration: 0.24 });
                break;
            case 'snakes_bite':
                timeline
                    .to(el, { y: 10, rotation: side === 'left' ? -4 : 4, duration: 0.2 })
                    .to(el, { y: 0, rotation: 0, duration: 0.24 });
                break;
            case 'ctf_steal':
                timeline
                    .to(el, { scale: 1.1, y: -6, duration: 0.2, ease: 'back.out(2)' })
                    .to(el, { scale: 1, y: 0, duration: 0.24 });
                break;
            case 'projectile_hit':
                timeline.to(el, {
                    x: side === 'left' ? -8 : 8,
                    rotation: side === 'left' ? -3 : 3,
                    duration: 0.36,
                    ease: 'elastic.out(1, 0.4)',
                }).to(el, { x: 0, rotation: 0, duration: 0.01 });
                break;
            case 'finish':
                timeline
                    .to(el, { y: -9, scale: 1.09, duration: 0.2, ease: 'back.out(2)' })
                    .to(el, { y: 0, scale: 1, duration: 0.22 });
                break;
            case 'victory':
                timeline.to(el, { scale: 1.08, duration: 0.4, ease: 'sine.inOut', yoyo: true, repeat: 1 });
                break;
            default:
                break;
        }

        const onVisibility = () => {
            if (document.hidden) timeline.pause();
            else timeline.resume();
        };
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            document.removeEventListener('visibilitychange', onVisibility);
            timeline.kill();
        };
    }, [reactionId, reactionType, reduced, side]);

    return (
        <div
            className={`character-actor ${className}`}
            data-active={isActive ? 'true' : 'false'}
            data-kind={visual.kind}
        >
            <div
                className="character-aura"
                aria-hidden="true"
                style={{
                    background: `radial-gradient(ellipse at 50% 62%, ${factionColorVar(color)} 0%, transparent 68%)`,
                }}
            />
            <div
                className="character-rim"
                aria-hidden="true"
                style={{ boxShadow: `0 0 22px ${factionColorVar(color)}` }}
            />

            <div className={`character-mask ${clipVariant === 'hex' ? 'character-hex-mask' : ''}`}>
                <div className="character-breathe" style={{ animationDelay: `${delayMs}ms` }}>
                    <div className="character-sway" style={{ animationDelay: `${delayMs * 0.7}ms` }}>
                        <div ref={reactionRef} className="character-reaction-target">
                            {visual.imageSrc ? (
                                <img
                                    src={visual.imageSrc}
                                    alt=""
                                    width={300}
                                    height={360}
                                    draggable={false}
                                    className="character-cutout-img"
                                    style={visual.mirrorOnRight ? { transform: 'scaleX(-1)' } : undefined}
                                />
                            ) : (
                                <div
                                    className="character-monogram"
                                    style={{ color: factionColorVar(color) }}
                                    aria-hidden="true"
                                >
                                    {name.slice(0, 1).toUpperCase()}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            <div ref={sheenRef} className="character-specular" aria-hidden="true" />

            {statuses.includes('shield') && (
                <span className="character-status character-status-shield" title="Shield active" aria-label="Shield active">
                    <VaultShieldIcon className="w-3.5 h-3.5" active />
                </span>
            )}
            {statuses.includes('boost') && (
                <span className="character-status character-status-boost" title="Boost active" aria-label="Boost active">
                    <OverdriveBoltIcon className="w-3.5 h-3.5" active />
                </span>
            )}
            {statuses.includes('ctf') && (
                <span className="character-status character-status-ctf" title="Carrying flag" aria-label="Carrying flag">
                    <CtfFlagBeaconIcon className="w-3.5 h-3.5" active />
                </span>
            )}
            {statuses.includes('afk') && (
                <span className="character-status character-status-afk" title="Autopilot active">
                    AUTO-AI
                </span>
            )}

            {reactionType === 'projectile_hit' && (
                <span
                    key={reactionId}
                    className={`character-impact character-impact-${reactionDetail ?? 'default'}`}
                    aria-hidden="true"
                />
            )}

            {visual.brandSrc && (
                <span className="character-brand-crest" title="AI Operator">
                    <img src={visual.brandSrc} alt="" width={14} height={14} />
                </span>
            )}
        </div>
    );
}

// ─── Shared telemetry / speech pieces ───────────────────────────────────────

export interface CharacterTelemetryProps {
    name: string;
    level: number;
    color: PlayerColor;
    isActive: boolean;
    isMe: boolean;
    timeLeft: number;
    hasTurnClock: boolean;
    playerCount: string | number;
    positions: number[];
    gameMode: string;
    isSnakes: boolean;
    kicks: number;
    steals?: number;
    teamTag?: 'A' | 'B' | null;
    compact?: boolean;
}

export function CharacterTelemetry({
    name,
    level,
    color,
    isActive,
    isMe,
    timeLeft,
    hasTurnClock,
    playerCount,
    positions,
    gameMode,
    isSnakes,
    kicks,
    steals = 0,
    teamTag = null,
    compact = false,
}: CharacterTelemetryProps) {
    const faction = factionColorVar(color);
    const total = positions.length || 4;
    const finishTarget = isSnakes
        ? SNAKES_FINISH_TILE
        : getBoardProfile(
              resolveBoardVariant(
                  gameMode as EngineGameMode,
                  playerCount === '2v2'
                      ? '2v2'
                      : playerCount === '1v1' || playerCount === 2
                        ? '1v1'
                        : '4P',
              ),
          ).finishIndex;
    const home = positions.filter((p) => Number(p) === finishTarget).length;
    const tile = isSnakes ? Math.max(0, Number(positions[0] ?? 0)) : 0;
    const isCtf = gameMode === 'ctf';
    const isQuicky = gameMode === 'quicky';

    return (
        <div className={`character-telemetry flex flex-col items-center gap-1 min-w-0 ${compact ? 'text-center' : ''}`}>
            <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                <span
                    className="text-ludo-sm font-bold uppercase tracking-wide truncate"
                    style={{ color: faction }}
                >
                    {name}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-muted tabular-nums shrink-0">
                    LV.{level}
                </span>
                {isMe && (
                    <span className="px-1.5 py-0.5 rounded bg-accent-soft border border-accent/35 text-ludo-xs font-mono font-semibold text-accent leading-none shrink-0">
                        YOU
                    </span>
                )}
                {teamTag && playerCount === '2v2' && (
                    <span className="px-1 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-faint leading-none shrink-0">
                        {teamTag}
                    </span>
                )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap justify-center">
                {isActive && (
                    <span
                        className={`px-1.5 py-0.5 rounded text-ludo-xs font-mono font-bold tabular-nums ${
                            hasTurnClock && timeLeft <= 5
                                ? 'bg-warn text-accent-ink'
                                : 'bg-accent text-accent-ink'
                        }`}
                    >
                        {hasTurnClock ? `${timeLeft}s` : 'TURN'}
                    </span>
                )}

                {isSnakes ? (
                    <span className="flex items-center gap-1.5">
                        <span className="w-16 h-1.5 rounded-full bg-surface-recessed overflow-hidden">
                            <span
                                className="block h-full w-full origin-left rounded-full"
                                style={{
                                    backgroundColor: faction,
                                    transform: `scaleX(${Math.max(0, Math.min(1, tile / SNAKES_FINISH_TILE))})`,
                                }}
                            />
                        </span>
                        <span className="text-ludo-xs font-mono text-ink-muted tabular-nums">
                            {tile}/{SNAKES_FINISH_TILE}
                        </span>
                    </span>
                ) : (
                    <>
                        <span className="flex items-center gap-1" aria-label="Token statuses">
                            {positions.map((posRaw, idx) => {
                                const pos = Number(posRaw);
                                const inYard = pos === -1;
                                return (
                                    <span
                                        key={idx}
                                        className={`w-2 h-2 rounded-full border ${
                                            inYard
                                                ? 'bg-surface-panel border-line-strong opacity-45'
                                                : 'border-transparent'
                                        }`}
                                        style={inYard ? undefined : { backgroundColor: faction }}
                                    />
                                );
                            })}
                        </span>
                        <span className="text-ludo-xs font-mono text-ink-muted tabular-nums">
                            {isQuicky
                                ? `KICKS ${kicks}/3`
                                : isCtf
                                  ? `FLAG ${steals}`
                                  : `HOME ${home}/${total}`}
                        </span>
                    </>
                )}
            </div>
        </div>
    );
}

export function CharacterSpeechBubble({
    text,
    side,
}: {
    text: string;
    side: FlankSide;
}) {
    return (
        <div className={`character-speech character-speech-${side}`} role="status">
            {text}
        </div>
    );
}

export function CharacterEmoteBubble({ emote, side }: { emote: EmoteEvent; side: FlankSide }) {
    return (
        <div className={`character-emote character-emote-${side}`} role="status">
            {emote.assetUrl ? (
                <img src={emote.assetUrl} alt="" width={28} height={28} />
            ) : (
                <span>{emote.customText || emote.emoteId}</span>
            )}
        </div>
    );
}

/** Compact opponent reaction radial. Never rendered for your own seat. */
export function CharacterQuickThrow({
    color,
    side,
    name,
    onQuickThrow,
    disabled = false,
}: {
    color: PlayerColor;
    side: FlankSide;
    name: string;
    onQuickThrow?: (toColor: PlayerColor, projectileId: ProjectileId) => void;
    disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    if (!onQuickThrow || disabled) return null;

    return (
        <div className={`character-quick-throw character-quick-throw-${side}`}>
            {open && (
                <div className="character-quick-throw-menu" role="menu" aria-label={`Throw reaction at ${name}`}>
                    {PROJECTILES.map((projectile) => (
                        <button
                            key={projectile.id}
                            type="button"
                            role="menuitem"
                            title={projectile.label}
                            aria-label={projectile.label}
                            className="character-quick-throw-item"
                            style={{ color: projectile.accent }}
                            onClick={() => {
                                onQuickThrow(color, projectile.id);
                                setOpen(false);
                            }}
                        >
                            <StickerOrbIcon className="w-3.5 h-3.5" active />
                        </button>
                    ))}
                </div>
            )}
            <button
                type="button"
                className="character-quick-throw-trigger"
                aria-expanded={open}
                aria-label={`Throw reaction at ${name}`}
                onClick={() => setOpen((value) => !value)}
            >
                <StickerOrbIcon className="w-3.5 h-3.5" active={open} />
            </button>
        </div>
    );
}

/** The single active-seat dice bay. Spectators and inactive seats get nothing. */
export function CharacterDiceBay({ seat }: { seat: CharacterSeatProps }) {
    const {
        player,
        corner,
        side,
        isActive,
        isMe,
        canRoll,
        spectatorMode,
        localGameState,
        stageFeed,
        onRollDice,
    } = seat;

    if (!isActive || spectatorMode || !onRollDice) return null;

    return (
        <AnchoredDiceBay
            color={player.color}
            corner={corner}
            side={side === 'left' ? 'left' : 'right'}
            rowEdge="bottom"
            canRoll={canRoll}
            isRolling={Boolean(localGameState.isRolling)}
            diceValue={localGameState.diceValue ?? null}
            boostActive={localGameState.activeBoost === player.color}
            boostPendingDice={localGameState.boostPendingDice ?? null}
            bustKey={
                stageFeed.bustState?.color === player.color ? stageFeed.bustState.key : 0
            }
            turnRolls={stageFeed.turnRolls}
            dangerSixes={Number(localGameState.consecutiveSixes || 0) >= 2}
            hapticsEnabled={isMe && !player.isAi}
            onRoll={onRollDice}
        />
    );
}
