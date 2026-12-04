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

const SAFE_MEDIA_KEY_RE = /^(avatars|clans|replays)\/[a-z0-9_-]+(\/[a-z0-9._-]+)+$/i;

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

    const headers = new Headers();
    headers.set('Content-Type', obj.httpMetadata?.contentType || 'application/octet-stream');
    if (obj.httpMetadata?.contentEncoding) {
        headers.set('Content-Encoding', obj.httpMetadata.contentEncoding);
    }
    headers.set(
        'Cache-Control',
        obj.httpMetadata?.cacheControl || 'public, max-age=31536000, immutable',
    );
    headers.set('X-Content-Type-Options', 'nosniff');

    return new NextResponse(obj.body, { status: 200, headers });
}
