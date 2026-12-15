'use client';

/**
 * DesktopCharacterStage.tsx
 *
 * Plan A/B/C orchestrator around the square board:
 *  - resolves the variant from match shape + runtime theme
 *  - assigns deterministic unique pilots per match
 *  - runs the single shared, deadline-driven countdown rAF (one clock, no
 *    per-seat timers) writing --turn-progress for compositor-only rails
 *  - exposes [data-character-anchor] targets for projectile targeting
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { gsap } from 'gsap';
import type { GameState, PlayerColor, PowerType } from '@3077/engine/types';
import type { ColorCorner, Corner } from '@3077/engine/boardLayout';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { BoardProjectileLayer } from '../../BoardProjectileLayer';
import { CharacterHoloPodium } from './CharacterHoloPodium';
import { CharacterFlankTotem } from './CharacterFlankTotem';
import { DuelCommanderRig } from './DuelCommanderRig';
import { DuelVsTetherSvg } from './DuelVsTetherSvg';
import {
    assignUniqueMatchPilots,
    resolveCharacterStageVariant,
    resolveSeatCharacterVisual,
    type DesktopStageFeed,
    type FlankSide,
    type SeatPlayer,
} from './characterVisuals';
import { useCharacterReactionEngine } from './useCharacterReactionEngine';

interface DesktopCharacterStageProps {
    players: SeatPlayer[];
    colorCorner: ColorCorner;
    uiSlots?: Partial<Record<Corner, PlayerColor | null>>;
    localGameState: GameState;
    myPlayer?: SeatPlayer | null;
    playerCount: string | number;
    gameMode: string;
    stageFeed: DesktopStageFeed;
    theme?: string;
    canRoll?: boolean;
    spectatorMode?: boolean;
    canUsePowers?: boolean;
    targetingType?: PowerType | null;
    onUsePower?: (type: PowerType) => void;
    onRollDice?: () => void;
    armoryVariant?: 'strip' | 'grid';
    children: React.ReactNode;
}

interface SeatEntry {
    player: SeatPlayer;
    corner: Corner;
}

const CORNER_ORDER: Corner[] = ['TL', 'BL', 'TR', 'BR'];

export function DesktopCharacterStage({
    players,
    colorCorner,
    uiSlots,
    localGameState,
    myPlayer,
    playerCount,
    gameMode,
    stageFeed,
    theme,
    canRoll = false,
    spectatorMode = false,
    canUsePowers = false,
    targetingType = null,
    onUsePower,
    onRollDice,
    armoryVariant = 'strip',
    children,
}: DesktopCharacterStageProps) {
    const reduced = useReducedMotion();
    const stageRef = useRef<HTMLDivElement | null>(null);

    const variant = resolveCharacterStageVariant(playerCount, theme);
    const is1v1 = variant === 'plan-c-1v1-commander';
    const pilotAssignments = useMemo(() => assignUniqueMatchPilots(players), [players]);
    const reactions = useCharacterReactionEngine(localGameState, stageFeed);

    const rawTimeLeft =
        typeof localGameState.timeLeft === 'number'
            ? Math.max(0, Math.ceil(localGameState.timeLeft))
            : 0;
    const deadlineLeft =
        typeof localGameState.deadlineAt === 'number'
            ? Math.max(0, Math.ceil((localGameState.deadlineAt - Date.now()) / 1000))
            : 0;
    const timeLeft = Math.max(rawTimeLeft, deadlineLeft);
    const hasTurnClock = timeLeft > 0;

    // ONE shared clock for every seat. rAF is throttled by the browser in
    // hidden tabs, so this pauses naturally; local/bot matches have no
    // deadlineAt and run zero frames.
    useEffect(() => {
        const el = stageRef.current;
        const deadline = localGameState.deadlineAt;
        if (!el) return;
        if (!deadline || localGameState.winner) {
            el.style.setProperty('--turn-progress', '1');
            return;
        }
        const start = Math.max(1, deadline - Date.now());
        let raf = 0;
        const tick = () => {
            const remaining = Math.max(0, deadline - Date.now());
            el.style.setProperty('--turn-progress', (remaining / start).toFixed(4));
            if (remaining > 0) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [
        localGameState.deadlineAt,
        localGameState.winner,
        localGameState.currentPlayer,
        reduced,
    ]);

    // Idle CSS loops pause in hidden tabs without touching React state.
    useEffect(() => {
        const update = () => {
            document.documentElement.dataset.pageHidden = document.hidden
                ? 'true'
                : 'false';
        };
        update();
        document.addEventListener('visibilitychange', update);
        return () => document.removeEventListener('visibilitychange', update);
    }, []);

    // Pointer parallax on the actor shells (never the reaction target, so it
    // composes with reaction timelines). Fine pointers only; reduced motion
    // opts out; everything is killed on unmount.
    useEffect(() => {
        if (reduced || typeof window === 'undefined') return;
        if (!window.matchMedia('(pointer: fine)').matches) return;
        const stage = stageRef.current;
        if (!stage) return;
        const actors = Array.from(stage.querySelectorAll<HTMLElement>('.character-actor'));
        if (actors.length === 0) return;

        const setters = actors.map((actor) => ({
            x: gsap.quickTo(actor, 'x', { duration: 0.5, ease: 'power3.out' }),
            y: gsap.quickTo(actor, 'y', { duration: 0.5, ease: 'power3.out' }),
            rotateY: gsap.quickTo(actor, 'rotationY', { duration: 0.6, ease: 'power3.out' }),
        }));

        const onMove = (event: PointerEvent) => {
            const rect = stage.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const nx = (event.clientX - rect.left) / rect.width - 0.5;
            const ny = (event.clientY - rect.top) / rect.height - 0.5;
            setters.forEach((setter) => {
                setter.x(nx * 7);
                setter.y(ny * 5);
                setter.rotateY(nx * 6);
            });
        };

        stage.addEventListener('pointermove', onMove);
        return () => {
            stage.removeEventListener('pointermove', onMove);
            actors.forEach((actor) => gsap.killTweensOf(actor));
            gsap.set(actors, { x: 0, y: 0, rotationY: 0 });
        };
    }, [reduced, variant, players.length]);

    const cornerFor = (color: PlayerColor): Corner => {
        if (uiSlots) {
            const entry = Object.entries(uiSlots).find(([, value]) => value === color);
            if (entry) return entry[0] as Corner;
        }
        return ((colorCorner as Record<string, Corner>)?.[color] as Corner) || 'BL';
    };

    const seats: SeatEntry[] = players
        .map((player) => ({ player, corner: cornerFor(player.color) }))
        .sort((a, b) => CORNER_ORDER.indexOf(a.corner) - CORNER_ORDER.indexOf(b.corner));

    let leftSeats = seats.filter((seat) => seat.corner === 'TL' || seat.corner === 'BL');
    let rightSeats = seats.filter((seat) => seat.corner === 'TR' || seat.corner === 'BR');

    // 1v1 is always diagonal, but stay total: if seating ever puts both seats on
    // one side, split them so both commanders render.
    if (is1v1 && (leftSeats.length === 0 || rightSeats.length === 0) && seats.length >= 2) {
        leftSeats = [seats[0]];
        rightSeats = seats.slice(1);
    }

    const renderSeat = (seat: SeatEntry, side: FlankSide) => {
        const visual = resolveSeatCharacterVisual(
            seat.player,
            pilotAssignments.get(seat.player.color),
            side,
        );
        const isActive =
            localGameState.currentPlayer === seat.player.color && !localGameState.winner;
        const isMe = myPlayer?.color === seat.player.color;

        const commonProps = {
            player: seat.player,
            visual,
            reaction: reactions[seat.player.color] ?? null,
            side,
            corner: seat.corner,
            isActive,
            isMe,
            timeLeft,
            hasTurnClock,
            localGameState,
            stageFeed,
            playerCount,
            gameMode,
            canRoll: isMe ? canRoll : false,
            spectatorMode,
            armoryVariant,
            canUsePowers,
            targetingType,
            onUsePower,
            onRollDice,
        } as const;

        const key = `${seat.player.color}-${seat.corner}`;
        if (is1v1) return <DuelCommanderRig key={key} {...commonProps} />;
        return variant === 'plan-a-holo-hex' ? (
            <CharacterHoloPodium key={key} {...commonProps} />
        ) : (
            <CharacterFlankTotem key={key} {...commonProps} />
        );
    };

    return (
        <div
            ref={stageRef}
            className="character-stage"
            data-variant={variant}
            data-shape={is1v1 ? '1v1' : 'multi'}
        >
            <div className="character-flank character-flank-left">
                {leftSeats.map((seat) => renderSeat(seat, 'left'))}
            </div>

            <div className="character-board-slot">
                {children}
                {is1v1 && leftSeats[0] && rightSeats[0] && (
                    <DuelVsTetherSvg
                        leftColor={leftSeats[0].player.color}
                        rightColor={rightSeats[0].player.color}
                        className="character-vs-tether"
                    />
                )}
            </div>

            <div className="character-flank character-flank-right">
                {rightSeats.map((seat) => renderSeat(seat, 'right'))}
            </div>

            <BoardProjectileLayer
                projectiles={stageFeed.projectiles}
                uiSlots={(uiSlots as Record<string, PlayerColor | null>) ?? {}}
                anchorRootRef={stageRef}
                anchorSelector="[data-character-anchor]"
            />
        </div>
    );
}

export default DesktopCharacterStage;
