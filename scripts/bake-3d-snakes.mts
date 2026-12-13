/**
 * Seamless Nano Banana 3D Snake Baker (`scripts/bake-3d-snakes.mts`)
 *
 * Reads the 7 complete, seamless studio-3D snake PNGs from `assets/snakes-complete/`
 * (`S1.png` .. `S7.png`) + `assets/snakes-src/head-strike.png`, preserves 100% of
 * their native proportions (ZERO warping, ZERO stretching), computes the exact
 * rigid similarity transform (uniform scale + slight angle) to anchor each snake's
 * head on `link.from` and tail on `link.to`, bakes soft grounded Gaussian shadows
 * and per-theme color grades (`3077`, `retro`, `daybreak`), and outputs:
 *   - `public/snakes/{3077,retro,daybreak}/S1.png ... S7.png`
 *   - `public/snakes/head-strike.png`
 *   - `lib/snakesSpriteManifest.ts`
 *   - `/tmp/snakes-board-check.png` (visual verification composite on dark 10×10 grid)
 *
 * Run: node --import tsx scripts/bake-3d-snakes.mts
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import {
    SNAKES_LADDERS,
    SNAKES_SERPENTS,
    SNAKES_SVG_SIZE,
    tileToSvgCenter,
} from '@3077/engine/engine/snakes';

type ThemeId = '3077' | 'retro' | 'daybreak';

interface DecodedImage {
    width: number;
    height: number;
    rgba: Uint8Array;
}

interface AnchorSpec {
    /** Normalized [0..1] head center inside the tightly cropped snake sprite */
    uHead: number;
    vHead: number;
    /** Normalized [0..1] tail tip inside the tightly cropped snake sprite */
    uTail: number;
    vTail: number;
    /** Normalized [0..1] snout tip for intermittent tongue flick */
    uSnout: number;
    vSnout: number;
    /** Tongue base facing angle (degrees) in sprite local space */
    localFaceDeg: number;
    /** Optional scale boost (1.0 = exact head-to-tail match) */
    scaleBoost?: number;
    /** Optional gentle vertical amplitude compression (e.g. 0.65 for shallow 5×2 S-wave) */
    aspectY?: number;
    /** Optional neutral gray-white backdrop threshold (default 224; lower strips soft studio shadows) */
    bgMinLum?: number;
    /** Optional subtle board-unit offset for head anchor inside `from` tile (e.g. keep tile number clear) */
    headOffsetX?: number;
    headOffsetY?: number;
    /** Max output pixel dimension (512 for regular, 640 for Boss Cobra) */
    maxPx: number;
}

interface ManifestEntry {
    id: string;
    from: number;
    to: number;
    isBoss: boolean;
    /** Center X, Y in 1000×1000 SVG board coordinates */
    cx: number;
    cy: number;
    /** Uniformly scaled width & height in 1000×1000 SVG board coordinates (100% native aspect ratio) */
    width: number;
    height: number;
    /** Rigid rotation in degrees aligning sprite head->tail onto tile.from->tile.to */
    rotateDeg: number;
    /** Intrinsic PNG pixel dimensions */
    pxWidth: number;
    pxHeight: number;
    /** Head & snout coordinates in 1000×1000 SVG board space */
    headX: number;
    headY: number;
    snoutX: number;
    snoutY: number;
    faceDeg: number;
    idleSec: number;
    idleDelaySec: number;
}

// Exact head, tail, and snout anchor coordinates inside each tightly-cropped slender PNG
// (`assets/snakes-final/s1.png` .. `s7.png`). Every snake sits at exact 1.0× scale: head on `from`, tail tip on `to`!
const ANCHORS: Record<string, AnchorSpec> = {
    S1: { uHead: 0.08, vHead: 0.22, uTail: 0.99, vTail: 0.80, uSnout: 0.01, vSnout: 0.20, localFaceDeg: 170, scaleBoost: 1.0, maxPx: 560 },
    S2: { uHead: 0.04, vHead: 0.05, uTail: 0.995, vTail: 0.99, uSnout: 0.005, vSnout: 0.02, localFaceDeg: 215, scaleBoost: 1.0, bgMinLum: 165, maxPx: 560 },
    S3: { uHead: 0.075, vHead: 0.50, uTail: 0.995, vTail: 0.56, uSnout: 0.005, vSnout: 0.55, localFaceDeg: 170, headOffsetX: 20, headOffsetY: 18, scaleBoost: 1.0, maxPx: 760 },
    S4: { uHead: 0.08, vHead: 0.08, uTail: 0.99, vTail: 0.98, uSnout: 0.02, vSnout: 0.02, localFaceDeg: 225, scaleBoost: 1.0, maxPx: 512 },
    S5: { uHead: 0.07, vHead: 0.08, uTail: 0.99, vTail: 0.98, uSnout: 0.01, vSnout: 0.04, localFaceDeg: 210, scaleBoost: 1.0, maxPx: 560 },
    S6: { uHead: 0.06, vHead: 0.07, uTail: 0.99, vTail: 0.99, uSnout: 0.01, vSnout: 0.01, localFaceDeg: 225, scaleBoost: 1.0, maxPx: 560 },
    S7: { uHead: 0.93, vHead: 0.13, uTail: 0.01, vTail: 0.88, uSnout: 0.99, vSnout: 0.10, localFaceDeg: -20, scaleBoost: 1.0, maxPx: 560 },
};

const IDLE_CADENCES: ReadonlyArray<{ sec: number; delay: number }> = [
    { sec: 3.3, delay: -0.5 },
    { sec: 3.9, delay: -1.4 },
    { sec: 4.5, delay: -0.2 }, // Boss Cobra regal sway
    { sec: 3.1, delay: -2.1 },
    { sec: 3.7, delay: -0.9 },
    { sec: 4.1, delay: -2.6 },
    { sec: 3.5, delay: -1.7 },
];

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

function decodePng(filePath: string, bgMinLum = 224): DecodedImage {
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
        keyWhiteBackdrop(width, height, rgba, bgMinLum);
    }

    return { width, height, rgba };
}

function keyWhiteBackdrop(width: number, height: number, rgba: Uint8Array, bgMinLum = 224): void {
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
        const sat = Math.max(r, g, b) - minC;
        return minC > bgMinLum && sat < (bgMinLum < 200 ? 20 : 24);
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

    // Anti-alias edge defringing: softly feather & de-halo 2px white matte border so zero white fringe shows on dark boards
    for (let pass = 0; pass < 2; pass++) {
        const toSoften: number[] = [];
        for (let y = 1; y < height - 1; y++) {
            for (let x = 1; x < width - 1; x++) {
                const idx = y * width + x;
                const p = idx * 4;
                if (rgba[p + 3]! === 0) continue;
                const touchesBg =
                    rgba[(idx - 1) * 4 + 3]! === 0 ||
                    rgba[(idx + 1) * 4 + 3]! === 0 ||
                    rgba[(idx - width) * 4 + 3]! === 0 ||
                    rgba[(idx + width) * 4 + 3]! === 0;
                if (!touchesBg) continue;
                const r = rgba[p]!;
                const g = rgba[p + 1]!;
                const b = rgba[p + 2]!;
                const minC = Math.min(r, g, b);
                const sat = Math.max(r, g, b) - minC;
                const edgeMin = Math.min(190, bgMinLum - 25);
                if (minC > edgeMin && sat < (bgMinLum < 200 ? 26 : 35)) {
                    toSoften.push(idx);
                }
            }
        }
        for (const idx of toSoften) {
            const p = idx * 4;
            const lum = (rgba[p]! + rgba[p + 1]! + rgba[p + 2]!) / 3;
            const cutLum = Math.min(218, bgMinLum - 6);
            if (lum > cutLum) {
                rgba[p + 3] = 0;
            } else {
                const keep = clamp((cutLum + 12 - lum) / 48, 0.08, 0.85);
                rgba[p] = Math.round(rgba[p]! * 0.72);
                rgba[p + 1] = Math.round(rgba[p + 1]! * 0.72);
                rgba[p + 2] = Math.round(rgba[p + 2]! * 0.72);
                rgba[p + 3] = Math.round(rgba[p + 3]! * keep);
            }
        }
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

function gradeColor(r: number, g: number, b: number, theme: ThemeId): [number, number, number] {
    if (theme === 'retro') {
        return [
            clamp((r - 0.5) * 1.07 + 0.5, 0, 1),
            clamp((g - 0.5) * 1.08 + 0.51, 0, 1),
            clamp((b - 0.5) * 1.08 + 0.52, 0, 1),
        ];
    }
    if (theme === 'daybreak') {
        return [
            clamp(r * 1.05 + 0.015, 0, 1),
            clamp(g * 1.02 + 0.01, 0, 1),
            clamp(b * 0.96 + 0.005, 0, 1),
        ];
    }
    return [
        clamp((r - 0.5) * 1.04 + 0.5, 0, 1),
        clamp((g - 0.5) * 1.05 + 0.505, 0, 1),
        clamp((b - 0.5) * 1.04 + 0.5, 0, 1),
    ];
}

const RGSS_OFFSETS: ReadonlyArray<[number, number]> = [
    [-0.25, -0.125],
    [0.25, 0.125],
    [-0.125, 0.25],
    [0.125, -0.25],
];

/** Find tight opaque bounding box of a PNG. */
function findTightBounds(img: DecodedImage): { minX: number; minY: number; maxX: number; maxY: number } {
    const { width, height, rgba } = img;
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
    return { minX, minY, maxX, maxY };
}

/**
 * Downsample a tightly-cropped snake PNG preserving 100% native aspect ratio,
 * adding soft grounded Gaussian cast shadow + contact AO with padding.
 */
function bakeCleanSprite(
    src: DecodedImage,
    bounds: { minX: number; minY: number; maxX: number; maxY: number },
    maxPx: number,
    theme: ThemeId | null,
    addShadow: boolean,
    aspectY = 1.0,
): { rgba: Uint8Array; pxWidth: number; pxHeight: number; padFracX: number; padFracY: number } {
    const bw = Math.max(1, bounds.maxX - bounds.minX + 1);
    const bh = Math.max(1, bounds.maxY - bounds.minY + 1);
    const effH = bh * aspectY;
    const padPx = addShadow ? 18 : 6;
    const innerMax = maxPx - padPx * 2;
    const scale = innerMax / Math.max(bw, effH);
    const innerW = Math.max(1, Math.round(bw * scale));
    const innerH = Math.max(1, Math.round(effH * scale));
    const outW = innerW + padPx * 2;
    const outH = innerH + padPx * 2;

    const fgR = new Float32Array(outW * outH);
    const fgG = new Float32Array(outW * outH);
    const fgB = new Float32Array(outW * outH);
    const fgA = new Float32Array(outW * outH);

    for (let py = 0; py < outH; py++) {
        const ly = py - padPx;
        if (ly < -1 || ly > innerH + 1) continue;
        for (let px = 0; px < outW; px++) {
            const lx = px - padPx;
            if (lx < -1 || lx > innerW + 1) continue;

            let accR = 0;
            let accG = 0;
            let accB = 0;
            let accA = 0;
            for (const [ox, oy] of RGSS_OFFSETS) {
                const fx = bounds.minX + ((lx + 0.5 + ox) / innerW) * bw;
                const fy = bounds.minY + ((ly + 0.5 + oy) / innerH) * bh;
                if (fx < bounds.minX || fx > bounds.maxX || fy < bounds.minY || fy > bounds.maxY) continue;
                const [r, g, b, a] = sampleBilinear(src, fx, fy);
                if (a <= 0.002) continue;
                const [gr, gg, gb] = theme ? gradeColor(r, g, b, theme) : [r, g, b];
                accR += gr * a;
                accG += gg * a;
                accB += gb * a;
                accA += a;
            }
            const idx = py * outW + px;
            fgR[idx] = accR * 0.25;
            fgG[idx] = accG * 0.25;
            fgB[idx] = accB * 0.25;
            fgA[idx] = accA * 0.25;
        }
    }

    const dst = new Uint8Array(outW * outH * 4);
    if (addShadow) {
        const castBlur = gaussianBlurAlpha(fgA, outW, outH, 10);
        const contactBlur = gaussianBlurAlpha(fgA, outW, outH, 3);
        const castStr = theme === 'daybreak' ? 0.34 : 0.62;
        const aoStr = theme === 'daybreak' ? 0.38 : 0.68;

        for (let y = 0; y < outH; y++) {
            for (let x = 0; x < outW; x++) {
                const idx = y * outW + x;
                const fa = fgA[idx]!;
                const cx = x - 6;
                const cy = y - 10;
                const castA = cx >= 0 && cy >= 0 && cx < outW && cy < outH ? castBlur[cy * outW + cx]! * castStr : 0;
                const ax = x - 1;
                const ay = y - 2;
                const aoA = ax >= 0 && ay >= 0 && ax < outW && ay < outH ? contactBlur[ay * outW + ax]! * aoStr : 0;
                const sa = Math.min(0.86, Math.max(castA, aoA));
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
        for (let i = 0; i < outW * outH; i++) {
            const a = fgA[i]!;
            if (a < 0.002) continue;
            const p = i * 4;
            dst[p] = Math.round(clamp(fgR[i]! / a, 0, 1) * 255);
            dst[p + 1] = Math.round(clamp(fgG[i]! / a, 0, 1) * 255);
            dst[p + 2] = Math.round(clamp(fgB[i]! / a, 0, 1) * 255);
            dst[p + 3] = Math.round(clamp(a, 0, 1) * 255);
        }
    }

    return {
        rgba: dst,
        pxWidth: outW,
        pxHeight: outH,
        padFracX: padPx / outW,
        padFracY: padPx / outH,
    };
}

/** Render a visual verification board composite (/tmp/snakes-board-check.png) so we inspect exact placement. */
function renderBoardPreview(
    manifest: readonly ManifestEntry[],
    bakedSprites: Record<string, DecodedImage>,
): void {
    const size = 1024;
    const rgba = new Uint8Array(size * size * 4);
    const tilePx = size / 10;

    // 1. Dark CNC 10×10 checkerboard tiles
    for (let y = 0; y < size; y++) {
        const r = Math.min(9, Math.floor(y / tilePx));
        const inY = y - r * tilePx;
        for (let x = 0; x < size; x++) {
            const c = Math.min(9, Math.floor(x / tilePx));
            const inX = x - c * tilePx;
            const p = (y * size + x) * 4;
            const border = inX < 2 || inY < 2 || inX > tilePx - 2 || inY > tilePx - 2;
            const alt = (r + c) % 2 === 1;
            if (border) {
                rgba[p] = 15; rgba[p + 1] = 19; rgba[p + 2] = 25; rgba[p + 3] = 255;
            } else if (r === 0 && c === 0) {
                // Tile 100 gold finish
                rgba[p] = 74; rgba[p + 1] = 56; rgba[p + 2] = 20; rgba[p + 3] = 255;
            } else if (r === 9 && c === 0) {
                // Tile 1 emerald start
                rgba[p] = 22; rgba[p + 1] = 54; rgba[p + 2] = 44; rgba[p + 3] = 255;
            } else if (alt) {
                rgba[p] = 24; rgba[p + 1] = 30; rgba[p + 2] = 38; rgba[p + 3] = 255;
            } else {
                rgba[p] = 32; rgba[p + 1] = 39; rgba[p + 2] = 49; rgba[p + 3] = 255;
            }
        }
    }

    // 2. Draw crisp cyan ladders
    const drawLine = (x0: number, y0: number, x1: number, y1: number, thickness: number, col: [number, number, number]) => {
        const minX = Math.max(0, Math.floor(Math.min(x0, x1) - thickness));
        const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1) + thickness));
        const minY = Math.max(0, Math.floor(Math.min(y0, y1) - thickness));
        const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1) + thickness));
        const abx = x1 - x0;
        const aby = y1 - y0;
        const ab2 = abx * abx + aby * aby || 1;
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const t = clamp(((x - x0) * abx + (y - y0) * aby) / ab2, 0, 1);
                const d = Math.hypot(x - (x0 + abx * t), y - (y0 + aby * t));
                if (d <= thickness) {
                    const p = (y * size + x) * 4;
                    rgba[p] = col[0]; rgba[p + 1] = col[1]; rgba[p + 2] = col[2]; rgba[p + 3] = 255;
                }
            }
        }
    };

    const sScale = size / SNAKES_SVG_SIZE;
    for (const l of SNAKES_LADDERS) {
        const a = tileToSvgCenter(l.from);
        const b = tileToSvgCenter(l.to);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * 14;
        const ny = (dx / len) * 14;
        drawLine((a.x + nx) * sScale, (a.y + ny) * sScale, (b.x + nx) * sScale, (b.y + ny) * sScale, 3.2, [56, 210, 240]);
        drawLine((a.x - nx) * sScale, (a.y - ny) * sScale, (b.x - nx) * sScale, (b.y - ny) * sScale, 3.2, [56, 210, 240]);
    }

    // 3. Composite all 7 rigid-placed seamless Nano Banana 3D snakes
    for (const m of manifest) {
        const spr = bakedSprites[m.id];
        if (!spr) continue;
        const cx = m.cx * sScale;
        const cy = m.cy * sScale;
        const w = m.width * sScale;
        const h = m.height * sScale;
        const rad = (-m.rotateDeg * Math.PI) / 180;
        const cosR = Math.cos(rad);
        const sinR = Math.sin(rad);
        const radius = Math.hypot(w * 0.5, h * 0.5) + 2;
        const minX = Math.max(0, Math.floor(cx - radius));
        const maxX = Math.min(size - 1, Math.ceil(cx + radius));
        const minY = Math.max(0, Math.floor(cy - radius));
        const maxY = Math.min(size - 1, Math.ceil(cy + radius));

        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const dx = x - cx;
                const dy = y - cy;
                const lx = dx * cosR - dy * sinR;
                const ly = dx * sinR + dy * cosR;
                const u = lx / w + 0.5;
                const v = ly / h + 0.5;
                if (u < 0 || u > 1 || v < 0 || v > 1) continue;
                const [sr, sg, sb, sa] = sampleBilinear(spr, u * (spr.width - 1), v * (spr.height - 1));
                if (sa < 0.004) continue;
                const p = (y * size + x) * 4;
                const inv = 1 - sa;
                rgba[p] = Math.round(sr * 255 * sa + rgba[p]! * inv);
                rgba[p + 1] = Math.round(sg * 255 * sa + rgba[p + 1]! * inv);
                rgba[p + 2] = Math.round(sb * 255 * sa + rgba[p + 2]! * inv);
            }
        }
    }

    const qaPng = encodeRgbaPng(size, size, rgba);
    writeFileSync('/tmp/snakes-board-check.png', qaPng);
    console.log('✓ Wrote visual verification preview /tmp/snakes-board-check.png');
}

function writeManifest(entries: readonly ManifestEntry[]): void {
    const outPath = join(process.cwd(), 'packages', 'design-tokens', 'src', 'snakesSpriteManifest.ts');
    const content = `/**
 * Auto-generated by \`scripts/bake-3d-snakes.mts\` — DO NOT EDIT BY HAND.
 * Exact rigid similarity placements (100% native aspect ratio, zero warping)
 * for all 7 seamless Nano Banana 3D snake sprites.
 */

export interface SnakeSpriteManifestEntry {
    readonly id: string;
    readonly from: number;
    readonly to: number;
    readonly isBoss: boolean;
    readonly cx: number;
    readonly cy: number;
    readonly width: number;
    readonly height: number;
    readonly rotateDeg: number;
    readonly pxWidth: number;
    readonly pxHeight: number;
    readonly headX: number;
    readonly headY: number;
    readonly snoutX: number;
    readonly snoutY: number;
    readonly faceDeg: number;
    readonly idleSec: number;
    readonly idleDelaySec: number;
}

export const SNAKES_SPRITE_MANIFEST: readonly SnakeSpriteManifestEntry[] = ${JSON.stringify(entries, null, 4)} as const;
`;
    writeFileSync(outPath, content);
    console.log(`✓ Wrote ${outPath} (${entries.length} seamless 3D snakes)`);
}

function main() {
    const completeDir = join(process.cwd(), 'assets', 'snakes-final');
    const outDir = join(process.cwd(), 'public', 'snakes');
    mkdirSync(outDir, { recursive: true });

    console.log('Decoding 7 slender Nano Banana 3D snake PNGs from assets/snakes-final/...');
    const decoded: Record<string, { img: DecodedImage; bounds: ReturnType<typeof findTightBounds> }> = {};
    for (const link of SNAKES_SERPENTS) {
        const anchor = ANCHORS[link.id]!;
        const img = decodePng(join(completeDir, `${link.id.toLowerCase()}.png`), anchor.bgMinLum ?? 224);
        decoded[link.id] = { img, bounds: findTightBounds(img) };
    }

    // Refresh open-jaw strike head
    const strikeImg = decodePng(join(completeDir, 'head-strike.png'));
    const strikeBaked = bakeCleanSprite(strikeImg, findTightBounds(strikeImg), 256, null, false);
    writeFileSync(join(outDir, 'head-strike.png'), encodeRgbaPng(strikeBaked.pxWidth, strikeBaked.pxHeight, strikeBaked.rgba));

    const manifest: ManifestEntry[] = [];
    const previewSprites: Record<string, DecodedImage> = {};
    const themes: ThemeId[] = ['3077', 'retro', 'daybreak'];

    for (const theme of themes) {
        const themeDir = join(outDir, theme);
        mkdirSync(themeDir, { recursive: true });
        // Clean old unused articulated head files
        for (const old of ['head-viper.png', 'head-krait.png', 'head-cobra.png']) {
            rmSync(join(themeDir, old), { force: true });
        }

        let themeBytes = 0;
        const t0 = Date.now();

        SNAKES_SERPENTS.forEach((link, idx) => {
            const entry = decoded[link.id]!;
            const anchor = ANCHORS[link.id]!;
            const baked = bakeCleanSprite(entry.img, entry.bounds, anchor.maxPx, theme, true, anchor.aspectY ?? 1.0);
            const png = encodeRgbaPng(baked.pxWidth, baked.pxHeight, baked.rgba);
            writeFileSync(join(themeDir, `${link.id}.png`), png);
            themeBytes += png.length;

            if (theme === '3077') {
                previewSprites[link.id] = {
                    width: baked.pxWidth,
                    height: baked.pxHeight,
                    rgba: baked.rgba,
                };

                // Map normalized tight-crop anchors into padded sprite coordinates
                const mapU = (u: number) => baked.padFracX + u * (1 - 2 * baked.padFracX);
                const mapV = (v: number) => baked.padFracY + v * (1 - 2 * baked.padFracY);
                const uh = mapU(anchor.uHead);
                const vh = mapV(anchor.vHead);
                const ut = mapU(anchor.uTail);
                const vt = mapV(anchor.vTail);
                const us = mapU(anchor.uSnout);
                const vs = mapV(anchor.vSnout);

                // Native pixel vector from head to tail inside baked sprite
                const svx = (ut - uh) * baked.pxWidth;
                const svy = (vt - vh) * baked.pxHeight;
                const sLen = Math.hypot(svx, svy) || 1;
                const sAng = Math.atan2(svy, svx);

                // Target board vector from link.from tile center (+ optional offset to keep tile number clear) to link.to tile center
                const rawHead = tileToSvgCenter(link.from);
                const pHead = {
                    x: rawHead.x + (anchor.headOffsetX ?? 0),
                    y: rawHead.y + (anchor.headOffsetY ?? 0),
                };
                const pTail = tileToSvgCenter(link.to);
                const tvx = pTail.x - pHead.x;
                const tvy = pTail.y - pHead.y;
                const tLen = Math.hypot(tvx, tvy) || 1;
                const tAng = Math.atan2(tvy, tvx);

                // Exact rigid similarity transform (100% uniform scale, zero aspect distortion!)
                const uniformScale = (tLen / sLen) * (anchor.scaleBoost ?? 1.0);
                const rotRad = tAng - sAng;
                const rotDeg = (rotRad * 180) / Math.PI;
                const width = baked.pxWidth * uniformScale;
                const height = baked.pxHeight * uniformScale;

                // Solve sprite center (cx, cy) so sprite's head anchor lands EXACTLY on pHead
                const hOffX = (uh - 0.5) * width;
                const hOffY = (vh - 0.5) * height;
                const cosR = Math.cos(rotRad);
                const sinR = Math.sin(rotRad);
                const rotHOffX = hOffX * cosR - hOffY * sinR;
                const rotHOffY = hOffX * sinR + hOffY * cosR;
                const cx = pHead.x - rotHOffX;
                const cy = pHead.y - rotHOffY;

                // Compute world snout coordinates for animated forked tongue
                const sOffX = (us - 0.5) * width;
                const sOffY = (vs - 0.5) * height;
                const snoutX = cx + (sOffX * cosR - sOffY * sinR);
                const snoutY = cy + (sOffX * sinR + sOffY * cosR);

                const cadence = IDLE_CADENCES[idx] ?? { sec: 3.6, delay: -1.0 };

                manifest.push({
                    id: link.id,
                    from: link.from,
                    to: link.to,
                    isBoss: link.id === 'S3',
                    cx: Number(cx.toFixed(2)),
                    cy: Number(cy.toFixed(2)),
                    width: Number(width.toFixed(2)),
                    height: Number(height.toFixed(2)),
                    rotateDeg: Number(rotDeg.toFixed(2)),
                    pxWidth: baked.pxWidth,
                    pxHeight: baked.pxHeight,
                    headX: Number(pHead.x.toFixed(1)),
                    headY: Number(pHead.y.toFixed(1)),
                    snoutX: Number(snoutX.toFixed(1)),
                    snoutY: Number(snoutY.toFixed(1)),
                    faceDeg: Number((anchor.localFaceDeg + rotDeg).toFixed(1)),
                    idleSec: cadence.sec,
                    idleDelaySec: cadence.delay,
                });
            }
        });

        console.log(
            `✓ Baked ${theme} (7 seamless 3D snakes, ${(themeBytes / 1024).toFixed(1)} KB total in ${((Date.now() - t0) / 1000).toFixed(2)}s)`,
        );
    }

    writeManifest(manifest);
    renderBoardPreview(manifest, previewSprites);
}

main();
