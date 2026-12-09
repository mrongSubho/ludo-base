/**
 * Pure engine surface for Edge + app.
 * App: import from '@/lib/engine' (re-exports).
 * Edge: copy this file to supabase/functions/_shared/engine.ts (scripts/sync-edge-engine.mjs).
 */

import {
    SNAKES_FIRST_TILE,
    SNAKES_FINISH_TILE,
    createSnakesInitialPositions,
    getSnakesLegalTokenIndices,
    resolveSnakesMove,
} from './snakes';
import {
    createInitialCtfState,
    resolveCtfBoardVariant,
    resolveCtfStepOutcome,
} from './ctf';
import type { CtfFlagState, SnakesJumpEvent } from '../types';
export * from './snakes';
export * from './ctf';

export type PlayerColor = 'green' | 'red' | 'yellow' | 'blue';
export type Corner = 'BL' | 'BR' | 'TR' | 'TL';
export type ColorCorner = Record<PlayerColor, Corner>;
export type Point = { r: number; c: number };
export type EngineGameMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
export type BoardVariant = 'standard' | 'mini11_1v1' | 'snakes10';

export interface CornerSlotGeometry {
    startIdx: number;
    homeCells: Point[];
    finishCell: Point;
    startCell: Point;
    gridRow: string;
    gridCol: string;
    arrowDir: 'up' | 'down' | 'left' | 'right';
    arrowCell: Point;
}

export interface BoardProfile {
    variant: BoardVariant;
    gridSize: 15 | 11;
    pathLen: 52 | 36;
    turnInDist: 50 | 34;
    homeLaneStart: 52 | 36;
    homeLaneLen: 5 | 3;
    finishIndex: 57 | 39;
    quadrantLen: 13 | 18;
    centerRange: { row: string; col: string; min: number; max: number; center: Point };
    activeCorners: readonly Corner[];
    sharedPath: readonly Point[];
    cornerSlots: Record<Corner, CornerSlotGeometry>;
    safePositions: readonly Point[];
}

export const BOARD_FINISH_INDEX = 57;
export const HOME_LANE_START_INDEX = 52;
export const BASE_INDEX = -1;
export const DICE_ROLL_SIX = 6;
export const MAX_CONSECUTIVE_SIXES = 3;
export const DEFAULT_TURN_TIMER_SECS = 15;
export const QUICKY_WIN_TARGET = 3;
export const QUICKY_2V2_WIN_TARGET = 6;

export const TEAM_PAIRINGS = {
    green: 'blue',
    blue: 'green',
    red: 'yellow',
    yellow: 'red',
} as const;

export const TEAM_ID = {
    green: 1,
    blue: 1,
    red: 2,
    yellow: 2,
} as const;

export const SHARED_PATH: Point[] = [
    { r: 6, c: 7 }, { r: 5, c: 7 }, { r: 4, c: 7 }, { r: 3, c: 7 }, { r: 2, c: 7 }, { r: 1, c: 7 },
    { r: 1, c: 8 }, { r: 1, c: 9 },
    { r: 2, c: 9 }, { r: 3, c: 9 }, { r: 4, c: 9 }, { r: 5, c: 9 }, { r: 6, c: 9 },
    { r: 7, c: 10 }, { r: 7, c: 11 }, { r: 7, c: 12 }, { r: 7, c: 13 }, { r: 7, c: 14 }, { r: 7, c: 15 },
    { r: 8, c: 15 }, { r: 9, c: 15 },
    { r: 9, c: 14 }, { r: 9, c: 13 }, { r: 9, c: 12 }, { r: 9, c: 11 }, { r: 9, c: 10 },
    { r: 10, c: 9 }, { r: 11, c: 9 }, { r: 12, c: 9 }, { r: 13, c: 9 }, { r: 14, c: 9 }, { r: 15, c: 9 },
    { r: 15, c: 8 }, { r: 15, c: 7 },
    { r: 14, c: 7 }, { r: 13, c: 7 }, { r: 12, c: 7 }, { r: 11, c: 7 }, { r: 10, c: 7 },
    { r: 9, c: 6 }, { r: 9, c: 5 }, { r: 9, c: 4 }, { r: 9, c: 3 }, { r: 9, c: 2 }, { r: 9, c: 1 },
    { r: 8, c: 1 }, { r: 7, c: 1 },
    { r: 7, c: 2 }, { r: 7, c: 3 }, { r: 7, c: 4 }, { r: 7, c: 5 }, { r: 7, c: 6 },
];

export const CORNER_SLOTS: Record<Corner, CornerSlotGeometry> = {
    BL: {
        startIdx: 34,
        homeCells: [{ r: 14, c: 8 }, { r: 13, c: 8 }, { r: 12, c: 8 }, { r: 11, c: 8 }, { r: 10, c: 8 }],
        finishCell: { r: 9, c: 8 },
        startCell: { r: 14, c: 7 },
        gridRow: '10 / 16',
        gridCol: '1 / 7',
        arrowDir: 'up',
        arrowCell: { r: 14, c: 8 },
    },
    TR: {
        startIdx: 8,
        homeCells: [{ r: 2, c: 8 }, { r: 3, c: 8 }, { r: 4, c: 8 }, { r: 5, c: 8 }, { r: 6, c: 8 }],
        finishCell: { r: 7, c: 8 },
        startCell: { r: 2, c: 9 },
        gridRow: '1 / 7',
        gridCol: '10 / 16',
        arrowDir: 'down',
        arrowCell: { r: 2, c: 8 },
    },
    BR: {
        startIdx: 21,
        homeCells: [{ r: 8, c: 14 }, { r: 8, c: 13 }, { r: 8, c: 12 }, { r: 8, c: 11 }, { r: 8, c: 10 }],
        finishCell: { r: 8, c: 9 },
        startCell: { r: 9, c: 14 },
        gridRow: '10 / 16',
        gridCol: '10 / 16',
        arrowDir: 'left',
        arrowCell: { r: 8, c: 14 },
    },
    TL: {
        startIdx: 47,
        homeCells: [{ r: 8, c: 2 }, { r: 8, c: 3 }, { r: 8, c: 4 }, { r: 8, c: 5 }, { r: 8, c: 6 }],
        finishCell: { r: 8, c: 7 },
        startCell: { r: 7, c: 2 },
        gridRow: '1 / 7',
        gridCol: '1 / 7',
        arrowDir: 'right',
        arrowCell: { r: 8, c: 2 },
    },
};

export const SAFE_POSITIONS: Point[] = [
    { r: 7, c: 2 }, { r: 2, c: 9 }, { r: 9, c: 14 }, { r: 14, c: 7 },
    { r: 3, c: 7 }, { r: 7, c: 13 }, { r: 13, c: 9 }, { r: 9, c: 3 },
];

/**
 * 36-cell clockwise Classic Compact Ludo Cross loop for Quicky 1v1 (`mini11_1v1`).
 * Exact 180-degree rotational symmetry: path[i + 18] === { r: 12 - p.r, c: 12 - p.c }.
 */
export const MINI11_SHARED_PATH: Point[] = [
    { r: 10, c: 5 }, { r: 9, c: 5 }, { r: 8, c: 5 },
    { r: 7, c: 4 }, { r: 7, c: 3 }, { r: 7, c: 2 }, { r: 7, c: 1 },
    { r: 6, c: 1 }, { r: 5, c: 1 },
    { r: 5, c: 2 }, { r: 5, c: 3 }, { r: 5, c: 4 },
    { r: 4, c: 5 }, { r: 3, c: 5 }, { r: 2, c: 5 }, { r: 1, c: 5 },
    { r: 1, c: 6 }, { r: 1, c: 7 },
    { r: 2, c: 7 }, { r: 3, c: 7 }, { r: 4, c: 7 },
    { r: 5, c: 8 }, { r: 5, c: 9 }, { r: 5, c: 10 }, { r: 5, c: 11 },
    { r: 6, c: 11 }, { r: 7, c: 11 },
    { r: 7, c: 10 }, { r: 7, c: 9 }, { r: 7, c: 8 },
    { r: 8, c: 7 }, { r: 9, c: 7 }, { r: 10, c: 7 }, { r: 11, c: 7 },
    { r: 11, c: 6 }, { r: 11, c: 5 },
];

export const MINI11_CORNER_SLOTS: Record<Corner, CornerSlotGeometry> = {
    BL: {
        startIdx: 0,
        homeCells: [{ r: 10, c: 6 }, { r: 9, c: 6 }, { r: 8, c: 6 }],
        finishCell: { r: 7, c: 6 },
        startCell: { r: 10, c: 5 },
        gridRow: '8 / 12',
        gridCol: '1 / 5',
        arrowDir: 'up',
        arrowCell: { r: 10, c: 6 },
    },
    TR: {
        startIdx: 18,
        homeCells: [{ r: 2, c: 6 }, { r: 3, c: 6 }, { r: 4, c: 6 }],
        finishCell: { r: 5, c: 6 },
        startCell: { r: 2, c: 7 },
        gridRow: '1 / 5',
        gridCol: '8 / 12',
        arrowDir: 'down',
        arrowCell: { r: 2, c: 6 },
    },
    BR: {
        startIdx: 0,
        homeCells: [],
        finishCell: { r: 6, c: 6 },
        startCell: { r: 10, c: 5 },
        gridRow: '8 / 12',
        gridCol: '8 / 12',
        arrowDir: 'left',
        arrowCell: { r: 6, c: 10 },
    },
    TL: {
        startIdx: 18,
        homeCells: [],
        finishCell: { r: 6, c: 6 },
        startCell: { r: 2, c: 7 },
        gridRow: '1 / 5',
        gridCol: '1 / 5',
        arrowDir: 'right',
        arrowCell: { r: 6, c: 2 },
    },
};

export const MINI11_SAFE_POSITIONS: Point[] = [
    { r: 10, c: 5 }, // idx 0  (BL 1st / start)
    { r: 6, c: 1 },  // idx 7  (BL 8th)
    { r: 2, c: 7 },  // idx 18 (TR 1st / start)
    { r: 6, c: 11 }, // idx 25 (TR 8th)
];

export const STANDARD_15X15_PROFILE: BoardProfile = {
    variant: 'standard',
    gridSize: 15,
    pathLen: 52,
    turnInDist: 50,
    homeLaneStart: 52,
    homeLaneLen: 5,
    finishIndex: 57,
    quadrantLen: 13,
    centerRange: { row: '7 / 10', col: '7 / 10', min: 7, max: 9, center: { r: 8, c: 8 } },
    activeCorners: ['BL', 'BR', 'TR', 'TL'],
    sharedPath: SHARED_PATH,
    cornerSlots: CORNER_SLOTS,
    safePositions: SAFE_POSITIONS,
};

export const MINI11_1V1_PROFILE: BoardProfile = {
    variant: 'mini11_1v1',
    gridSize: 11,
    pathLen: 36,
    turnInDist: 34,
    homeLaneStart: 36,
    homeLaneLen: 3,
    finishIndex: 39,
    quadrantLen: 18,
    centerRange: { row: '5 / 8', col: '5 / 8', min: 5, max: 7, center: { r: 6, c: 6 } },
    activeCorners: ['BL', 'TR'],
    sharedPath: MINI11_SHARED_PATH,
    cornerSlots: MINI11_CORNER_SLOTS,
    safePositions: MINI11_SAFE_POSITIONS,
};

export function resolveBoardVariant(
    gameMode: EngineGameMode = 'classic',
    playerCount: string = '4P',
): BoardVariant {
    if (gameMode === 'snakes') return 'snakes10';
    if (gameMode === 'ctf') return resolveCtfBoardVariant(playerCount);
    return gameMode === 'quicky' && playerCount === '1v1' ? 'mini11_1v1' : 'standard';
}

export function getBoardProfile(variant?: BoardVariant | string | null): BoardProfile {
    return variant === 'mini11_1v1' || variant === 'mini9_1v1'
        ? MINI11_1V1_PROFILE
        : STANDARD_15X15_PROFILE;
}

export type PowerType = 'shield' | 'boost' | 'nuke' | 'teleport';
export type PowerItem = { type: PowerType; expiresAt: number };

/** Per-color combat counters (tokens sent home) for post-match stats. */
export type MatchCaptureStat = { kicks: number; gotKicked: number };
export type MatchCaptureStats = Record<PlayerColor, MatchCaptureStat>;

export function emptyEngineMatchStats(): MatchCaptureStats {
    const row = () => ({ kicks: 0, gotKicked: 0 });
    return { green: row(), red: row(), yellow: row(), blue: row() };
}

export function applyEngineCaptureEvents(
    stats: MatchCaptureStats | undefined,
    kicker: PlayerColor,
    victims: { capturedColor: PlayerColor }[]
): MatchCaptureStats {
    const base = stats ?? emptyEngineMatchStats();
    const next: MatchCaptureStats = {
        green: { ...base.green },
        red: { ...base.red },
        yellow: { ...base.yellow },
        blue: { ...base.blue },
    };
    const byVictim: Partial<Record<PlayerColor, number>> = {};
    for (const v of victims) {
        byVictim[v.capturedColor] = (byVictim[v.capturedColor] || 0) + 1;
    }
    (Object.keys(byVictim) as PlayerColor[]).forEach((color) => {
        const n = byVictim[color] || 0;
        next[kicker].kicks += n;
        next[color].gotKicked += n;
    });
    return next;
}

/** Minimal board state Edge validates against. */
export interface EngineGameState {
    positions: Record<PlayerColor, number[]>;
    currentPlayer: PlayerColor;
    diceValue: number | null;
    gamePhase: 'rolling' | 'moving' | 'landing';
    status: 'waiting' | 'playing' | 'finished';
    winner: string | null;
    winners: string[];
    consecutiveSixes: number;
    playerCount: '1v1' | '4P' | '2v2';
    gameMode?: EngineGameMode;
    boardVariant?: BoardVariant;
    activeShields: { color: PlayerColor; tokenIdx: number }[];
    activeTraps: { r: number; c: number; owner: PlayerColor }[];
    activeBoost: PlayerColor | null;
    boostPendingDice?: number | null;
    boostSubMoveBonus?: boolean;
    boostTrail?: PlayerColor | null;
    powerSpentThisTurn: boolean;
    lastUpdate: number;
    matchId?: string;
    /** Combat counters — safe to broadcast; optional on older states. */
    matchStats?: MatchCaptureStats;
    /** Authoritative Snakes & Ladders transition metadata for 2-phase UI animation. */
    lastSnakesJump?: SnakesJumpEvent | null;
    /** Authoritative Capture the Flag state (ground beacon, carrier, steals, last event). */
    ctfState?: CtfFlagState | null;
    /**
     * ENG-11: match-committed power-tile respawn seed (see GameState).
     * Persisted (PERSISTED_STATE_FIELDS) and covered by the seed digest.
     */
    powerTileSeed?: number;
    /** Authority-only power types — never broadcast. */
    powerTiles?: { r: number; c: number; type?: PowerType }[];
    playerPowers?: Partial<Record<PlayerColor, PowerItem[]>>;
    [key: string]: unknown;
}

/** Convert a local token position into the board coordinate used by the UI. */
export function getBoardCoordinate(
    pos: number,
    color: PlayerColor,
    cc: ColorCorner,
    variant?: BoardVariant,
): Point | null {
    const profile = getBoardProfile(variant);
    if (pos < 0) return null;
    if (pos < profile.homeLaneStart) return profile.sharedPath[pos] ?? null;
    const corner = cc[color];
    if (!corner) return null;
    const slot = profile.cornerSlots[corner];
    if (pos === profile.finishIndex) return slot.finishCell;
    if (pos >= profile.homeLaneStart && pos < profile.finishIndex) {
        return slot.homeCells[pos - profile.homeLaneStart] ?? null;
    }
    return null;
}

/** Return the teammate for a 2v2 color, or `null` for free-for-all modes. */
export function getTeammateColor(color: PlayerColor, playerCount: string): PlayerColor | null {
    if (playerCount !== '2v2') return null;
    return TEAM_PAIRINGS[color];
}

/**
 * In 2v2, a seat that has finished all tokens (all at profile.finishIndex)
 * stays in the turn rotation (`activeColorsForTurns`) to roll for its teammate.
 */
export function resolveControllableColor(
    positions: Record<PlayerColor, number[]>,
    color: PlayerColor,
    playerCount: string,
    variant?: BoardVariant,
): PlayerColor {
    const { finishIndex } = getBoardProfile(variant);
    const arr = positions[color];
    if (playerCount === '2v2' && arr && arr.length > 0 && arr.every(p => p === finishIndex)) {
        const mate = getTeammateColor(color, '2v2');
        if (mate) return mate;
    }
    return color;
}

/** Resolve a color to its team number for the requested match format. */
export function getTeam(color: PlayerColor, playerCount: string = '4P'): number {
    if (playerCount === '2v2') return TEAM_ID[color];
    const map: Record<PlayerColor, number> = { green: 1, red: 2, yellow: 3, blue: 4 };
    return map[color];
}

/**
 * Quicky mode per-seat score: 1 point per finished token + 1 point per enemy token kicked.
 * Target is 3/3 in 1v1 and 4P (and 6 combined points per team in 2v2).
 */
export function computeQuickyScore(
    positions: Record<PlayerColor, number[]>,
    matchStats: MatchCaptureStats | undefined,
    color: PlayerColor,
    variant?: BoardVariant,
): { home: number; kicks: number; total: number; target: number } {
    const { finishIndex } = getBoardProfile(variant);
    const home = (positions[color] || []).filter((p) => p === finishIndex).length;
    const kicks = matchStats?.[color]?.kicks ?? 0;
    return { home, kicks, total: home + kicks, target: QUICKY_WIN_TARGET };
}

/**
 * Quicky 2v2 combined team score across both teammates (target: 6 combined points).
 */
export function computeQuickyTeamScore(
    positions: Record<PlayerColor, number[]>,
    matchStats: MatchCaptureStats | undefined,
    team: 1 | 2,
    variant?: BoardVariant,
): { home: number; kicks: number; total: number; target: number } {
    const members = ALL_COLORS.filter((c) => TEAM_ID[c] === team);
    let home = 0;
    let kicks = 0;
    for (const c of members) {
        const s = computeQuickyScore(positions, matchStats, c, variant);
        home += s.home;
        kicks += s.kicks;
    }
    return { home, kicks, total: home + kicks, target: QUICKY_2V2_WIN_TARGET };
}

/**
 * Quicky 2nd-token Home Gate lock (Option A2):
 * A player's 1st token may enter Home Lane and finish freely for 1/3, while
 * their 2nd (last) token stays locked out of the Home Lane and continues
 * looping around the outer track until they (or their 2v2 team) score >= 1 kick.
 * Prevents the 2-home + 0-kicks soft-lock while requiring combat to win.
 */
export function isHomeGateLocked(
    state: Pick<EngineGameState, 'positions' | 'matchStats' | 'gameMode' | 'playerCount' | 'boardVariant' | 'ctfState'>,
    color: PlayerColor,
): boolean {
    if (state.gameMode === 'ctf') {
        return state.ctfState?.status !== 'carried' || state.ctfState?.carrier !== color;
    }
    if (state.gameMode !== 'quicky') return false;
    const mate = state.playerCount === '2v2' ? getTeammateColor(color, '2v2') : null;
    const kicks = (state.matchStats?.[color]?.kicks ?? 0) + (mate ? (state.matchStats?.[mate]?.kicks ?? 0) : 0);
    const requiredKicks = state.playerCount === '2v2' ? 2 : 1;
    if (kicks >= requiredKicks) return false;
    const profile = getBoardProfile(state.boardVariant);
    const arr = state.positions[color] || [];
    if (arr.length === 0) return false;
    // Count all tokens already committed to Home Lane or finished so players cannot park
    // both tokens in Home Lane with 0 kicks and deadlock the board.
    const committedCount = arr.filter((p) => p >= profile.homeLaneStart).length;
    return committedCount >= arr.length - 1;
}

/**
 * Calculate a legal destination without mutating state.
 * When `homeGateLocked` is true (Quicky kick gate or CTF non-carrier), a token passing
 * `turnInDist` skips the Home Lane and keeps looping clockwise on the outer track.
 * Guarding `distanceTraveled <= profile.turnInDist` prevents backward wall-warps if a
 * token unlocks its gate while standing on the wrap tile `turnInDist + 1`.
 */
export function calculateNextPosition(
    currentPos: number,
    steps: number,
    color: PlayerColor,
    cc: ColorCorner,
    variant?: BoardVariant,
    homeGateLocked: boolean = false,
): number {
    const profile = getBoardProfile(variant);
    if (currentPos === BASE_INDEX) {
        if (steps === DICE_ROLL_SIX) {
            const corner = cc[color];
            if (!corner) return BASE_INDEX;
            return profile.cornerSlots[corner].startIdx;
        }
        return BASE_INDEX;
    }
    if (currentPos >= profile.homeLaneStart) {
        const nextPos = currentPos + steps;
        if (nextPos > profile.finishIndex) return currentPos;
        return nextPos;
    }
    const corner = cc[color];
    if (!corner) return currentPos;
    const startIdx = profile.cornerSlots[corner].startIdx;
    let distanceTraveled = currentPos - startIdx;
    if (distanceTraveled < 0) distanceTraveled += profile.pathLen;
    const nextDistance = distanceTraveled + steps;
    if (distanceTraveled <= profile.turnInDist && nextDistance > profile.turnInDist) {
        if (homeGateLocked) {
            return (currentPos + steps) % profile.pathLen;
        }
        const overshoot = nextDistance - profile.turnInDist;
        const nextPos = (profile.homeLaneStart - 1) + overshoot;
        if (nextPos > profile.finishIndex) return currentPos;
        return nextPos;
    }
    return (currentPos + steps) % profile.pathLen;
}

/** Return token indices whose positions change for the supplied roll. */
export function getLegalTokenIndices(
    positions: Record<PlayerColor, number[]>,
    color: PlayerColor,
    roll: number,
    cc: ColorCorner,
    variant?: BoardVariant,
    homeGateLocked: boolean = false,
): number[] {
    if (variant === 'snakes10') {
        return getSnakesLegalTokenIndices(positions[color] || [], roll);
    }
    const { finishIndex } = getBoardProfile(variant);
    const legal: number[] = [];
    (positions[color] || []).forEach((pos, idx) => {
        if (pos === finishIndex) return;
        const next = calculateNextPosition(pos, roll, color, cc, variant, homeGateLocked);
        if (next !== pos) legal.push(idx);
    });
    return legal;
}

/**
 * Create starting token positions for each color based on gameMode and boardVariant.
 * Quicky mode uses a true 2-token roster: 1 token deployed on the corner's start
 * square and 1 token in yard (`[startIdx, -1]`). Snakes mode uses 1 token per seat at 0.
 */
export function createInitialPositions(
    cc: ColorCorner,
    gameMode: EngineGameMode = 'classic',
    variant: BoardVariant = 'standard',
): Record<PlayerColor, number[]> {
    if (gameMode === 'snakes' || variant === 'snakes10') {
        return createSnakesInitialPositions();
    }
    const profile = getBoardProfile(variant);
    const colors: PlayerColor[] = ['green', 'red', 'yellow', 'blue'];
    const positions = {} as Record<PlayerColor, number[]>;
    for (const c of colors) {
        const corner = cc[c];
        if (gameMode === 'ctf') {
            if (profile.variant === 'mini11_1v1' && !profile.activeCorners.includes(corner)) {
                positions[c] = [BASE_INDEX];
            } else {
                positions[c] = [profile.cornerSlots[corner].startIdx];
            }
        } else if (gameMode === 'quicky') {
            if (profile.variant === 'mini11_1v1' && !profile.activeCorners.includes(corner)) {
                positions[c] = [BASE_INDEX, BASE_INDEX];
            } else {
                const startIdx = profile.cornerSlots[corner].startIdx;
                positions[c] = [startIdx, BASE_INDEX];
            }
        } else {
            positions[c] = [BASE_INDEX, BASE_INDEX, BASE_INDEX, BASE_INDEX];
        }
    }
    return positions;
}

/**
 * Colours that are actually SEATED for a match format.
 *
 * A 1v1 match seats two colours on one diagonal (`assignCornersFFA('1v1')`
 * puts green and yellow there); the other two are drawn into the colour map so
 * coordinate lookups stay total, but nobody occupies them. 2v2 and 4P seat all
 * four.
 *
 * This table exists because `activeColorsForTurns` used to be purely
 * token-shaped: an unseated colour still starts with four tokens in the yard,
 * so it looked "active" and took every second turn. In 1v1 that meant the turn
 * alternated green → red → yellow → blue, and red/blue are seats no human and
 * no bot ever fills — the turn arrives, nobody rolls, the match stalls.
 * `lib/gameLogic.ts` derives `LOBBY_COLORS['1v1']` from this same table, so the
 * lobby seating and the turn cycle cannot disagree, and `check:drift` pins the
 * two together.
 */
const SEATS_BY_FORMAT: Record<string, readonly PlayerColor[]> = {
    '1v1': ['green', 'yellow'],
};

export const ALL_COLORS: readonly PlayerColor[] = ['green', 'red', 'yellow', 'blue'];

/** The seated colours for a match format. Unknown formats seat everyone. */
export function seatedColorsFor(playerCount: string): readonly PlayerColor[] {
    return SEATS_BY_FORMAT[playerCount] ?? ALL_COLORS;
}

/**
 * Select the next occupied corner in physical anti-clockwise order.
 * Filtering by active corners lets finished players leave the turn cycle;
 * the color-order fallback keeps older callers safe when seating is absent.
 */
export function getNextPlayer(
    current: PlayerColor,
    playerCount: string,
    activeColors?: PlayerColor[],
    colorCorner?: ColorCorner
): PlayerColor {
    const cornerOrder: Corner[] = ['BL', 'BR', 'TR', 'TL'];
    const seats = seatedColorsFor(playerCount);
    if (colorCorner && activeColors && activeColors.length > 0) {
        const currentCorner = colorCorner[current];
        const occupiedCorners = activeColors.map(c => colorCorner[c]);
        const activeOrder = cornerOrder.filter(corner => occupiedCorners.includes(corner));
        if (activeOrder.length > 0) {
            const currentIdx = activeOrder.indexOf(currentCorner);
            if (currentIdx === -1) {
                const checkIdx = cornerOrder.indexOf(currentCorner);
                for (let i = 1; i <= 4; i++) {
                    const nextC = cornerOrder[(checkIdx + i) % 4];
                    if (occupiedCorners.includes(nextC)) {
                        const nextColor = (Object.entries(colorCorner) as [PlayerColor, Corner][])
                            .find(([, corner]) => corner === nextC)?.[0];
                        if (nextColor) return clampToSeat(nextColor, current, seats);
                    }
                }
            } else {
                const nextCorner = activeOrder[(currentIdx + 1) % activeOrder.length];
                const nextColor = (Object.entries(colorCorner) as [PlayerColor, Corner][])
                    .find(([, corner]) => corner === nextCorner)?.[0];
                if (nextColor) return clampToSeat(nextColor, current, seats);
            }
        }
    }
    // Last resort: walk the seated colours in canonical order. This used to walk
    // all four, which is how a 1v1 match handed the turn to an unseated colour
    // even when the caller passed no seating at all (the MatchRoom pass path
    // does exactly that).
    const idx = seats.indexOf(current);
    if (idx !== -1) return seats[(idx + 1) % seats.length];
    return seats[0];
}

/**
 * Never return an unseated colour. `colorCorner` is a total map — the two
 * unseated colours of a 1v1 match own real corners — so a corner walk can name
 * one. The caller supplied the seating, so the result is clamped to it.
 */
function clampToSeat(color: PlayerColor, current: PlayerColor, seats: readonly PlayerColor[]): PlayerColor {
    if (seats.includes(color)) return color;
    const idx = seats.indexOf(current);
    if (idx !== -1) return seats[(idx + 1) % seats.length];
    return seats[0];
}

/** Count allied tokens occupying a logical track position. */
export function getTeamForceAtPoint(
    team: number,
    pointPos: number,
    state: EngineGameState,
    playerCount: string = '4P'
): number {
    let force = 0;
    for (const [colorStr, positions] of Object.entries(state.positions)) {
        const c = colorStr as PlayerColor;
        if (getTeam(c, playerCount) !== team) continue;
        positions.forEach(pos => { if (pos === pointPos) force++; });
    }
    return force;
}

/**
 * Find opposing tokens captured by a move, applying team force, safe cells,
 * teammate truce, and per-token shields.
 */
export function checkMultiCapture(
    color: PlayerColor,
    nextPos: number,
    state: EngineGameState,
    cc: ColorCorner,
    playerCount: string = '4P'
): { capturedColor: PlayerColor; capturedIdx: number }[] {
    const profile = getBoardProfile(state.boardVariant);
    if (nextPos < 0 || nextPos >= profile.homeLaneStart) return [];
    const targetPoint = getBoardCoordinate(nextPos, color, cc, profile.variant);
    if (!targetPoint) return [];
    if (profile.safePositions.some(p => p.r === targetPoint.r && p.c === targetPoint.c)) return [];
    const actingTeam = getTeam(color, playerCount);
    const actingForce = getTeamForceAtPoint(actingTeam, nextPos, state, playerCount) + 1;
    const captured: { capturedColor: PlayerColor; capturedIdx: number }[] = [];
    for (const [otherColor, positions] of Object.entries(state.positions)) {
        const otherColorTyped = otherColor as PlayerColor;
        const otherTeam = getTeam(otherColorTyped, playerCount);
        if (otherTeam === actingTeam) continue;
        const otherForce = getTeamForceAtPoint(otherTeam, nextPos, state, playerCount);
        if (otherForce > 0 && actingForce >= otherForce) {
            positions.forEach((pos, i) => {
                if (pos === nextPos) {
                    const hasShield = (state.activeShields || []).some(s => s.color === otherColor && s.tokenIdx === i);
                    if (!hasShield) captured.push({ capturedColor: otherColorTyped, capturedIdx: i });
                }
            });
        }
    }
    return captured;
}

export interface MoveResult {
    newState: EngineGameState;
    captured: boolean;
    finishedToken: boolean;
    bonusRoll: boolean;
    /** False when processMove refused (illegal / overshoot / no delta). */
    applied: boolean;
    /** True when the move landed on an enemy trap and sent the token to base. */
    trapped?: boolean;
}

/**
 * 4P Snakes & Ladders and 4P Quicky play out top-2 podium positions:
 * 1st finisher locks 1st place and leaves the turn cycle (may leave or watch),
 * while remaining players continue playing to decide 2nd place.
 */
export function isTop2PodiumMode(
    playerCount: string,
    gameMode?: EngineGameMode,
    boardVariant?: BoardVariant,
): boolean {
    return (
        playerCount === '4P' &&
        (gameMode === 'snakes' || boardVariant === 'snakes10' || gameMode === 'quicky')
    );
}

function resolveTop2PodiumOutcome(params: {
    prevWinners: string[];
    newlyFinished: PlayerColor[];
    playerCount: string;
    prevWinner: string | null;
    prevStatus: 'waiting' | 'playing' | 'finished';
}): {
    winners: string[];
    winner: string | null;
    status: 'waiting' | 'playing' | 'finished';
} {
    const winners = [...params.prevWinners];
    for (const c of params.newlyFinished) {
        if (!winners.includes(c)) winners.push(c);
    }
    const seats = seatedColorsFor(params.playerCount);
    const remaining = seats.filter((c) => !winners.includes(c));
    if (winners.length >= 2 || (winners.length >= 1 && remaining.length <= 1)) {
        if (winners.length < 2 && remaining.length === 1) {
            winners.push(remaining[0]);
        }
        return {
            winners,
            winner: winners[0] ?? params.prevWinner,
            status: 'finished',
        };
    }
    return {
        winners,
        winner: null,
        status: 'playing',
    };
}

/**
 * ENG-03: the single victory rule, extracted from `processMove`.
 * Quicky mode uses the 0/3 scoring target (home tokens + kicks >= 3 per seat,
 * or >= 6 combined team points in 2v2). Classic/Power require all tokens home.
 */
export function evaluateVictory(
    newPositions: Record<PlayerColor, number[]>,
    playerCount: string,
    prevWinner: string | null = null,
    prevStatus: 'waiting' | 'playing' | 'finished' = 'playing',
    variant?: BoardVariant,
    gameMode?: EngineGameMode,
    matchStats?: MatchCaptureStats,
): { winner: string | null; status: 'waiting' | 'playing' | 'finished' } {
    if (gameMode === 'snakes' || variant === 'snakes10') {
        for (const c of seatedColorsFor(playerCount)) {
            const arr = newPositions[c] || [];
            if (arr.length > 0 && arr[0] === SNAKES_FINISH_TILE) {
                return { winner: c, status: 'finished' };
            }
        }
        return { winner: prevWinner, status: prevStatus };
    }
    const { finishIndex } = getBoardProfile(variant);
    const allColors: PlayerColor[] = ['green', 'red', 'yellow', 'blue'];

    if (gameMode === 'quicky') {
        if (playerCount === '2v2') {
            if (computeQuickyTeamScore(newPositions, matchStats, 1, variant).total >= QUICKY_2V2_WIN_TARGET) {
                return { winner: 'Team 1', status: 'finished' };
            }
            if (computeQuickyTeamScore(newPositions, matchStats, 2, variant).total >= QUICKY_2V2_WIN_TARGET) {
                return { winner: 'Team 2', status: 'finished' };
            }
            return { winner: prevWinner, status: prevStatus };
        }
        for (const c of seatedColorsFor(playerCount)) {
            if (computeQuickyScore(newPositions, matchStats, c, variant).total >= QUICKY_WIN_TARGET) {
                return { winner: c, status: 'finished' };
            }
        }
        return { winner: prevWinner, status: prevStatus };
    }

    const allFinished = (c: PlayerColor) => {
        const arr = newPositions[c] || [];
        return arr.length > 0 && arr.every(p => p === finishIndex);
    };

    if (playerCount === '2v2') {
        const teamWon = (t: number) => {
            const members = allColors.filter(c => TEAM_ID[c] === t);
            return members.length > 0 && members.every(c => allFinished(c));
        };
        if (teamWon(1)) return { winner: 'Team 1', status: 'finished' };
        if (teamWon(2)) return { winner: 'Team 2', status: 'finished' };
        return { winner: prevWinner, status: prevStatus };
    }
    // Free-for-all: the first colour to get every token home wins.
    for (const c of allColors) {
        if (allFinished(c)) return { winner: c, status: 'finished' };
    }
    return { winner: prevWinner, status: prevStatus };
}

/** Every colour has all tokens home. */
export function isBoardCleared(
    positions: Record<PlayerColor, number[]>,
    variant?: BoardVariant,
): boolean {
    const { finishIndex } = getBoardProfile(variant);
    return (['green', 'red', 'yellow', 'blue'] as PlayerColor[]).every(c => {
        const arr = positions[c] || [];
        return arr.length > 0 && arr.every(p => p === finishIndex);
    });
}

/**
 * ENG-14: shared post-move epilogue for the trap branch.
 *
 * The trap early-return used to hand-roll its own state patch, skipping
 * shield cleanup (the trapped token kept a live shield entry from home) and
 * the dice reset. It now runs the same epilogue as the normal branch.
 * Boost consumption, the sixes counter and the win re-check intentionally
 * live outside `processMove`: boost/sixes are owned by `resolveNetworkedMove`
 * downstream (which runs for trap results too), and a trap sends a token to
 * BASE so it can never complete a win.
 */
/**
 * Clear active shields belonging to `nextPlayer` when turn control rotates from
 * another player into `nextPlayer`'s new turn. Shields stay up through the
 * caster's own move (including bonus rolls) and across all opponent turns.
 */
export function clearShieldsOnTurnChange(
    activeShields: { color: PlayerColor; tokenIdx: number }[] | undefined,
    prevPlayer: PlayerColor,
    nextPlayer: PlayerColor,
): { color: PlayerColor; tokenIdx: number }[] {
    const shields = activeShields || [];
    if (prevPlayer === nextPlayer) return shields;
    return shields.filter((s) => s.color !== nextPlayer);
}

/**
 * ENG-14: shared post-move epilogue for the trap branch so shield cleanup and
 * `diceValue` reset cannot diverge from the normal move branch.
 */
function finishTrappedMove(
    state: EngineGameState,
    newPositions: Record<PlayerColor, number[]>,
    newTraps: EngineGameState['activeTraps'],
    trappedColor: PlayerColor,
    trappedTokenIdx: number,
    actingColor: PlayerColor,
    playerCount: string,
    activeColors: PlayerColor[] | undefined,
    cc: ColorCorner,
    deferShieldClear: boolean = false,
): EngineGameState {
    const nextPlayer = getNextPlayer(actingColor, playerCount, activeColors, cc);
    const withoutTrapped = (state.activeShields || []).filter(
        (s) => !(s.color === trappedColor && s.tokenIdx === trappedTokenIdx),
    );
    return {
        ...state,
        positions: newPositions,
        activeTraps: newTraps,
        activeShields: deferShieldClear
            ? withoutTrapped
            : clearShieldsOnTurnChange(withoutTrapped, actingColor, nextPlayer),
        lastUpdate: Date.now(),
        currentPlayer: nextPlayer,
        gamePhase: 'rolling',
        diceValue: null,
    };
}

/**
 * Apply one authoritative move as an immutable state transition.
 * Invalid destinations are rejected; valid moves resolve traps, captures,
 * bonus turns, shield cleanup, and the appropriate individual/team victory.
 */
export function processMove(
    state: EngineGameState,
    tokenColor: PlayerColor,
    tokenIndex: number,
    steps: number,
    playerCount: string,
    cc: ColorCorner,
    actingPlayer?: PlayerColor,
    activeColors?: PlayerColor[],
    deferShieldClear: boolean = false,
): MoveResult {
    const actingColor = actingPlayer || tokenColor;
    if (state.winner) return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };
    const top2Podium = isTop2PodiumMode(playerCount, state.gameMode, state.boardVariant);
    if (top2Podium && (state.winners.includes(tokenColor) || state.winners.includes(actingColor))) {
        return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };
    }

    // ENG-13: `steps` is caller-supplied on the Edge path and must be a whole
    // number of cells. Note this is NOT isValidDice — a legitimate step count runs 1..6.
    if (!isValidStepCount(steps)) {
        return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };
    }

    if (state.gameMode === 'snakes' || state.boardVariant === 'snakes10') {
        if (tokenIndex !== 0) {
            return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };
        }
        const currentPos = state.positions[tokenColor]?.[0];
        if (currentPos === undefined) {
            return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };
        }
        const outcome = resolveSnakesMove(tokenColor, currentPos, steps);
        if (!outcome.legal) {
            return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };
        }
        const newPositions: Record<PlayerColor, number[]> = {
            ...state.positions,
            [tokenColor]: [outcome.finalTile],
        };
        const snakesCaptures: { capturedColor: PlayerColor; capturedIdx: number }[] = [];
        // Tile 1 (START) and Tile 100 (FINISH) are safe zones; kicks send victims back to Tile 1.
        if (outcome.finalTile > SNAKES_FIRST_TILE && outcome.finalTile < SNAKES_FINISH_TILE) {
            const actingTeam = getTeam(tokenColor, playerCount);
            for (const otherColor of seatedColorsFor(playerCount)) {
                if (getTeam(otherColor, playerCount) === actingTeam) continue;
                const otherTile = state.positions[otherColor]?.[0];
                if (otherTile === outcome.finalTile) {
                    newPositions[otherColor] = [SNAKES_FIRST_TILE];
                    snakesCaptures.push({ capturedColor: otherColor, capturedIdx: 0 });
                }
            }
        }
        const snakesCaptured = snakesCaptures.length > 0;
        const matchStats = snakesCaptured
            ? applyEngineCaptureEvents(state.matchStats, actingColor, snakesCaptures)
            : (state.matchStats ?? emptyEngineMatchStats());
        const newlyFinished = outcome.won && !state.winners.includes(tokenColor) ? [tokenColor] : [];
        const podium = top2Podium
            ? resolveTop2PodiumOutcome({
                  prevWinners: state.winners,
                  newlyFinished,
                  playerCount,
                  prevWinner: state.winner,
                  prevStatus: state.status,
              })
            : {
                  winners: newlyFinished.length ? [...state.winners, ...newlyFinished] : state.winners,
                  winner: outcome.won ? tokenColor : state.winner,
                  status: outcome.won ? ('finished' as const) : state.status,
              };
        const nextActiveColors = top2Podium
            ? activeColorsForTurns({
                  ...state,
                  positions: newPositions,
                  winners: podium.winners,
                  playerCount: playerCount as EngineGameState['playerCount'],
              })
            : activeColors;
        const effectiveBonusRoll = (outcome.bonusRoll || snakesCaptured) && !outcome.won;
        const nextPlayer = effectiveBonusRoll
            ? actingColor
            : getNextPlayer(actingColor, playerCount, nextActiveColors, cc);
        const kickedNames = snakesCaptures.map((c) => c.capturedColor.toUpperCase()).join(' & ');
        const captureMessage =
            outcome.won
                ? podium.status === 'finished'
                    ? `${podium.winners[0]?.toUpperCase() ?? tokenColor.toUpperCase()} 1st · ${tokenColor.toUpperCase()} 2nd!`
                    : `${tokenColor.toUpperCase()} took 1st place! Playing for 2nd...`
                : snakesCaptured
                    ? outcome.jump?.kind === 'ladder'
                        ? `Ladder! ${outcome.landedTile} → ${outcome.finalTile} · Kicked ${kickedNames}!`
                        : outcome.jump?.kind === 'snake'
                            ? `Snake bite! ${outcome.landedTile} → ${outcome.finalTile} · Kicked ${kickedNames}!`
                            : `${tokenColor.toUpperCase()} kicked ${kickedNames}!`
                    : outcome.jump?.kind === 'ladder'
                        ? `Ladder! ${outcome.landedTile} → ${outcome.finalTile}`
                        : outcome.jump?.kind === 'snake'
                            ? `Snake bite! ${outcome.landedTile} → ${outcome.finalTile}`
                            : null;
        return {
            newState: {
                ...state,
                positions: newPositions,
                currentPlayer: nextPlayer,
                diceValue: null,
                gamePhase: 'rolling',
                winner: podium.winner,
                status: podium.status,
                winners: podium.winners,
                lastSnakesJump: outcome.jump,
                matchStats,
                captureMessage,
                lastUpdate: Date.now(),
            },
            captured: snakesCaptured,
            finishedToken: outcome.won,
            bonusRoll: effectiveBonusRoll,
            applied: true,
        };
    }

    const profile = getBoardProfile(state.boardVariant);
    const initialPos = state.positions[tokenColor][tokenIndex];
    const homeGateLocked = isHomeGateLocked(state, tokenColor);
    const nextPos = calculateNextPosition(initialPos, steps, tokenColor, cc, profile.variant, homeGateLocked);

    if (steps < 1 || nextPos === initialPos) {
        return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };
    }

    const targetPoint = getBoardCoordinate(nextPos, tokenColor, cc, profile.variant);
    if (!targetPoint) return { newState: state, captured: false, finishedToken: false, bonusRoll: false, applied: false };

    if (state.gameMode === 'ctf') {
        const movedPositions: Record<PlayerColor, number[]> = {
            ...state.positions,
            [tokenColor]: [...state.positions[tokenColor]].map((p, i) => (i === tokenIndex ? nextPos : p)),
        };
        const validExistingCtf =
            state.ctfState && Number.isFinite(Number(state.ctfState.tileIndex))
                ? state.ctfState
                : null;
        const baseCtf = validExistingCtf ?? createInitialCtfState(cc, seatedColorsFor(playerCount), profile, state.powerTileSeed ?? 1);
        const ctfRes = resolveCtfStepOutcome({
            ctfState: baseCtf,
            tokenColor,
            fromPos: initialPos,
            nextPos,
            steps,
            positions: movedPositions,
            playerCount,
            cc,
            profile,
            getTeamFn: getTeam,
        });
        // Landing on enemy tokens kicks them to base — EXCEPT during a flag capture
        // (stealing from an enemy carrier or capturing the ground flag), which only
        // takes over the flag without kicking.
        const isFlagCapture = ctfRes.stoleFlag || ctfRes.pickedUpFlag;
        const ctfCaptures = !isFlagCapture && !ctfRes.extractedWin
            ? checkMultiCapture(tokenColor, nextPos, state, cc, playerCount)
            : [];
        const newPositions: Record<PlayerColor, number[]> = { ...movedPositions };
        ctfCaptures.forEach((c) => {
            newPositions[c.capturedColor] = [...newPositions[c.capturedColor]];
            newPositions[c.capturedColor][c.capturedIdx] = BASE_INDEX;
        });
        const kickedEnemy = ctfCaptures.length > 0;
        const matchStats = kickedEnemy
            ? applyEngineCaptureEvents(state.matchStats, actingColor, ctfCaptures)
            : (state.matchStats ?? emptyEngineMatchStats());
        const victory = ctfRes.extractedWin
            ? {
                  winner: playerCount === '2v2' ? `Team ${TEAM_ID[tokenColor]}` : tokenColor,
                  status: 'finished' as const,
              }
            : { winner: state.winner, status: state.status };
        const newlyFinished = ctfRes.extractedWin && !state.winners.includes(tokenColor) ? [tokenColor] : [];
        const captured = ctfRes.stoleFlag || kickedEnemy;
        const bonusRoll = captured || ctfRes.extractedWin || steps === DICE_ROLL_SIX;
        const nextPlayer = bonusRoll && victory.status !== 'finished'
            ? actingColor
            : getNextPlayer(actingColor, playerCount, activeColors, cc);
        const kickedNames = ctfCaptures.map((c) => c.capturedColor.toUpperCase()).join(' & ');
        const captureMessage =
            ctfRes.captureMessage ??
            (kickedEnemy ? `${tokenColor.toUpperCase()} KICKED ${kickedNames}!` : null);
        return {
            newState: {
                ...state,
                positions: newPositions,
                ctfState: ctfRes.nextCtfState,
                currentPlayer: nextPlayer,
                diceValue: null,
                gamePhase: 'rolling',
                winner: victory.winner,
                status: victory.status,
                winners: newlyFinished.length ? [...state.winners, ...newlyFinished] : state.winners,
                matchStats,
                captureMessage,
                lastUpdate: Date.now(),
            },
            captured,
            finishedToken: ctfRes.extractedWin,
            bonusRoll,
            applied: true,
        };
    }

    // ENG-12: 2v2 teammate truce — a teammate's trap never fires on you,
    // matching capture and nuke.
    const trapIdx = (state.activeTraps || []).findIndex(
        t => t.r === targetPoint.r && t.c === targetPoint.c && t.owner !== tokenColor && (playerCount !== '2v2' || getTeam(t.owner, playerCount) !== getTeam(tokenColor, playerCount))
    );
    if (trapIdx >= 0) {
        const newPositions = { ...state.positions };
        newPositions[tokenColor] = [...newPositions[tokenColor]];
        newPositions[tokenColor][tokenIndex] = BASE_INDEX;
        const newTraps = [...(state.activeTraps || [])];
        newTraps.splice(trapIdx, 1);
        return {
            newState: finishTrappedMove(state, newPositions, newTraps, tokenColor, tokenIndex, actingColor, playerCount, activeColors, cc, deferShieldClear),
            captured: false,
            finishedToken: false,
            bonusRoll: false,
            applied: true,
            trapped: true,
        };
    }

    const movedPositions = {
        ...state.positions,
        [tokenColor]: [...state.positions[tokenColor]].map((p, i) => (i === tokenIndex ? nextPos : p)),
    };
    const captures = checkMultiCapture(tokenColor, nextPos, state, cc, playerCount);
    const newPositions = { ...movedPositions };
    captures.forEach(c => {
        newPositions[c.capturedColor] = [...newPositions[c.capturedColor]];
        newPositions[c.capturedColor][c.capturedIdx] = BASE_INDEX;
    });
    const captured = captures.length > 0;
    const matchStats = captured
        ? applyEngineCaptureEvents(state.matchStats, actingColor, captures)
        : (state.matchStats ?? emptyEngineMatchStats());

    const hasCompletedSeat = (c: PlayerColor) =>
        state.gameMode === 'quicky'
            ? (playerCount === '2v2'
                ? computeQuickyTeamScore(newPositions, matchStats, TEAM_ID[c] as 1 | 2, profile.variant).total >= QUICKY_2V2_WIN_TARGET
                : computeQuickyScore(newPositions, matchStats, c, profile.variant).total >= QUICKY_WIN_TARGET)
            : (newPositions[c].length > 0 && newPositions[c].every(p => p === profile.finishIndex));
    const newlyFinished = (['green', 'red', 'yellow', 'blue'] as PlayerColor[])
        .filter(c => hasCompletedSeat(c) && !state.winners.includes(c));
    const podium = top2Podium
        ? resolveTop2PodiumOutcome({
              prevWinners: state.winners,
              newlyFinished,
              playerCount,
              prevWinner: state.winner,
              prevStatus: state.status,
          })
        : null;
    const victory = podium
        ? { winner: podium.winner, status: podium.status }
        : evaluateVictory(
              newPositions,
              playerCount,
              state.winner,
              state.status,
              profile.variant,
              state.gameMode,
              matchStats,
          );
    const nextWinners = podium
        ? podium.winners
        : (newlyFinished.length ? [...state.winners, ...newlyFinished] : state.winners);

    const finishedToken = nextPos === profile.finishIndex;
    const actingClinchedTop2 = Boolean(top2Podium && newlyFinished.includes(actingColor));
    const bonusRoll = actingClinchedTop2 ? false : (captured || finishedToken || steps === DICE_ROLL_SIX);
    const nextActiveColors = top2Podium
        ? activeColorsForTurns({
              ...state,
              positions: newPositions,
              winners: nextWinners,
              playerCount: playerCount as EngineGameState['playerCount'],
          })
        : activeColors;
    const nextPlayer = bonusRoll && victory.status !== 'finished'
        ? actingColor
        : getNextPlayer(actingColor, playerCount, nextActiveColors, cc);

    const shieldsAfterMove =
        nextPos >= profile.homeLaneStart
            ? (state.activeShields || []).filter((s) => !(s.color === tokenColor && s.tokenIdx === tokenIndex))
            : (state.activeShields || []);

    return {
        newState: {
            ...state,
            positions: newPositions,
            currentPlayer: nextPlayer,
            diceValue: null,
            gamePhase: 'rolling',
            winner: victory.winner,
            status: victory.status,
            winners: nextWinners,
            ...(actingClinchedTop2 && victory.status !== 'finished'
                ? { captureMessage: `${actingColor.toUpperCase()} took 1st place! Playing for 2nd...` }
                : {}),
            activeShields: deferShieldClear
                ? shieldsAfterMove
                : clearShieldsOnTurnChange(shieldsAfterMove, actingColor, nextPlayer),
            matchStats,
            lastUpdate: Date.now(),
        },
        captured,
        finishedToken,
        bonusRoll,
        applied: true,
    };
}

/** Track consecutive sixes and flag the third six, which forfeits the turn. */
export function handleThreeSixes(
    currentSixes: number,
    roll: number
): { isThreeSixes: boolean; nextSixes: number } {
    if (!isValidDice(roll) || roll !== DICE_ROLL_SIX) return { isThreeSixes: false, nextSixes: 0 };
    const base = Number.isFinite(currentSixes) ? Math.max(0, Math.trunc(currentSixes)) : 0;
    const nextSixes = base + 1;
    if (nextSixes >= MAX_CONSECUTIVE_SIXES) return { isThreeSixes: true, nextSixes: 0 };
    return { isThreeSixes: false, nextSixes };
}

/**
 * ENG-05: the authoritative three-sixes gate for a move.
 *
 * The counter used to live in hook-level copies, so a client could keep rolling
 * sixes past the third and the authority had no way to refuse. This is the one
 * place that decides, and `resolveNetworkedMove` consults it before anything
 * else. A third six is a forfeited turn, not a move: `submit-move` on it is
 * rejected, and the `pass` action is how the turn actually ends.
 */
export function checkThreeSixesForMove(
    state: EngineGameState,
    dice: number
): { forbidden: boolean; reason?: string; nextSixes: number } {
    const { isThreeSixes, nextSixes } = handleThreeSixes(state.consecutiveSixes || 0, dice);
    if (isThreeSixes) {
        return { forbidden: true, reason: 'Third consecutive six forfeits the turn', nextSixes: 0 };
    }
    return { forbidden: false, nextSixes };
}

/**
 * Return colors that still take part in the turn cycle.
 *
 * ENG-04: in 2v2 a colour stays active while its TEAMMATE still has tokens.
 * Without this, finishing green dropped green out of the cycle even though blue
 * was still playing, and `getNextPlayer` then handed the turn to a colour whose
 * tokens were all home — a colour that can only pass, forever.
 *
 * TU-6: an UNSEATED colour never takes part. `assignCornersFFA('1v1')` gives
 * red and blue real corners so coordinate lookups stay total, and both start
 * with four tokens in the yard, so a token-only rule marks them active and the
 * turn walks to them — a seat nobody occupies, a turn nobody can roll, a stalled
 * match. Seating is the first filter here, not a patch in `getNextPlayer`.
 */
export function activeColorsForTurns(state: EngineGameState): PlayerColor[] {
    const finishIndex = state.gameMode === 'snakes' || state.boardVariant === 'snakes10'
        ? SNAKES_FINISH_TILE
        : getBoardProfile(state.boardVariant).finishIndex;
    const all: PlayerColor[] = [...ALL_COLORS];
    const hasTokens = (c: PlayerColor) =>
        (state.positions[c] || []).some(p => p !== finishIndex);
    const mode = state.playerCount || '4P';
    const seats = seatedColorsFor(mode);
    const top2Podium = isTop2PodiumMode(mode, state.gameMode, state.boardVariant);
    const placedWinners = Array.isArray(state.winners) ? state.winners : [];
    const colors = all.filter(c => {
        if (!seats.includes(c)) return false;
        if (top2Podium && placedWinners.includes(c)) return false;
        if (hasTokens(c)) return true;
        if (mode !== '2v2') return false;
        const mate = getTeammateColor(c, mode);
        return mate ? hasTokens(mate) : false;
    });
    if (colors.length === 0) return [...seats];
    return colors;
}

/**
 * SEC-32: the fields allowed to be persisted into `match_states.state`.
 */
export const PERSISTED_STATE_FIELDS = [
    'positions', 'currentPlayer', 'diceValue', 'isRolling', 'gamePhase', 'status',
    'winner', 'winners', 'consecutiveSixes', 'playerCount', 'gameMode', 'boardVariant', 'isStarted',
    'lastUpdate', 'timeLeft', 'strikes', 'afkStats', 'matchStats', 'lastSnakesJump', 'ctfState',
    'activeShields', 'activeTraps', 'activeBoost', 'boostPendingDice',
    'boostSubMoveBonus', 'powerSpentThisTurn',
    'boostTrail', 'nukeFlash', 'captureMessage', 'playerPowers',
    'botDifficulty', 'matchId', 'powerSpentTurn', 'turnStartedAt',
    'matchStartedAt', 'forfeitedWallets', 'kickedSeats',
    'powerTileSeed',
] as const;

/** Only these members of a power tile may be persisted. `type` is NOT one. */
const PERSISTED_TILE_FIELDS = ['r', 'c'] as const;

export function pickPersistedState(state: unknown): Record<string, unknown> {
    if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
    const src = state as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const field of PERSISTED_STATE_FIELDS) {
        if (src[field] !== undefined) out[field] = src[field];
    }
    const tiles = Array.isArray(src.powerTiles) ? src.powerTiles : null;
    if (tiles) {
        out.powerTiles = tiles.map((t: unknown) => {
            const tile = (t || {}) as Record<string, unknown>;
            const kept: Record<string, unknown> = {};
            for (const f of PERSISTED_TILE_FIELDS) if (tile[f] !== undefined) kept[f] = tile[f];
            return kept;
        });
    }
    return out;
}

const NEUTRAL_WIRE_AFK_MASK = {
    mode: 'human',
    isAutoPlaying: false,
    consecutiveTurns: 0,
    totalTriggers: 0,
    afkTriggers: 0,
    isKicked: false,
    afkSinceAt: null,
    afkDeadlineAt: null,
    afkWindowMs: null,
    presence: 'active',
    presenceUpdatedAt: null,
    kickReason: null,
    kickedAt: null,
    warnedLastTurn: false,
    cleanTurnsSinceLastAfk: 0,
    forgivenStrikes: 0,
    lifetimeAfkEvents: 0,
    disconnectGraceCount: 0,
} as const;

/**
 * Sanitize state before putting it on the wire / into match_states for guests.
 * Also applies stealth AFK masking so opponents and spectators never see
 * opponent AFK/kick status, bot phase markers, forfeited wallets, or kickedSeats.
 */
export function stripPowerTypesForWire<T extends {
    powerTiles?: { r: number; c: number; type?: unknown }[];
    playerPowers?: Partial<Record<string, { type?: unknown; expiresAt?: number }[]>>;
    powerTileSeed?: unknown;
    afkStats?: Partial<Record<string, object | null | undefined>>;
    forfeitedWallets?: unknown;
    kickedSeats?: unknown;
    turnPhaseKind?: string | null;
    currentPlayer?: string;
    captureMessage?: string | null;
}>(state: T, viewerColor?: string, actingColorHint?: string): T {
    if (!state) return state;
    let res = state;
    if (
        ('powerTileSeed' in res && res.powerTileSeed !== undefined) ||
        ('forfeitedWallets' in res && res.forfeitedWallets !== undefined) ||
        ('kickedSeats' in res && res.kickedSeats !== undefined)
    ) {
        const stripped = { ...(res as Record<string, unknown>) };
        delete stripped.powerTileSeed;
        delete stripped.forfeitedWallets;
        delete stripped.kickedSeats;
        res = stripped as T;
    }
    if (state.powerTiles?.length) {
        res = { ...res, powerTiles: state.powerTiles.map(t => ({ r: t.r, c: t.c })) };
    }
    if (state.playerPowers) {
        const maskedPowers: Record<string, { type?: unknown; expiresAt?: number }[]> = {};
        for (const [color, items] of Object.entries(state.playerPowers)) {
            if (viewerColor && color === viewerColor) {
                maskedPowers[color] = items || [];
            } else {
                // Strip both type and expiresAt on non-viewer hands to prevent TTL fingerprinting.
                maskedPowers[color] = (items || []).map(() => ({ type: undefined }));
            }
        }
        res = { ...res, playerPowers: maskedPowers };
    }
    if (state.afkStats) {
        const maskedAfk: Record<string, Record<string, unknown>> = {};
        for (const [color, entry] of Object.entries(state.afkStats)) {
            if (viewerColor && color === viewerColor) {
                maskedAfk[color] = {
                    ...NEUTRAL_WIRE_AFK_MASK,
                    ...((entry as Record<string, unknown> | null | undefined) || {}),
                };
            } else {
                maskedAfk[color] = { ...NEUTRAL_WIRE_AFK_MASK };
            }
        }
        res = { ...res, afkStats: maskedAfk };
    }
    const acting = actingColorHint ?? res.currentPlayer;
    if (typeof res.captureMessage === 'string' && (!viewerColor || !acting || acting !== viewerColor)) {
        if (/^(NUKE|SHIELD|BOOST|TELEPORT) discovered!$/i.test(res.captureMessage)) {
            res = { ...res, captureMessage: 'Power discovered!' };
        } else if (res.captureMessage.startsWith('Turn auto-played')) {
            res = { ...res, captureMessage: null };
        }
    }
    if (
        res.turnPhaseKind === 'ai_roll' ||
        res.turnPhaseKind === 'ai_move' ||
        res.turnPhaseKind === 'ai_turn'
    ) {
        if (!viewerColor || !acting || acting !== viewerColor) {
            res = {
                ...res,
                turnPhaseKind: res.turnPhaseKind === 'ai_move' ? 'move' : 'cast',
            };
        }
    }
    return res;
}

// ─── Powers (P3) ────────────────────────────────────────────────────────────

/** ENG-13: the only face values the engine will accept. */
export function isValidDice(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
}

/**
 * Unbiased uniform 1..6 die draw using CSPRNG rejection sampling (252 = 42 * 6).
 * Avoids the 2.38% modulo bias of `Uint8Array(1)[0] % 6` on 256 values.
 */
export function rollUnbiasedDie(
    getRandomValues: (arr: Uint8Array) => Uint8Array = (arr) => crypto.getRandomValues(arr),
): number {
    const buf = new Uint8Array(1);
    let b = 252;
    do {
        getRandomValues(buf);
        b = buf[0];
    } while (b >= 252);
    return (b % 6) + 1;
}

/**
 * ENG-13: a step count must be a whole number of cells within a single
 * legal move (`1..DICE_MAX`, since Boost splits into a bonus 6 then die roll).
 */
export function isValidStepCount(steps: unknown): steps is number {
    return (
        typeof steps === 'number'
        && Number.isInteger(steps)
        && steps >= 1
        && steps <= DICE_MAX
    );
}

/**
 * ENG-13: coerce anything into a legal single-step move ceiling (`0..DICE_MAX`).
 */
export function clampSteps(steps: unknown): number {
    if (typeof steps !== 'number' || !Number.isFinite(steps)) return 0;
    const rounded = Math.trunc(steps);
    return Math.max(0, Math.min(rounded, DICE_MAX));
}

export const DICE_MAX = 6;
export const NUKE_RADIUS = 3;
export const POWER_EXPIRY_MS: Record<PowerType, number> = {
    nuke: 3 * 60 * 1000,
    shield: 4 * 60 * 1000,
    boost: 5 * 60 * 1000,
    teleport: 5 * 60 * 1000,
};

/** Return shared-track indices that render as safe stars for a color. */
export function getStarIndices(color: PlayerColor, cc: ColorCorner, variant?: BoardVariant): number[] {
    const profile = getBoardProfile(variant);
    const out: number[] = [];
    for (let pos = 0; pos < profile.pathLen; pos++) {
        const pt = getBoardCoordinate(pos, color, cc, profile.variant);
        if (pt && profile.safePositions.some(s => s.r === pt.r && s.c === pt.c)) out.push(pos);
    }
    return out;
}

/** Find the next safe star clockwise from `pos`, or `-1` if none exists. */
export function nearestStarAhead(pos: number, color: PlayerColor, cc: ColorCorner, variant?: BoardVariant): number {
    const profile = getBoardProfile(variant);
    const stars = getStarIndices(color, cc, profile.variant);
    if (stars.length === 0) return -1;
    let best = -1;
    let bestDist = Infinity;
    for (const s of stars) {
        const dist = (s - pos + profile.pathLen) % profile.pathLen;
        if (dist > 0 && dist < bestDist) {
            bestDist = dist;
            best = s;
        }
    }
    return best;
}

export function countNukeVictims(
    state: EngineGameState,
    color: PlayerColor,
    tokenIdx: number,
    cc: ColorCorner,
    playerCount: string
): { victims: { color: PlayerColor; idx: number }[]; cells: Point[] } {
    const profile = getBoardProfile(state.boardVariant);
    const victims: { color: PlayerColor; idx: number }[] = [];
    const cellKeys = new Set<string>();
    const cells: Point[] = [];
    if (!Number.isInteger(tokenIdx) || tokenIdx < 0 || tokenIdx >= (state.positions[color]?.length ?? 0)) {
        return { victims, cells };
    }
    const myPos = state.positions[color][tokenIdx];
    if (typeof myPos !== 'number' || !Number.isInteger(myPos) || myPos < 0 || myPos >= profile.homeLaneStart) {
        return { victims, cells };
    }
    const pushCell = (r: number, c: number) => {
        const k = `${r},${c}`;
        if (!cellKeys.has(k)) {
            cellKeys.add(k);
            cells.push({ r, c });
        }
    };
    const myPt = getBoardCoordinate(myPos, color, cc, profile.variant);
    if (myPt) pushCell(myPt.r, myPt.c);
    (['green', 'red', 'blue', 'yellow'] as PlayerColor[]).forEach(oppColor => {
        if (oppColor === color) return;
        const oppTeam = getTeam(oppColor, playerCount);
        if (playerCount === '2v2' && oppColor === getTeammateColor(color, playerCount)) return;
        state.positions[oppColor].forEach((oppPos, oppIdx) => {
            if (oppPos < 0 || oppPos >= profile.homeLaneStart) return;
            const rawDiff = Math.abs(oppPos - myPos);
            const circularDist = Math.min(rawDiff, profile.pathLen - rawDiff);
            if (circularDist > NUKE_RADIUS) return;
            const oppPt = getBoardCoordinate(oppPos, oppColor, cc, profile.variant);
            if (!oppPt) return;
            if ((state.activeShields || []).some(s => s.color === oppColor && s.tokenIdx === oppIdx)) return;
            if (profile.safePositions.some(p => p.r === oppPt.r && p.c === oppPt.c)) return;
            if (getTeamForceAtPoint(oppTeam, oppPos, state, playerCount) >= 2) return;
            victims.push({ color: oppColor, idx: oppIdx });
            pushCell(oppPt.r, oppPt.c);
        });
    });
    return { victims, cells };
}

/** Valid step count for the current move (Boost grants a split 6 + roll, not 6 + dice). */
export function effectiveMoveSteps(_state: EngineGameState, _color: PlayerColor, dice: number): number {
    if (!isValidDice(dice)) return 0;
    return dice;
}

/** Sweep expired powers and return live inventory for a color. */
export function liveInventory(state: EngineGameState, color: PlayerColor, now: number): PowerItem[] {
    return (state.playerPowers?.[color] || []).filter(p => p.expiresAt > now);
}

/**
 * PW-5: drop expired powers for every seat in one place.
 *
 * Expiry used to be decided independently on each client (`liveInventory(..., Date.now())`),
 * so a guest whose clock ran slow kept a power the authority had already retired —
 * two boards, two hands. The authority now sweeps once per turn transition and
 * persists the result, so every client renders the same inventory and no client
 * decides whether a power is still alive.
 */
export function sweepExpiredPowers(state: EngineGameState, now: number = Date.now()): EngineGameState {
    if (!state.playerPowers) return state;
    let changed = false;
    const next: Partial<Record<PlayerColor, PowerItem[]>> = {};
    for (const [color, items] of Object.entries(state.playerPowers) as [PlayerColor, PowerItem[]][]) {
        const live = (items || []).filter(p => p.expiresAt > now);
        if (live.length !== (items || []).length) changed = true;
        next[color] = live;
    }
    return changed ? { ...state, playerPowers: next } : state;
}

function consumeOne(inv: PowerItem[], t: PowerType): PowerItem[] {
    const i = inv.findIndex(p => p.type === t);
    if (i < 0) return inv;
    const next = [...inv];
    next.splice(i, 1);
    return next;
}

export type PowerApplyResult =
    | { ok: true; state: EngineGameState; message: string; nukeFlash?: Point[]; boosted?: boolean }
    | { ok: false; error: string; armed?: 'nuke' | 'teleport'; kept?: boolean };

/**
 * Apply a held power (shield/boost/nuke/teleport) for `color`.
 * Must be called on the authority while gamePhase is 'rolling' and powerSpentThisTurn is false.
 * Nuke/teleport without tokenIdx → armed targeting (no state mutation).
 */
/**
 * Spend one authority-held power during the rolling phase.
 * Targeted powers return an `armed` error without consuming inventory until a
 * valid token target is supplied; no-target failures keep the item.
 */
export function applyPower(
    state: EngineGameState,
    color: PlayerColor,
    type: PowerType,
    tokenIdx: number | undefined,
    cc: ColorCorner,
    playerCount: string,
    now: number = Date.now()
): PowerApplyResult {
    if (state.winner) return { ok: false, error: 'Match finished' };
    if (state.currentPlayer !== color) return { ok: false, error: 'Not your turn' };
    if (state.gamePhase !== 'rolling') return { ok: false, error: 'Wrong phase' };
    if (state.powerSpentThisTurn) return { ok: false, error: 'Power already spent this turn' };

    const profile = getBoardProfile(state.boardVariant);
    const live = liveInventory(state, color, now);
    if (!live.some(p => p.type === type)) return { ok: false, error: 'Power not held' };

    const inv = [...live];
    const next: EngineGameState = { ...state, playerPowers: { ...state.playerPowers } };
    let message = '';

    if (type === 'shield') {
        const tokensOnBoard = state.positions[color]
            .map((pos, idx) => (pos >= 0 && pos < profile.homeLaneStart ? idx : -1))
            .filter(idx => idx !== -1);
        if (tokensOnBoard.length === 0) {
            return { ok: false, error: 'No tokens on track to shield — shield kept.', kept: true };
        }
        const newShields = [...(state.activeShields || [])];
        tokensOnBoard.forEach(idx => {
            if (!newShields.some(s => s.color === color && s.tokenIdx === idx)) {
                newShields.push({ color, tokenIdx: idx });
            }
        });
        next.activeShields = newShields;
        message = 'Shield up! Protected until your next turn.';
        next.playerPowers = { ...next.playerPowers, [color]: consumeOne(inv, 'shield') };
        next.powerSpentThisTurn = true;
        next.lastUpdate = now;
        return { ok: true, state: next, message };
    }

    if (type === 'boost') {
        next.activeBoost = color;
        message = 'BOOST! Next roll grants an extra 6 first, then your rolled die.';
        next.playerPowers = { ...next.playerPowers, [color]: consumeOne(inv, 'boost') };
        next.powerSpentThisTurn = true;
        next.lastUpdate = now;
        return { ok: true, state: next, message, boosted: true };
    }

    if (type === 'nuke') {
        const idx = tokenIdx;
        if (idx === undefined) {
            return { ok: false, error: 'Nuke needs a target token', armed: 'nuke' };
        }
        if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= state.positions[color].length) {
            return { ok: false, error: 'Bad token index' };
        }
        const { victims, cells } = countNukeVictims(state, color, idx, cc, playerCount);
        if (victims.length === 0) {
            return { ok: false, error: 'No targets in blast range — nuke kept.', kept: true };
        }
        const newPositions = { ...state.positions };
        victims.forEach(v => {
            newPositions[v.color] = [...newPositions[v.color]];
            newPositions[v.color][v.idx] = BASE_INDEX;
        });
        next.positions = newPositions;
        (next as { nukeFlash?: Point[] }).nukeFlash = cells;
        message = `NUKE! ${victims.length} token${victims.length === 1 ? '' : 's'} vaporized!`;
        next.playerPowers = { ...next.playerPowers, [color]: consumeOne(inv, 'nuke') };
        next.powerSpentThisTurn = true;
        next.lastUpdate = now;
        return { ok: true, state: next, message, nukeFlash: cells };
    }

    // teleport
    const idx = tokenIdx;
    if (idx === undefined) {
        return { ok: false, error: 'Teleport needs a target token', armed: 'teleport' };
    }
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= state.positions[color].length) {
        return { ok: false, error: 'Bad token index' };
    }
    const from = state.positions[color][idx];
    let dest = -1;
    if (from >= profile.homeLaneStart && from < profile.finishIndex) {
        dest = profile.finishIndex;
    } else if (from >= 0 && from < profile.homeLaneStart) {
        const corner = cc[color];
        const startIdx = corner ? profile.cornerSlots[corner].startIdx : 0;
        const dist = (from - startIdx + profile.pathLen) % profile.pathLen;
        const stars = getStarIndices(color, cc, profile.variant);
        const hasStarBeforeGate = stars.some(s => {
            const starDist = (s - startIdx + profile.pathLen) % profile.pathLen;
            return starDist > dist && starDist <= profile.turnInDist;
        });
        dest = hasStarBeforeGate ? nearestStarAhead(from, color, cc, profile.variant) : profile.finishIndex;
    }
    if (dest < 0) return { ok: false, error: 'Nowhere to blink — teleport kept.', kept: true };

    const newPos = { ...state.positions };
    newPos[color] = [...newPos[color]];
    newPos[color][idx] = dest;
    next.positions = newPos;
    if (dest >= profile.homeLaneStart && next.activeShields?.length) {
        next.activeShields = next.activeShields.filter(
            s => !(s.color === color && s.tokenIdx === idx)
        );
    }
    message = dest === profile.finishIndex ? 'TELEPORT! Straight home!' : 'TELEPORT! Blinked to safety.';
    next.playerPowers = { ...next.playerPowers, [color]: consumeOne(inv, 'teleport') };
    next.powerSpentThisTurn = true;
    next.lastUpdate = now;
    const victory = evaluateVictory(
        newPos,
        playerCount,
        state.winner,
        state.status,
        profile.variant,
        state.gameMode,
        state.matchStats,
    );
    if (victory.status === 'finished') {
        next.winner = victory.winner;
        next.status = 'finished';
        const wonColors = (['green', 'red', 'yellow', 'blue'] as PlayerColor[])
            .filter(c => (
                state.gameMode === 'quicky'
                    ? computeQuickyScore(newPos, state.matchStats, c, profile.variant).total >= QUICKY_WIN_TARGET
                    : (newPos[c].length > 0 && newPos[c].every(p => p === profile.finishIndex))
            ) && !state.winners.includes(c));
        next.winners = [...state.winners, ...wonColors];
    }
    return { ok: true, state: next, message };
}

export function lcg32(seed: number): () => number {
    let s = (seed >>> 0) || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 0x100000000;
    };
}

const POWER_RARITY: { type: PowerType; w: number }[] = [
    { type: 'boost', w: 0.4 },
    { type: 'shield', w: 0.25 },
    { type: 'teleport', w: 0.2 },
    { type: 'nuke', w: 0.15 },
];

/** Roll a rarity from an independent draw of the LCG stream. */
export function rollPowerTypeLcg(rand: () => number): PowerType {
    let acc = 0;
    const roll = rand();
    for (const p of POWER_RARITY) {
        acc += p.w;
        if (roll < acc) return p.type;
    }
    return 'boost';
}

export function spawnReplacementTile(
    taken: Set<string>,
    rand: () => number,
    cc: ColorCorner,
    variant?: BoardVariant,
): { r: number; c: number; type: PowerType } | null {
    const profile = getBoardProfile(variant);
    for (let tries = 0; tries < 32; tries++) {
        const rp = Math.floor(rand() * profile.pathLen);
        const pt = getBoardCoordinate(rp, 'green', cc, profile.variant);
        if (pt && !taken.has(`${pt.r},${pt.c}`)) {
            return { r: pt.r, c: pt.c, type: rollPowerTypeLcg(rand) };
        }
    }
    return null;
}
/**
 * Grant a power for an exact landing, refresh duplicate expiry, and respawn
 * one typed tile at a non-colliding shared-path coordinate.
 */
export function applyPowerPickup(
    state: EngineGameState,
    color: PlayerColor,
    landedPos: number,
    cc: ColorCorner,
    now: number = Date.now()
): EngineGameState {
    const profile = getBoardProfile(state.boardVariant);
    if (landedPos < 0 || landedPos >= profile.homeLaneStart) return state;
    const tiles = state.powerTiles || [];
    if (!tiles.length) return state;
    const landPt = getBoardCoordinate(landedPos, color, cc, profile.variant);
    if (!landPt) return state;
    const tileIdx = tiles.findIndex(t => t.r === landPt.r && t.c === landPt.c);
    if (tileIdx < 0) return state;
    const tile = tiles[tileIdx];
    if (!tile.type) return state;

    const live = liveInventory(state, color, now);
    const full = POWER_EXPIRY_MS[tile.type] ?? POWER_EXPIRY_MS.boost;
    const granted: PowerItem[] = live.map(p =>
        p.type === tile.type ? { ...p, expiresAt: now + full } : p
    );
    granted.push({ type: tile.type, expiresAt: now + full });

    const taken = new Set(tiles.map(t => `${t.r},${t.c}`));
    taken.delete(`${tile.r},${tile.c}`);
    const remaining = tiles.filter((_, i) => i !== tileIdx);
    const rand = lcg32(
        ((state.powerTileSeed ?? 0) >>> 0) + tile.r * 31 + tile.c * 17 + remaining.length * 101,
    );
    const spawned = spawnReplacementTile(taken, rand, cc, profile.variant);
    if (spawned) remaining.push(spawned);

    return {
        ...state,
        playerPowers: { ...state.playerPowers, [color]: granted },
        powerTiles: remaining,
        captureMessage: `${String(tile.type).toUpperCase()} discovered!`,
    };
}

/** Wire a full move including boost consumption + pickup (Edge path). */
/**
 * Resolve a rolled die face with optional armed Boost split:
 * - Rolled 3rd consecutive six forfeits the turn (Boost's bonus 6 never counts toward consecutiveSixes).
 * - When Boost is armed and at least one token can legally move `6`, enters Step 1 (`diceValue = 6`, `boostPendingDice = rollValue`).
 * - If `6` has no legal move while Boosted, falls through directly to `rollValue`.
 */
export function resolveRollWithBoost(params: {
    state: EngineGameState;
    color: PlayerColor;
    rollValue: number;
    cc: ColorCorner;
    playerCount: string;
    activeColors?: PlayerColor[];
    now?: number;
}): {
    outcome: 'forfeit_three_sixes' | 'no_moves' | 'moving';
    state: EngineGameState;
    legalMoves: number[];
    targetColor: PlayerColor;
    activeDice: number | null;
    boostSplitActive: boolean;
} {
    const { state, color, rollValue, cc, playerCount, activeColors, now = Date.now() } = params;
    const sixes = checkThreeSixesForMove(state, rollValue);
    if (sixes.forbidden) {
        const nextPlayer = getNextPlayer(color, playerCount, activeColors, cc);
        return {
            outcome: 'forfeit_three_sixes',
            targetColor: color,
            activeDice: null,
            boostSplitActive: false,
            legalMoves: [],
            state: {
                ...state,
                diceValue: null,
                currentPlayer: nextPlayer,
                activeShields: clearShieldsOnTurnChange(state.activeShields, color, nextPlayer),
                isRolling: false,
                gamePhase: 'rolling',
                consecutiveSixes: 0,
                activeBoost: null,
                boostPendingDice: null,
                boostSubMoveBonus: false,
                boostTrail: null,
                powerSpentThisTurn: false,
                captureMessage: 'Three 6s! Turn forfeited.',
                lastUpdate: now,
            },
        };
    }

    const isSnakes = state.gameMode === 'snakes' || state.boardVariant === 'snakes10';
    const variant = isSnakes ? 'snakes10' : state.boardVariant;
    const targetColor = isSnakes ? color : resolveControllableColor(state.positions, color, playerCount, variant);
    const gateLocked = isSnakes ? false : isHomeGateLocked(state, targetColor);
    const boosted = !isSnakes && (state.activeBoost === color || state.activeBoost === targetColor);
    const legalForSix = boosted ? getLegalTokenIndices(state.positions, targetColor, DICE_ROLL_SIX, cc, variant, gateLocked) : [];

    if (boosted && legalForSix.length > 0) {
        return {
            outcome: 'moving',
            targetColor,
            activeDice: DICE_ROLL_SIX,
            boostSplitActive: true,
            legalMoves: legalForSix,
            state: {
                ...state,
                diceValue: DICE_ROLL_SIX,
                boostPendingDice: rollValue,
                boostSubMoveBonus: false,
                activeBoost: null,
                boostTrail: null,
                consecutiveSixes: rollValue === DICE_ROLL_SIX ? (state.consecutiveSixes || 0) : 0,
                isRolling: false,
                gamePhase: 'moving',
                lastUpdate: now,
            },
        };
    }

    const legalMoves = getLegalTokenIndices(state.positions, targetColor, rollValue, cc, variant, gateLocked);
    if (legalMoves.length === 0) {
        const nextPlayer = getNextPlayer(color, playerCount, activeColors, cc);
        return {
            outcome: 'no_moves',
            targetColor,
            activeDice: null,
            boostSplitActive: false,
            legalMoves: [],
            state: {
                ...state,
                diceValue: null,
                currentPlayer: nextPlayer,
                activeShields: clearShieldsOnTurnChange(state.activeShields, color, nextPlayer),
                isRolling: false,
                gamePhase: 'rolling',
                consecutiveSixes: 0,
                activeBoost: null,
                boostPendingDice: null,
                boostSubMoveBonus: false,
                boostTrail: null,
                powerSpentThisTurn: false,
                lastUpdate: now,
            },
        };
    }

    return {
        outcome: 'moving',
        targetColor,
        activeDice: rollValue,
        boostSplitActive: false,
        legalMoves,
        state: {
            ...state,
            diceValue: rollValue,
            boostPendingDice: null,
            boostSubMoveBonus: false,
            activeBoost: null,
            boostTrail: null,
            isRolling: false,
            gamePhase: 'moving',
            lastUpdate: now,
        },
    };
}

/**
 * Validate and resolve a server-authorized move, including split Boost two-step
 * execution, capture/finish streak reset, pickup handling, and turn-power reset.
 */
export function resolveNetworkedMove(params: {
    state: EngineGameState;
    color: PlayerColor;
    tokenIndex: number;
    dice: number;
    cc: ColorCorner;
    playerCount: string;
    activeColors?: PlayerColor[];
    now?: number;
}): {
    ok: boolean;
    state?: EngineGameState;
    captured?: boolean;
    finishedToken?: boolean;
    bonusRoll?: boolean;
    splitStepRemaining?: number | null;
    error?: string;
    code?: string;
    fromPos?: number;
    toPos?: number;
} {
    const { state, color, tokenIndex, dice, cc, playerCount, activeColors, now = Date.now() } = params;
    const profile = getBoardProfile(state.boardVariant);
    const pendingDice = state.boostPendingDice ?? null;

    // ── Branch A: Boost Step 1 (`6` from Boost while `boostPendingDice` holds the rolled die) ─
    if (pendingDice !== null && pendingDice !== undefined) {
        if (!isValidDice(pendingDice)) return { ok: false, error: 'Invalid pending dice face' };
        if (dice !== DICE_ROLL_SIX) return { ok: false, error: 'Boost Step 1 must use bonus 6' };

        const targetColor = resolveControllableColor(state.positions, color, playerCount, profile.variant);
        const step1GateLocked = isHomeGateLocked(state, targetColor);
        const legal = getLegalTokenIndices(state.positions, targetColor, DICE_ROLL_SIX, cc, profile.variant, step1GateLocked);
        if (!legal.includes(tokenIndex)) {
            return { ok: false, error: 'Illegal token for Boost 6' };
        }
        const fromPos = state.positions[targetColor][tokenIndex];
        // Defer shield clearing until the final post-Boost turn owner is known.
        const result = processMove(state, targetColor, tokenIndex, DICE_ROLL_SIX, playerCount, cc, color, activeColors, true);
        if (!result.applied) return { ok: false, error: 'Move rejected by engine' };

        const toPos = result.newState.positions[targetColor][tokenIndex];
        const step1Finished = toPos === profile.finishIndex;
        const step1StreakBreak = !result.trapped && (result.captured || step1Finished);

        let next: EngineGameState = {
            ...result.newState,
            activeBoost: null,
            boostTrail: targetColor,
        };
        next = applyPowerPickup(next, targetColor, toPos, cc, now);
        next = sweepExpiredPowers(next, now);

        if (next.winner) {
            next = {
                ...next,
                boostPendingDice: null,
                boostSubMoveBonus: false,
                consecutiveSixes: 0,
                powerSpentThisTurn: false,
                diceValue: null,
                isRolling: false,
                gamePhase: 'rolling',
                lastUpdate: now,
            };
            return {
                ok: true,
                state: next,
                captured: result.captured,
                finishedToken: step1Finished,
                bonusRoll: true,
                splitStepRemaining: null,
                fromPos,
                toPos,
            };
        }

        const step2Target = resolveControllableColor(next.positions, color, playerCount, profile.variant);
        const step2GateLocked = isHomeGateLocked(next, step2Target);
        const step2Legal = getLegalTokenIndices(next.positions, step2Target, pendingDice, cc, profile.variant, step2GateLocked);
        const preservedSixes = step1StreakBreak ? 0 : (state.consecutiveSixes || 0);

        if (step2Legal.length > 0) {
            next = {
                ...next,
                currentPlayer: color,
                diceValue: pendingDice,
                isRolling: false,
                gamePhase: 'moving',
                boostPendingDice: null,
                boostSubMoveBonus: step1StreakBreak,
                consecutiveSixes: preservedSixes,
                powerSpentThisTurn: true,
                lastUpdate: now,
            };
            return {
                ok: true,
                state: next,
                captured: result.captured,
                finishedToken: step1Finished,
                bonusRoll: false,
                splitStepRemaining: pendingDice,
                fromPos,
                toPos,
            };
        }

        const keepTurn = step1StreakBreak;
        const step2NextPlayer = keepTurn ? color : getNextPlayer(color, playerCount, activeColors, cc);
        next = {
            ...next,
            currentPlayer: step2NextPlayer,
            activeShields: clearShieldsOnTurnChange(next.activeShields, color, step2NextPlayer),
            diceValue: null,
            isRolling: false,
            gamePhase: 'rolling',
            boostPendingDice: null,
            boostSubMoveBonus: false,
            consecutiveSixes: 0,
            powerSpentThisTurn: false,
            lastUpdate: now,
        };
        return {
            ok: true,
            state: next,
            captured: result.captured,
            finishedToken: step1Finished,
            bonusRoll: keepTurn,
            splitStepRemaining: null,
            fromPos,
            toPos,
        };
    }

    // ── Branch B: Normal Move OR Boost Step 2 ──────────────────────────────────
    if (!isValidDice(dice)) return { ok: false, error: 'Invalid dice face' };
    const sixes = checkThreeSixesForMove(state, dice);
    if (sixes.forbidden) return { ok: false, error: sixes.reason, code: 'THREE_SIXES' };

    const isSnakes = state.gameMode === 'snakes' || state.boardVariant === 'snakes10';
    const effectiveVariant = isSnakes ? 'snakes10' : profile.variant;
    const targetColor = isSnakes ? color : resolveControllableColor(state.positions, color, playerCount, profile.variant);
    const gateLocked = isSnakes ? false : isHomeGateLocked(state, targetColor);
    const boostedFallback = !isSnakes && (state.activeBoost === color || state.activeBoost === targetColor);
    const legal = getLegalTokenIndices(state.positions, targetColor, dice, cc, effectiveVariant, gateLocked);
    if (!legal.includes(tokenIndex)) {
        return { ok: false, error: 'Illegal token for this roll' };
    }
    const fromPos = state.positions[targetColor][tokenIndex];
    // Defer shield clearing so Boost Step 2 bonus turns never wipe the next player's shields.
    const result = processMove(state, targetColor, tokenIndex, dice, playerCount, cc, color, activeColors, true);
    if (!result.applied) return { ok: false, error: 'Move rejected by engine' };

    const isCtf = state.gameMode === 'ctf';
    const top2Podium = isTop2PodiumMode(playerCount, state.gameMode, state.boardVariant);
    const actingClinchedTop2 =
        top2Podium &&
        result.newState.winners.includes(color) &&
        !state.winners.includes(color);
    const toPos = result.newState.positions[targetColor][tokenIndex];
    const finishedToken = isSnakes ? toPos === SNAKES_FINISH_TILE : toPos === profile.finishIndex;
    const ladderClimbed = isSnakes && result.newState.lastSnakesJump?.kind === 'ladder';
    const ctfPickup = isCtf && result.newState.ctfState?.lastEvent?.kind === 'pickup' && result.newState.ctfState.lastEvent.seq !== state.ctfState?.lastEvent?.seq;
    // Hitting a trap on Boost Step 2 ends the turn and cancels any Step 1 bonus.
    const streakBreaker = !result.trapped && (result.captured || finishedToken || ladderClimbed || ctfPickup || Boolean(state.boostSubMoveBonus));
    const bonusRoll = result.trapped || actingClinchedTop2
        ? false
        : isSnakes || isCtf
            ? (result.bonusRoll || Boolean(result.newState.winner))
            : (streakBreaker || dice === DICE_ROLL_SIX || Boolean(result.newState.winner));

    // Capturing, stealing, picking up flag, finishing, or climbing a ladder breaks the consecutive-sixes streak!
    const nextSixes = streakBreaker ? 0 : (bonusRoll ? sixes.nextSixes : 0);
    const nextActiveColors = top2Podium
        ? activeColorsForTurns({
              ...result.newState,
              playerCount: playerCount as EngineGameState['playerCount'],
          })
        : activeColors;
    const finalNextPlayer = bonusRoll && !result.newState.winner
        ? color
        : getNextPlayer(color, playerCount, nextActiveColors, cc);

    let next: EngineGameState = {
        ...result.newState,
        currentPlayer: finalNextPlayer,
        activeShields: clearShieldsOnTurnChange(result.newState.activeShields, color, finalNextPlayer),
        consecutiveSixes: nextSixes,
        activeBoost: null,
        boostPendingDice: null,
        boostSubMoveBonus: false,
        boostTrail: boostedFallback ? targetColor : null,
    };
    if (!isSnakes && !isCtf) {
        next = applyPowerPickup(next, targetColor, toPos, cc, now);
        next = sweepExpiredPowers(next, now);
    }
    next = { ...next, powerSpentThisTurn: false, lastUpdate: now };

    return {
        ok: true,
        state: next,
        captured: result.captured,
        finishedToken,
        bonusRoll,
        splitStepRemaining: null,
        fromPos,
        toPos,
    };
}
