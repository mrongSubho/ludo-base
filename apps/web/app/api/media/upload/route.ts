import { NextResponse } from 'next/server';
import { requireSessionWallet, serviceDb } from '@3077/server/serverAuth';
import {
    MAX_MEDIA_UPLOAD_BYTES,
    buildAvatarMediaKey,
    buildClanBannerKey,
    detectImageMime,
    extForMime,
    resolveR2AssetUrl,
    sha256Hex,
    type R2BucketLike,
} from '@3077/protocol/r2Media';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveR2Bucket(): Promise<R2BucketLike | null> {
    try {
        const mod = await import('@opennextjs/cloudflare');
        const ctx = await mod.getCloudflareContext({ async: true });
        const env = (ctx?.env ?? {}) as { LUDO_ASSETS?: R2BucketLike };
        return env.LUDO_ASSETS ?? null;
    } catch {
        return null;
    }
}

export async function POST(request: Request) {
    const wallet = await requireSessionWallet(request, { scope: 'app' });
    if (!wallet) {
        return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    // T3-C12: Reject oversized payloads BEFORE buffering multipart formData.
    const contentLength = Number(request.headers.get('content-length') || '0');
    if (Number.isFinite(contentLength) && contentLength > 614_400) {
        return NextResponse.json(
            { error: 'Upload exceeds 600 KB multipart limit', code: 'FILE_TOO_LARGE' },
            { status: 413 },
        );
    }

    const bucket = await resolveR2Bucket();
    if (!bucket) {
        return NextResponse.json(
            { error: 'Object storage is not configured in this environment', code: 'R2_UNAVAILABLE' },
            { status: 503 },
        );
    }

    let formData: FormData;
    try {
        formData = await request.formData();
    } catch {
        return NextResponse.json({ error: 'Expected multipart/form-data' }, { status: 400 });
    }

    const kind = String(formData.get('kind') || 'avatar').trim();
    if (kind !== 'avatar' && kind !== 'clan_banner') {
        return NextResponse.json({ error: 'Invalid media kind' }, { status: 400 });
    }

    const clanId = String(formData.get('clanId') || '').trim();
    if (kind === 'clan_banner') {
        if (!UUID_RE.test(clanId)) {
            return NextResponse.json({ error: 'Valid clanId UUID required for clan_banner' }, { status: 400 });
        }
        // T3-C12: Verify commander/officer role in clan_members to close clan_banner IDOR.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- clan_members role check
        const { data: member } = await (serviceDb() as any)
            .from('clan_members')
            .select('role')
            .eq('clan_id', clanId)
            .eq('wallet_address', wallet)
            .maybeSingle();
        if (!member || !['commander', 'officer'].includes(member.role)) {
            return NextResponse.json({ error: 'Only clan commanders or officers may upload banners' }, { status: 403 });
        }
    }

    const file = formData.get('file');
    if (!(file instanceof Blob)) {
        return NextResponse.json({ error: 'Missing file field' }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_MEDIA_UPLOAD_BYTES) {
        return NextResponse.json(
            {
                error: `File size must be between 1 byte and ${MAX_MEDIA_UPLOAD_BYTES} bytes (512 KB)`,
                code: 'FILE_TOO_LARGE',
            },
            { status: 413 },
        );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = detectImageMime(bytes);
    if (!mime) {
        return NextResponse.json(
            { error: 'Unsupported image format. Only PNG, JPEG, and WebP are allowed.', code: 'INVALID_IMAGE' },
            { status: 415 },
        );
    }

    const hash = await sha256Hex(bytes);
    const ext = extForMime(mime);
    const key =
        kind === 'clan_banner'
            ? buildClanBannerKey(clanId, hash, ext)
            : buildAvatarMediaKey(wallet, hash, ext);

    await bucket.put(key, bytes, {
        httpMetadata: {
            contentType: mime,
            cacheControl: 'public, max-age=31536000, immutable',
        },
        customMetadata: {
            uploader: wallet,
            kind,
        },
    });

    const ref = `r2:${key}`;
    return NextResponse.json({
        ok: true,
        key,
        ref,
        url: resolveR2AssetUrl(ref),
        contentType: mime,
        size: bytes.byteLength,
    });
}
