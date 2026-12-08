/**
 * Articulated 2-Part 3D Snake Baker (`scripts/bake-3d-snakes.mts`)
 *
 * Reads the 7 studio-3D source sprites from `assets/snakes-src/`:
 *   - Bodies: `viper-emerald.png`, `cobra-boss.png`, `krait-teal.png`
 *   - Articulated 3/4 Heads: `head-viper.png`, `head-krait.png`, `head-cobra.png`
 *   - Strike Head: `head-strike.png`
 *
 * Bakes per-theme tightly-cropped coiled 3D bodies (`S1..S7.png`, neck-to-tail
 * only so no flat top-down skull appears) AND cropped 3/4 sculpted head sprites
 * (`head-viper.png`, `head-krait.png`, `head-cobra.png`) with theme color grading
 * and soft grounded Gaussian AO shadows, plus `lib/snakesSpriteManifest.ts`.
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
    maxHalfWorld: number;
    samples: SampledPoint[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    headX: number;
    headY: number;
    headSize: number;
    headFlipX: boolean;
    headTiltDeg: number;
    snoutX: number;
    snoutY: number;
    faceDeg: number;
}

interface ManifestEntry {
    id: string;
    from: number;
    to: number;
    species: SpeciesKey;
    isBoss: boolean;
    /** Body sprite bounding box in 1000×1000 SVG board coordinates */
    x: number;
    y: number;
    width: number;
    height: number;
    pxWidth: number;
    pxHeight: number;
    pivotXPct: number;
    pivotYPct: number;
    /** Independent articulated 3/4 head placement in 1000×1000 SVG board coordinates */
    headX: number;
    headY: number;
    headSize: number;
    headPxSize: number;
    headFlipX: boolean;
    headTiltDeg: number;
    /** Snout tip for animated forked tongue */
    snoutX: number;
    snoutY: number;
    faceDeg: number;
    idleSec: number;
    idleDelaySec: number;
}

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v;
}

// ── Pure-Node PNG Decoder ────────────────────────────────────────────────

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
        throw new Error(`Unsupported PNG format in ${filePath}`);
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

// ── Species & Head Facing Config (All 7 Snakes Look Naturally Into Board) ─

const SPECIES_MAP: Record<
    string,
    { species: SpeciesKey; hueShift: number; flipX: boolean; tiltDeg: number }
> = {
    // S1: 20 -> 5 (head at left edge -> flip right to look inward across bottom tiles!)
    S1: { species: 'viper', hueShift: 0.0, flipX: true, tiltDeg: 6 },
    // S2: 23 -> 8 (head at col 3 -> flip right to look inward across center!)
    S2: { species: 'krait', hueShift: 0.0, flipX: true, tiltDeg: 4 },
    // S3: 65 -> 11 (Reared-up Gilded Boss Cobra owning center -> majestic down-left gaze!)
    S3: { species: 'cobra', hueShift: 0.0, flipX: false, tiltDeg: -4 },
    // S4: 68 -> 50 (head at col 8 -> natural down-left gaze toward center!)
    S4: { species: 'viper', hueShift: -0.05, flipX: false, tiltDeg: -6 },
    // S5: 81 -> 66 (head at left edge -> flip right to look inward!)
    S5: { species: 'viper', hueShift: 0.06, flipX: true, tiltDeg: 8 },
    // S6: 94 -> 70 (head at col 7 -> natural down-left gaze!)
    S6: { species: 'krait', hueShift: 0.03, flipX: false, tiltDeg: -5 },
    // S7: 96 -> 80 (head at col 5 -> natural down-left gaze!)
    S7: { species: 'viper', hueShift: -0.04, flipX: false, tiltDeg: -4 },
};

const IDLE_CADENCES: ReadonlyArray<{ sec: number; delay: number }> = [
    { sec: 3.1, delay: -0.5 },
    { sec: 3.7, delay: -1.4 },
    { sec: 4.3, delay: -0.2 }, // Boss Cobra regal sway
    { sec: 2.9, delay: -2.1 },
    { sec: 3.5, delay: -0.9 },
    { sec: 3.9, delay: -2.6 },
    { sec: 3.3, delay: -1.7 },
];

function buildSerpentSplines(sprites: Record<SpeciesKey, SpriteMetrics>): SerpentSpline[] {
    return SNAKES_SERPENTS.map((link) => {
        const cfg = SPECIES_MAP[link.id] ?? { species: 'viper', hueShift: 0, flipX: false, tiltDeg: 0 };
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

        // Thick, muscular coiled bodies matching the 3/4 sculpted heads seamlessly
        const targetTorsoHalfW = isBoss ? 18.5 : clamp(arcLen * 0.036, 11.8, 15.0);
        const worldPerSrcPx = targetTorsoHalfW / Math.max(1, sprite.torsoHalfW);
        const maxHalfWorld = sprite.torsoHalfW * 1.22 * worldPerSrcPx + 4;

        const s0 = samples[0]!;
        const headSize = isBoss ? 124 : 74;
        // Anchor head slightly above neck join (t=0) so the curved 3/4 neck seamlessly overlaps the body start
        const headX = s0.x;
        const headY = s0.y - (isBoss ? 26 : 12);
        const snoutOffsetX = cfg.flipX ? headSize * 0.34 : -headSize * 0.34;
        const snoutOffsetY = headSize * 0.06;
        const snoutX = headX + snoutOffsetX;
        const snoutY = headY + snoutOffsetY;
        const faceDeg = cfg.flipX ? 12 : 168;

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
        minX = Math.max(0, minX);
        minY = Math.max(0, minY);
        maxX = Math.min(SNAKES_SVG_SIZE, maxX);
        maxY = Math.min(SNAKES_SVG_SIZE, maxY);

        return {
            id: link.id,
            from: link.from,
            to: link.to,
            species: cfg.species,
            isBoss,
            hueShift: cfg.hueShift,
            worldPerSrcPx,
            totalArc: arcLen,
            maxHalfWorld,
            samples,
            minX,
            minY,
            maxX,
            maxY,
            headX,
            headY,
            headSize,
            headFlipX: cfg.flipX,
            headTiltDeg: cfg.tiltDeg,
            snoutX,
            snoutY,
            faceDeg,
        };
    });
}

// ── Separable Gaussian Blur ──────────────────────────────────────────────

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

/** Warp ONLY the neck-to-tail scaled body along the deep S-curve spline (no flat top-down skull). */
function evalBodyPixel(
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

    if (bestSeg === 0 && bestRawU < 0) return [0, 0, 0, 0];
    if (bestSeg === samples.length - 2 && bestRawU > 1) return [0, 0, 0, 0];
    if (bestDist2 > s.maxHalfWorld * s.maxHalfWorld) return [0, 0, 0, 0];

    const a = samples[bestSeg]!;
    const b = samples[bestSeg + 1]!;
    const cx = a.x + (b.x - a.x) * bestU;
    const cy = a.y + (b.y - a.y) * bestU;
    const nx = a.nx + (b.nx - a.nx) * bestU;
    const ny = a.ny + (b.ny - a.ny) * bestU;
    const nL = Math.hypot(nx, ny) || 1;
    const unx = nx / nL;
    const uny = ny / nL;
    const arc = a.arcLen + (b.arcLen - a.arcLen) * bestU;

    const frac = arc / Math.max(1e-4, s.totalArc);
    if (frac < 0 || frac > 1) return [0, 0, 0, 0];

    const signedLateral = (sx - cx) * unx + (sy - cy) * uny;
    const srcY = sprite.yNeck + frac * (sprite.yBottom - sprite.yNeck);
    const srcX = sprite.centerX + signedLateral / s.worldPerSrcPx;
    const [r, g, bCol, alpha] = sampleBilinear(sprite.img, srcX, srcY);
    // Softly feather the very first 2% at t=0 so the neck collar blends seamlessly under the 3/4 head
    const neckFade = frac < 0.025 ? frac / 0.025 : 1;
    return [r, g, bCol, alpha * neckFade];
}

function renderSingleBody(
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
                const [r, g, b, a] = evalBodyPixel(sx, sy, s, sprite);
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

/** Crop, color-grade, add subtle studio drop shadow, and export a square 3D head sprite. */
function exportCroppedHead(
    src: DecodedImage,
    outPath: string,
    outSize: number,
    theme: ThemeId | null,
    addShadow: boolean,
): void {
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
    const side = Math.max(1, maxX - minX + 1, maxY - minY + 1) * (addShadow ? 1.18 : 1.08);
    const x0 = (minX + maxX) * 0.5 - side * 0.5;
    const y0 = (minY + maxY) * 0.5 - side * 0.5;

    const fgR = new Float32Array(outSize * outSize);
    const fgG = new Float32Array(outSize * outSize);
    const fgB = new Float32Array(outSize * outSize);
    const fgA = new Float32Array(outSize * outSize);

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
                if (a <= 0.002) continue;
                const [gr, gg, gb] = theme ? gradeColor(r, g, b, 0, theme) : [r, g, b];
                accR += gr * a;
                accG += gg * a;
                accB += gb * a;
                accA += a;
            }
            const idx = py * outSize + px;
            fgR[idx] = accR * 0.25;
            fgG[idx] = accG * 0.25;
            fgB[idx] = accB * 0.25;
            fgA[idx] = accA * 0.25;
        }
    }

    const dst = new Uint8Array(outSize * outSize * 4);
    if (addShadow) {
        const blur = gaussianBlurAlpha(fgA, outSize, outSize, 8);
        const shStr = theme === 'daybreak' ? 0.34 : 0.62;
        for (let y = 0; y < outSize; y++) {
            for (let x = 0; x < outSize; x++) {
                const idx = y * outSize + x;
                const fa = fgA[idx]!;
                const cx = x - 5;
                const cy = y - 8;
                const sa = cx >= 0 && cy >= 0 && cx < outSize && cy < outSize ? blur[cy * outSize + cx]! * shStr : 0;
                const outA = fa + sa * (1 - fa);
                if (outA < 0.002) continue;
                const p = idx * 4;
                dst[p] = Math.round(clamp(fgR[idx]! / outA, 0, 1) * 255);
                dst[p + 1] = Math.round(clamp(fgG[idx]! / outA, 0, 1) * 255);
                dst[p + 2] = Math.round(clamp(fgB[idx]! / outA, 0, 1) * 255);
                dst[p + 3] = Math.round(clamp(outA, 0, 1) * 255);
            }
        }
    } else {
        for (let i = 0; i < outSize * outSize; i++) {
            const a = fgA[i]!;
            if (a < 0.002) continue;
            const p = i * 4;
            dst[p] = Math.round(clamp(fgR[i]! / a, 0, 1) * 255);
            dst[p + 1] = Math.round(clamp(fgG[i]! / a, 0, 1) * 255);
            dst[p + 2] = Math.round(clamp(fgB[i]! / a, 0, 1) * 255);
            dst[p + 3] = Math.round(clamp(a, 0, 1) * 255);
        }
    }

    const png = encodeRgbaPng(outSize, outSize, dst);
    writeFileSync(outPath, png);
}

function writeManifest(entries: readonly ManifestEntry[]): void {
    const outPath = join(process.cwd(), 'lib', 'snakesSpriteManifest.ts');
    const content = `/**
 * Auto-generated by \`scripts/bake-3d-snakes.mts\` — DO NOT EDIT BY HAND.
 * Exact SVG bounding boxes, intrinsic PNG dimensions, and independent 3/4 head
 * placements for each articulated 3D serpent.
 */

export type SnakeSpeciesKey = 'viper' | 'cobra' | 'krait';

export interface SnakeSpriteManifestEntry {
    readonly id: string;
    readonly from: number;
    readonly to: number;
    readonly species: SnakeSpeciesKey;
    readonly isBoss: boolean;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly pxWidth: number;
    readonly pxHeight: number;
    readonly pivotXPct: number;
    readonly pivotYPct: number;
    readonly headX: number;
    readonly headY: number;
    readonly headSize: number;
    readonly headPxSize: number;
    readonly headFlipX: boolean;
    readonly headTiltDeg: number;
    readonly snoutX: number;
    readonly snoutY: number;
    readonly faceDeg: number;
    readonly idleSec: number;
    readonly idleDelaySec: number;
}

export const SNAKES_SPRITE_MANIFEST: readonly SnakeSpriteManifestEntry[] = ${JSON.stringify(entries, null, 4)} as const;
`;
    writeFileSync(outPath, content);
    console.log(`✓ Wrote ${outPath} (${entries.length} articulated serpents)`);
}

function main() {
    const srcDir = join(process.cwd(), 'assets', 'snakes-src');
    const outDir = join(process.cwd(), 'public', 'snakes');
    mkdirSync(outDir, { recursive: true });

    console.log('Decoding 3D body & 3/4 head sprites from assets/snakes-src...');
    const viperBody = decodePng(join(srcDir, 'viper-emerald.png'));
    const cobraBody = decodePng(join(srcDir, 'cobra-boss.png'));
    const kraitBody = decodePng(join(srcDir, 'krait-teal.png'));
    const headViper = decodePng(join(srcDir, 'head-viper.png'));
    const headKrait = decodePng(join(srcDir, 'head-krait.png'));
    const headCobra = decodePng(join(srcDir, 'head-cobra.png'));
    const headStrike = decodePng(join(srcDir, 'head-strike.png'));

    const bodySprites: Record<SpeciesKey, SpriteMetrics> = {
        viper: analyzeSprite(viperBody, 0.16),
        cobra: analyzeSprite(cobraBody, 0.28),
        krait: analyzeSprite(kraitBody, 0.16),
    };

    const splines = buildSerpentSplines(bodySprites);
    exportCroppedHead(headStrike, join(outDir, 'head-strike.png'), 256, null, false);

    const manifest: ManifestEntry[] = [];
    const themes: ThemeId[] = ['3077', 'retro', 'daybreak'];

    for (const theme of themes) {
        const themeDir = join(outDir, theme);
        mkdirSync(themeDir, { recursive: true });
        let themeBytes = 0;
        const t0 = Date.now();

        // Export theme-graded 3/4 articulated heads
        exportCroppedHead(headViper, join(themeDir, 'head-viper.png'), 256, theme, true);
        exportCroppedHead(headKrait, join(themeDir, 'head-krait.png'), 256, theme, true);
        exportCroppedHead(headCobra, join(themeDir, 'head-cobra.png'), 320, theme, true);

        splines.forEach((s, idx) => {
            const rendered = renderSingleBody(s, bodySprites[s.species], theme, 1024);
            const png = encodeRgbaPng(rendered.pxWidth, rendered.pxHeight, rendered.rgba);
            writeFileSync(join(themeDir, `${s.id}.png`), png);
            themeBytes += png.length;

            if (theme === '3077') {
                const pivotSample = s.samples[Math.floor(s.samples.length * 0.42)] ?? s.samples[0]!;
                const pivotXPct = clamp(((pivotSample.x - rendered.svgX) / rendered.svgW) * 100, 10, 90);
                const pivotYPct = clamp(((pivotSample.y - rendered.svgY) / rendered.svgH) * 100, 10, 90);
                const cadence = IDLE_CADENCES[idx] ?? { sec: 3.4, delay: -1.0 };

                manifest.push({
                    id: s.id,
                    from: s.from,
                    to: s.to,
                    species: s.species,
                    isBoss: s.isBoss,
                    x: Number(rendered.svgX.toFixed(2)),
                    y: Number(rendered.svgY.toFixed(2)),
                    width: Number(rendered.svgW.toFixed(2)),
                    height: Number(rendered.svgH.toFixed(2)),
                    pxWidth: rendered.pxWidth,
                    pxHeight: rendered.pxHeight,
                    pivotXPct: Number(pivotXPct.toFixed(1)),
                    pivotYPct: Number(pivotYPct.toFixed(1)),
                    headX: Number(s.headX.toFixed(1)),
                    headY: Number(s.headY.toFixed(1)),
                    headSize: s.headSize,
                    headPxSize: s.isBoss ? 320 : 256,
                    headFlipX: s.headFlipX,
                    headTiltDeg: s.headTiltDeg,
                    snoutX: Number(s.snoutX.toFixed(1)),
                    snoutY: Number(s.snoutY.toFixed(1)),
                    faceDeg: s.faceDeg,
                    idleSec: cadence.sec,
                    idleDelaySec: cadence.delay,
                });
            }
        });

        console.log(
            `✓ Baked ${theme} (7 bodies + 3 articulated 3/4 heads, ${(themeBytes / 1024).toFixed(1)} KB bodies in ${((Date.now() - t0) / 1000).toFixed(2)}s)`,
        );
    }

    writeManifest(manifest);
}

main();
