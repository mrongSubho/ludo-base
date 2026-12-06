/**
 * Snakes & Ladders (`snakes10`) — Pure Deterministic Engine & Parametric Geometry
 *
 * Single source of truth consumed by:
 *   - `lib/engine/core.ts` (client & Cloudflare MatchRoomCore DO)
 *   - `app/components/snakes/SnakesOverlaySvg.tsx` (pure Bézier SVG ladders & serpents)
 *   - `app/components/snakes/SnakesTokenLayer.tsx` (2-phase step-hop + Bézier climb/slide)
 *   - `lib/animationBarrier.ts`, `lib/matchFeed.ts`, `lib/audio/boardAudioState.ts`
 *
 * Zero React/DOM imports so Cloudflare Workers / Node tests import it directly.
 */

import type { PlayerColor, SnakesJumpEvent } from '../types';

export const SNAKES_GRID_SIZE = 10;
export const SNAKES_START_STAGING = 0;
export const SNAKES_FIRST_TILE = 1;
export const SNAKES_FINISH_TILE = 100;
export const SNAKES_SVG_SIZE = 1000;
export const SNAKES_TILE_SVG = SNAKES_SVG_SIZE / SNAKES_GRID_SIZE; // 100 units per tile

export interface SnakesLink {
    id: string;
    from: number;
    to: number;
    kind: 'ladder' | 'snake';
    /** Optional sway direction (+1 / -1) so multi-wave snakes weave naturally without clashing. */
    sway?: 1 | -1;
}

export interface SnakesGridCoord {
    /** 1-indexed CSS grid row (1 = top row 100..91, 10 = bottom row 1..10). */
    r: number;
    /** 1-indexed CSS grid col (1 = left, 10 = right). */
    c: number;
}

export interface SnakesSvgPoint {
    x: number;
    y: number;
}

export interface SnakesCubicSegment {
    p0: SnakesSvgPoint;
    p1: SnakesSvgPoint;
    p2: SnakesSvgPoint;
    p3: SnakesSvgPoint;
}

/**
 * Verified 10 Ladders (20 unique endpoints, strictly within 2..99, zero overlap with snakes).
 * Preserves the signature `10 -> 60` super-ladder and `76 -> 95` late-game sprint ladder.
 */
export const SNAKES_LADDERS: readonly SnakesLink[] = [
    { id: 'L1', from: 6, to: 16, kind: 'ladder' },
    { id: 'L2', from: 10, to: 60, kind: 'ladder' },
    { id: 'L3', from: 18, to: 38, kind: 'ladder' },
    { id: 'L4', from: 22, to: 40, kind: 'ladder' },
    { id: 'L5', from: 30, to: 50, kind: 'ladder' },
    { id: 'L6', from: 48, to: 67, kind: 'ladder' },
    { id: 'L7', from: 57, to: 65, kind: 'ladder' },
    { id: 'L8', from: 69, to: 73, kind: 'ladder' },
    { id: 'L9', from: 76, to: 95, kind: 'ladder' },
    { id: 'L10', from: 89, to: 92, kind: 'ladder' },
] as const;

/**
 * Verified 10 Snakes (20 unique endpoints, strictly within 2..99, zero overlap with ladders).
 * Preserves the `77 -> 28` central boss serpent and the `98 / 96 / 94` top-row gauntlet.
 */
export const SNAKES_SERPENTS: readonly SnakesLink[] = [
    { id: 'S1', from: 19, to: 2, kind: 'snake', sway: 1 },
    { id: 'S2', from: 24, to: 7, kind: 'snake', sway: -1 },
    { id: 'S3', from: 39, to: 21, kind: 'snake', sway: -1 },
    { id: 'S4', from: 68, to: 49, kind: 'snake', sway: 1 },
    { id: 'S5', from: 77, to: 28, kind: 'snake', sway: 1 },
    { id: 'S6', from: 80, to: 62, kind: 'snake', sway: -1 },
    { id: 'S7', from: 86, to: 74, kind: 'snake', sway: 1 },
    { id: 'S8', from: 94, to: 71, kind: 'snake', sway: 1 },
    { id: 'S9', from: 96, to: 84, kind: 'snake', sway: -1 },
    { id: 'S10', from: 98, to: 63, kind: 'snake', sway: -1 },
] as const;

export const SNAKES_ALL_LINKS: readonly SnakesLink[] = [
    ...SNAKES_LADDERS,
    ...SNAKES_SERPENTS,
];

export const SNAKES_JUMP_MAP: ReadonlyMap<number, SnakesLink> = new Map(
    SNAKES_ALL_LINKS.map((link) => [link.from, link]),
);

/** Convert tile 1..100 to 1-indexed boustrophedon CSS grid coordinate (r=1 top, r=10 bottom). */
export function tileToGridCoord(tile: number): SnakesGridCoord {
    const clamped = Math.max(SNAKES_FIRST_TILE, Math.min(SNAKES_FINISH_TILE, Math.trunc(tile)));
    const zero = clamped - 1;
    const rowFromBottom = Math.floor(zero / SNAKES_GRID_SIZE);
    const rem = zero % SNAKES_GRID_SIZE;
    const r = SNAKES_GRID_SIZE - rowFromBottom;
    const c = rowFromBottom % 2 === 0 ? rem + 1 : SNAKES_GRID_SIZE - rem;
    return { r, c };
}

/** Inverse of `tileToGridCoord` for 1-indexed (r: 1..10, c: 1..10). */
export function gridCoordToTile(r: number, c: number): number {
    const rowFromBottom = SNAKES_GRID_SIZE - r;
    const offset = rowFromBottom % 2 === 0 ? c - 1 : SNAKES_GRID_SIZE - c;
    return rowFromBottom * SNAKES_GRID_SIZE + offset + 1;
}

/** Center of tile 1..100 in the 1000×1000 SVG overlay coordinate space. */
export function tileToSvgCenter(tile: number): SnakesSvgPoint {
    const { r, c } = tileToGridCoord(tile);
    return {
        x: (c - 0.5) * SNAKES_TILE_SVG,
        y: (r - 0.5) * SNAKES_TILE_SVG,
    };
}

/** Directional flow hint for tile 1..100 (left-to-right, right-to-left, or corner up-turn). */
export function tileFlowDirection(tile: number): 'right' | 'left' | 'up' | 'finish' {
    if (tile >= SNAKES_FINISH_TILE) return 'finish';
    if (tile % 10 === 0) return 'up';
    const rowFromBottom = Math.floor((tile - 1) / 10);
    return rowFromBottom % 2 === 0 ? 'right' : 'left';
}

/** Returns all 100 tiles ordered in CSS Grid visual order (r=1..10, c=1..10). */
export function buildSnakesGridTiles(): Array<{
    tile: number;
    r: number;
    c: number;
    isAlt: boolean;
    flow: 'right' | 'left' | 'up' | 'finish';
    jump: SnakesLink | null;
}> {
    const out: Array<{
        tile: number;
        r: number;
        c: number;
        isAlt: boolean;
        flow: 'right' | 'left' | 'up' | 'finish';
        jump: SnakesLink | null;
    }> = [];
    for (let r = 1; r <= SNAKES_GRID_SIZE; r++) {
        for (let c = 1; c <= SNAKES_GRID_SIZE; c++) {
            const tile = gridCoordToTile(r, c);
            out.push({
                tile,
                r,
                c,
                isAlt: (r + c) % 2 === 1,
                flow: tileFlowDirection(tile),
                jump: SNAKES_JUMP_MAP.get(tile) ?? null,
            });
        }
    }
    return out;
}

// ── Shared Parametric Bézier Curve Engine (SVG + GSAP Token Glide) ───────────

/**
 * Generates the exact multi-segment cubic Bézier spline for a snake or ladder
 * in 1000×1000 SVG coordinates.
 *
 * - Ladders: 1 straight linear cubic segment from foot center to top center.
 * - Snakes: 1..3 smooth S-wave cubic segments with guaranteed lateral bow
 *   (>= 36 SVG units) so even 1-tile vertical snakes (`19 -> 2`) curve naturally.
 */
export function computeSnakesCubicBezier(link: SnakesLink): SnakesCubicSegment[] {
    const start = tileToSvgCenter(link.from);
    const end = tileToSvgCenter(link.to);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dist = Math.hypot(dx, dy) || 1;

    if (link.kind === 'ladder') {
        return [
            {
                p0: start,
                p1: { x: start.x + dx / 3, y: start.y + dy / 3 },
                p2: { x: start.x + (dx * 2) / 3, y: start.y + (dy * 2) / 3 },
                p3: end,
            },
        ];
    }

    // Unit tangent & perpendicular normal
    const nx = -dy / dist;
    const ny = dx / dist;
    const tileSpan = dist / SNAKES_TILE_SVG;
    const waves = tileSpan >= 5 ? 3 : tileSpan >= 2.4 ? 2 : 1;
    const swaySign = link.sway ?? 1;
    // Guarantee generous lateral S-bow on short vertical spans like 19 -> 2
    const amp = Math.max(42, Math.min(82, dist * (waves === 1 ? 0.34 : 0.19)));

    const segments: SnakesCubicSegment[] = [];
    for (let i = 0; i < waves; i++) {
        const t0 = i / waves;
        const t1 = (i + 1) / waves;
        const p0: SnakesSvgPoint = { x: start.x + dx * t0, y: start.y + dy * t0 };
        const p3: SnakesSvgPoint = { x: start.x + dx * t1, y: start.y + dy * t1 };
        const dir = (i % 2 === 0 ? 1 : -1) * swaySign;
        const segDx = p3.x - p0.x;
        const segDy = p3.y - p0.y;
        const p1: SnakesSvgPoint = {
            x: p0.x + segDx * 0.33 + nx * amp * dir,
            y: p0.y + segDy * 0.33 + ny * amp * dir,
        };
        const p2: SnakesSvgPoint = {
            x: p0.x + segDx * 0.67 - nx * amp * dir * 0.85,
            y: p0.y + segDy * 0.67 - ny * amp * dir * 0.85,
        };
        segments.push({ p0, p1, p2, p3 });
    }
    return segments;
}

/** Evaluate a multi-segment cubic Bézier curve at global parameter t in [0, 1]. */
export function evalCubicBezier(segments: readonly SnakesCubicSegment[], t: number): SnakesSvgPoint {
    if (segments.length === 0) return { x: 0, y: 0 };
    const clamped = Math.max(0, Math.min(1, t));
    const scaled = clamped * segments.length;
    const idx = Math.min(segments.length - 1, Math.floor(scaled));
    const u = clamped === 1 ? 1 : scaled - idx;
    const { p0, p1, p2, p3 } = segments[idx]!;
    const m = 1 - u;
    const m2 = m * m;
    const m3 = m2 * m;
    const u2 = u * u;
    const u3 = u2 * u;
    return {
        x: m3 * p0.x + 3 * m2 * u * p1.x + 3 * m * u2 * p2.x + u3 * p3.x,
        y: m3 * p0.y + 3 * m2 * u * p1.y + 3 * m * u2 * p2.y + u3 * p3.y,
    };
}

/** Derivative tangent vector of the multi-segment Bézier at t in [0, 1]. */
export function evalCubicBezierTangent(segments: readonly SnakesCubicSegment[], t: number): SnakesSvgPoint {
    if (segments.length === 0) return { x: 1, y: 0 };
    const clamped = Math.max(0, Math.min(1, t));
    const scaled = clamped * segments.length;
    const idx = Math.min(segments.length - 1, Math.floor(scaled));
    const u = clamped === 1 ? 1 : scaled - idx;
    const { p0, p1, p2, p3 } = segments[idx]!;
    const m = 1 - u;
    return {
        x: 3 * m * m * (p1.x - p0.x) + 6 * m * u * (p2.x - p1.x) + 3 * u * u * (p3.x - p2.x),
        y: 3 * m * m * (p1.y - p0.y) + 6 * m * u * (p2.y - p1.y) + 3 * u * u * (p3.y - p2.y),
    };
}

/** Build an SVG `<path d="...">` string for a multi-segment cubic Bézier spine. */
export function bezierSegmentsToSvgPath(segments: readonly SnakesCubicSegment[]): string {
    if (segments.length === 0) return '';
    const first = segments[0]!;
    const parts = [`M ${first.p0.x.toFixed(1)} ${first.p0.y.toFixed(1)}`];
    for (const s of segments) {
        parts.push(
            `C ${s.p1.x.toFixed(1)} ${s.p1.y.toFixed(1)}, ${s.p2.x.toFixed(1)} ${s.p2.y.toFixed(1)}, ${s.p3.x.toFixed(1)} ${s.p3.y.toFixed(1)}`,
        );
    }
    return parts.join(' ');
}

/**
 * Samples a tapered anatomical serpent polygon (thick neck → muscular mid-body → pointed tail)
 * around the exact Bézier spine so the rendered serpent is 100% pure vector SVG.
 */
export function buildTaperedSnakeBodyPath(
    segments: readonly SnakesCubicSegment[],
    samples = 44,
    maxHalfWidth = 14.5,
): string {
    const leftPts: SnakesSvgPoint[] = [];
    const rightPts: SnakesSvgPoint[] = [];

    for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        const pt = evalCubicBezier(segments, t);
        const tan = evalCubicBezierTangent(segments, t);
        const len = Math.hypot(tan.x, tan.y) || 1;
        const nx = -tan.y / len;
        const ny = tan.x / len;

        // Taper profile: slightly narrower right at neck (t=0), full muscular body (t=0.14..0.55),
        // smoothly tapering to a sharp tail tip (t=1).
        let wFactor: number;
        if (t < 0.12) {
            wFactor = 0.68 + (t / 0.12) * 0.32;
        } else {
            const tailT = (t - 0.12) / 0.88;
            wFactor = Math.max(0.06, Math.pow(1 - tailT, 0.88));
        }
        const hw = maxHalfWidth * wFactor;
        leftPts.push({ x: pt.x + nx * hw, y: pt.y + ny * hw });
        rightPts.push({ x: pt.x - nx * hw, y: pt.y - ny * hw });
    }

    const parts: string[] = [];
    leftPts.forEach((p, i) => {
        parts.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    });
    for (let i = rightPts.length - 1; i >= 0; i--) {
        const p = rightPts[i]!;
        parts.push(`L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    parts.push('Z');
    return parts.join(' ');
}

// ── Rules & Deterministic Move Resolution ────────────────────────────────────

/** 1 token per seat starting off-board at 0 (requires rolling a 6 to enter Tile 1). */
export function createSnakesInitialPositions(): Record<PlayerColor, number[]> {
    return {
        green: [SNAKES_START_STAGING],
        red: [SNAKES_START_STAGING],
        yellow: [SNAKES_START_STAGING],
        blue: [SNAKES_START_STAGING],
    };
}

/**
 * Computes the landed tile before snake/ladder jump, or `null` if illegal:
 * - From off-board (`0`): requires rolling a `6` to enter onto Tile `1`.
 * - From on-board (`1..99`): `pos + dice <= 100` (exact-100 finish; overshoot is illegal).
 */
export function calculateSnakesLandedTile(currentPos: number, dice: number): number | null {
    if (!Number.isInteger(dice) || dice < 1 || dice > 6) return null;
    if (currentPos >= SNAKES_FINISH_TILE) return null;
    if (currentPos <= SNAKES_START_STAGING) {
        return dice === 6 ? SNAKES_FIRST_TILE : null;
    }
    const next = currentPos + dice;
    return next <= SNAKES_FINISH_TILE ? next : null;
}

export function getSnakesLegalTokenIndices(positions: number[], dice: number): number[] {
    if (!Array.isArray(positions) || positions.length === 0) return [];
    const pos = Number(positions[0] ?? 0);
    return calculateSnakesLandedTile(pos, dice) !== null ? [0] : [];
}

export interface SnakesMoveOutcome {
    legal: boolean;
    fromPos: number;
    landedTile: number;
    finalTile: number;
    won: boolean;
    /** Bonus roll granted on rolling a 6 OR on climbing a ladder (unless match won). */
    bonusRoll: boolean;
    /** True when climbing a ladder resets the 3-sixes streak so ladder bonus never false-busts. */
    resetSixStreak: boolean;
    jump: SnakesJumpEvent | null;
}

export function resolveSnakesMove(
    color: PlayerColor,
    currentPos: number,
    dice: number,
): SnakesMoveOutcome {
    const landed = calculateSnakesLandedTile(currentPos, dice);
    if (landed === null) {
        return {
            legal: false,
            fromPos: currentPos,
            landedTile: currentPos,
            finalTile: currentPos,
            won: false,
            bonusRoll: false,
            resetSixStreak: false,
            jump: null,
        };
    }

    const link = SNAKES_JUMP_MAP.get(landed) ?? null;
    const finalTile = link ? link.to : landed;
    const kind: SnakesJumpEvent['kind'] = link ? link.kind : 'walk';
    const won = finalTile === SNAKES_FINISH_TILE;
    const bonusRoll = !won && (dice === 6 || kind === 'ladder');
    const resetSixStreak = kind === 'ladder';

    return {
        legal: true,
        fromPos: currentPos,
        landedTile: landed,
        finalTile,
        won,
        bonusRoll,
        resetSixStreak,
        jump: {
            color,
            fromPos: currentPos,
            dice,
            landedTile: landed,
            finalTile,
            kind,
            linkId: link?.id ?? null,
        },
    };
}
