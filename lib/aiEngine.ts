/* eslint-disable @typescript-eslint/no-explicit-any -- lint burn-down quarantine 2026-09-23 */
import type { PlayerColor, PowerType, GameState, BoardVariant } from './types';
import { checkMultiCapture, getTeamForceAtPoint, getTeam, getTeammateColor, calculateNextPosition, getLegalTokenIndices } from './gameLogic';
import { computeQuickyScore, computeQuickyTeamScore, countNukeVictims as countNukeVictimsCore, getBoardProfile, getStarIndices, isHomeGateLocked, liveInventory, nearestStarAhead, QUICKY_2V2_WIN_TARGET, QUICKY_WIN_TARGET, resolveControllableColor, type EngineGameState } from './engine/core';
import { Point, ColorCorner, getBoardCoordinate } from './boardLayout';
import {
    BASE_INDEX,
    AI_SCORES,
    DICE_MAX,
    BotDifficulty,
    DIFFICULTY_PARAMS
} from './constants';

/**
 * AI Heuristics Engine
 * Evaluates the best possible move for a bot player based on a priority scoring system.
 *
 * Difficulty tiers live in constants.ts (see ENGINE_LOGIC.md section 5.2).
 */

/**
 * ENG-09: distance travelled toward home, in cells. Shared-track positions
 * are color-relative (0 at the color's own start, turnInDist at its gate);
 * home stretch continues monotonically to finish.
 */
function travelDistance(pos: number, color: PlayerColor, cc: ColorCorner, boardVariant?: BoardVariant): number {
    const profile = getBoardProfile(boardVariant);
    if (pos === BASE_INDEX) return -1;
    if (pos >= profile.homeLaneStart) return profile.turnInDist + 1 + (pos - profile.homeLaneStart);
    const corner = cc[color];
    const startIdx = corner ? profile.cornerSlots[corner].startIdx : 0;
    return (((pos - startIdx) % profile.pathLen) + profile.pathLen) % profile.pathLen;
}
/**
 * ENG-10: returns the acting color WITH the token index. In 2v2 the mover
 * may be the teammate (assist), so an index alone is ambiguous — the caller
 * must pass `best.color` to `moveToken`, not the color whose turn it is.
 */
export function getBestMove(
    positions: Record<PlayerColor, number[]>,
    playerId: PlayerColor,
    roll: number,
    colorCorner: ColorCorner,
    playerCount: string = '4P',
    powerTiles: { r: number, c: number }[] = [],
    state?: GameState,
    difficulty: BotDifficulty = 'pro'
): { color: PlayerColor; tokenIndex: number } | null {
    const boardVariant = state?.boardVariant;
    if (boardVariant === 'snakes10' || state?.gameMode === 'snakes') {
        const legal = getLegalTokenIndices(positions, playerId, roll, colorCorner, 'snakes10');
        return legal.length > 0 ? { color: playerId, tokenIndex: legal[0] } : null;
    }
    if (state?.gameMode === 'ctf') {
        const gateLocked = isHomeGateLocked({ ...state, positions } as unknown as EngineGameState, playerId);
        const legal = getLegalTokenIndices(positions, playerId, roll, colorCorner, boardVariant, gateLocked);
        return legal.length > 0 ? { color: playerId, tokenIndex: legal[0] } : null;
    }
    const profile = getBoardProfile(boardVariant);
    const teammate = getTeammateColor(playerId, playerCount as any);
    const selfFinished = positions[playerId].every(p => p === profile.finishIndex);
    const actingColor = (playerCount === '2v2' && selfFinished && teammate) ? teammate : playerId;
    const actingColorTyped = actingColor as PlayerColor;

    // Engine-accurate legality (gate crossing, base exit, overshoot, Quicky 2nd-token kick gate)
    const gateLocked = state ? isHomeGateLocked({ ...state, positions } as unknown as EngineGameState, actingColorTyped) : false;
    const options = getLegalTokenIndices(positions, actingColorTyped, roll, colorCorner, boardVariant, gateLocked);

    if (options.length === 0) return null; // No valid moves

    let bestTokenIdx = options[0];
    let maxScore = -Infinity;

    options.forEach(idx => {
        const score = calculateMoveScore(
            idx,
            positions,
            actingColorTyped,
            roll,
            colorCorner,
            playerCount,
            powerTiles,
            state,
            difficulty
        );

        if (score > maxScore) {
            maxScore = score;
            bestTokenIdx = idx;
        }
    });

    return { color: actingColorTyped, tokenIndex: bestTokenIdx };
}

/**
 * Ludo World Heuristic 2: collideChessBack (Threat Avoidance)
 * Checks if a token at `pos` is currently within 1..6 roll distance of an opponent token on an unsafe tile.
 */
export function isThreatenedAtPosition(
    pos: number,
    color: PlayerColor,
    positions: Record<PlayerColor, number[]>,
    colorCorner: ColorCorner,
    playerCount: string,
    state?: GameState,
    tokenIdx?: number
): boolean {
    const boardVariant = state?.boardVariant;
    const profile = getBoardProfile(boardVariant);
    if (pos < 0 || pos >= profile.homeLaneStart) return false;
    if (state && tokenIdx !== undefined && (state.activeShields || []).some(s => s.color === color && s.tokenIdx === tokenIdx)) {
        return false;
    }
    const myPoint = getBoardCoordinate(pos, color, colorCorner, boardVariant);
    if (!myPoint) return false;
    // Safe squares are immune to capture
    if (profile.safePositions.some((p: Point) => p.r === myPoint.r && p.c === myPoint.c)) return false;

    const evalState = state
        ? ({ ...state, positions } as GameState)
        : ({ positions, activeShields: [], activeTraps: [] } as unknown as GameState);
    const myTeam = getTeam(color, playerCount);
    const myForce = Math.max(1, getTeamForceAtPoint(myTeam, pos, evalState, playerCount));

    const oppColors: PlayerColor[] = (['green', 'red', 'blue', 'yellow'] as PlayerColor[]).filter(
        c => c !== color && (playerCount !== '2v2' || c !== getTeammateColor(color, playerCount))
    );

    for (const oppColor of oppColors) {
        const oppTeam = getTeam(oppColor, playerCount);
        const oppGateLocked = state ? isHomeGateLocked({ ...state, positions } as unknown as EngineGameState, oppColor) : false;
        const oppTokens = positions[oppColor] || [];
        for (let oppIdx = 0; oppIdx < oppTokens.length; oppIdx++) {
            const oppPos = oppTokens[oppIdx];
            if (oppPos < 0 || oppPos >= profile.homeLaneStart) continue;
            for (let roll = 1; roll <= DICE_MAX; roll++) {
                const nextOppPos = calculateNextPosition(oppPos, roll, oppColor, colorCorner, boardVariant, oppGateLocked);
                if (nextOppPos === oppPos || nextOppPos >= profile.homeLaneStart) continue;
                const oppPt = getBoardCoordinate(nextOppPos, oppColor, colorCorner, boardVariant);
                if (oppPt && oppPt.r === myPoint.r && oppPt.c === myPoint.c) {
                    const oppLandingForce = 1 + getTeamForceAtPoint(oppTeam, nextOppPos, evalState, playerCount);
                    if (oppLandingForce >= myForce) {
                        return true;
                    }
                }
            }
        }
    }
    return false;
}

/**
 * Ludo World Heuristic 4: collideChessBefore (Pursuit Positioning)
 * Checks if moving to `targetPos` places us 1..6 cells behind a capturable opponent token on an unsafe tile.
 */
export function isPursuitPosition(
    targetPos: number,
    color: PlayerColor,
    positions: Record<PlayerColor, number[]>,
    colorCorner: ColorCorner,
    playerCount: string,
    state?: GameState
): boolean {
    const boardVariant = state?.boardVariant;
    const profile = getBoardProfile(boardVariant);
    if (targetPos < 0 || targetPos >= profile.homeLaneStart) return false;
    const evalState = state
        ? ({ ...state, positions } as GameState)
        : ({ positions, activeShields: [], activeTraps: [] } as unknown as GameState);
    const myTeam = getTeam(color, playerCount);
    const oppColors: PlayerColor[] = (['green', 'red', 'blue', 'yellow'] as PlayerColor[]).filter(
        c => c !== color && (playerCount !== '2v2' || c !== getTeammateColor(color, playerCount))
    );

    const myGateLocked = state ? isHomeGateLocked({ ...state, positions } as unknown as EngineGameState, color) : false;
    for (let futureRoll = 1; futureRoll <= DICE_MAX; futureRoll++) {
        const futurePos = calculateNextPosition(targetPos, futureRoll, color, colorCorner, boardVariant, myGateLocked);
        if (futurePos === targetPos || futurePos >= profile.homeLaneStart) continue;
        const futurePt = getBoardCoordinate(futurePos, color, colorCorner, boardVariant);
        if (!futurePt) continue;
        if (profile.safePositions.some((p: Point) => p.r === futurePt.r && p.c === futurePt.c)) continue;

        const myLandingForce = 1 + getTeamForceAtPoint(myTeam, futurePos, evalState, playerCount);

        for (const oppColor of oppColors) {
            const oppTeam = getTeam(oppColor, playerCount);
            const oppForce = getTeamForceAtPoint(oppTeam, futurePos, evalState, playerCount);
            const oppTokens = positions[oppColor] || [];
            for (let oppIdx = 0; oppIdx < oppTokens.length; oppIdx++) {
                const oppPos = oppTokens[oppIdx];
                if (oppPos < 0 || oppPos >= profile.homeLaneStart) continue;
                const oppPt = getBoardCoordinate(oppPos, oppColor, colorCorner, boardVariant);
                if (oppPt && oppPt.r === futurePt.r && oppPt.c === futurePt.c) {
                    if (state) {
                        const oppShielded = (state.activeShields || []).some(
                            s => s.color === oppColor && s.tokenIdx === oppIdx
                        );
                        if (oppShielded) continue;
                        if (oppForce > myLandingForce) continue;
                    }
                    return true;
                }
            }
        }
    }
    return false;
}

export function calculateMoveScore(
    tokenIdx: number,
    positions: Record<PlayerColor, number[]>,
    actingColor: PlayerColor,
    roll: number,
    colorCorner: ColorCorner,
    playerCount: string,
    powerTiles: { r: number, c: number }[],
    state?: GameState,
    difficulty: BotDifficulty = 'pro'
): number {
    const boardVariant = state?.boardVariant;
    const profile = getBoardProfile(boardVariant);
    const currentPos = positions[actingColor][tokenIdx];
    const gateLocked = state ? isHomeGateLocked({ ...state, positions } as unknown as EngineGameState, actingColor) : false;
    const nextPos = calculateNextPosition(currentPos, roll, actingColor, colorCorner, boardVariant, gateLocked);
    const isQuicky = state?.gameMode === 'quicky';
    const mate = playerCount === '2v2' ? getTeammateColor(actingColor, '2v2') : null;
    const ownKicks = (state?.matchStats?.[actingColor]?.kicks ?? 0) + (mate ? (state?.matchStats?.[mate]?.kicks ?? 0) : 0);
    const needsQuickyUnlockKick = isQuicky && ownKicks === 0;
    let score = 0;

    // Reach Finish Zone (+1500) - The ultimate objective
    if (nextPos === profile.finishIndex) {
        score += AI_SCORES.REACH_FINISH;
    }

    // Enter Home Lane (Promotion to Queen: +150, Enter safe lane: +25)
    if (nextPos >= profile.homeLaneStart && currentPos < profile.homeLaneStart) {
        score += AI_SCORES.ENTER_HOME_LANE + AI_SCORES.PROMOTION;
    }

    // Move out of Home (+80) - Getting a new piece on the board
    if (currentPos === BASE_INDEX) {
        score += AI_SCORES.EXIT_BASE;
    }

    // Power Tile Hunting (+120 × difficulty weight; rookie ignores)
    const targetPoint = getBoardCoordinate(nextPos, actingColor, colorCorner, boardVariant);
    if (nextPos >= 0 && nextPos < profile.homeLaneStart && targetPoint) {
        const isOnPowerTile = powerTiles.some(pt => pt.r === targetPoint.r && pt.c === targetPoint.c);
        if (isOnPowerTile) {
            score += AI_SCORES.POWER_TILE_HUNT * DIFFICULTY_PARAMS[difficulty].powerHunt;
        }
    }

    // Capturing / Safe Zones Logic (Ludo World 5-Stage Cascade)
    const isSafeSquare = targetPoint ? profile.safePositions.some(p => p.r === targetPoint.r && p.c === targetPoint.c) : false;
    const moved = {
        ...positions,
        [actingColor]: positions[actingColor].map((p, i) => i === tokenIdx ? nextPos : p),
    };
    const movedState = {
        ...(state || {}),
        positions: moved,
        activeShields: state?.activeShields || [],
        activeTraps: state?.activeTraps || [],
    } as GameState;

    let captureCount = 0;

    if (nextPos < profile.homeLaneStart && targetPoint) {
        const teamId = getTeam(actingColor, playerCount);

        // Enemy trap hazard avoidance
        const hasEnemyTrap = (state?.activeTraps || []).some(
            t => t.r === targetPoint.r && t.c === targetPoint.c &&
                t.owner !== actingColor &&
                (playerCount !== '2v2' || getTeam(t.owner, playerCount) !== teamId)
        );
        if (hasEnemyTrap) {
            score += AI_SCORES.AVOID_TRAP;
        }

        // ENG-08: force comparison through engine math on the RESOLVED board
        // (post-move positions), not a pre-move local reimplementation. The
        // capture verdict itself comes from checkMultiCapture below, which
        // takes the pre-move state and accounts for the mover internally.
        const actingForce = getTeamForceAtPoint(teamId, nextPos, movedState, playerCount);

        // Check if any opponent has tokens here and compare forces
        let maxOppForce = 0;
        (['green', 'red', 'blue', 'yellow'] as const).forEach(color => {
            const otherTeam = getTeam(color, playerCount);
            if (otherTeam !== teamId) {
                const force = getTeamForceAtPoint(otherTeam, nextPos, movedState, playerCount);
                if (force > maxOppForce) maxOppForce = force;
            }
        });

        if (actingForce > 1 && actingForce > maxOppForce) {
            score += AI_SCORES.REINFORCE_ALLY;
        } else if (maxOppForce > 0 && actingForce < maxOppForce) {
            score += 30; // Truce state - relatively safe
        }

        // Stage 1: eatChess (Capture Priority: +1000 per token × difficulty weight)
        const dummyState = state || { positions, activeShields: [], activeTraps: [] } as any;
        const captures = checkMultiCapture(actingColor, nextPos, dummyState, colorCorner, playerCount);
        if (captures.length > 0) {
            captureCount = captures.length;
            const quickyMult = needsQuickyUnlockKick ? 1.6 : 1;
            score += captureCount * AI_SCORES.CAPTURE_TOKEN * DIFFICULTY_PARAMS[difficulty].capture * quickyMult;
            if (isQuicky && state) {
                if (playerCount === '2v2') {
                    const teamNum = getTeam(actingColor, '2v2') === 1 ? 1 : 2;
                    const curTeamPts = computeQuickyTeamScore(positions, state.matchStats, teamNum, boardVariant).total;
                    if (curTeamPts + captureCount >= QUICKY_2V2_WIN_TARGET) {
                        score += AI_SCORES.REACH_FINISH;
                    }
                } else {
                    const curPts = computeQuickyScore(positions, state.matchStats, actingColor, boardVariant).total;
                    if (curPts + captureCount >= QUICKY_WIN_TARGET) {
                        score += AI_SCORES.REACH_FINISH;
                    }
                }
            }
        }
    }

    // Penalize splitting a 2-token protective stack on an unsafe tile (unless capturing or reaching safety/finish)
    if (state && currentPos >= 0 && currentPos < profile.homeLaneStart) {
        const curPoint = getBoardCoordinate(currentPos, actingColor, colorCorner, boardVariant);
        const curSafe = curPoint ? profile.safePositions.some(p => p.r === curPoint.r && p.c === curPoint.c) : false;
        if (!curSafe && captureCount === 0 && nextPos !== profile.finishIndex && !(nextPos >= profile.homeLaneStart)) {
            const teamId = getTeam(actingColor, playerCount);
            const preForce = getTeamForceAtPoint(teamId, currentPos, state, playerCount);
            if (preForce === 2) {
                score += AI_SCORES.BREAK_PROTECTIVE_STACK;
            }
        }
    }

    // Stage 2: collideChessBack (Threat Avoidance: +600)
    // If currently threatened on the track and next move evades to safety or out of reach
    if (currentPos >= 0 && currentPos < profile.homeLaneStart) {
        const currentlyThreatened = isThreatenedAtPosition(currentPos, actingColor, positions, colorCorner, playerCount, state, tokenIdx);
        if (currentlyThreatened) {
            const nextThreatened = nextPos < profile.homeLaneStart && !isSafeSquare
                ? isThreatenedAtPosition(nextPos, actingColor, moved, colorCorner, playerCount, movedState, tokenIdx)
                : false;
            if (!nextThreatened) {
                score += AI_SCORES.THREAT_AVOIDANCE * DIFFICULTY_PARAMS[difficulty].capture;
            }
        }
    }

    // Stage 3: missGrid (Safe-Star Seeking: +400)
    if (isSafeSquare || (nextPos >= profile.homeLaneStart && currentPos < profile.homeLaneStart)) {
        score += AI_SCORES.ENTER_SAFE_ZONE;
    }

    // Stage 4: collideChessBefore (Pursuit Positioning: +250; ×1.6 in Quicky when hunting unlocking kick)
    if (nextPos < profile.homeLaneStart && isPursuitPosition(nextPos, actingColor, moved, colorCorner, playerCount, movedState)) {
        score += AI_SCORES.PURSUIT_POSITION * (needsQuickyUnlockKick ? 1.6 : 1);
    }

    // Stage 5: getBestMoveIndex (Endgame Push)
    // Advance token furthest along path (highest travel distance)
    score += travelDistance(nextPos, actingColor, colorCorner, boardVariant) * AI_SCORES.PROGRESSION_MULTIPLIER;

    // Rookie noise: misjudges positions by up to ±40%.
    const noise = DIFFICULTY_PARAMS[difficulty].noise;
    if (noise > 0 && score !== 0) {
        score *= 1 + (Math.random() * 2 - 1) * noise;
    }

    return score;
}

/**
 * ENG-18: Boost spend condition (ENGINE_LOGIC.md §5.4 — "accelerate finishing
 * or clear dangerous zones"). Spending is gated, never automatic:
 * - a token within 12 cells of home (boost's +6 meaningfully finishes), or
 * - a token on a non-safe shared square with an opponent ≤6 behind it.
 */
function shouldSpendBoost(
    state: GameState,
    color: PlayerColor,
    cc: ColorCorner,
    playerCount: string,
): boolean {
    const boardVariant = state.boardVariant;
    const profile = getBoardProfile(boardVariant);
    const maxTravel = profile.turnInDist + 1 + profile.homeLaneLen;
    const mine = state.positions[color] || [];
    // Stuck in yard with all remaining tokens at BASE_INDEX: Boost grants a split 6 deploy.
    if (mine.some(p => p === BASE_INDEX) && mine.every(p => p === BASE_INDEX || p === profile.finishIndex)) {
        return true;
    }
    for (const pos of mine) {
        if (pos < 0 || pos >= profile.homeLaneStart) continue;
        if (maxTravel - travelDistance(pos, color, cc, boardVariant) <= 12) return true;
        const pt = getBoardCoordinate(pos, color, cc, boardVariant);
        if (!pt) continue;
        if (profile.safePositions.some(p => p.r === pt.r && p.c === pt.c)) continue;
        for (const opp of ['green', 'red', 'yellow', 'blue'] as PlayerColor[]) {
            if (opp === color) continue;
            if (playerCount === '2v2' && opp === getTeammateColor(color, playerCount)) continue;
            for (const oppPos of state.positions[opp] || []) {
                if (oppPos < 0 || oppPos >= profile.homeLaneStart) continue;
                const behind = (((pos - oppPos) % profile.pathLen) + profile.pathLen) % profile.pathLen;
                if (behind >= 1 && behind <= DICE_MAX) return true;
            }
        }
    }
    return false;
}

function bestTeleportTarget(
    state: GameState,
    color: PlayerColor,
    colorCorner: ColorCorner,
    playerCount: string,
): { tokenIdx: number } | null {
    const boardVariant = state.boardVariant;
    const profile = getBoardProfile(boardVariant);
    const tokens = state.positions[color] || [];
    let bestIdx: number | null = null;
    let bestScore = -Infinity;

    for (let idx = 0; idx < tokens.length; idx++) {
        const from = tokens[idx];
        if (from === BASE_INDEX || from >= profile.finishIndex || from < 0) continue;

        let dest = -1;
        if (from >= profile.homeLaneStart && from < profile.finishIndex) {
            dest = profile.finishIndex;
        } else {
            const corner = colorCorner[color];
            const startIdx = corner ? profile.cornerSlots[corner].startIdx : 0;
            const dist = travelDistance(from, color, colorCorner, boardVariant);
            const stars = getStarIndices(color, colorCorner, boardVariant);
            const hasStarBeforeGate = stars.some(s => {
                const starDist = (s - startIdx + profile.pathLen) % profile.pathLen;
                return starDist > dist && starDist <= profile.turnInDist;
            });
            dest = hasStarBeforeGate ? nearestStarAhead(from, color, colorCorner, boardVariant) : profile.finishIndex;
        }
        if (dest < 0) continue;

        let score = 0;
        if (dest === profile.finishIndex) {
            score += 2000 + travelDistance(from, color, colorCorner, boardVariant);
        } else {
            const jumpDist = (dest - from + profile.pathLen) % profile.pathLen;
            score += jumpDist * 10 + travelDistance(from, color, colorCorner, boardVariant);
            if (isThreatenedAtPosition(from, color, state.positions, colorCorner, playerCount, state, idx)) {
                score += 500;
            }
        }
        if (score > bestScore) {
            bestScore = score;
            bestIdx = idx;
        }
    }

    return bestIdx !== null ? { tokenIdx: bestIdx } : null;
}

export function getBestPowerUsage(
    state: GameState,
    color: PlayerColor,
    colorCorner: ColorCorner,
    playerCount: string,
    difficulty: BotDifficulty = 'pro'
): { type: PowerType; tokenIdx?: number } | null {
    if (state.powerSpentThisTurn) return null;
    if (state.gameMode === 'snakes' || state.gameMode === 'ctf' || state.boardVariant === 'snakes10') return null;
    // Rookie sits on powers, never spending them.
    if (!DIFFICULTY_PARAMS[difficulty].usesPowers) return null;
    const targetColor = resolveControllableColor(state.positions, color, playerCount, state.boardVariant);
    const liveInv = liveInventory(state as unknown as EngineGameState, color, Date.now());
    const held = (t: PowerType) => liveInv.some(p => p.type === t);
    if (!held('nuke') && !held('shield') && !held('boost') && !held('teleport')) return null;

    // Nuke targets the caster's own on-board tokens (applyPower enforces state.positions[color]).
    if (held('nuke')) {
        const best = bestNukeTarget(state, color, colorCorner, playerCount);
        if (best) return { type: 'nuke', tokenIdx: best.tokenIdx };
    }
    if (held('shield') && checkShieldNeed(state, color, colorCorner, playerCount)) {
        return { type: 'shield' };
    }
    // ENG-18: Boost only on strategic condition (or all remaining tokens stuck in yard).
    if (held('boost') && shouldSpendBoost(state, targetColor, colorCorner, playerCount)) {
        return { type: 'boost' };
    }
    if (held('teleport')) {
        const best = bestTeleportTarget(state, color, colorCorner, playerCount);
        if (best) return { type: 'teleport', tokenIdx: best.tokenIdx };
    }

    return null;
}

// Victims within circular ±NUKE_RADIUS of an own token (safe stars, shields, and ≥2-token stacks/teammates protected).
export function countNukeVictims(
    state: GameState, color: PlayerColor, tokenIdx: number,
    colorCorner: ColorCorner, playerCount: string
): { victims: { color: PlayerColor, idx: number }[], cells: { r: number, c: number }[] } {
    return countNukeVictimsCore(state as unknown as EngineGameState, color, tokenIdx, colorCorner, playerCount);
}

function bestNukeTarget(
    state: GameState, color: PlayerColor, colorCorner: ColorCorner, playerCount: string
): { tokenIdx: number } | null {
    const profile = getBoardProfile(state.boardVariant);
    let best: { tokenIdx: number } | null = null;
    let bestCount = 0;
    state.positions[color].forEach((myPos: number, idx: number) => {
        if (myPos < 0 || myPos >= profile.homeLaneStart) return;
        const { victims } = countNukeVictims(state, color, idx, colorCorner, playerCount);
        if (victims.length > bestCount) {
            bestCount = victims.length;
            best = { tokenIdx: idx };
        }
    });
    return best;
}

function checkShieldNeed(state: GameState, color: PlayerColor, colorCorner: ColorCorner, playerCount: string): boolean {
    const boardVariant = state.boardVariant;
    const profile = getBoardProfile(boardVariant);
    const shieldedSet = new Set(
        (state.activeShields || []).filter(s => s.color === color).map(s => s.tokenIdx)
    );
    const myTeam = getTeam(color, playerCount);
    const myTokens = state.positions[color] || [];
    for (let idx = 0; idx < myTokens.length; idx++) {
        const myPos = myTokens[idx];
        if (myPos < 0 || myPos >= profile.homeLaneStart) continue;
        if (shieldedSet.has(idx)) continue;
        const myPoint = getBoardCoordinate(myPos, color, colorCorner, boardVariant);
        if (!myPoint) continue;
        if (profile.safePositions.some((p: Point) => p.r === myPoint.r && p.c === myPoint.c)) continue;

        const myForce = Math.max(1, getTeamForceAtPoint(myTeam, myPos, state, playerCount));

        for (const oppColor of ['green', 'red', 'blue', 'yellow'] as PlayerColor[]) {
            if (oppColor === color) continue;
            if (playerCount === '2v2' && oppColor === getTeammateColor(color, playerCount)) continue;
            const oppTeam = getTeam(oppColor, playerCount);
            const oppGateLocked = isHomeGateLocked(state as unknown as EngineGameState, oppColor);
            for (const oppPos of state.positions[oppColor] || []) {
                if (oppPos < 0 || oppPos >= profile.homeLaneStart) continue;
                for (let s = 1; s <= DICE_MAX; s++) {
                    const checkPos = calculateNextPosition(oppPos, s, oppColor, colorCorner, boardVariant, oppGateLocked);
                    if (checkPos === oppPos || checkPos >= profile.homeLaneStart) continue;
                    const checkPt = getBoardCoordinate(checkPos, oppColor, colorCorner, boardVariant);
                    if (checkPt && checkPt.r === myPoint.r && checkPt.c === myPoint.c) {
                        const oppLandingForce = 1 + getTeamForceAtPoint(oppTeam, checkPos, state, playerCount);
                        if (oppLandingForce >= myForce) return true;
                    }
                }
            }
        }
    }
    return false;
}
