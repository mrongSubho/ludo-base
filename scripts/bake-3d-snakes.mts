/**
 * Photorealistic 3D Sprite-to-Spline Snake Baker (`scripts/bake-3d-snakes.mts`)
 *
 * Reads the 4 studio-3D source sprites from `assets/snakes-src/`
 * (`viper-emerald.png`, `cobra-boss.png`, `krait-teal.png`, `head-strike.png`)
 * and warps them pixel-for-pixel along the exact `SNAKES_SERPENTS` cubic Bézier
 * splines from `lib/engine/snakes.ts`:
 *   - 1:1 un-distorted sculpted 3D head & flared Boss Cobra hood anchored at t=0
 *   - Bilinear-filtered muscular scaled torso & organic tapered tail along arc length
 *   - 2×2 rotated-grid supersampling (RGSS) for crisp anti-aliased silhouettes
 *   - Separable Gaussian soft directional cast shadow + tight belly contact AO
 *   - Per-theme color grading (`3077`, `retro`, `daybreak`)
 *   - Cropped 256×256 open-jaw striking 3D viper head (`public/snakes/head-strike.png`)
 *
 * Run: node --import tsx scripts/bake-3d-snakes.mts
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import {
    SNAKES_SERPENTS,
    SNAKES_SVG_SIZE,
    computeSnakesCubicBezier,
    evalCubicBezier,
    evalCubicBezierTangent,
} from '../lib/engine/snakes';

type ThemeId = '3077' | 'retro' | 'daybreak';
type SpeciesKey = 'viper' | 'cobra' | 'krait';

interface DecodedImage {
    width: number;
    height: number;
    rgba: Uint8Array;
}

interface SpriteMetrics {
    img: DecodedImage;
    yTop: number;
    yBottom: number;
    yNeck: number;
    centerX: number;
    maxHalfW: number;
    torsoHalfW: number;
}

interface SampledPoint {
    x: number;
    y: number;
    tx: number;
    ty: number;
    nx: number;
    ny: number;
    arcLen: number;
}

interface SerpentSpline {
    id: string;
    species: SpeciesKey;
    isBoss: boolean;
    hueShift: number; // subtle natural warmth shift for variety
    worldPerSrcPx: number;
    totalArc: number;
    headArc: number;
    maxHalfWorld: number;
    samples: SampledPoint[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

// ── Minimal Pure-Node PNG Decoder (8-bit RGB/RGBA, All 5 Filters) ────────

function paethPredictor(a: number, b: number, c: number): number {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
}

function decodePng(filePath: string): DecodedImage {
    const buf = readFileSync(filePath);
    if (buf.length < 33 || buf[0] !== 137 || buf[1] !== 80 || buf[2] !== 78 || buf[3] !== 71) {
        throw new Error(`Invalid PNG signature: ${filePath}`);
    }
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    const idatChunks: Buffer[] = [];

    let pos = 8;
    while (pos + 8 <= buf.length) {
        const len = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);
        const dataStart = pos + 8;
        const dataEnd = dataStart + len;
        if (type === 'IHDR') {
            width = buf.readUInt32BE(dataStart);
            height = buf.readUInt32BE(dataStart + 4);
            bitDepth = buf[dataStart + 8]!;
            colorType = buf[dataStart + 9]!;
        } else if (type === 'IDAT') {
            idatChunks.push(buf.subarray(dataStart, dataEnd));
        } else if (type === 'IEND') {
            break;
        }
        pos = dataEnd + 4;
    }

    if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
        throw new Error(`Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType}) in ${filePath}`);
    }

    const bpp = colorType === 6 ? 4 : 3;
    const stride = width * bpp;
    const raw = inflateSync(Buffer.concat(idatChunks));
    const recon = new Uint8Array(height * stride);

    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)]!;
        const inRow = y * (stride + 1) + 1;
        const outRow = y * stride;
        const prevRow = (y - 1) * stride;

        for (let x = 0; x < stride; x++) {
            const cur = raw[inRow + x]!;
            const a = x >= bpp ? recon[outRow + x - bpp]! : 0;
            const b = y > 0 ? recon[prevRow + x]! : 0;
            const c = x >= bpp && y > 0 ? recon[prevRow + x - bpp]! : 0;

            let val: number;
            if (filter === 0) val = cur;
            else if (filter === 1) val = (cur + a) & 0xff;
            else if (filter === 2) val = (cur + b) & 0xff;
            else if (filter === 3) val = (cur + ((a + b) >>> 1)) & 0xff;
            else if (filter === 4) val = (cur + paethPredictor(a, b, c)) & 0xff;
            else throw new Error(`Unsupported PNG filter ${filter}`);
            recon[outRow + x] = val;
        }
    }

    const rgba = new Uint8Array(width * height * 4);
    if (bpp === 4) {
        rgba.set(recon);
    } else {
        for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
            rgba[j] = recon[i]!;
            rgba[j + 1] = recon[i + 1]!;
            rgba[j + 2] = recon[i + 2]!;
            rgba[j + 3] = 255;
        }
    }

    // If corners are opaque near-white (studio white backdrop), flood-key the white backdrop cleanly
    const cornerAlpha = rgba[3]!;
    const cornerLum = (rgba[0]! + rgba[1]! + rgba[2]!) / 3;
    if (cornerAlpha > 240 && cornerLum > 235) {
        keyWhiteBackdrop(width, height, rgba);
    }

    return { width, height, rgba };
}

/** BFS flood-fill from image edges to remove opaque white studio backdrops without touching white fangs/highlights inside the snake. */
function keyWhiteBackdrop(width: number, height: number, rgba: Uint8Array): void {
    const total = width * height;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const isBackdrop = (idx: number): boolean => {
        const p = idx * 4;
        const r = rgba[p]!;
        const g = rgba[p + 1]!;
        const b = rgba[p + 2]!;
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        return minC > 224 && maxC - minC < 24;
    };

    const enqueue = (idx: number) => {
        if (visited[idx]) return;
        if (!isBackdrop(idx)) return;
        visited[idx] = 1;
        queue[tail++] = idx;
    };

    for (let x = 0; x < width; x++) {
        enqueue(x);
        enqueue((height - 1) * width + x);
    }
    for (let y = 0; y < height; y++) {
        enqueue(y * width);
        enqueue(y * width + (width - 1));
    }

    while (head < tail) {
        const idx = queue[head++]!;
        rgba[idx * 4 + 3] = 0;
        const x = idx % width;
        const y = (idx - x) / width;
        if (x > 0) enqueue(idx - 1);
        if (x + 1 < width) enqueue(idx + 1);
        if (y > 0) enqueue(idx - width);
        if (y + 1 < height) enqueue(idx + width);
    }

    // Softly de-fringe 1px border pixels touching transparent background
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const idx = y * width + x;
            const p = idx * 4;
            if (rgba[p + 3] === 0) continue;
            const touchesBg =
                rgba[(idx - 1) * 4 + 3] === 0 ||
                rgba[(idx + 1) * 4 + 3] === 0 ||
                rgba[(idx - width) * 4 + 3] === 0 ||
                rgba[(idx + width) * 4 + 3] === 0;
            if (!touchesBg) continue;
            const r = rgba[p]!;
            const g = rgba[p + 1]!;
            const b = rgba[p + 2]!;
            const lum = (r + g + b) / 3;
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            if (lum > 180 && sat < 45) {
                const factor = clamp((245 - lum) / 75, 0, 1);
                rgba[p + 3] = Math.round(rgba[p + 3]! * factor);
            }
        }
    }
}

// ── Minimal Pure-Node PNG Encoder ────────────────────────────────────────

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
        raw[rowOut] = 1; // Sub filter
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
    ihdr[8] = 8;
    ihdr[9] = 6;
    const idat = deflateSync(raw, { level: 9 });
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', idat),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

// ── Sprite Metrics & Bilinear Sampler ────────────────────────────────────

function analyzeSprite(img: DecodedImage, neckFraction: number): SpriteMetrics {
    const { width, height, rgba } = img;
    let yTop = height;
    let yBottom = 0;
    let maxHalfW = 0;
    let sumCx = 0;
    let countCx = 0;

    for (let y = 0; y < height; y++) {
        let minX = width;
        let maxX = -1;
        const row = y * width * 4;
        for (let x = 0; x < width; x++) {
            if (rgba[row + x * 4 + 3]! > 24) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
            }
        }
        if (maxX >= minX) {
            if (y < yTop) yTop = y;
            if (y > yBottom) yBottom = y;
            const hw = (maxX - minX) * 0.5;
            if (hw > maxHalfW) maxHalfW = hw;
            sumCx += (minX + maxX) * 0.5;
            countCx++;
        }
    }

    const span = Math.max(1, yBottom - yTop);
    const yNeck = yTop + span * neckFraction;
    const midY = Math.round(yTop + span * 0.48);
    let midMin = width;
    let midMax = -1;
    const midRow = midY * width * 4;
    for (let x = 0; x < width; x++) {
        if (rgba[midRow + x * 4 + 3]! > 24) {
            if (x < midMin) midMin = x;
            if (x > midMax) midMax = x;
        }
    }
    const torsoHalfW = midMax > midMin ? (midMax - midMin) * 0.5 : maxHalfW * 0.5;

    return {
        img,
        yTop,
        yBottom,
        yNeck,
        centerX: countCx > 0 ? sumCx / countCx : width * 0.5,
        maxHalfW,
        torsoHalfW,
    };
}

/** Bilinear sample with premultiplied-alpha interpolation so edges stay silky smooth. */
function sampleBilinear(
    img: DecodedImage,
    fx: number,
    fy: number,
): [number, number, number, number] {
    if (fx < 0 || fy < 0 || fx >= img.width - 1 || fy >= img.height - 1) {
        return [0, 0, 0, 0];
    }
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const dx = fx - x0;
    const dy = fy - y0;
    const w00 = (1 - dx) * (1 - dy);
    const w10 = dx * (1 - dy);
    const w01 = (1 - dx) * dy;
    const w11 = dx * dy;

    const i00 = (y0 * img.width + x0) * 4;
    const i10 = i00 + 4;
    const i01 = i00 + img.width * 4;
    const i11 = i01 + 4;
    const d = img.rgba;

    const a00 = d[i00 + 3]! / 255;
    const a10 = d[i10 + 3]! / 255;
    const a01 = d[i01 + 3]! / 255;
    const a11 = d[i11 + 3]! / 255;

    const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
    if (a < 0.002) return [0, 0, 0, 0];

    const r = (d[i00]! * a00 * w00 + d[i10]! * a10 * w10 + d[i01]! * a01 * w01 + d[i11]! * a11 * w11) / (a * 255);
    const g = (d[i00 + 1]! * a00 * w00 + d[i10 + 1]! * a10 * w10 + d[i01 + 1]! * a01 * w01 + d[i11 + 1]! * a11 * w11) / (a * 255);
    const b = (d[i00 + 2]! * a00 * w00 + d[i10 + 2]! * a10 * w10 + d[i01 + 2]! * a01 * w01 + d[i11 + 2]! * a11 * w11) / (a * 255);
    return [r, g, b, a];
}

// ── Build Exact Spline Lookup Structures ─────────────────────────────────

const SPECIES_MAP: Record<string, { species: SpeciesKey; hueShift: number }> = {
    S1: { species: 'viper', hueShift: 0.0 },
    S2: { species: 'krait', hueShift: 0.0 },
    S3: { species: 'viper', hueShift: 0.08 },
    S4: { species: 'viper', hueShift: -0.05 },
    S5: { species: 'cobra', hueShift: 0.0 },
    S6: { species: 'krait', hueShift: -0.04 },
    S7: { species: 'viper', hueShift: 0.06 },
    S8: { species: 'krait', hueShift: 0.03 },
    S9: { species: 'viper', hueShift: -0.06 },
    S10: { species: 'viper', hueShift: 0.02 },
};

function buildSerpentSplines(sprites: Record<SpeciesKey, SpriteMetrics>): SerpentSpline[] {
    return SNAKES_SERPENTS.map((link) => {
        const cfg = SPECIES_MAP[link.id] ?? { species: 'viper', hueShift: 0 };
        const isBoss = link.id === 'S5';
        const sprite = sprites[cfg.species];
        const segments = computeSnakesCubicBezier(link);
        const count = isBoss ? 220 : 160;
        const samples: SampledPoint[] = [];
        let arcLen = 0;
        let prevX = 0;
        let prevY = 0;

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
            samples.push({ x: pt.x, y: pt.y, tx, ty, nx, ny, arcLen });
        }

        // Bold, juicy tactile proportions matching AAA tabletop scale:
        // Target muscular torso width ~26-30 SVG units (normal) and ~34 SVG units (Boss Cobra),
        // with the head/hood kept 1:1 un-distorted.
        const targetTorsoHalfW = isBoss ? 17.5 : Math.min(14.8, Math.max(12.2, arcLen * 0.055));
        const worldPerSrcPx = targetTorsoHalfW / Math.max(1, sprite.torsoHalfW);
        const rawHeadArc = (sprite.yNeck - sprite.yTop) * worldPerSrcPx;
        // Never let the 1:1 head zone eat more than 44% of a short snake's total arc length
        const headArc = Math.min(rawHeadArc, arcLen * 0.44);
        const maxHalfWorld = sprite.maxHalfW * worldPerSrcPx + 4;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const s of samples) {
            const pad = maxHalfWorld + 22;
            if (s.x - pad < minX) minX = s.x - pad;
            if (s.y - pad < minY) minY = s.y - pad;
            if (s.x + pad > maxX) maxX = s.x + pad;
            if (s.y + pad > maxY) maxY = s.y + pad;
        }

        return {
            id: link.id,
            species: cfg.species,
            isBoss,
            hueShift: cfg.hueShift,
            worldPerSrcPx,
            totalArc: arcLen,
            headArc,
            maxHalfWorld,
            samples,
            minX,
            minY,
            maxX,
            maxY,
        };
    });
}

// ── Separable Gaussian Blur for Soft Grounded Studio AO Shadow ───────────

function gaussianBlurAlpha(src: Float32Array, width: number, height: number, radius: number): Float32Array {
    const sigma = Math.max(0.8, radius * 0.45);
    const kSize = radius * 2 + 1;
    const kernel = new Float32Array(kSize);
    let kSum = 0;
    for (let i = -radius; i <= radius; i++) {
        const w = Math.exp(-(i * i) / (2 * sigma * sigma));
        kernel[i + radius] = w;
        kSum += w;
    }
    for (let i = 0; i < kSize; i++) kernel[i] /= kSum;

    const tmp = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
            let acc = 0;
            for (let k = -radius; k <= radius; k++) {
                const sx = clamp(x + k, 0, width - 1);
                acc += src[row + sx]! * kernel[k + radius]!;
            }
            tmp[row + x] = acc;
        }
    }

    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            let acc = 0;
            for (let k = -radius; k <= radius; k++) {
                const sy = clamp(y + k, 0, height - 1);
                acc += tmp[sy * width + x]! * kernel[k + radius]!;
            }
            out[y * width + x] = acc;
        }
    }
    return out;
}

// ── Theme Color Grade ────────────────────────────────────────────────────

function gradeColor(
    r: number,
    g: number,
    b: number,
    hueShift: number,
    theme: ThemeId,
): [number, number, number] {
    // Subtle natural olive/emerald warmth shift between individual vipers
    let rr = r;
    let gg = g;
    let bb = b;
    if (hueShift !== 0) {
        rr = clamp(rr + hueShift * 0.22 * g, 0, 1);
        bb = clamp(bb - hueShift * 0.18 * g, 0, 1);
    }

    if (theme === 'retro') {
        // Slightly punchier studio contrast & cool highlight pop
        rr = clamp((rr - 0.5) * 1.07 + 0.5, 0, 1);
        gg = clamp((gg - 0.5) * 1.08 + 0.51, 0, 1);
        bb = clamp((bb - 0.5) * 1.08 + 0.52, 0, 1);
    } else if (theme === 'daybreak') {
        // Slightly warmer, sunlit tabletop exposure for light porcelain tiles
        rr = clamp(rr * 1.06 + 0.02, 0, 1);
        gg = clamp(gg * 1.03 + 0.015, 0, 1);
        bb = clamp(bb * 0.96 + 0.005, 0, 1);
    } else {
        // 3077: crisp rich wet contrast
        rr = clamp((rr - 0.5) * 1.05 + 0.5, 0, 1);
        gg = clamp((gg - 0.5) * 1.06 + 0.505, 0, 1);
        bb = clamp((bb - 0.5) * 1.05 + 0.5, 0, 1);
    }
    return [rr, gg, bb];
}

// ── Warp & Render All 10 Snakes ──────────────────────────────────────────

const RGSS_OFFSETS: ReadonlyArray<[number, number]> = [
    [-0.25, -0.125],
    [0.25, 0.125],
    [-0.125, 0.25],
    [0.125, -0.25],
];

function evalSnakePixel(
    sx: number,
    sy: number,
    s: SerpentSpline,
    sprite: SpriteMetrics,
): [number, number, number, number] {
    const samples = s.samples;
    let bestDist2 = Infinity;
    let bestSeg = 0;
    let bestU = 0;
    let bestRawU = 0;

    // Extend slightly ahead of t=0 so the snout tip sits cleanly over the head tile
    const s0 = samples[0]!;
    const leadLen = Math.min(26, s.headArc * 0.42);
    const leadX = s0.x - s0.tx * leadLen;
    const leadY = s0.y - s0.ty * leadLen;

    // Check lead-in segment (before t=0, negative arc -> top of snout)
    {
        const abx = s0.x - leadX;
        const aby = s0.y - leadY;
        const ab2 = abx * abx + aby * aby || 1e-6;
        const rawU = ((sx - leadX) * abx + (sy - leadY) * aby) / ab2;
        const u = clamp(rawU, 0, 1);
        const cx = leadX + abx * u;
        const cy = leadY + aby * u;
        const d2 = (sx - cx) * (sx - cx) + (sy - cy) * (sy - cy);
        if (d2 < bestDist2) {
            bestDist2 = d2;
            bestSeg = -1;
            bestU = u;
            bestRawU = rawU;
        }
    }

    for (let i = 0; i < samples.length - 1; i++) {
        const a = samples[i]!;
        const b = samples[i + 1]!;
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const ab2 = abx * abx + aby * aby || 1e-6;
        const rawU = ((sx - a.x) * abx + (sy - a.y) * aby) / ab2;
        const u = clamp(rawU, 0, 1);
        const cx = a.x + abx * u;
        const cy = a.y + aby * u;
        const d2 = (sx - cx) * (sx - cx) + (sy - cy) * (sy - cy);
        if (d2 < bestDist2) {
            bestDist2 = d2;
            bestSeg = i;
            bestU = u;
            bestRawU = rawU;
        }
    }

    // Reject pixels projecting past the snout tip or past the tail tip (eliminates endpoint hairlines)
    if (bestSeg === -1 && bestRawU < 0) return [0, 0, 0, 0];
    if (bestSeg === samples.length - 2 && bestRawU > 1) return [0, 0, 0, 0];

    if (bestDist2 > s.maxHalfWorld * s.maxHalfWorld) {
        return [0, 0, 0, 0];
    }

    let cx: number;
    let cy: number;
    let unx: number;
    let uny: number;
    let arc: number;

    if (bestSeg === -1) {
        cx = leadX + (s0.x - leadX) * bestU;
        cy = leadY + (s0.y - leadY) * bestU;
        unx = s0.nx;
        uny = s0.ny;
        // Maps [0..1] along lead-in to [0..leadLen] at the very top of the head
        arc = bestU * leadLen;
    } else {
        const a = samples[bestSeg]!;
        const b = samples[bestSeg + 1]!;
        cx = a.x + (b.x - a.x) * bestU;
        cy = a.y + (b.y - a.y) * bestU;
        const nx = a.nx + (b.nx - a.nx) * bestU;
        const ny = a.ny + (b.ny - a.ny) * bestU;
        const nL = Math.hypot(nx, ny) || 1;
        unx = nx / nL;
        uny = ny / nL;
        arc = leadLen + a.arcLen + (b.arcLen - a.arcLen) * bestU;
    }

    const signedLateral = (sx - cx) * unx + (sy - cy) * uny;
    const totalMappedArc = s.totalArc + leadLen;
    const headMappedArc = s.headArc + leadLen * 0.7;

    let srcY: number;
    if (arc <= headMappedArc) {
        // 1:1 un-distorted sculpted head & Boss Cobra hood
        const frac = arc / Math.max(1e-4, headMappedArc);
        srcY = sprite.yTop + frac * (sprite.yNeck - sprite.yTop);
    } else {
        // Smoothly map body & tail down the rest of the spline
        const frac = (arc - headMappedArc) / Math.max(1e-4, totalMappedArc - headMappedArc);
        if (frac > 1.0) return [0, 0, 0, 0];
        srcY = sprite.yNeck + frac * (sprite.yBottom - sprite.yNeck);
    }

    const srcX = sprite.centerX + signedLateral / s.worldPerSrcPx;
    return sampleBilinear(sprite.img, srcX, srcY);
}

function renderThemeOverlay(
    splines: readonly SerpentSpline[],
    sprites: Record<SpeciesKey, SpriteMetrics>,
    theme: ThemeId,
    size = 1024,
): Uint8Array {
    const scale = SNAKES_SVG_SIZE / size;
    const fgR = new Float32Array(size * size);
    const fgG = new Float32Array(size * size);
    const fgB = new Float32Array(size * size);
    const fgA = new Float32Array(size * size);

    // Draw Boss Cobra S5 last so it sits cleanly on top if any shadows/tails come close
    const ordered = [...splines].sort((a, b) => (a.isBoss === b.isBoss ? 0 : a.isBoss ? 1 : -1));

    for (let py = 0; py < size; py++) {
        const syCenter = (py + 0.5) * scale;
        for (let px = 0; px < size; px++) {
            const sxCenter = (px + 0.5) * scale;

            const candidates: SerpentSpline[] = [];
            for (let k = 0; k < ordered.length; k++) {
                const s = ordered[k]!;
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

            let accR = 0;
            let accG = 0;
            let accB = 0;
            let accA = 0;

            for (let si = 0; si < 4; si++) {
                const [ox, oy] = RGSS_OFFSETS[si]!;
                const sx = (px + 0.5 + ox) * scale;
                const sy = (py + 0.5 + oy) * scale;

                let sr = 0;
                let sg = 0;
                let sb = 0;
                let sa = 0;

                for (let ci = 0; ci < candidates.length; ci++) {
                    const s = candidates[ci]!;
                    const [r, g, b, a] = evalSnakePixel(sx, sy, s, sprites[s.species]);
                    if (a <= 0.002) continue;
                    const [gr, gg, gb] = gradeColor(r, g, b, s.hueShift, theme);
                    // Porter-Duff source-over
                    const invA = 1 - a;
                    sr = gr * a + sr * invA;
                    sg = gg * a + sg * invA;
                    sb = gb * a + sb * invA;
                    sa = a + sa * invA;
                }

                accR += sr;
                accG += sg;
                accB += sb;
                accA += sa;
            }

            const idx = py * size + px;
            fgR[idx] = accR * 0.25;
            fgG[idx] = accG * 0.25;
            fgB[idx] = accB * 0.25;
            fgA[idx] = accA * 0.25;
        }
    }

    // Soft grounded studio cast shadow + tight belly contact AO
    const castBlur = gaussianBlurAlpha(fgA, size, size, 9);
    const contactBlur = gaussianBlurAlpha(fgA, size, size, 3);
    const castStrength = theme === 'daybreak' ? 0.34 : theme === 'retro' ? 0.56 : 0.62;
    const contactStrength = theme === 'daybreak' ? 0.38 : 0.68;

    const out = new Uint8Array(size * size * 4);
    const offCastX = 6;
    const offCastY = 9;
    const offAoX = 1;
    const offAoY = 2;

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const idx = y * size + x;
            const fa = fgA[idx]!;

            const cx = x - offCastX;
            const cy = y - offCastY;
            const castA =
                cx >= 0 && cy >= 0 && cx < size && cy < size
                    ? castBlur[cy * size + cx]! * castStrength
                    : 0;

            const ax = x - offAoX;
            const ay = y - offAoY;
            const aoA =
                ax >= 0 && ay >= 0 && ax < size && ay < size
                    ? contactBlur[ay * size + ax]! * contactStrength
                    : 0;

            const shadowA = Math.min(0.88, Math.max(castA, aoA));
            const outA = fa + shadowA * (1 - fa);
            if (outA < 0.002) continue;

            // Foreground (premultiplied fgR/fgG/fgB) over pure black shadow
            const p = idx * 4;
            out[p] = Math.round(clamp(fgR[idx]! / outA, 0, 1) * 255);
            out[p + 1] = Math.round(clamp(fgG[idx]! / outA, 0, 1) * 255);
            out[p + 2] = Math.round(clamp(fgB[idx]! / outA, 0, 1) * 255);
            out[p + 3] = Math.round(clamp(outA, 0, 1) * 255);
        }
    }

    return out;
}

/** Crop and downsample the 2048×2048 open-jaw strike head to a tight 256×256 transparent PNG. */
function exportStrikeHead(src: DecodedImage, outPath: string, outSize = 256): void {
    const { width, height, rgba } = src;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    for (let y = 0; y < height; y++) {
        const row = y * width * 4;
        for (let x = 0; x < width; x++) {
            if (rgba[row + x * 4 + 3]! > 16) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }
    const bw = Math.max(1, maxX - minX + 1);
    const bh = Math.max(1, maxY - minY + 1);
    const side = Math.max(bw, bh) * 1.08;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const x0 = cx - side * 0.5;
    const y0 = cy - side * 0.5;

    const dst = new Uint8Array(outSize * outSize * 4);
    for (let py = 0; py < outSize; py++) {
        for (let px = 0; px < outSize; px++) {
            let accR = 0;
            let accG = 0;
            let accB = 0;
            let accA = 0;
            for (const [ox, oy] of RGSS_OFFSETS) {
                const fx = x0 + ((px + 0.5 + ox) / outSize) * side;
                const fy = y0 + ((py + 0.5 + oy) / outSize) * side;
                const [r, g, b, a] = sampleBilinear(src, fx, fy);
                accR += r * a;
                accG += g * a;
                accB += b * a;
                accA += a;
            }
            const a = accA * 0.25;
            if (a < 0.002) continue;
            const idx = (py * outSize + px) * 4;
            dst[idx] = Math.round(clamp(accR / accA, 0, 1) * 255);
            dst[idx + 1] = Math.round(clamp(accG / accA, 0, 1) * 255);
            dst[idx + 2] = Math.round(clamp(accB / accA, 0, 1) * 255);
            dst[idx + 3] = Math.round(clamp(a, 0, 1) * 255);
        }
    }
    const png = encodeRgbaPng(outSize, outSize, dst);
    writeFileSync(outPath, png);
    console.log(`✓ Baked ${outPath} (${(png.length / 1024).toFixed(1)} KB)`);
}

function main() {
    const srcDir = join(process.cwd(), 'assets', 'snakes-src');
    const outDir = join(process.cwd(), 'public', 'snakes');
    mkdirSync(outDir, { recursive: true });

    console.log('Decoding 3D source sprites from assets/snakes-src...');
    const viperImg = decodePng(join(srcDir, 'viper-emerald.png'));
    const cobraImg = decodePng(join(srcDir, 'cobra-boss.png'));
    const kraitImg = decodePng(join(srcDir, 'krait-teal.png'));
    const strikeImg = decodePng(join(srcDir, 'head-strike.png'));

    const sprites: Record<SpeciesKey, SpriteMetrics> = {
        viper: analyzeSprite(viperImg, 0.15),
        cobra: analyzeSprite(cobraImg, 0.27), // Preserve entire flared gilded cobra hood 1:1
        krait: analyzeSprite(kraitImg, 0.15),
    };

    const splines = buildSerpentSplines(sprites);

    // Export cropped 256×256 open-jaw striking 3D head for Stage 1 gulp animation
    exportStrikeHead(strikeImg, join(outDir, 'head-strike.png'), 256);

    const themes: ThemeId[] = ['3077', 'retro', 'daybreak'];
    for (const theme of themes) {
        const t0 = Date.now();
        const rgba = renderThemeOverlay(splines, sprites, theme, 1024);
        const png = encodeRgbaPng(1024, 1024, rgba);
        const outPath = join(outDir, `serpents-${theme}.png`);
        writeFileSync(outPath, png);
        console.log(
            `✓ Baked ${outPath} (${(png.length / 1024).toFixed(1)} KB in ${((Date.now() - t0) / 1000).toFixed(2)}s)`,
        );
    }
}

main();
