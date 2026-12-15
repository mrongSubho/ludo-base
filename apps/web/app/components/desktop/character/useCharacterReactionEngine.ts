'use client';

import { useEffect, useRef, useState } from 'react';
import type { GameState, PlayerColor } from '@3077/engine/types';
import type { PowerVfxEvent } from '@3077/engine/powerVfx';
import type { ProjectileEvent, ProjectileId } from '@3077/tokens/emotes';
import { getBoardProfile, resolveBoardVariant } from '@3077/engine/core';
import { SNAKES_FINISH_TILE } from '@3077/engine/engine/snakes';

export type CharacterReactionKind =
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

export interface CharacterReactionSignal {
    seq: number;
    kind: CharacterReactionKind;
    callout?: string;
    projectileId?: ProjectileId;
}

export type CharacterReactionMap = Partial<Record<PlayerColor, CharacterReactionSignal>>;

const ALL_COLORS: readonly PlayerColor[] = ['green', 'red', 'yellow', 'blue'];

interface PrevSnapshot {
    currentPlayer: PlayerColor;
    isRolling: boolean;
    diceValue: number | null;
    bustKey: number;
    kicks: Record<PlayerColor, number>;
    gotKicked: Record<PlayerColor, number>;
    finishedCounts: Record<PlayerColor, number>;
    snakesKey: string | null;
    ctfSeq: number | null;
    winner: string | null;
    seenNukeIds: Set<number>;
    seenProjectileIds: Set<string>;
}

function readFinishedCounts(state: GameState): Record<PlayerColor, number> {
    const variant = state.boardVariant ?? resolveBoardVariant(state.gameMode, state.playerCount);
    const goal = variant === 'snakes10' ? SNAKES_FINISH_TILE : getBoardProfile(variant).finishIndex;
    return {
        green: (state.positions?.green ?? []).filter((p) => Number(p) === goal).length,
        red: (state.positions?.red ?? []).filter((p) => Number(p) === goal).length,
        yellow: (state.positions?.yellow ?? []).filter((p) => Number(p) === goal).length,
        blue: (state.positions?.blue ?? []).filter((p) => Number(p) === goal).length,
    };
}

function readKicks(state: GameState): Record<PlayerColor, number> {
    return {
        green: state.matchStats?.green?.kicks ?? 0,
        red: state.matchStats?.red?.kicks ?? 0,
        yellow: state.matchStats?.yellow?.kicks ?? 0,
        blue: state.matchStats?.blue?.kicks ?? 0,
    };
}

function readGotKicked(state: GameState): Record<PlayerColor, number> {
    return {
        green: state.matchStats?.green?.gotKicked ?? 0,
        red: state.matchStats?.red?.gotKicked ?? 0,
        yellow: state.matchStats?.yellow?.gotKicked ?? 0,
        blue: state.matchStats?.blue?.gotKicked ?? 0,
    };
}

/**
 * Pure state-diff hook converting live GameState, powerVfxEvents, bustState,
 * Snakes jumps, CTF steals, and social projectiles into transient per-seat
 * reaction signals for CharacterActorRig.
 */
export function useCharacterReactionEngine(input: {
    localGameState: GameState;
    bustState: { color: PlayerColor; key: number } | null;
    powerVfxEvents: PowerVfxEvent[];
    projectiles: ProjectileEvent[];
}): CharacterReactionMap {
    const { localGameState, bustState, powerVfxEvents, projectiles } = input;
    const seqRef = useRef(0);
    const pendingTimersRef = useRef<number[]>([]);
    const [reactions, setReactions] = useState<CharacterReactionMap>({});

    const prevRef = useRef<PrevSnapshot | null>(null);

    useEffect(() => {
        return () => {
            pendingTimersRef.current.forEach((id) => window.clearTimeout(id));
            pendingTimersRef.current = [];
        };
    }, []);

    useEffect(() => {
        const curFinished = readFinishedCounts(localGameState);
        const curKicks = readKicks(localGameState);
        const curGotKicked = readGotKicked(localGameState);
        const sj = localGameState.lastSnakesJump;
        const curSnakesKey = sj
            ? `${sj.color}:${sj.fromPos}:${sj.landedTile}:${sj.finalTile}:${sj.kind}`
            : null;
        const curCtfSeq = localGameState.ctfState?.lastEvent?.seq ?? null;
        const curBustKey = bustState?.key ?? 0;

        if (!prevRef.current) {
            prevRef.current = {
                currentPlayer: localGameState.currentPlayer,
                isRolling: Boolean(localGameState.isRolling),
                diceValue: localGameState.diceValue,
                bustKey: curBustKey,
                kicks: curKicks,
                gotKicked: curGotKicked,
                finishedCounts: curFinished,
                snakesKey: curSnakesKey,
                ctfSeq: curCtfSeq,
                winner: localGameState.winner,
                seenNukeIds: new Set(powerVfxEvents.filter((e) => e.kind === 'nuke').map((e) => e.id)),
                seenProjectileIds: new Set(projectiles.map((p) => p.id)),
            };
            return;
        }

        const prev = prevRef.current;
        const nextUpdates: CharacterReactionMap = {};
        const emit = (color: PlayerColor, kind: CharacterReactionKind, callout?: string, projectileId?: ProjectileId) => {
            nextUpdates[color] = {
                seq: ++seqRef.current,
                kind,
                callout,
                projectileId,
            };
        };

        // 1. Victory
        if (localGameState.winner && localGameState.winner !== prev.winner) {
            const winColor = localGameState.winner as PlayerColor;
            if (ALL_COLORS.includes(winColor)) {
                emit(winColor, 'victory', 'VICTORY');
            }
        } else {
            // 2. Turn change spotlight
            if (localGameState.currentPlayer !== prev.currentPlayer) {
                emit(localGameState.currentPlayer, 'turn_start');
            }

            // 3. Dice rolling anticipation
            if (localGameState.isRolling && !prev.isRolling) {
                emit(localGameState.currentPlayer, 'rolling');
            }

            // 4. Rolled a 6 overdrive
            if (
                localGameState.diceValue === 6 &&
                (prev.diceValue !== 6 || prev.isRolling)
            ) {
                emit(localGameState.currentPlayer, 'rolled_six', 'ROLL 6!');
            }

            // 5. Triple-6 bust
            if (bustState && bustState.key !== prev.bustKey) {
                emit(bustState.color, 'bust', 'BUST!');
            }

            // 6. Kicks / captures (attacker lunge + victim recoil)
            for (const c of ALL_COLORS) {
                if (curKicks[c] > prev.kicks[c]) {
                    emit(c, 'capture_attacker', 'KICKED!');
                }
                if (curGotKicked[c] > prev.gotKicked[c]) {
                    emit(c, 'capture_victim', 'HIT!');
                }
                if (curFinished[c] > prev.finishedCounts[c]) {
                    emit(c, 'finish', 'HOME!');
                }
            }

            // 7. Nuke impact
            for (const ev of powerVfxEvents) {
                if (ev.kind === 'nuke' && !prev.seenNukeIds.has(ev.id)) {
                    prev.seenNukeIds.add(ev.id);
                    const struck = new Set(ev.victimCells.map((cell) => cell.color));
                    for (const color of struck) {
                        emit(color, 'nuke_hit', 'NUKED!');
                    }
                }
            }

            // 8. Snakes ladder / bite
            if (sj && curSnakesKey !== prev.snakesKey) {
                if (sj.kind === 'ladder') emit(sj.color, 'snakes_ladder', `CLIMB ${sj.finalTile}`);
                else if (sj.kind === 'snake') emit(sj.color, 'snakes_bite', `BITTEN ${sj.finalTile}`);
            }

            // 9. CTF steal
            const ctfEv = localGameState.ctfState?.lastEvent;
            if (ctfEv && curCtfSeq !== prev.ctfSeq && ctfEv.kind === 'steal') {
                emit(ctfEv.actor, 'ctf_steal', 'FLAG STEAL!');
                if (ctfEv.victim) emit(ctfEv.victim, 'capture_victim', 'LOST FLAG');
            }
        }

        // 10. Social projectile arrival (timed to ~520ms flight impact)
        for (const proj of projectiles) {
            if (!prev.seenProjectileIds.has(proj.id)) {
                prev.seenProjectileIds.add(proj.id);
                const targetColor = proj.toColor as PlayerColor;
                if (ALL_COLORS.includes(targetColor)) {
                    const tid = window.setTimeout(() => {
                        setReactions((cur) => ({
                            ...cur,
                            [targetColor]: {
                                seq: ++seqRef.current,
                                kind: 'projectile_hit',
                                projectileId: proj.projectileId,
                            },
                        }));
                    }, 520);
                    pendingTimersRef.current.push(tid);
                }
            }
        }

        prevRef.current = {
            currentPlayer: localGameState.currentPlayer,
            isRolling: Boolean(localGameState.isRolling),
            diceValue: localGameState.diceValue,
            bustKey: curBustKey,
            kicks: curKicks,
            gotKicked: curGotKicked,
            finishedCounts: curFinished,
            snakesKey: curSnakesKey,
            ctfSeq: curCtfSeq,
            winner: localGameState.winner,
            seenNukeIds: prev.seenNukeIds,
            seenProjectileIds: prev.seenProjectileIds,
        };

        if (Object.keys(nextUpdates).length > 0) {
            setReactions((cur) => ({ ...cur, ...nextUpdates }));
        }
    }, [localGameState, bustState, powerVfxEvents, projectiles]);

    return reactions;
}
