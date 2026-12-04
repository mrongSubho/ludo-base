/**
 * Cloudflare R2 Object Storage helpers for Ludo 3077:
 *  - Replay archival keys + gzip compression (Web Streams CompressionStream)
 *  - Magic-byte image validation (PNG/JPEG/WebP, max 512 KB)
 *  - Content-hashed keys for player avatars and clan banners
 *  - `r2:<key>` reference resolution against NEXT_PUBLIC_ASSETS_BASE_URL (or same-origin `/api/media`)
 */

export const MAX_MEDIA_UPLOAD_BYTES = 512 * 1024; // 512 KB
export const DEFAULT_ASSETS_BASE_URL = '/api/media';

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export interface R2PutOptionsLike {
    httpMetadata?: {
        contentType?: string;
        contentEncoding?: string;
        cacheControl?: string;
    };
    customMetadata?: Record<string, string>;
}

export interface R2BucketLike {
    put(
        key: string,
        value: ArrayBuffer | ArrayBufferView | ReadableStream | string,
        options?: R2PutOptionsLike,
    ): Promise<unknown>;
    get?(key: string): Promise<unknown>;
}

/**
 * Inspect raw magic bytes rather than trusting client-supplied Content-Type.
 */
export function detectImageMime(bytes: Uint8Array): SupportedImageMime | null {
    if (!bytes || bytes.byteLength < 12) return null;

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
    ) {
        return 'image/png';
    }

    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }

    // WebP: "RIFF" .... "WEBP"
    if (
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    ) {
        return 'image/webp';
    }

    return null;
}

export function extForMime(mime: SupportedImageMime): 'png' | 'jpg' | 'webp' {
    switch (mime) {
        case 'image/png':
            return 'png';
        case 'image/jpeg':
            return 'jpg';
        case 'image/webp':
            return 'webp';
    }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const copy = bytes.slice().buffer as ArrayBuffer;
    const digest = await crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

export function buildReplayArchiveKey(matchId: string, now: Date = new Date()): string {
    const cleanId = matchId.trim().toLowerCase().replace(/[^0-9a-f-]/g, '');
    const yyyy = now.getUTCFullYear();
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    return `replays/${yyyy}-${mm}/${cleanId}.json.gz`;
}

export function buildAvatarMediaKey(
    wallet: string,
    hashHex: string,
    ext: 'png' | 'jpg' | 'webp',
): string {
    const cleanWallet = wallet.trim().toLowerCase().replace(/[^0-9a-fx]/g, '');
    const shortHash = hashHex.slice(0, 12).toLowerCase();
    return `avatars/${cleanWallet}/${shortHash}.${ext}`;
}

export function buildClanBannerKey(
    clanId: string,
    hashHex: string,
    ext: 'png' | 'jpg' | 'webp',
): string {
    const cleanClan = clanId.trim().toLowerCase().replace(/[^0-9a-f-]/g, '');
    const shortHash = hashHex.slice(0, 12).toLowerCase();
    return `clans/${cleanClan}/banner-${shortHash}.${ext}`;
}

const SAFE_R2_KEY_RE = /^(avatars|clans|replays)\/[a-z0-9_-]+(\/[a-z0-9._-]+)+$/i;

export function resolveR2AssetUrl(
    ref: string | null | undefined,
    baseUrl?: string,
): string | null {
    if (!ref || !ref.startsWith('r2:')) return null;
    const key = ref.slice(3).replace(/^\/+/, '');
    if (!SAFE_R2_KEY_RE.test(key) || key.includes('..')) return null;
    const envBase =
        typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_ASSETS_BASE_URL?.trim()
            ? process.env.NEXT_PUBLIC_ASSETS_BASE_URL.trim()
            : undefined;
    const rawBase = (baseUrl && baseUrl.trim()) || envBase || DEFAULT_ASSETS_BASE_URL;
    const cleanBase = rawBase.replace(/\/+$/, '');
    return `${cleanBase}/${key}`;
}

/**
 * Gzip-compress a JSON-serializable payload using native Web Streams
 * CompressionStream (works identically in Cloudflare Workers and Node 20+).
 */
export async function gzipJsonBytes(data: unknown): Promise<Uint8Array> {
    const jsonBytes = new TextEncoder().encode(JSON.stringify(data));
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    void writer.write(jsonBytes);
    void writer.close();

    const reader = cs.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
            chunks.push(value);
            total += value.byteLength;
        }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
    }
    return out;
}
