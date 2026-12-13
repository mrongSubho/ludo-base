import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_MEDIA_UPLOAD_BYTES,
    buildAvatarMediaKey,
    buildClanBannerKey,
    buildReplayArchiveKey,
    detectImageMime,
    extForMime,
    gzipJsonBytes,
    resolveR2AssetUrl,
    sha256Hex,
} from '@3077/protocol/r2Media';
import { isDirectImage, resolveAvatarImageUrl } from '@3077/protocol/avatars';

test('detectImageMime: accepts valid PNG, JPEG, and WebP magic bytes and rejects non-images', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    const webp = new Uint8Array([
        0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const plainText = new TextEncoder().encode('plain-text-not-an-image');

    assert.equal(detectImageMime(png), 'image/png');
    assert.equal(extForMime('image/png'), 'png');
    assert.equal(detectImageMime(jpg), 'image/jpeg');
    assert.equal(extForMime('image/jpeg'), 'jpg');
    assert.equal(detectImageMime(webp), 'image/webp');
    assert.equal(extForMime('image/webp'), 'webp');
    assert.equal(detectImageMime(plainText), null);
    assert.equal(MAX_MEDIA_UPLOAD_BYTES, 512 * 1024);
});

test('R2 key builders and URL resolution work cleanly with avatars.ts', async () => {
    const hash = await sha256Hex(new TextEncoder().encode('ludo-3077-avatar'));
    assert.equal(hash.length, 64);

    const sampleWallet = '0x' + 'ab'.repeat(20);
    const avatarKey = buildAvatarMediaKey(sampleWallet, hash, 'webp');
    assert.match(avatarKey, /^avatars\/0x[a-f0-9]{40}\/[0-9a-f]{12}\.webp$/);

    const clanKey = buildClanBannerKey('11111111-1111-4111-8111-111111111111', hash, 'png');
    assert.match(clanKey, /^clans\/11111111-1111-4111-8111-111111111111\/banner-[0-9a-f]{12}\.png$/);

    const replayKey = buildReplayArchiveKey('22222222-2222-4222-8222-222222222222', new Date('2026-12-04T00:00:00Z'));
    assert.equal(replayKey, 'replays/2026-12/22222222-2222-4222-8222-222222222222.json.gz');

    const ref = `r2:${avatarKey}`;
    assert.equal(isDirectImage(ref), true);
    assert.equal(resolveR2AssetUrl(ref), `/api/media/${avatarKey}`);
    assert.equal(resolveR2AssetUrl(ref, '/cdn/'), `/cdn/${avatarKey}`);
    assert.equal(resolveAvatarImageUrl(ref, '/cdn'), `/cdn/${avatarKey}`);
    assert.equal(resolveR2AssetUrl('r2:unknown/bad-prefix/file.png'), null);
});

test('gzipJsonBytes produces valid gzip-header bytes', async () => {
    const gz = await gzipJsonBytes({ matchId: 'm1', moves: [1, 2, 3] });
    assert.equal(gz[0], 0x1f);
    assert.equal(gz[1], 0x8b);
    assert.ok(gz.byteLength > 10);
});
