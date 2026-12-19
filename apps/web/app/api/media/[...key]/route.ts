import { NextResponse } from 'next/server';
import {
    MAX_AVATAR_GLB_BYTES,
    isSafeAvatarGlbKey,
    validateGlbBuffer,
} from '@3077/protocol/r2Media';

interface R2ObjectBodyLike {
    body: ReadableStream;
    size?: number;
    httpMetadata?: {
        contentType?: string;
        contentEncoding?: string;
        cacheControl?: string;
    };
}

interface R2ReadBucketLike {
    get(key: string): Promise<R2ObjectBodyLike | null>;
}

// T3-C12: Only public prefixes (avatars/, clans/) are served here; replays/ are never public.
const SAFE_MEDIA_KEY_RE = /^(avatars|clans)\/[a-z0-9_-]+(\/[a-z0-9._-]+)+$/i;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

async function resolveR2Bucket(): Promise<R2ReadBucketLike | null> {
    try {
        const mod = await import('@opennextjs/cloudflare');
        const ctx = await mod.getCloudflareContext({ async: true });
        const env = (ctx?.env ?? {}) as { LUDO_ASSETS?: R2ReadBucketLike };
        return env.LUDO_ASSETS ?? null;
    } catch {
        return null;
    }
}

async function readStreamBounded(
    stream: ReadableStream,
    maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: 'too_large' }> {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
            total += chunk.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => {});
                return { ok: false, reason: 'too_large' };
            }
            chunks.push(chunk);
        }
    } finally {
        reader.releaseLock();
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
    }
    return { ok: true, bytes: out };
}

export async function GET(
    _request: Request,
    context: { params: Promise<{ key: string[] }> },
) {
    const { key: segments } = await context.params;
    const key = Array.isArray(segments) ? segments.join('/') : '';
    if (key.startsWith('replays/')) {
        return NextResponse.json({ error: 'Replay assets are private' }, { status: 403 });
    }
    if (!SAFE_MEDIA_KEY_RE.test(key) || key.includes('..')) {
        return NextResponse.json({ error: 'Invalid asset key' }, { status: 400 });
    }

    const isGlbKey = key.toLowerCase().endsWith('.glb');
    if (isGlbKey && !isSafeAvatarGlbKey(key)) {
        return NextResponse.json(
            { error: 'GLB models are permitted only under avatars/3d/<pilotId>/v<n>/*.glb' },
            { status: 400 },
        );
    }

    const bucket = await resolveR2Bucket();
    if (!bucket) {
        return NextResponse.json({ error: 'Object storage unavailable' }, { status: 503 });
    }

    const obj = await bucket.get(key);
    if (!obj) {
        return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
    }

    const rawType = (obj.httpMetadata?.contentType || '').toLowerCase().split(';')[0].trim();

    // Enforce binary + JSON structural validation for any .glb key OR model/gltf-binary metadata.
    // Never trust stored R2 Content-Type alone.
    if (isGlbKey || rawType === 'model/gltf-binary') {
        if (!isSafeAvatarGlbKey(key)) {
            return NextResponse.json(
                { error: 'model/gltf-binary is permitted only under avatars/3d/<pilotId>/v<n>/*.glb', code: 'INVALID_GLB_PATH' },
                { status: 415 },
            );
        }
        if (typeof obj.size === 'number' && obj.size > MAX_AVATAR_GLB_BYTES) {
            return NextResponse.json(
                { error: `GLB exceeds ${MAX_AVATAR_GLB_BYTES} byte limit`, code: 'FILE_TOO_LARGE' },
                { status: 413 },
            );
        }
        const read = await readStreamBounded(obj.body, MAX_AVATAR_GLB_BYTES);
        if (!read.ok) {
            return NextResponse.json(
                { error: `GLB exceeds ${MAX_AVATAR_GLB_BYTES} byte limit`, code: 'FILE_TOO_LARGE' },
                { status: 413 },
            );
        }
        const validation = validateGlbBuffer(read.bytes);
        if (!validation.ok) {
            const status = validation.code === 'FILE_TOO_LARGE' ? 413 : 415;
            return NextResponse.json(
                { error: validation.error, code: validation.code },
                { status },
            );
        }

        const headers = new Headers();
        headers.set('Content-Type', 'model/gltf-binary');
        headers.set('Content-Length', String(read.bytes.byteLength));
        headers.set(
            'Cache-Control',
            obj.httpMetadata?.cacheControl || 'public, max-age=31536000, immutable',
        );
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
        return new NextResponse(read.bytes.buffer as ArrayBuffer, { status: 200, headers });
    }

    const safeType = ALLOWED_IMAGE_MIMES.has(rawType) ? rawType : 'application/octet-stream';

    const headers = new Headers();
    headers.set('Content-Type', safeType);
    if (obj.httpMetadata?.contentEncoding) {
        headers.set('Content-Encoding', obj.httpMetadata.contentEncoding);
    }
    headers.set(
        'Cache-Control',
        obj.httpMetadata?.cacheControl || 'public, max-age=31536000, immutable',
    );
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");

    return new NextResponse(obj.body, { status: 200, headers });
}
