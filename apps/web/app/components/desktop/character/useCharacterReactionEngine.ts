'use client';

/**
 * useCharacterReactionEngine.ts
 *
 * Pure state-diff hook: subscribes to authoritative game-state transitions and
 * emits transient per-seat reactions for the character rigs. It never owns
 * game state and never writes back to the engine.
 *
 * Priority-queued: each seat keeps only its latest reaction (rigs key off the
 * monotonic `id`), which is enough for short 280–640ms bursts.
 */

import { useEffect, useRef, useState } from 'react';
import type { GameState, PlayerColor } from '@3077/engine/types';
import { getBoardProfile, resolveBoardVariant } from '@3077/engine/core';
import { SNAKES_FINISH_TILE } from '@3077/engine/engine/snakes';
import type { DesktopStageFeed } from './characterVisuals';

export type CharacterReactionType =
    | 'turn_start'
    | 'rolling'
    | 'rolled_six'
    | 'bust'
    | 'capture_attacker'
    | 'capture_victim'
    | 'nuke_hit'
    | 'snakes_ladder'
    | 'snakes_bite'
    | 'ctf_steal'
    | 'projectile_hit'
    | 'finish'
    | 'victory';

export interface CharacterReaction {
    id: number;
    type: CharacterReactionType;
    color: PlayerColor;
    /** Optional context: projectile id for impact splatter. */
    detail?: string;
}

export type CharacterReactionMap = Record<PlayerColor, CharacterReaction | null>;

const COLORS: readonly PlayerColor[] = ['green', 'blue', 'red', 'yellow'] as const;

function emptyReactions(): CharacterReactionMap {
    return { green: null, blue: null, red: null, yellow: null };
}

interface Snapshot {
    currentPlayer: PlayerColor;
    diceValue: number | null;
    isRolling: boolean;
    bustKey: number;
    winner: PlayerColor | null;
    positions: Record<string, number[]>;
    powerIds: Set<number>;
    projectileIds: Set<string>;
    carrier: string | null;
}

function snapshotOf(state: GameState, feed: DesktopStageFeed): Snapshot {
    const positions: Record<string, number[]> = {};
    for (const color of COLORS) {
        positions[color] = [...((state.positions?.[color] as number[]) ?? [])];
    }
    return {
        currentPlayer: state.currentPlayer,
        diceValue: state.diceValue ?? null,
        isRolling: Boolean(state.isRolling),
        bustKey: feed.bustState?.key ?? 0,
        winner: (state.winner as PlayerColor | null) ?? null,
        positions,
        powerIds: new Set(feed.powerVfxEvents.map((event) => event.id)),
        projectileIds: new Set(feed.projectiles.map((event) => event.id)),
        carrier: (state.ctfState?.carrier as string | null | undefined) ?? null,
    };
}

export function useCharacterReactionEngine(
    localGameState: GameState,
    feed: DesktopStageFeed,
): CharacterReactionMap {
    const [reactions, setReactions] = useState<CharacterReactionMap>(emptyReactions);
    const prevRef = useRef<Snapshot | null>(null);
    const idRef = useRef(0);

    useEffect(() => {
        const prev = prevRef.current;
        const next = snapshotOf(localGameState, feed);
        prevRef.current = next;
        if (!prev) return;

        const events: { type: CharacterReactionType; color: PlayerColor; detail?: string }[] = [];
        const push = (
            type: CharacterReactionType,
            color: PlayerColor | null | undefined,
            detail?: string,
        ) => {
            if (color && COLORS.includes(color)) events.push({ type, color, detail });
        };

        if (next.winner && !prev.winner) push('victory', next.winner);

        if (next.currentPlayer !== prev.currentPlayer && !next.winner) {
            push('turn_start', next.currentPlayer);
        }

        if (!prev.isRolling && next.isRolling) push('rolling', next.currentPlayer);
        if (prev.isRolling && !next.isRolling && next.diceValue === 6) {
            push('rolled_six', next.currentPlayer);
        }

        if (next.bustKey !== prev.bustKey && next.bustKey > 0) {
            push('bust', feed.bustState?.color ?? next.currentPlayer);
        }

        const variant =
            localGameState.boardVariant ??
            resolveBoardVariant(localGameState.gameMode, localGameState.playerCount);
        const finishTarget = variant === 'snakes10' ? SNAKES_FINISH_TILE : getBoardProfile(variant).finishIndex;

        for (const color of COLORS) {
            const before = prev.positions[color] ?? [];
            const after = next.positions[color] ?? [];
            const len = Math.max(before.length, after.length);

            let homeBefore = 0;
            let homeAfter = 0;
            let victim = false;

            for (let i = 0; i < len; i += 1) {
                const b = Number(before[i] ?? -1);
                const a = Number(after[i] ?? -1);
                if (b === finishTarget) homeBefore += 1;
                if (a === finishTarget) homeAfter += 1;
                if (b > 0 && a === -1) victim = true;

                if (variant === 'snakes10') {
                    const jump = a - b;
                    if (b >= 0 && jump > 0 && jump > (next.diceValue ?? 6)) {
                        push('snakes_ladder', color);
                    } else if (b > 0 && jump < 0) {
                        push('snakes_bite', color);
                    }
                }
            }

            if (homeAfter > homeBefore) push('finish', color);
            if (victim) {
                push('capture_victim', color);
                if (next.currentPlayer !== color) push('capture_attacker', next.currentPlayer);
            }
        }

        for (const event of feed.powerVfxEvents) {
            if (prev.powerIds.has(event.id)) continue;
            if (event.kind === 'nuke') {
                for (const cell of event.victimCells) push('nuke_hit', cell.color);
            }
        }

        for (const event of feed.projectiles) {
            if (prev.projectileIds.has(event.id)) continue;
            push('projectile_hit', event.toColor as PlayerColor, event.projectileId);
        }

        if (next.carrier && next.carrier !== prev.carrier) {
            push('ctf_steal', next.carrier as PlayerColor);
        }

        if (events.length === 0) return;

        setReactions(() => {
            const map = emptyReactions();
            for (const event of events) {
                idRef.current += 1;
                map[event.color] = {
                    id: idRef.current,
                    type: event.type,
                    color: event.color,
                    detail: event.detail,
                };
            }
            return map;
        });
    }, [localGameState, feed]);

    return reactions;
}
