import {
    BASE_INDEX,
    TEAM_ID,
} from '@/lib/constants';
import {
    ColorCorner,
    getBoardCoordinate,
    type Point,
} from '@/lib/boardLayout';
import { getBoardProfile, seatedColorsFor } from '@/lib/engine/core';
import { getIntermediatePathCoords, getTeammateColor } from '@/lib/gameLogic';
import { computeHopCadence, DEPLOY_ANIMATION_MS } from '@/lib/tokenMovement';
import type { DiceThemeId } from '@/lib/diceVisuals';
import type { BoardVariant, GameState, PlayerColor, PowerType } from '@/lib/types';
import type { MusicScene, SoundId, SoundPlayOptions } from './types';

export interface QueuedSoundEvent {
    id: SoundId;
    opts?: SoundPlayOptions;
    /** Optional millisecond offset so impact/landing SFX fire at physical touchdown rather than t = 0. */
    delayMs?: number;
}

export interface BoardAudioContext {
    myColor?: PlayerColor;
    playerCount: '1v1' | '4P' | '2v2';
    colorCorner: ColorCorner;
    spectatorMode?: boolean;
    isPassAndPlay?: boolean;
    botColors?: ReadonlySet<PlayerColor>;
    themeId?: DiceThemeId;
    reducedMotion?: boolean;
}

export interface LocalSeatControlParams {
    myColor?: PlayerColor;
    playerCount: '1v1' | '4P' | '2v2';
    spectatorMode?: boolean;
    isPassAndPlay?: boolean;
    botColors?: ReadonlySet<PlayerColor>;
    state?: Pick<GameState, 'positions' | 'afkStats' | 'boardVariant'>;
}

/**
 * Returns true iff `actorColor` is currently controlled by the local user on
 * this device (so hardware haptics should fire for that seat's actions).
 */
export function isLocalControlledSeat(
    actorColor: PlayerColor | null | undefined,
    params: LocalSeatControlParams,
): boolean {
    if (!actorColor) return false;
    if (params.spectatorMode) return false;
    if (params.botColors?.has(actorColor)) return false;

    const afkEntry = params.state?.afkStats?.[actorColor];
    if (
        afkEntry?.isAutoPlaying ||
        afkEntry?.isKicked ||
        afkEntry?.mode === 'afk_random_bot' ||
        afkEntry?.mode === 'kicked_smart_bot' ||
        afkEntry?.mode === 'left_forfeited'
    ) {
        return false;
    }

    if (params.isPassAndPlay) return true;
    if (!params.myColor) return false;
    if (actorColor === params.myColor) return true;

    // 2v2 assist mode: local player finished all tokens and controls teammate
    if (params.playerCount === '2v2' && params.state?.positions) {
        const mate = getTeammateColor(params.myColor, '2v2');
        if (mate && actorColor === mate) {
            const profile = getBoardProfile(params.state.boardVariant);
            const myPositions = params.state.positions[params.myColor] ?? [];
            if (myPositions.length > 0 && myPositions.every((p) => Number(p) === profile.finishIndex)) {
                return true;
            }
        }
    }

    return false;
}

export interface TransitionLandingDelays {
    maxMoverWalkMs: number;
    captureDelayMs: number;
    finishDelayMs: number;
    safeStarDelayMs: number;
    homeLaneDelayMs: number;
    stackDelayMs: number;
}

/**
 * Compute per-outcome landing timestamps matching BoardTokens/TokenPiece GSAP
 * kinematics so audio & screen shake align with physical touchdown.
 */
export function computeTransitionLandingDelays(
    prev: GameState,
    next: GameState,
    colorCorner: ColorCorner,
    themeId: DiceThemeId = '3077',
    reducedMotion = false,
): TransitionLandingDelays {
    if (reducedMotion) {
        return {
            maxMoverWalkMs: 0,
            captureDelayMs: 0,
            finishDelayMs: 0,
            safeStarDelayMs: 0,
            homeLaneDelayMs: 0,
            stackDelayMs: 0,
        };
    }

    const boardVariant = next.boardVariant ?? prev.boardVariant;
    const isSnakes = next.gameMode === 'snakes' || boardVariant === 'snakes10';
    if (isSnakes) {
        const jump = next.lastSnakesJump;
        const walkMs = jump
            ? (jump.fromPos <= 0 ? 300 : Math.max(1, jump.landedTile - jump.fromPos) * 145)
            : 180;
        const glideMs = jump?.kind === 'ladder' ? 660 : jump?.kind === 'snake' ? 1160 : 0;
        const settleMs = walkMs + glideMs;
        return {
            maxMoverWalkMs: settleMs,
            captureDelayMs: Math.max(0, settleMs - 30),
            finishDelayMs: settleMs,
            safeStarDelayMs: 0,
            homeLaneDelayMs: 0,
            stackDelayMs: 0,
        };
    }
    const profile = getBoardProfile(boardVariant);
    const msg = next.captureMessage || '';
    const isTeleport = msg !== prev.captureMessage && /TELEPORT!/i.test(msg);
    const isNuke =
        (next.nukeFlash?.length ?? 0) > 0 &&
        ((prev.nukeFlash?.length ?? 0) === 0 || msg !== prev.captureMessage);
    const isBoosted = Boolean(next.boostTrail || next.activeBoost || next.boostPendingDice != null);

    const moverLandings: { pt: Point | null; walkMs: number }[] = [];
    let maxMoverWalkMs = 0;
    let finishDelayMs = 0;
    let safeStarDelayMs = 0;
    let homeLaneDelayMs = 0;
    let stackDelayMs = 0;

    for (const color of ['green', 'red', 'yellow', 'blue'] as const) {
        const pArr = prev.positions?.[color] ?? [];
        const nArr = next.positions?.[color] ?? [];
        for (let i = 0; i < Math.min(pArr.length, nArr.length); i++) {
            const p = Number(pArr[i]);
            const n = Number(nArr[i]);
            if (p === n || n === BASE_INDEX || n < 0) continue;

            let walkMs = 0;
            if (p === BASE_INDEX && n >= 0 && n < profile.finishIndex) {
                walkMs = DEPLOY_ANIMATION_MS;
            } else if (p >= 0 && p < profile.finishIndex && n <= profile.finishIndex) {
                const waypoints = isTeleport ? [] : getIntermediatePathCoords(p, n, color, colorCorner, boardVariant);
                const cadence = computeHopCadence(Math.max(1, waypoints.length), isBoosted, themeId);
                walkMs = isTeleport ? 560 : cadence.totalWalkMs;
            }

            const destPt = getBoardCoordinate(n, color, colorCorner, boardVariant);
            moverLandings.push({ pt: destPt, walkMs });
            maxMoverWalkMs = Math.max(maxMoverWalkMs, walkMs);

            if (n === profile.finishIndex) {
                finishDelayMs = Math.max(finishDelayMs, walkMs);
            } else if (p >= 0 && p < profile.homeLaneStart && n >= profile.homeLaneStart) {
                homeLaneDelayMs = Math.max(homeLaneDelayMs, walkMs);
            } else if (p >= 0 && n >= 0 && n < profile.homeLaneStart) {
                if (destPt && profile.safePositions.some((s) => s.r === destPt.r && s.c === destPt.c)) {
                    safeStarDelayMs = Math.max(safeStarDelayMs, walkMs);
                }
                stackDelayMs = Math.max(stackDelayMs, walkMs);
            }
        }
    }

    let captureDelayMs = 0;
    for (const color of ['green', 'red', 'yellow', 'blue'] as const) {
        const pArr = prev.positions?.[color] ?? [];
        const nArr = next.positions?.[color] ?? [];
        for (let i = 0; i < Math.min(pArr.length, nArr.length); i++) {
            const p = Number(pArr[i]);
            const n = Number(nArr[i]);
            if (p >= 0 && p < profile.finishIndex && n === BASE_INDEX) {
                const victimPt = getBoardCoordinate(p, color, colorCorner, boardVariant);
                const matchingMover = victimPt
                    ? moverLandings.find((m) => m.pt && m.pt.r === victimPt.r && m.pt.c === victimPt.c)
                    : undefined;
                if (matchingMover) {
                    captureDelayMs = Math.max(captureDelayMs, Math.max(0, matchingMover.walkMs - 30));
                } else if (isNuke) {
                    captureDelayMs = Math.max(captureDelayMs, 880);
                }
            }
        }
    }

    return {
        maxMoverWalkMs,
        captureDelayMs,
        finishDelayMs,
        safeStarDelayMs,
        homeLaneDelayMs,
        stackDelayMs,
    };
}

/**
 * Color-relative steps remaining until BOARD_FINISH_INDEX (57).
 * Base (-1) counts as 57 steps away (needs 6 + full lap + 6 home stretch).
 */
export function stepsRemainingToFinish(
    pos: number,
    color: PlayerColor,
    cc: ColorCorner,
    boardVariant?: BoardVariant,
): number {
    const profile = getBoardProfile(boardVariant);
    if (pos >= profile.finishIndex) return 0;
    if (pos < 0) return profile.finishIndex;
    if (pos >= profile.homeLaneStart) {
        return Math.max(0, profile.finishIndex - pos);
    }
    const corner = cc[color];
    if (!corner) return profile.finishIndex;
    const startIdx = profile.cornerSlots[corner].startIdx;
    let dist = pos - startIdx;
    if (dist < 0) dist += profile.pathLen;
    const totalStepsFromStart = profile.turnInDist + 1 + profile.homeLaneLen;
    return Math.max(1, totalStepsFromStart - dist);
}

/**
 * Computes the adaptive music mood and heartbeat urgency (0..1) from the live board.
 *
 * Enters `match_crunch` when any seated player (or team in 2v2) has only one
 * remaining token and it is within the crunch window of Finish.
 */
export function computeMatchAudioMood(
    state: GameState,
    playerCount: '1v1' | '4P' | '2v2',
    colorCorner?: ColorCorner,
): { scene: MusicScene; urgency: number } {
    if (state.winner || state.status === 'finished') {
        return { scene: 'result', urgency: 0 };
    }
    if (state.gameMode === 'snakes' || state.boardVariant === 'snakes10') {
        const seats = seatedColorsFor(playerCount);
        let maxTile = 0;
        for (const c of seats) {
            maxTile = Math.max(maxTile, Number(state.positions?.[c]?.[0] ?? 0));
        }
        if (maxTile >= 85) {
            const baseUrgency = Math.max(0.2, Math.min(1, (maxTile - 82) / 18));
            return { scene: 'match_crunch', urgency: Math.min(1, baseUrgency + (state.isRolling ? 0.15 : 0)) };
        }
        if (maxTile >= 35) return { scene: 'match_heat', urgency: 0 };
        return { scene: 'match_calm', urgency: 0 };
    }
    if (state.gameMode === 'ctf') {
        const ctf = state.ctfState;
        const cc = colorCorner ?? state.initialBoardConfig?.colorCorner;
        if (ctf?.status === 'carried' && ctf.carrier && cc) {
            const carrierPos = Number(state.positions?.[ctf.carrier]?.[0] ?? -1);
            const rem = stepsRemainingToFinish(carrierPos, ctf.carrier, cc, state.boardVariant);
            const profile = getBoardProfile(state.boardVariant);
            const crunchThreshold = profile.homeLaneLen + 8;
            if (rem <= crunchThreshold) {
                const baseUrgency = Math.max(0.2, Math.min(1, (crunchThreshold + 1 - rem) / crunchThreshold));
                return { scene: 'match_crunch', urgency: Math.min(1, baseUrgency + (state.isRolling ? 0.15 : 0)) };
            }
            return { scene: 'match_heat', urgency: 0 };
        }
        return { scene: 'match_calm', urgency: 0 };
    }

    if (state.gameMode === 'quicky') {
        const qProfile = getBoardProfile(state.boardVariant);
        const seats = seatedColorsFor(playerCount);
        const scoreOf = (c: PlayerColor) =>
            (state.matchStats?.[c]?.kicks ?? 0) +
            (state.positions?.[c] ?? []).filter((p) => Number(p) === qProfile.finishIndex).length;
        if (playerCount === '2v2') {
            const maxTeam = Math.max(scoreOf('green') + scoreOf('blue'), scoreOf('red') + scoreOf('yellow'));
            if (maxTeam >= 5) {
                return { scene: 'match_crunch', urgency: Math.min(1, 0.85 + (state.isRolling ? 0.15 : 0)) };
            }
        } else {
            const maxScore = Math.max(...seats.map(scoreOf));
            if (maxScore >= 2) {
                return { scene: 'match_crunch', urgency: Math.min(1, 0.85 + (state.isRolling ? 0.15 : 0)) };
            }
        }
    }

    const boardVariant = state.boardVariant;
    const profile = getBoardProfile(boardVariant);
    const crunchWindow = profile.variant === 'mini11_1v1' ? 12 : 14;
    const cc = colorCorner ?? state.initialBoardConfig?.colorCorner;
    const seats = seatedColorsFor(playerCount);

    let minRemainingForCrunch = Infinity;
    let totalOnBoard = 0;
    let totalFinished = 0;

    if (playerCount === '2v2') {
        const teams: PlayerColor[][] = [
            ['green', 'blue'],
            ['red', 'yellow'],
        ];
        for (const [a, b] of teams) {
            const posA = state.positions?.[a] ?? [];
            const posB = state.positions?.[b] ?? [];
            const all = [
                ...posA.map((p) => ({ c: a, p: Number(p) })),
                ...posB.map((p) => ({ c: b, p: Number(p) })),
            ];
            const finished = all.filter((x) => x.p === profile.finishIndex);
            const active = all.filter((x) => x.p >= 0 && x.p < profile.finishIndex);
            totalOnBoard += active.length;
            totalFinished += finished.length;

            if (all.length > 0 && finished.length === all.length - 1 && active.length === 1 && cc) {
                const rem = stepsRemainingToFinish(active[0].p, active[0].c, cc, boardVariant);
                if (rem <= crunchWindow) {
                    minRemainingForCrunch = Math.min(minRemainingForCrunch, rem);
                }
            }
        }
    } else {
        for (const c of seats) {
            const arr = (state.positions?.[c] ?? []).map((p) => Number(p));
            const finished = arr.filter((p) => p === profile.finishIndex);
            const active = arr.filter((p) => p >= 0 && p < profile.finishIndex);
            totalOnBoard += active.length;
            totalFinished += finished.length;

            if (arr.length > 0 && finished.length === arr.length - 1 && active.length === 1 && cc) {
                const rem = stepsRemainingToFinish(active[0], c, cc, boardVariant);
                if (rem <= crunchWindow) {
                    minRemainingForCrunch = Math.min(minRemainingForCrunch, rem);
                }
            }
        }
    }

    if (Number.isFinite(minRemainingForCrunch)) {
        const baseUrgency = Math.max(0.15, Math.min(1, (crunchWindow + 1 - minRemainingForCrunch) / crunchWindow));
        const rollingBoost = state.isRolling ? 0.2 : 0;
        return {
            scene: 'match_crunch',
            urgency: Math.min(1, baseUrgency + rollingBoost),
        };
    }

    const kicks = Object.values(state.matchStats ?? {}).reduce((acc, s) => acc + (s?.kicks ?? 0), 0);
    if (kicks > 0 || totalFinished > 0 || totalOnBoard >= seats.length * 2) {
        return { scene: 'match_heat', urgency: 0 };
    }

    return { scene: 'match_calm', urgency: 0 };
}

export function emoteSoundIdFor(emoteId: string, assetUrl?: string): SoundId {
    const key = `${emoteId} ${assetUrl ?? ''}`.toLowerCase();
    if (key.includes('glitch')) return 'emote_glitch';
    if (key.includes('overheat')) return 'emote_overheat';
    if (key.includes('laser')) return 'emote_laser';
    if (key.includes('smug')) return 'emote_smug';
    if (key.includes('bounce')) return 'emote_bounce';
    if (key.includes('blue-screen') || key.includes('crash')) return 'emote_crash';
    if (key.includes('diamond')) return 'emote_diamond';
    if (key.includes('wave') || key.includes('sonar')) return 'emote_sonar';
    return 'emote_preset';
}

function didMySideWin(
    winner: string,
    winners: string[],
    myColor: PlayerColor | undefined,
    playerCount: '1v1' | '4P' | '2v2',
): 'victory' | 'runnerup' | 'defeat' {
    if (!myColor) return 'victory'; // Spectator neutral fanfare
    if (playerCount === '2v2' || winner.startsWith('Team ')) {
        const myTeam = TEAM_ID[myColor];
        return winner.includes(String(myTeam)) || winners.includes(myColor) ? 'victory' : 'defeat';
    }
    if (winner === myColor) return 'victory';
    if (winners.includes(myColor)) return 'runnerup';
    return 'defeat';
}

export function diffGameStateForAudio(
    prev: GameState | null,
    next: GameState,
    ctx: BoardAudioContext,
): QueuedSoundEvent[] {
    if (!prev) return [];
    const boardVariant = next.boardVariant ?? prev.boardVariant;
    const profile = getBoardProfile(boardVariant);
    const events: QueuedSoundEvent[] = [];
    const seats = seatedColorsFor(ctx.playerCount);
    const myColor = ctx.myColor;
    const myTeammate = myColor ? getTeammateColor(myColor, ctx.playerCount) : null;
    const delays = computeTransitionLandingDelays(
        prev,
        next,
        ctx.colorCorner,
        ctx.themeId ?? '3077',
        Boolean(ctx.reducedMotion),
    );
    const withDelay = (delayMs: number): { delayMs?: number } =>
        delayMs > 0 ? { delayMs } : {};

    const isLocalActor = (
        actor: PlayerColor | null | undefined,
        stateForCheck: GameState = prev,
    ): boolean =>
        isLocalControlledSeat(actor, {
            myColor,
            playerCount: ctx.playerCount,
            spectatorMode: ctx.spectatorMode,
            isPassAndPlay: ctx.isPassAndPlay,
            botColors: ctx.botColors,
            state: stateForCheck,
        });

    const withHapticGate = (
        allowHaptic: boolean,
        baseOpts?: SoundPlayOptions,
    ): { opts?: SoundPlayOptions } => {
        if (allowHaptic) return baseOpts ? { opts: baseOpts } : {};
        return { opts: { ...(baseOpts ?? {}), haptic: false } };
    };

    // 1. Dice six & three-sixes bust
    const sixSettled =
        next.diceValue === 6 &&
        ((prev.isRolling && !next.isRolling) || prev.diceValue !== 6);
    if (sixSettled) {
        events.push({
            id: 'dice_six',
            ...withHapticGate(isLocalActor(next.currentPlayer, next), {
                streak: Math.max(1, next.consecutiveSixes || 1),
            }),
        });
    }

    const bustByMsg =
        Boolean(next.captureMessage && next.captureMessage !== prev.captureMessage && /three\s*(6|six)/i.test(next.captureMessage));
    const bustByStreak =
        prev.consecutiveSixes >= 2 &&
        next.consecutiveSixes === 0 &&
        next.currentPlayer !== prev.currentPlayer &&
        prev.gamePhase === 'rolling';
    if (bustByMsg || bustByStreak) {
        events.push({
            id: 'dice_three_sixes_bust',
            ...withHapticGate(isLocalActor(prev.currentPlayer, prev)),
        });
    }

    // 1b. Snakes & Ladders climb / slide cues aligned to Phase 2 Bézier glide
    if (next.gameMode === 'snakes' || next.boardVariant === 'snakes10') {
        const jump = next.lastSnakesJump;
        const prevJump = prev.lastSnakesJump;
        const jumpChanged = Boolean(
            jump && (
                !prevJump ||
                jump.color !== prevJump.color ||
                jump.fromPos !== prevJump.fromPos ||
                jump.finalTile !== prevJump.finalTile ||
                next.lastUpdate !== prev.lastUpdate
            )
        );
        if (jump && jumpChanged) {
            const walkMs = ctx.reducedMotion
                ? 0
                : jump.fromPos <= 0
                    ? 300
                    : Math.max(1, jump.landedTile - jump.fromPos) * 145;
            const jumpHaptic = isLocalActor(jump.color, prev);
            if (jump.kind === 'ladder') {
                events.push({ id: 'snakes_ladder_climb', ...withHapticGate(jumpHaptic), ...withDelay(walkMs) });
            } else if (jump.kind === 'snake' && ctx.reducedMotion) {
                // Full-motion GSAP timeline in SnakesTokenLayer triggers the 3-beat
                // mouth-to-tail SFX (gulp -> digest -> spit) frame-locked to the visual.
                events.push({ id: 'snakes_snake_slide', ...withHapticGate(jumpHaptic), ...withDelay(walkMs) });
            }
        }
    }

    // 1c. Capture the Flag touchdown cues (pickup, steal, star-shielded, extract)
    if (next.gameMode === 'ctf' && next.ctfState?.lastEvent) {
        const ev = next.ctfState.lastEvent;
        const prevSeq = prev.ctfState?.lastEvent?.seq ?? 0;
        if (ev.seq !== prevSeq) {
            const impactDelay = delays.maxMoverWalkMs;
            const ctfActor = ev.actor ?? prev.currentPlayer;
            const actorIsLocal = isLocalActor(ctfActor, prev);
            const victimWasLocal = Boolean(
                !ctx.spectatorMode &&
                myColor &&
                (ev.victim === myColor || prev.ctfState?.carrier === myColor),
            );
            if (ev.kind === 'extract') {
                events.push({ id: 'ctf_extract_win', ...withHapticGate(actorIsLocal), ...withDelay(impactDelay) });
            } else if (ev.kind === 'steal') {
                events.push({ id: 'ctf_flag_steal', ...withHapticGate(actorIsLocal || victimWasLocal), ...withDelay(impactDelay) });
            } else if (ev.kind === 'pickup' || ev.kind === 'handoff') {
                events.push({ id: 'ctf_flag_pickup', ...withHapticGate(actorIsLocal), ...withDelay(impactDelay) });
            } else if (ev.kind === 'star_shielded') {
                events.push({ id: 'token_safe_star', ...withHapticGate(actorIsLocal), ...withDelay(impactDelay) });
            }
        }
    }

    // 2. Token movements: capture (kick vs got kicked), finish home, home lane, safe star, stack reinforce
    let capturedOpponent = false;
    let iGotKicked = false;
    let teammateGotKicked = false;
    let finishedCountForMover = 0;
    let enteredHomeLane = false;
    let landedSafeStar = false;
    let stackedWithAlly = false;
    let moverColor: PlayerColor | null = null;

    const isSnakesBoard = next.gameMode === 'snakes' || boardVariant === 'snakes10';
    for (const color of seats) {
        const pArr = prev.positions?.[color] ?? [];
        const nArr = next.positions?.[color] ?? [];
        for (let i = 0; i < Math.min(pArr.length, nArr.length); i++) {
            const p = Number(pArr[i]);
            const n = Number(nArr[i]);
            if (p === n) continue;

            // Sent back to Tile 1 (Snakes) / base (Ludo)
            const kickedInSnakes = isSnakesBoard && p > 1 && p < 100 && n === 1;
            const kickedInLudo = !isSnakesBoard && p >= 0 && p < profile.finishIndex && n === BASE_INDEX;
            if (kickedInSnakes || kickedInLudo) {
                if (myColor && color === myColor) {
                    iGotKicked = true;
                } else if (myTeammate && color === myTeammate) {
                    teammateGotKicked = true;
                } else {
                    capturedOpponent = true;
                }
                continue;
            }

            moverColor = color;
            if (isSnakesBoard) continue;

            // Reached finish
            if (p < profile.finishIndex && n === profile.finishIndex) {
                finishedCountForMover = Math.max(
                    finishedCountForMover,
                    nArr.filter((v) => Number(v) === profile.finishIndex).length,
                );
                continue;
            }

            // Crossed into private home lane
            if (p >= 0 && p < profile.homeLaneStart && n >= profile.homeLaneStart && n < profile.finishIndex) {
                enteredHomeLane = true;
            }

            // Safe star landing (guard p >= 0 so deploy onto start star does not double-fire)
            // and ally stack reinforcement on shared track
            if (n >= 0 && n < profile.homeLaneStart) {
                if (p >= 0) {
                    const pt = getBoardCoordinate(n, color, ctx.colorCorner, boardVariant);
                    if (pt && profile.safePositions.some((s) => s.r === pt.r && s.c === pt.c)) {
                        landedSafeStar = true;
                    }
                }
                // Check ally stacking on same cell
                const allyColors = [color];
                const mate = getTeammateColor(color, ctx.playerCount);
                if (mate) allyColors.push(mate);
                let alliesOnSquare = 0;
                for (const ac of allyColors) {
                    const aArr = next.positions?.[ac] ?? [];
                    for (let j = 0; j < aArr.length; j++) {
                        if (ac === color && j === i) continue;
                        if (Number(aArr[j]) === n) alliesOnSquare++;
                    }
                }
                if (alliesOnSquare > 0) stackedWithAlly = true;
            }
        }
    }

    const effectiveMover = moverColor ?? prev.currentPlayer;
    const moverIsLocal = isLocalActor(effectiveMover, prev);

    if (iGotKicked) {
        events.push({ id: 'capture_got_kicked', ...withHapticGate(!ctx.spectatorMode), ...withDelay(delays.captureDelayMs) });
    } else if (teammateGotKicked) {
        events.push({ id: 'capture_teammate_kicked', ...withHapticGate(false), ...withDelay(delays.captureDelayMs) });
    } else if (capturedOpponent) {
        events.push({ id: 'capture_kick', ...withHapticGate(moverIsLocal), ...withDelay(delays.captureDelayMs) });
    }

    if (finishedCountForMover > 0) {
        events.push({
            id: 'token_finish_home',
            ...withHapticGate(moverIsLocal, { finishCount: finishedCountForMover }),
            ...withDelay(delays.finishDelayMs),
        });
    } else if (enteredHomeLane) {
        events.push({ id: 'token_home_lane', ...withHapticGate(moverIsLocal), ...withDelay(delays.homeLaneDelayMs) });
    } else if (landedSafeStar) {
        events.push({ id: 'token_safe_star', ...withHapticGate(moverIsLocal), ...withDelay(delays.safeStarDelayMs) });
    } else if (stackedWithAlly) {
        events.push({ id: 'token_stack_force', ...withHapticGate(moverIsLocal), ...withDelay(delays.stackDelayMs) });
    }

    // 2v2 Teammate Assist unlock: myColor just finished all tokens and partner still has unfinished tokens
    if (ctx.playerCount === '2v2' && myColor && myTeammate) {
        const wasDone = (prev.positions?.[myColor] ?? []).every((p) => Number(p) === profile.finishIndex);
        const nowDone = (next.positions?.[myColor] ?? []).every((p) => Number(p) === profile.finishIndex);
        const mateHasLeft = (next.positions?.[myTeammate] ?? []).some((p) => Number(p) < profile.finishIndex);
        if (!wasDone && nowDone && mateHasLeft) {
            events.push({ id: 'turn_teammate_assist', ...withHapticGate(!ctx.spectatorMode) });
        }
    }

    // 3. Power v3 events (pickup, activation, expiry)
    let pickedPower: PowerType | undefined;
    let pickedPowerOwner: PlayerColor | null = null;
    let lostPowerUnspent = false;
    for (const c of seats) {
        const pHand = prev.playerPowers?.[c] ?? [];
        const nHand = next.playerPowers?.[c] ?? [];
        if (nHand.length > pHand.length) {
            const added = nHand[nHand.length - 1];
            pickedPower = added?.type ?? pickedPower ?? 'boost';
            pickedPowerOwner = c;
        } else if (nHand.length < pHand.length && !next.powerSpentThisTurn && myColor === c) {
            lostPowerUnspent = true;
        }
    }
    if (pickedPower) {
        events.push({
            id: 'power_pickup',
            ...withHapticGate(isLocalActor(pickedPowerOwner ?? prev.currentPlayer, prev), { rarity: pickedPower }),
            ...withDelay(delays.maxMoverWalkMs),
        });
    } else if (lostPowerUnspent) {
        events.push({ id: 'power_expired', ...withHapticGate(!ctx.spectatorMode) });
    }

    const nukeTriggered = (next.nukeFlash?.length ?? 0) > 0 && (prev.nukeFlash?.length ?? 0) === 0;
    const shieldTriggered = (next.activeShields?.length ?? 0) > (prev.activeShields?.length ?? 0);
    const boostTriggered = Boolean(next.activeBoost && next.activeBoost !== prev.activeBoost);
    const teleportTriggered = Boolean(
        next.captureMessage &&
            next.captureMessage !== prev.captureMessage &&
            /TELEPORT!/i.test(next.captureMessage),
    );
    const powerActorIsLocal = isLocalActor(prev.currentPlayer, prev);
    if (nukeTriggered) events.push({ id: 'power_nuke', ...withHapticGate(powerActorIsLocal) });
    if (shieldTriggered) {
        const newestShield = next.activeShields?.[next.activeShields.length - 1];
        const shieldOwner = newestShield?.color ?? prev.currentPlayer;
        events.push({ id: 'power_shield', ...withHapticGate(isLocalActor(shieldOwner, prev)) });
    }
    if (boostTriggered) {
        const boostOwner = next.activeBoost ?? prev.currentPlayer;
        events.push({ id: 'power_boost', ...withHapticGate(isLocalActor(boostOwner, prev)) });
    }
    if (teleportTriggered) events.push({ id: 'power_teleport', ...withHapticGate(powerActorIsLocal) });

    // 4. Turn change & no-valid-move fast pass
    if (!next.winner && prev.currentPlayer !== next.currentPlayer && next.gamePhase === 'rolling') {
        if (prev.gamePhase === 'moving' && prev.diceValue !== null && !capturedOpponent && !iGotKicked) {
            // Turned over directly from moving without moving a token -> no-moves fast pass
            const prevMoved = seats.some((c) =>
                (prev.positions?.[c] ?? []).some((v, idx) => Number(v) !== Number(next.positions?.[c]?.[idx])),
            );
            if (!prevMoved) {
                events.push({ id: 'dice_toss_pass', ...withHapticGate(isLocalActor(prev.currentPlayer, prev)) });
            }
        }
        const nextIsBot = ctx.botColors?.has(next.currentPlayer) || next.afkStats?.[next.currentPlayer]?.isKicked;
        if (myColor && next.currentPlayer === myColor && !ctx.spectatorMode && !nextIsBot) {
            events.push({ id: 'turn_mine' });
        } else {
            events.push({ id: 'turn_other' });
        }
    }

    // 5. Timer urgent ticks (5s -> 1s on my interactive turn)
    if (
        !next.winner &&
        !next.isRolling &&
        !next.idleWarning &&
        !ctx.spectatorMode &&
        myColor &&
        next.currentPlayer === myColor &&
        next.timeLeft < prev.timeLeft &&
        next.timeLeft >= 1 &&
        next.timeLeft <= 5
    ) {
        events.push({ id: 'timer_urgent', opts: { urgentLevel: next.timeLeft } });
    }

    // 6. Dual-Tier AFK transitions (viewer seat ONLY — opponents are stealth-masked)
    if (!ctx.spectatorMode && myColor) {
        const prevAfk = prev.afkStats?.[myColor];
        const nextAfk = next.afkStats?.[myColor];
        const wasLocked = Boolean(prevAfk?.isKicked || prevAfk?.mode === 'kicked_smart_bot' || prevAfk?.mode === 'left_forfeited');
        const isLocked = Boolean(nextAfk?.isKicked || nextAfk?.mode === 'kicked_smart_bot' || nextAfk?.mode === 'left_forfeited');
        const wasTier1 = Boolean(!wasLocked && (prevAfk?.isAutoPlaying || prevAfk?.mode === 'afk_random_bot'));
        const isTier1 = Boolean(!isLocked && (nextAfk?.isAutoPlaying || nextAfk?.mode === 'afk_random_bot'));

        if (isLocked && !wasLocked) {
            events.push({ id: 'afk_kicked' });
        } else if (isTier1 && !wasTier1) {
            events.push({ id: 'afk_strike' });
        }
    }

    // 7. Match Winner
    if (next.winner && !prev.winner) {
        const outcome = didMySideWin(next.winner, next.winners ?? [], ctx.spectatorMode ? undefined : myColor, ctx.playerCount);
        const resultHaptic = !ctx.spectatorMode;
        if (outcome === 'victory') events.push({ id: 'match_victory', ...withHapticGate(resultHaptic), ...withDelay(delays.maxMoverWalkMs) });
        else if (outcome === 'runnerup') events.push({ id: 'match_runnerup', ...withHapticGate(resultHaptic), ...withDelay(delays.maxMoverWalkMs) });
        else events.push({ id: 'match_defeat', ...withHapticGate(resultHaptic), ...withDelay(delays.maxMoverWalkMs) });
    }

    return events;
}
