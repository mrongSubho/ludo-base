/**
 * Per-Snake Photorealistic 3D Sprite-to-Spline Baker (`scripts/bake-3d-snakes.mts`)
 *
 * Reads the 4 studio-3D source sprites from `assets/snakes-src/`
 * (`viper-emerald.png`, `cobra-boss.png`, `krait-teal.png`, `head-strike.png`)
 * and warps each of the 7 `SNAKES_SERPENTS` from `lib/engine/snakes.ts` into its
 * own tightly-cropped transparent 3D sprite per theme so every serpent animates
 * independently (idle breathing/sway, proximity agitation, strike lunge).
 *
 * Outputs:
 *   - `public/snakes/{3077,retro,daybreak}/S1.png ... S7.png`
 *   - `public/snakes/head-strike.png` (256×256 open-jaw 3D viper head)
 *   - `lib/snakesSpriteManifest.ts` (exact SVG bboxes, pivots, snout coords)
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
    from: number;
    to: number;
    species: SpeciesKey;
    isBoss: boolean;
    hueShift: number;
    worldPerSrcPx: number;
    totalArc: number;
    headArc: number;
    maxHalfWorld: number;
    samples: SampledPoint[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    snoutX: number;
    snoutY: number;
    headX: number;
    headY: number;
    faceDeg: number;
}

interface ManifestEntry {
    id: string;
    from: number;
    to: number;
    isBoss: boolean;
    /** Bounding box in 1000×1000 SVG board coordinates */
    x: number;
    y: number;
    width: number;
    height: number;
    /** Intrinsic PNG pixel dimensions */
    pxWidth: number;
    pxHeight: number;
    /** Transform origin (% within the cropped sprite box) anchored near neck/upper torso */
    pivotXPct: number;
    pivotYPct: number;
    /** Snout tip in 1000×1000 SVG board coordinates (for animated forked tongue) */
    snoutX: number;
    snoutY: number;
    /** Head center in 1000×1000 SVG board coordinates (for eye glint / warning aura) */
    headX: number;
    headY: number;
    /** Head facing direction in degrees (0 = right, -90 = up) */
    faceDeg: number;
    /** Non-syncing prime-like idle sway duration in seconds */
    idleSec: number;
    /** Staggered animation delay in seconds */
    idleDelaySec: number;
}

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

// ── Pure-Node PNG Decoder (8-bit RGB/RGBA, All 5 Filters) ────────────────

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

    const cornerAlpha = rgba[3]!;
    const cornerLum = (rgba[0]! + rgba[1]! + rgba[2]!) / 3;
    if (cornerAlpha > 240 && cornerLum > 235) {
        keyWhiteBackdrop(width, height, rgba);
    }

    return { width, height, rgba };
}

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
        return Math.min(r, g, b) > 224 && Math.max(r, g, b) - Math.min(r, g, b) < 24;
    };

    const enqueue = (idx: number) => {
        if (visited[idx] || !isBackdrop(idx)) return;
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
}

// ── Pure-Node PNG Encoder ────────────────────────────────────────────────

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
        raw[rowOut] = 1;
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

// ── Build Exact Spline Lookup Structures (7 Snakes) ──────────────────────

const SPECIES_MAP: Record<string, { species: SpeciesKey; hueShift: number }> = {
    S1: { species: 'viper', hueShift: 0.0 },
    S2: { species: 'krait', hueShift: 0.0 },
    S3: { species: 'cobra', hueShift: 0.0 }, // 62 -> 11 Gilded Boss Cobra
    S4: { species: 'viper', hueShift: -0.05 },
    S5: { species: 'viper', hueShift: 0.06 },
    S6: { species: 'krait', hueShift: 0.03 },
    S7: { species: 'viper', hueShift: -0.04 },
};

const IDLE_CADENCES: ReadonlyArray<{ sec: number; delay: number }> = [
    { sec: 4.1, delay: -0.6 },
    { sec: 4.7, delay: -1.9 },
    { sec: 5.3, delay: -0.3 }, // Boss Cobra slower regal breath
    { sec: 3.9, delay: -2.4 },
    { sec: 4.5, delay: -1.1 },
    { sec: 5.1, delay: -3.2 },
    { sec: 4.3, delay: -1.5 },
];

function buildSerpentSplines(sprites: Record<SpeciesKey, SpriteMetrics>): SerpentSpline[] {
    return SNAKES_SERPENTS.map((link) => {
        const cfg = SPECIES_MAP[link.id] ?? { species: 'viper', hueShift: 0 };
        const isBoss = link.id === 'S3';
        const sprite = sprites[cfg.species];
        const segments = computeSnakesCubicBezier(link);
        const count = isBoss ? 260 : 180;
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

        const targetTorsoHalfW = isBoss ? 16.5 : clamp(arcLen * 0.04, 9.8, 14.2);
        const worldPerSrcPx = targetTorsoHalfW / Math.max(1, sprite.torsoHalfW);
        const rawHeadArc = (sprite.yNeck - sprite.yTop) * worldPerSrcPx;
        const headArc = Math.min(rawHeadArc, arcLen * 0.30);
        const maxHalfWorld = sprite.maxHalfW * worldPerSrcPx + 4;

        const s0 = samples[0]!;
        const leadLen = Math.min(26, headArc * 0.42);
        const snoutX = s0.x - s0.tx * leadLen;
        const snoutY = s0.y - s0.ty * leadLen;
        const faceDeg = (Math.atan2(-s0.ty, -s0.tx) * 180) / Math.PI;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        const pad = maxHalfWorld + 22;
        for (const s of samples) {
            if (s.x - pad < minX) minX = s.x - pad;
            if (s.y - pad < minY) minY = s.y - pad;
            if (s.x + pad > maxX) maxX = s.x + pad;
            if (s.y + pad > maxY) maxY = s.y + pad;
        }
        minX = Math.max(0, Math.min(minX, snoutX - pad));
        minY = Math.max(0, Math.min(minY, snoutY - pad));
        maxX = Math.min(SNAKES_SVG_SIZE, Math.max(maxX, snoutX + pad));
        maxY = Math.min(SNAKES_SVG_SIZE, Math.max(maxY, snoutY + pad));

        return {
            id: link.id,
            from: link.from,
            to: link.to,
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
            snoutX,
            snoutY,
            headX: s0.x,
            headY: s0.y,
            faceDeg,
        };
    });
}

// ── Separable Gaussian Blur for Soft Grounded AO Shadow ──────────────────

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
                acc += src[row + clamp(x + k, 0, width - 1)]! * kernel[k + radius]!;
            }
            tmp[row + x] = acc;
        }
    }

    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            let acc = 0;
            for (let k = -radius; k <= radius; k++) {
                acc += tmp[clamp(y + k, 0, height - 1) * width + x]! * kernel[k + radius]!;
            }
            out[y * width + x] = acc;
        }
    }
    return out;
}

function gradeColor(
    r: number,
    g: number,
    b: number,
    hueShift: number,
    theme: ThemeId,
): [number, number, number] {
    let rr = r;
    let gg = g;
    let bb = b;
    if (hueShift !== 0) {
        rr = clamp(rr + hueShift * 0.22 * g, 0, 1);
        bb = clamp(bb - hueShift * 0.18 * g, 0, 1);
    }
    if (theme === 'retro') {
        rr = clamp((rr - 0.5) * 1.07 + 0.5, 0, 1);
        gg = clamp((gg - 0.5) * 1.08 + 0.51, 0, 1);
        bb = clamp((bb - 0.5) * 1.08 + 0.52, 0, 1);
    } else if (theme === 'daybreak') {
        rr = clamp(rr * 1.06 + 0.02, 0, 1);
        gg = clamp(gg * 1.03 + 0.015, 0, 1);
        bb = clamp(bb * 0.96 + 0.005, 0, 1);
    } else {
        rr = clamp((rr - 0.5) * 1.05 + 0.5, 0, 1);
        gg = clamp((gg - 0.5) * 1.06 + 0.505, 0, 1);
        bb = clamp((bb - 0.5) * 1.05 + 0.5, 0, 1);
    }
    return [rr, gg, bb];
}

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

    const s0 = samples[0]!;
    const leadLen = Math.min(26, s.headArc * 0.42);
    const leadX = s0.x - s0.tx * leadLen;
    const leadY = s0.y - s0.ty * leadLen;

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

    if (bestSeg === -1 && bestRawU < 0) return [0, 0, 0, 0];
    if (bestSeg === samples.length - 2 && bestRawU > 1) return [0, 0, 0, 0];
    if (bestDist2 > s.maxHalfWorld * s.maxHalfWorld) return [0, 0, 0, 0];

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
        const frac = arc / Math.max(1e-4, headMappedArc);
        srcY = sprite.yTop + frac * (sprite.yNeck - sprite.yTop);
    } else {
        const frac = (arc - headMappedArc) / Math.max(1e-4, totalMappedArc - headMappedArc);
        if (frac > 1.0) return [0, 0, 0, 0];
        srcY = sprite.yNeck + frac * (sprite.yBottom - sprite.yNeck);
    }

    const srcX = sprite.centerX + signedLateral / s.worldPerSrcPx;
    return sampleBilinear(sprite.img, srcX, srcY);
}

/** Render a single snake into its tightly-cropped RGBA buffer at board resolution `boardPx` (1024). */
function renderSingleSnake(
    s: SerpentSpline,
    sprite: SpriteMetrics,
    theme: ThemeId,
    boardPx = 1024,
): {
    rgba: Uint8Array;
    pxWidth: number;
    pxHeight: number;
    svgX: number;
    svgY: number;
    svgW: number;
    svgH: number;
} {
    const scale = SNAKES_SVG_SIZE / boardPx;
    const pxMinX = Math.max(0, Math.floor(s.minX / scale));
    const pxMinY = Math.max(0, Math.floor(s.minY / scale));
    const pxMaxX = Math.min(boardPx - 1, Math.ceil(s.maxX / scale));
    const pxMaxY = Math.min(boardPx - 1, Math.ceil(s.maxY / scale));

    const w = Math.max(1, pxMaxX - pxMinX + 1);
    const h = Math.max(1, pxMaxY - pxMinY + 1);
    const fgR = new Float32Array(w * h);
    const fgG = new Float32Array(w * h);
    const fgB = new Float32Array(w * h);
    const fgA = new Float32Array(w * h);

    for (let ly = 0; ly < h; ly++) {
        const py = pxMinY + ly;
        for (let lx = 0; lx < w; lx++) {
            const px = pxMinX + lx;
            let accR = 0;
            let accG = 0;
            let accB = 0;
            let accA = 0;

            for (let si = 0; si < 4; si++) {
                const [ox, oy] = RGSS_OFFSETS[si]!;
                const sx = (px + 0.5 + ox) * scale;
                const sy = (py + 0.5 + oy) * scale;
                const [r, g, b, a] = evalSnakePixel(sx, sy, s, sprite);
                if (a <= 0.002) continue;
                const [gr, gg, gb] = gradeColor(r, g, b, s.hueShift, theme);
                accR += gr * a;
                accG += gg * a;
                accB += gb * a;
                accA += a;
            }

            const idx = ly * w + lx;
            fgR[idx] = accR * 0.25;
            fgG[idx] = accG * 0.25;
            fgB[idx] = accB * 0.25;
            fgA[idx] = accA * 0.25;
        }
    }

    const castBlur = gaussianBlurAlpha(fgA, w, h, 9);
    const contactBlur = gaussianBlurAlpha(fgA, w, h, 3);
    const castStrength = theme === 'daybreak' ? 0.34 : theme === 'retro' ? 0.56 : 0.62;
    const contactStrength = theme === 'daybreak' ? 0.38 : 0.68;

    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const idx = y * w + x;
            const fa = fgA[idx]!;
            const cx = x - 6;
            const cy = y - 9;
            const castA = cx >= 0 && cy >= 0 && cx < w && cy < h ? castBlur[cy * w + cx]! * castStrength : 0;
            const ax = x - 1;
            const ay = y - 2;
            const aoA = ax >= 0 && ay >= 0 && ax < w && ay < h ? contactBlur[ay * w + ax]! * contactStrength : 0;
            const shadowA = Math.min(0.88, Math.max(castA, aoA));
            const outA = fa + shadowA * (1 - fa);
            if (outA < 0.002) continue;
            const p = idx * 4;
            out[p] = Math.round(clamp(fgR[idx]! / outA, 0, 1) * 255);
            out[p + 1] = Math.round(clamp(fgG[idx]! / outA, 0, 1) * 255);
            out[p + 2] = Math.round(clamp(fgB[idx]! / outA, 0, 1) * 255);
            out[p + 3] = Math.round(clamp(outA, 0, 1) * 255);
        }
    }

    return {
        rgba: out,
        pxWidth: w,
        pxHeight: h,
        svgX: pxMinX * scale,
        svgY: pxMinY * scale,
        svgW: w * scale,
        svgH: h * scale,
    };
}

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
    const side = Math.max(1, maxX - minX + 1, maxY - minY + 1) * 1.08;
    const x0 = (minX + maxX) * 0.5 - side * 0.5;
    const y0 = (minY + maxY) * 0.5 - side * 0.5;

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

function writeManifest(entries: readonly ManifestEntry[]): void {
    const outPath = join(process.cwd(), 'lib', 'snakesSpriteManifest.ts');
    const content = `/**
 * Auto-generated by \`scripts/bake-3d-snakes.mts\` — DO NOT EDIT BY HAND.
 * Exact SVG bounding boxes, intrinsic PNG dimensions, and head/snout pivots
 * for each individually animated 3D serpent sprite.
 */

export interface SnakeSpriteManifestEntry {
    readonly id: string;
    readonly from: number;
    readonly to: number;
    readonly isBoss: boolean;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly pxWidth: number;
    readonly pxHeight: number;
    readonly pivotXPct: number;
    readonly pivotYPct: number;
    readonly snoutX: number;
    readonly snoutY: number;
    readonly headX: number;
    readonly headY: number;
    readonly faceDeg: number;
    readonly idleSec: number;
    readonly idleDelaySec: number;
}

export const SNAKES_SPRITE_MANIFEST: readonly SnakeSpriteManifestEntry[] = ${JSON.stringify(entries, null, 4)} as const;
`;
    writeFileSync(outPath, content);
    console.log(`✓ Wrote ${outPath} (${entries.length} serpents)`);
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
        cobra: analyzeSprite(cobraImg, 0.27),
        krait: analyzeSprite(kraitImg, 0.15),
    };

    const splines = buildSerpentSplines(sprites);
    exportStrikeHead(strikeImg, join(outDir, 'head-strike.png'), 256);

    const manifest: ManifestEntry[] = [];
    const themes: ThemeId[] = ['3077', 'retro', 'daybreak'];

    for (const theme of themes) {
        const themeDir = join(outDir, theme);
        mkdirSync(themeDir, { recursive: true });
        let themeBytes = 0;
        const t0 = Date.now();

        splines.forEach((s, idx) => {
            const rendered = renderSingleSnake(s, sprites[s.species], theme, 1024);
            const png = encodeRgbaPng(rendered.pxWidth, rendered.pxHeight, rendered.rgba);
            writeFileSync(join(themeDir, `${s.id}.png`), png);
            themeBytes += png.length;

            if (theme === '3077') {
                // Anchor transform-origin near the mid-torso (~35% along spine) for natural breathing sway
                const pivotSample = s.samples[Math.floor(s.samples.length * 0.35)] ?? s.samples[0]!;
                const pivotXPct = clamp(((pivotSample.x - rendered.svgX) / rendered.svgW) * 100, 10, 90);
                const pivotYPct = clamp(((pivotSample.y - rendered.svgY) / rendered.svgH) * 100, 10, 90);
                const cadence = IDLE_CADENCES[idx] ?? { sec: 4.4, delay: -1.0 };

                manifest.push({
                    id: s.id,
                    from: s.from,
                    to: s.to,
                    isBoss: s.isBoss,
                    x: Number(rendered.svgX.toFixed(2)),
                    y: Number(rendered.svgY.toFixed(2)),
                    width: Number(rendered.svgW.toFixed(2)),
                    height: Number(rendered.svgH.toFixed(2)),
                    pxWidth: rendered.pxWidth,
                    pxHeight: rendered.pxHeight,
                    pivotXPct: Number(pivotXPct.toFixed(1)),
                    pivotYPct: Number(pivotYPct.toFixed(1)),
                    snoutX: Number(s.snoutX.toFixed(1)),
                    snoutY: Number(s.snoutY.toFixed(1)),
                    headX: Number(s.headX.toFixed(1)),
                    headY: Number(s.headY.toFixed(1)),
                    faceDeg: Number(s.faceDeg.toFixed(1)),
                    idleSec: cadence.sec,
                    idleDelaySec: cadence.delay,
                });
            }
        });

        console.log(
            `✓ Baked ${theme} (${splines.length} snakes, ${(themeBytes / 1024).toFixed(1)} KB total in ${((Date.now() - t0) / 1000).toFixed(2)}s)`,
        );
    }

    writeManifest(manifest);
}

main();
