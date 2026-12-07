/**
 * Pure-Node Exact-Spline 3D PBR Snake Baker (`scripts/bake-3d-snakes.mts`)
 *
 * Zero external binary/browser dependencies. Reads `SNAKES_SERPENTS` and
 * `computeSnakesCubicBezier` directly from `lib/engine/snakes.ts`, ray-evaluates
 * analytical 3D tubular bodies, sculpted angular viper/cobra heads, Boss Cobra
 * flared hood (S5), overlapping hexagonal PBR scale normal/crevice shading,
 * dual-lobe GGX wet clearcoat specular, cool rim lighting, and soft grounded AO
 * shadows with 2×2 rotated-grid supersampling (RGSS), exporting transparent
 * 1024×1024 RGBA PNGs to `public/snakes/serpents-{3077,retro,daybreak}.png`.
 *
 * Run: node --import tsx scripts/bake-3d-snakes.mts
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
    SNAKES_SERPENTS,
    SNAKES_SVG_SIZE,
    computeSnakesCubicBezier,
    evalCubicBezier,
    evalCubicBezierTangent,
    snakeHalfWidthFactor,
} from '../lib/engine/snakes';

type ThemeId = '3077' | 'retro' | 'daybreak';
type Vec3 = [number, number, number];

interface SampledPoint {
    x: number;
    y: number;
    tx: number;
    ty: number;
    nx: number;
    ny: number;
    t: number;
    arcLen: number;
    radius: number;
}

interface SerpentBaked {
    id: string;
    skinIdx: number;
    isBoss: boolean;
    maxRadius: number;
    head: { x: number; y: number; cosA: number; sinA: number; scale: number };
    samples: SampledPoint[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

interface SkinPalette {
    base: Vec3;
    light: Vec3;
    saddle: Vec3;
    edge: Vec3;
    belly: Vec3;
    specTint: Vec3;
    eye: Vec3;
    metallic: number;
}

interface ThemePalette {
    shadowStrength: number;
    ambientBoost: number;
    rimColor: Vec3;
    keyColor: Vec3;
    skins: readonly SkinPalette[];
}

const PALETTES: Record<ThemeId, ThemePalette> = {
    '3077': {
        shadowStrength: 0.66,
        ambientBoost: 0.23,
        rimColor: [0.24, 0.82, 0.74],
        keyColor: [1.0, 0.98, 0.92],
        skins: [
            // 0: Emerald Pit Viper
            {
                base: [0.045, 0.44, 0.24],
                light: [0.18, 0.78, 0.42],
                saddle: [0.012, 0.13, 0.075],
                edge: [0.46, 0.96, 0.56],
                belly: [0.50, 0.86, 0.64],
                specTint: [0.86, 1.0, 0.92],
                eye: [0.98, 0.74, 0.12],
                metallic: 0.06,
            },
            // 1: Deep Teal Sea Krait
            {
                base: [0.035, 0.36, 0.39],
                light: [0.12, 0.72, 0.70],
                saddle: [0.012, 0.11, 0.16],
                edge: [0.34, 0.92, 0.88],
                belly: [0.48, 0.84, 0.82],
                specTint: [0.84, 0.98, 1.0],
                eye: [0.98, 0.82, 0.14],
                metallic: 0.08,
            },
            // 2: Olive-Jade Viper
            {
                base: [0.085, 0.42, 0.15],
                light: [0.26, 0.75, 0.28],
                saddle: [0.028, 0.15, 0.045],
                edge: [0.58, 0.93, 0.38],
                belly: [0.60, 0.85, 0.52],
                specTint: [0.90, 1.0, 0.84],
                eye: [0.98, 0.58, 0.10],
                metallic: 0.05,
            },
            // 3: Gilded Boss Cobra (S5)
            {
                base: [0.025, 0.35, 0.21],
                light: [0.09, 0.68, 0.36],
                saddle: [0.012, 0.10, 0.065],
                edge: [0.98, 0.78, 0.22],
                belly: [0.94, 0.84, 0.46],
                specTint: [1.0, 0.92, 0.64],
                eye: [1.0, 0.66, 0.06],
                metallic: 0.30,
            },
        ],
    },
    retro: {
        shadowStrength: 0.60,
        ambientBoost: 0.25,
        rimColor: [0.28, 0.76, 0.98],
        keyColor: [1.0, 0.98, 0.95],
        skins: [
            {
                base: [0.06, 0.48, 0.24],
                light: [0.22, 0.82, 0.40],
                saddle: [0.018, 0.15, 0.075],
                edge: [0.52, 0.96, 0.54],
                belly: [0.56, 0.88, 0.62],
                specTint: [0.88, 1.0, 0.92],
                eye: [1.0, 0.86, 0.16],
                metallic: 0.08,
            },
            {
                base: [0.03, 0.38, 0.50],
                light: [0.10, 0.72, 0.85],
                saddle: [0.012, 0.12, 0.22],
                edge: [0.38, 0.92, 0.98],
                belly: [0.50, 0.86, 0.92],
                specTint: [0.82, 0.96, 1.0],
                eye: [0.98, 0.76, 0.14],
                metallic: 0.10,
            },
            {
                base: [0.04, 0.45, 0.32],
                light: [0.14, 0.78, 0.54],
                saddle: [0.015, 0.14, 0.10],
                edge: [0.40, 0.94, 0.70],
                belly: [0.52, 0.86, 0.72],
                specTint: [0.86, 1.0, 0.94],
                eye: [0.98, 0.64, 0.12],
                metallic: 0.07,
            },
            {
                base: [0.03, 0.40, 0.24],
                light: [0.16, 0.75, 0.44],
                saddle: [0.015, 0.11, 0.075],
                edge: [0.98, 0.78, 0.24],
                belly: [0.94, 0.84, 0.48],
                specTint: [1.0, 0.93, 0.66],
                eye: [1.0, 0.72, 0.08],
                metallic: 0.30,
            },
        ],
    },
    daybreak: {
        shadowStrength: 0.36,
        ambientBoost: 0.34,
        rimColor: [0.95, 0.89, 0.74],
        keyColor: [1.0, 0.97, 0.90],
        skins: [
            {
                base: [0.11, 0.42, 0.26],
                light: [0.24, 0.66, 0.40],
                saddle: [0.045, 0.18, 0.10],
                edge: [0.54, 0.85, 0.62],
                belly: [0.74, 0.88, 0.76],
                specTint: [0.94, 0.98, 0.92],
                eye: [0.94, 0.64, 0.08],
                metallic: 0.04,
            },
            {
                base: [0.11, 0.38, 0.39],
                light: [0.22, 0.60, 0.60],
                saddle: [0.045, 0.16, 0.18],
                edge: [0.48, 0.82, 0.80],
                belly: [0.70, 0.86, 0.84],
                specTint: [0.92, 0.98, 0.98],
                eye: [0.92, 0.70, 0.10],
                metallic: 0.05,
            },
            {
                base: [0.22, 0.40, 0.10],
                light: [0.38, 0.62, 0.18],
                saddle: [0.10, 0.18, 0.04],
                edge: [0.68, 0.85, 0.36],
                belly: [0.80, 0.88, 0.58],
                specTint: [0.96, 0.98, 0.86],
                eye: [0.94, 0.60, 0.08],
                metallic: 0.04,
            },
            {
                base: [0.09, 0.36, 0.22],
                light: [0.18, 0.60, 0.36],
                saddle: [0.04, 0.14, 0.08],
                edge: [0.88, 0.62, 0.16],
                belly: [0.92, 0.82, 0.52],
                specTint: [1.0, 0.92, 0.70],
                eye: [0.96, 0.62, 0.06],
                metallic: 0.24,
            },
        ],
    },
};

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function fract(x: number): number {
    return x - Math.floor(x);
}

function mod(a: number, b: number): number {
    return ((a % b) + b) % b;
}

function ggxD(ndh: number, rough: number): number {
    const a = rough * rough;
    const a2 = a * a;
    const d = ndh * ndh * (a2 - 1) + 1;
    return a2 / Math.max(1e-4, Math.PI * d * d);
}

const LKEY_LEN = Math.hypot(-0.52, -0.62, 0.88);
const LKEY_X = -0.52 / LKEY_LEN;
const LKEY_Y = -0.62 / LKEY_LEN;
const LKEY_Z = 0.88 / LKEY_LEN;

const HKEY_LEN = Math.hypot(LKEY_X, LKEY_Y, LKEY_Z + 1);
const HKEY_X = LKEY_X / HKEY_LEN;
const HKEY_Y = LKEY_Y / HKEY_LEN;
const HKEY_Z = (LKEY_Z + 1) / HKEY_LEN;

const LRIM_LEN = Math.hypot(0.68, 0.58, 0.42);
const LRIM_X = 0.68 / LRIM_LEN;
const LRIM_Y = 0.58 / LRIM_LEN;
const LRIM_Z = 0.42 / LRIM_LEN;

/** Analytical staggered hexagonal overlapping reptile scale height, normal slope, and crevice AO. */
function evalReptileScales(pu: number, pv: number): [number, number, number, number] {
    const rx = 1.0;
    const ry = 1.7320508;
    const hx = 0.5;
    const hy = 0.8660254;

    const ax = mod(pu, rx) - hx;
    const ay = mod(pv, ry) - hy;
    const bx = mod(pu - hx, rx) - hx;
    const by = mod(pv - hy, ry) - hy;

    let gvx: number;
    let gvy: number;
    if (ax * ax + ay * ay < bx * bx + by * by) {
        gvx = ax;
        gvy = ay;
    } else {
        gvx = bx;
        gvy = by;
    }

    const u = gvx * 1.95;
    const v = gvy * 1.45;
    const d = Math.hypot(u * 0.92, v * 1.08 + Math.max(0, u) * 0.12);
    const mask = smoothstep(0.54, 0.14, d);
    const shingle = clamp(0.5 + u * 0.85, 0, 1);
    const keel = Math.exp(-v * v * 18) * 0.24;
    const height = mask * (0.45 + 0.55 * shingle) + keel * mask;

    const edgeSlope = smoothstep(0.14, 0.52, d);
    const dHdu = 0.58 * mask - u * 2.2 * edgeSlope;
    const dHdv = -v * 2.4 * edgeSlope - v * 2.6 * keel * mask;

    const crevice = smoothstep(0.56, 0.26, d);
    const ao = mix(0.30, 1.0, crevice);
    return [height, dHdu, dHdv, ao];
}

function sampleSerpents(): SerpentBaked[] {
    return SNAKES_SERPENTS.map((link, idx) => {
        const segments = computeSnakesCubicBezier(link);
        const isBoss = link.id === 'S5';
        const maxRadius = isBoss ? 19.2 : 15.0;
        const count = isBoss ? 180 : 130;
        const samples: SampledPoint[] = [];
        let arcLen = 0;
        let prevX = 0;
        let prevY = 0;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        for (let i = 0; i <= count; i++) {
            const t = i / count;
            const pt = evalCubicBezier(segments, t);
            const tan = evalCubicBezierTangent(segments, t);
            const tLen = Math.hypot(tan.x, tan.y) || 1;
            const tx = tan.x / tLen;
            const ty = tan.y / tLen;
            const nx = -ty;
            const ny = tx;
            if (i > 0) {
                arcLen += Math.hypot(pt.x - prevX, pt.y - prevY);
            }
            prevX = pt.x;
            prevY = pt.y;

            let rFactor = snakeHalfWidthFactor(t);
            if (isBoss && t > 0.025 && t < 0.145) {
                const u = (t - 0.025) / 0.12;
                const hood = Math.sin(u * Math.PI);
                rFactor += hood * hood * 0.52;
            }
            const radius = Math.max(1.1, maxRadius * rFactor);
            samples.push({ x: pt.x, y: pt.y, tx, ty, nx, ny, t, arcLen, radius });

            const pad = radius * 2.2 + 28;
            if (pt.x - pad < minX) minX = pt.x - pad;
            if (pt.y - pad < minY) minY = pt.y - pad;
            if (pt.x + pad > maxX) maxX = pt.x + pad;
            if (pt.y + pad > maxY) maxY = pt.y + pad;
        }

        const headPt = evalCubicBezier(segments, 0);
        const headTan = evalCubicBezierTangent(segments, 0);
        const angleRad = Math.atan2(-headTan.y, -headTan.x);
        const scale = isBoss ? 1.32 : 1.08;
        const headPad = 48 * scale;
        minX = Math.min(minX, headPt.x - headPad);
        minY = Math.min(minY, headPt.y - headPad);
        maxX = Math.max(maxX, headPt.x + headPad);
        maxY = Math.max(maxY, headPt.y + headPad);

        return {
            id: link.id,
            skinIdx: isBoss ? 3 : idx % 3,
            isBoss,
            maxRadius,
            head: {
                x: headPt.x,
                y: headPt.y,
                cosA: Math.cos(angleRad),
                sinA: Math.sin(angleRad),
                scale,
            },
            samples,
            minX,
            minY,
            maxX,
            maxY,
        };
    });
}

function shadeSurface(
    nx: number,
    ny: number,
    nz: number,
    tx: number,
    ty: number,
    tz: number,
    bx: number,
    by: number,
    bz: number,
    arcU: number,
    radV: number,
    spineT: number,
    isHead: boolean,
    isBoss: boolean,
    skin: SkinPalette,
    palette: ThemePalette,
): Vec3 {
    const scaleFreqU = isHead ? 0.36 : mix(0.21, 0.28, spineT);
    const scaleFreqV = isHead ? 4.8 : mix(4.6, 2.8, spineT);
    const [scH, dHdu, dHdv, scAO] = evalReptileScales(arcU * scaleFreqU, radV * scaleFreqV);

    const bump = isHead ? 0.24 : 0.34;
    let npx = nx + tx * (dHdu * bump) + bx * (dHdv * bump);
    let npy = ny + ty * (dHdu * bump) + by * (dHdv * bump);
    let npz = nz + tz * (dHdu * bump) + bz * (dHdv * bump);
    const nLen = Math.hypot(npx, npy, npz) || 1;
    npx /= nLen;
    npy /= nLen;
    npz /= nLen;

    const absV = Math.abs(radV);
    const flank = smoothstep(0.45, 0.96, absV);
    const baseBlend = smoothstep(0.0, 0.68, absV);

    let ar = mix(skin.light[0], skin.base[0], baseBlend);
    let ag = mix(skin.light[1], skin.base[1], baseBlend);
    let ab = mix(skin.light[2], skin.base[2], baseBlend);

    ar = mix(ar, skin.belly[0], flank * 0.50);
    ag = mix(ag, skin.belly[1], flank * 0.50);
    ab = mix(ab, skin.belly[2], flank * 0.50);

    if (!isHead) {
        const period = isBoss ? 0.056 : 0.088;
        const phase = fract(spineT / period) - 0.5;
        const diamond = Math.abs(phase) * 2.15 + absV * 1.48;
        const env = smoothstep(0.035, 0.10, spineT) * smoothstep(0.95, 0.78, spineT);
        const inSaddle = smoothstep(0.68, 0.46, diamond) * env;
        const onRim = smoothstep(0.80, 0.66, diamond) * smoothstep(0.42, 0.56, diamond) * env;
        const rimW = isBoss ? 0.95 : 0.78;

        ar = mix(ar, skin.saddle[0], inSaddle * 0.86);
        ag = mix(ag, skin.saddle[1], inSaddle * 0.86);
        ab = mix(ab, skin.saddle[2], inSaddle * 0.86);

        ar = mix(ar, skin.edge[0], onRim * rimW);
        ag = mix(ag, skin.edge[1], onRim * rimW);
        ab = mix(ab, skin.edge[2], onRim * rimW);

        // Boss Cobra gilded hood spectacles
        if (isBoss && spineT > 0.025 && spineT < 0.135) {
            const hu = (spineT - 0.078) / 0.048;
            const hv = absV - 0.42;
            const ring = Math.abs(Math.hypot(hu * 0.9, hv * 2.1) - 0.36);
            const goldHood = smoothstep(0.16, 0.05, ring);
            ar = mix(ar, skin.edge[0], goldHood * 0.92);
            ag = mix(ag, skin.edge[1], goldHood * 0.92);
            ab = mix(ab, skin.edge[2], goldHood * 0.92);
        }
    } else {
        const crown = Math.abs(arcU * 0.068) + absV * 1.55;
        const crownPlate = smoothstep(0.62, 0.40, crown);
        const crownRim = smoothstep(0.72, 0.58, crown) * smoothstep(0.36, 0.50, crown);
        ar = mix(ar, skin.saddle[0], crownPlate * 0.66);
        ag = mix(ag, skin.saddle[1], crownPlate * 0.66);
        ab = mix(ab, skin.saddle[2], crownPlate * 0.66);
        ar = mix(ar, skin.edge[0], crownRim * 0.82);
        ag = mix(ag, skin.edge[1], crownRim * 0.82);
        ab = mix(ab, skin.edge[2], crownRim * 0.82);
    }

    const scaleLift = (0.85 + 0.26 * scH) * scAO;
    ar *= scaleLift;
    ag *= scaleLift;
    ab *= scaleLift;

    const rawDotL = npx * LKEY_X + npy * LKEY_Y + npz * LKEY_Z;
    const ndl = Math.max(rawDotL, 0);
    const ndv = Math.max(npz, 0.001);
    const wrapDiff = Math.max((rawDotL + 0.28) / 1.28, 0);

    const ndh = Math.max(npx * HKEY_X + npy * HKEY_Y + npz * HKEY_Z, 0);
    const fresnel = 0.04 + 0.96 * Math.pow(1 - ndv, 4);
    const specSatin = ggxD(ndh, 0.36) * 0.16 * ndl;
    const specWet = ggxD(ndh, 0.11) * 0.11 * ndl;
    const specScalar = (specSatin + specWet * (0.65 + 0.78 * fresnel)) * (1 + skin.metallic * 0.85);

    const rimDot = Math.max(npx * LRIM_X + npy * LRIM_Y + npz * LRIM_Z, 0);
    const rimMask = Math.pow(1 - ndv, 2.2) * (0.45 + 0.55 * rimDot) * 0.44;
    const bellyAO = mix(1.0, 0.42, smoothstep(0.72, 1.0, absV));

    const diffMulR = (palette.ambientBoost + wrapDiff * 0.92 * palette.keyColor[0]) * bellyAO;
    const diffMulG = (palette.ambientBoost + wrapDiff * 0.92 * palette.keyColor[1]) * bellyAO;
    const diffMulB = (palette.ambientBoost + wrapDiff * 0.92 * palette.keyColor[2]) * bellyAO;

    const sr = mix(skin.specTint[0], 1, 0.55) * specScalar;
    const sg = mix(skin.specTint[1], 1, 0.55) * specScalar;
    const sb = mix(skin.specTint[2], 1, 0.55) * specScalar;

    let fr = ar * diffMulR + sr + palette.rimColor[0] * rimMask;
    let fg = ag * diffMulG + sg + palette.rimColor[1] * rimMask;
    let fb = ab * diffMulB + sb + palette.rimColor[2] * rimMask;

    // ACES-like highlight rolloff
    fr = Math.pow(clamp((fr / (fr + 0.65)) * 1.48, 0, 1), 0.95);
    fg = Math.pow(clamp((fg / (fg + 0.65)) * 1.48, 0, 1), 0.95);
    fb = Math.pow(clamp((fb / (fb + 0.65)) * 1.48, 0, 1), 0.95);
    return [fr, fg, fb];
}

interface HitResult {
    hit: boolean;
    z: number;
    r: number;
    g: number;
    b: number;
}

/** Distance from point (px,py) to line segment (ax,ay)-(bx,by). */
function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const abx = bx - ax;
    const aby = by - ay;
    const ab2 = abx * abx + aby * aby || 1e-6;
    const t = clamp(((px - ax) * abx + (py - ay) * aby) / ab2, 0, 1);
    return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

function evalSerpentHead(
    px: number,
    py: number,
    s: SerpentBaked,
    skin: SkinPalette,
    palette: ThemePalette,
): HitResult {
    const h = s.head;
    const dx = (px - h.x) / h.scale;
    const dy = (py - h.y) / h.scale;
    const lx = dx * h.cosA + dy * h.sinA;
    const ly = -dx * h.sinA + dy * h.cosA;

    if (lx < -14 || lx > 37 || Math.abs(ly) > 20) {
        return { hit: false, z: -1, r: 0, g: 0, b: 0 };
    }

    // Check forked tongue first (lower z = 3.5)
    let hitZ = -1;
    let outR = 0;
    let outG = 0;
    let outB = 0;

    if (lx > 17 && lx < 36 && Math.abs(ly) < 7) {
        const dMain = distToSeg(lx, ly, 18.0, 0.0, 28.5, 0.0);
        const dTop = distToSeg(lx, ly, 28.0, 0.0, 34.5, -4.4);
        const dBot = distToSeg(lx, ly, 28.0, 0.0, 34.5, 4.4);
        const dTongue = Math.min(dMain, dTop, dBot);
        const w = lx > 28 ? 1.05 : 1.45;
        if (dTongue <= w) {
            const z = 3.8 * Math.sqrt(Math.max(0.05, 1 - (dTongue / w) ** 2));
            hitZ = z * h.scale;
            outR = 0.78;
            outG = 0.08;
            outB = 0.18;
        }
    }

    // Angular diamond viper cranium (lx ∈ [-11.5, 21.5])
    if (lx >= -11.5 && lx <= 21.5) {
        const u = (lx + 11.5) / 33.0;
        let halfW: number;
        if (u < 0.28) {
            halfW = 6.0 + Math.sin((u / 0.28) * Math.PI * 0.5) * 9.8;
        } else {
            const t2 = (u - 0.28) / 0.72;
            halfW = 15.8 * Math.pow(Math.max(0, 1 - t2), 0.76);
        }

        if (halfW > 0.5 && Math.abs(ly) <= halfW) {
            const rv = clamp(ly / halfW, -1, 1);
            const cosT = Math.sqrt(Math.max(0, 1 - rv * rv));
            const crownH = 12.2 * Math.sin(Math.pow(u, 0.62) * Math.PI) + 2.2 * (1 - u);
            const brow =
                Math.exp(-Math.pow((u - 0.56) * 5.2, 2)) *
                Math.exp(-Math.pow((Math.abs(rv) - 0.54) * 3.8, 2)) *
                2.8;
            const lz = Math.max(0.6, crownH * cosT + brow);
            const wz = lz * h.scale;

            if (wz > hitZ) {
                hitZ = wz;
                // Rotate local normal into world space
                const lnx = (u - 0.35) * 0.35;
                const lny = rv * 0.92;
                const lnz = cosT + 0.15;
                const nl = Math.hypot(lnx, lny, lnz) || 1;
                const wnx = (lnx * h.cosA - lny * h.sinA) / nl;
                const wny = (lnx * h.sinA + lny * h.cosA) / nl;
                const wnz = lnz / nl;

                const wtx = h.cosA;
                const wty = h.sinA;
                const wbx = -h.sinA * cosT;
                const wby = h.cosA * cosT;
                const wbz = -rv;

                const [sr, sg, sb] = shadeSurface(
                    wnx,
                    wny,
                    wnz,
                    wtx,
                    wty,
                    0,
                    wbx,
                    wby,
                    wbz,
                    lx,
                    rv,
                    0,
                    true,
                    s.isBoss,
                    skin,
                    palette,
                );
                outR = sr;
                outG = sg;
                outB = sb;

                // Twin nostril pits
                if (
                    Math.hypot(lx - 15.2, Math.abs(ly) - 2.3) < 1.05
                ) {
                    outR = 0.015;
                    outG = 0.03;
                    outB = 0.02;
                }
            }
        }
    }

    // Twin 3D Predator Eyeballs (above cranium)
    for (const side of [-1, 1]) {
        const ex = (lx - 6.2) / 3.85;
        const ey = (ly - side * 6.3) / 2.45;
        const er2 = ex * ex + ey * ey;
        if (er2 <= 1.0) {
            const ez = (9.6 + 3.8 * Math.sqrt(1 - er2)) * h.scale;
            if (ez > hitZ) {
                hitZ = ez;
                const er = Math.sqrt(er2);
                const slitW = 0.22 * (1 - ey * ey * 0.72);
                const pupil = smoothstep(slitW + 0.08, slitW - 0.04, Math.abs(ex)) * smoothstep(0.88, 0.55, Math.abs(ey));
                const irisGrad = mix(1.18, 0.66, smoothstep(0.15, 0.92, er));
                const limbal = mix(1.0, 0.22, smoothstep(0.72, 0.98, er));

                let cr = mix(skin.eye[0] * irisGrad * limbal, 0.02, pupil);
                let cg = mix(skin.eye[1] * irisGrad * limbal, 0.02, pupil);
                let cb = mix(skin.eye[2] * irisGrad * limbal, 0.03, pupil);

                // Wet glass corneal catchlight
                const catchlight = smoothstep(0.28, 0.06, Math.hypot(ex + 0.34, ey + 0.30)) * 0.95;
                cr = clamp(cr + catchlight, 0, 1);
                cg = clamp(cg + catchlight * 0.98, 0, 1);
                cb = clamp(cb + catchlight * 0.94, 0, 1);

                outR = cr;
                outG = cg;
                outB = cb;
            }
        }
    }

    return { hit: hitZ >= 0, z: hitZ, r: outR, g: outG, b: outB };
}

function evalSerpentBodyAndShadow(
    px: number,
    py: number,
    s: SerpentBaked,
    skin: SkinPalette,
    palette: ThemePalette,
): { body: HitResult; shadowAlpha: number } {
    const samples = s.samples;
    let bestNormDist = Infinity;
    let bestSeg = 0;
    let bestU = 0;

    // Also track shadow distance (cast shadow offset +6.5, +10.0)
    const spx = px - 6.5;
    const spy = py - 10.0;
    let bestShadowRatio = Infinity;

    for (let i = 0; i < samples.length - 1; i++) {
        const a = samples[i]!;
        const b = samples[i + 1]!;
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const ab2 = abx * abx + aby * aby || 1e-6;

        // Body closest point
        const u = clamp(((px - a.x) * abx + (py - a.y) * aby) / ab2, 0, 1);
        const cx = a.x + abx * u;
        const cy = a.y + aby * u;
        const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        const r = a.radius + (b.radius - a.radius) * u;
        const normD = d2 / (r * r);
        if (normD < bestNormDist) {
            bestNormDist = normD;
            bestSeg = i;
            bestU = u;
        }

        // Cast shadow closest point
        const su = clamp(((spx - a.x) * abx + (spy - a.y) * aby) / ab2, 0, 1);
        const scx = a.x + abx * su;
        const scy = a.y + aby * su;
        const sd = Math.hypot(spx - scx, spy - scy);
        const sr = (a.radius + (b.radius - a.radius) * su) * 1.62;
        const sRatio = sd / sr;
        if (sRatio < bestShadowRatio) {
            bestShadowRatio = sRatio;
        }
    }

    // Contact AO directly under belly (tiny offset)
    let shadowAlpha = 0;
    if (bestShadowRatio < 1.0) {
        const soft = Math.pow(1 - bestShadowRatio, 1.85);
        shadowAlpha = Math.max(shadowAlpha, soft * palette.shadowStrength * 0.56);
    }
    const bellyRatio = Math.sqrt(bestNormDist) / 1.25;
    if (bellyRatio < 1.0) {
        const ao = Math.pow(1 - bellyRatio, 1.65);
        shadowAlpha = Math.max(shadowAlpha, ao * palette.shadowStrength * 0.72);
    }

    // Head cast shadow
    const hdx = spx - (s.head.x + s.head.cosA * 4 * s.head.scale);
    const hdy = spy - (s.head.y + s.head.sinA * 4 * s.head.scale);
    const hr = s.maxRadius * (s.isBoss ? 1.85 : 1.68);
    const hRatio = Math.hypot(hdx, hdy) / hr;
    if (hRatio < 1.0) {
        shadowAlpha = Math.max(shadowAlpha, Math.pow(1 - hRatio, 1.85) * palette.shadowStrength * 0.58);
    }

    if (bestNormDist > 1.0) {
        return { body: { hit: false, z: -1, r: 0, g: 0, b: 0 }, shadowAlpha };
    }

    const a = samples[bestSeg]!;
    const b = samples[bestSeg + 1]!;
    const cx = a.x + (b.x - a.x) * bestU;
    const cy = a.y + (b.y - a.y) * bestU;
    const nx = a.nx + (b.nx - a.nx) * bestU;
    const ny = a.ny + (b.ny - a.ny) * bestU;
    const nL = Math.hypot(nx, ny) || 1;
    const unx = nx / nL;
    const uny = ny / nL;
    const tx = a.tx + (b.tx - a.tx) * bestU;
    const ty = a.ty + (b.ty - a.ty) * bestU;
    const tL = Math.hypot(tx, ty) || 1;
    const utx = tx / tL;
    const uty = ty / tL;

    const r = a.radius + (b.radius - a.radius) * bestU;
    const spineT = a.t + (b.t - a.t) * bestU;
    const arcLen = a.arcLen + (b.arcLen - a.arcLen) * bestU;

    const signedD = (px - cx) * unx + (py - cy) * uny;
    const rv = clamp(signedD / r, -1, 1);
    const cosT = Math.sqrt(Math.max(0, 1 - rv * rv));
    const keel = 0.90 + 0.14 * Math.pow(cosT, 3);
    const z = r * cosT * keel;

    const surfNx = unx * rv;
    const surfNy = uny * rv;
    const surfNz = cosT;
    const bitanX = unx * cosT;
    const bitanY = uny * cosT;
    const bitanZ = -rv;

    const [sr, sg, sb] = shadeSurface(
        surfNx,
        surfNy,
        surfNz,
        utx,
        uty,
        0,
        bitanX,
        bitanY,
        bitanZ,
        arcLen,
        rv,
        spineT,
        false,
        s.isBoss,
        skin,
        palette,
    );

    return {
        body: { hit: true, z, r: sr, g: sg, b: sb },
        shadowAlpha,
    };
}

// ── Minimal Zero-Dependency RGBA PNG Encoder ─────────────────────────────

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(buf: Buffer): number {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
    const stride = width * 4;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        const rowOut = y * (stride + 1);
        raw[rowOut] = 1; // Sub filter for superior compression on smooth RGBA sprites
        const rowIn = y * stride;
        for (let x = 0; x < stride; x++) {
            const cur = rgba[rowIn + x]!;
            const left = x >= 4 ? rgba[rowIn + x - 4]! : 0;
            raw[rowOut + 1 + x] = (cur - left) & 0xff;
        }
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const idat = deflateSync(raw, { level: 9 });
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', idat),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

// ── Main Bake Loop (1024×1024 with 2×2 RGSS Anti-Aliasing) ───────────────

const RGSS_OFFSETS: ReadonlyArray<[number, number]> = [
    [-0.25, -0.125],
    [0.25, 0.125],
    [-0.125, 0.25],
    [0.125, -0.25],
];

function renderTheme(serpents: readonly SerpentBaked[], theme: ThemeId, size = 1024): Uint8Array {
    const palette = PALETTES[theme];
    const rgba = new Uint8Array(size * size * 4);
    const scale = SNAKES_SVG_SIZE / size;

    for (let py = 0; py < size; py++) {
        const syCenter = (py + 0.5) * scale;
        for (let px = 0; px < size; px++) {
            const sxCenter = (px + 0.5) * scale;

            // Fast bounding-box reject across all 10 serpents
            const candidates: SerpentBaked[] = [];
            for (let k = 0; k < serpents.length; k++) {
                const s = serpents[k]!;
                if (
                    sxCenter >= s.minX &&
                    sxCenter <= s.maxX &&
                    syCenter >= s.minY &&
                    syCenter <= s.maxY
                ) {
                    candidates.push(s);
                }
            }
            if (candidates.length === 0) continue;

            // 2×2 RGSS supersampling
            let accR = 0;
            let accG = 0;
            let accB = 0;
            let accA = 0;

            for (let si = 0; si < 4; si++) {
                const [ox, oy] = RGSS_OFFSETS[si]!;
                const sx = (px + 0.5 + ox) * scale;
                const sy = (py + 0.5 + oy) * scale;

                let maxShadow = 0;
                let topZ = -1;
                let topR = 0;
                let topG = 0;
                let topB = 0;

                for (let ci = 0; ci < candidates.length; ci++) {
                    const s = candidates[ci]!;
                    const skin = palette.skins[s.skinIdx] ?? palette.skins[0]!;
                    const { body, shadowAlpha } = evalSerpentBodyAndShadow(sx, sy, s, skin, palette);
                    if (shadowAlpha > maxShadow) maxShadow = shadowAlpha;
                    if (body.hit && body.z > topZ) {
                        topZ = body.z;
                        topR = body.r;
                        topG = body.g;
                        topB = body.b;
                    }
                    const head = evalSerpentHead(sx, sy, s, skin, palette);
                    if (head.hit && head.z > topZ) {
                        topZ = head.z;
                        topR = head.r;
                        topG = head.g;
                        topB = head.b;
                    }
                }

                if (topZ >= 0) {
                    accR += topR;
                    accG += topG;
                    accB += topB;
                    accA += 1.0;
                } else if (maxShadow > 0.002) {
                    accA += maxShadow;
                }
            }

            if (accA <= 0.002) continue;
            const alpha = accA * 0.25;
            // Un-premultiply color by covered alpha for clean straight-alpha PNG
            const invA = accA > 0 ? 1 / accA : 0;
            const outIdx = (py * size + px) * 4;
            rgba[outIdx] = Math.round(clamp(accR * invA, 0, 1) * 255);
            rgba[outIdx + 1] = Math.round(clamp(accG * invA, 0, 1) * 255);
            rgba[outIdx + 2] = Math.round(clamp(accB * invA, 0, 1) * 255);
            rgba[outIdx + 3] = Math.round(clamp(alpha, 0, 1) * 255);
        }
    }
    return rgba;
}

function main() {
    const outDir = join(process.cwd(), 'public', 'snakes');
    mkdirSync(outDir, { recursive: true });
    const serpents = sampleSerpents();

    const themes: ThemeId[] = ['3077', 'retro', 'daybreak'];
    for (const theme of themes) {
        const t0 = Date.now();
        const rgba = renderTheme(serpents, theme, 1024);
        const png = encodeRgbaPng(1024, 1024, rgba);
        const outPath = join(outDir, `serpents-${theme}.png`);
        writeFileSync(outPath, png);
        console.log(
            `✓ Baked ${outPath} (${(png.length / 1024).toFixed(1)} KB in ${((Date.now() - t0) / 1000).toFixed(2)}s)`,
        );
    }
}

main();
