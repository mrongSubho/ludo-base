import { NextResponse } from 'next/server';

interface R2ObjectBodyLike {
    body: ReadableStream;
    httpMetadata?: {
        contentType?: string;
        contentEncoding?: string;
        cacheControl?: string;
    };
}

interface R2ReadBucketLike {
    get(key: string): Promise<R2ObjectBodyLike | null>;
}

// T3-C12: Only public image prefixes (avatars/, clans/) are served here; replays/ are never public.
const SAFE_MEDIA_KEY_RE = /^(avatars|clans)\/[a-z0-9_-]+(\/[a-z0-9._-]+)+$/i;
const ALLOWED_SERVE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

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

    const bucket = await resolveR2Bucket();
    if (!bucket) {
        return NextResponse.json({ error: 'Object storage unavailable' }, { status: 503 });
    }

    const obj = await bucket.get(key);
    if (!obj) {
        return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
    }

    const rawType = (obj.httpMetadata?.contentType || '').toLowerCase().split(';')[0].trim();
    const safeType = ALLOWED_SERVE_MIMES.has(rawType) ? rawType : 'application/octet-stream';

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
