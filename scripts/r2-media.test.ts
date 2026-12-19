import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ALLOWED_GLB_EXTENSIONS,
    GLB_CHUNK_BIN,
    GLB_CHUNK_JSON,
    GLB_MAGIC_UINT32,
    GLB_STRUCTURAL_LIMITS,
    MAX_AVATAR_GLB_BYTES,
    MAX_GLB_JSON_CHUNK_BYTES,
    MAX_MEDIA_UPLOAD_BYTES,
    buildAvatar3DModelKey,
    buildAvatarMediaKey,
    buildClanBannerKey,
    buildReplayArchiveKey,
    detectGlbMime,
    detectImageMime,
    extForMime,
    gzipJsonBytes,
    isSafeAvatarGlbKey,
    resolveR2AssetUrl,
    sha256Hex,
    validateGlbBuffer,
} from '@3077/protocol/r2Media';
import { isDirectImage, resolveAvatarImageUrl } from '@3077/protocol/avatars';

function pad4(bytes: Uint8Array, padByte: number): Uint8Array {
    const rem = bytes.byteLength % 4;
    if (rem === 0) return bytes;
    const out = new Uint8Array(bytes.byteLength + (4 - rem));
    out.set(bytes, 0);
    out.fill(padByte, bytes.byteLength);
    return out;
}

function buildTestGlb(doc: Record<string, unknown>, binData?: Uint8Array): Uint8Array {
    const jsonRaw = new TextEncoder().encode(JSON.stringify(doc));
    const jsonPadded = pad4(jsonRaw, 0x20); // JSON chunk pads with ASCII spaces
    const binPadded = binData ? pad4(binData, 0x00) : null;

    const totalLength = 12 + 8 + jsonPadded.byteLength + (binPadded ? 8 + binPadded.byteLength : 0);
    const out = new Uint8Array(totalLength);
    const view = new DataView(out.buffer);
    view.setUint32(0, GLB_MAGIC_UINT32, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, totalLength, true);

    let offset = 12;
    view.setUint32(offset, jsonPadded.byteLength, true);
    view.setUint32(offset + 4, GLB_CHUNK_JSON, true);
    offset += 8;
    out.set(jsonPadded, offset);
    offset += jsonPadded.byteLength;

    if (binPadded) {
        view.setUint32(offset, binPadded.byteLength, true);
        view.setUint32(offset + 4, GLB_CHUNK_BIN, true);
        offset += 8;
        out.set(binPadded, offset);
    }
    return out;
}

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

test('GLB key helpers enforce strict avatars/3d/<pilotId>/v<n>/*.glb scoping', () => {
    const key = buildAvatar3DModelKey('pilot-aegis', 1);
    assert.equal(key, 'avatars/3d/pilot-aegis/v1/bust.glb');
    assert.equal(isSafeAvatarGlbKey(key), true);
    assert.equal(isSafeAvatarGlbKey('avatars/3d/pilot-aria/v2/lod1.glb'), true);

    assert.equal(isSafeAvatarGlbKey('avatars/0xabc/deadbeef.glb'), false);
    assert.equal(isSafeAvatarGlbKey('clans/1111/banner.glb'), false);
    assert.equal(isSafeAvatarGlbKey('avatars/3d/pilot-aegis/v0/bust.glb'), false);
    assert.equal(isSafeAvatarGlbKey('avatars/3d/pilot-aegis/v1/../bust.glb'), false);
    assert.equal(isSafeAvatarGlbKey('avatars/3d/pilot-aegis/v1/bust.png'), false);
    assert.equal(isSafeAvatarGlbKey('replays/2026-12/match.glb'), false);
});

test('validateGlbBuffer accepts valid minimal GLB 2.0 with allowlisted extension and morph targets', () => {
    const glb = buildTestGlb(
        {
            asset: { version: '2.0' },
            extensionsUsed: ['EXT_meshopt_compression'],
            buffers: [{ byteLength: 16 }],
            nodes: [{ name: 'head', mesh: 0 }],
            materials: [{ name: 'mat_skin' }],
            meshes: [
                {
                    name: 'HeadMesh',
                    extras: { targetNames: ['eyeBlinkLeft', 'jawOpen'] },
                    primitives: [{ attributes: { POSITION: 0 }, targets: [{ POSITION: 1 }, { POSITION: 2 }] }],
                },
            ],
        },
        new Uint8Array(16),
    );

    assert.equal(detectGlbMime(glb), 'model/gltf-binary');
    const res = validateGlbBuffer(glb);
    assert.equal(res.ok, true);
    if (res.ok) {
        assert.equal(res.mime, 'model/gltf-binary');
        assert.equal(res.summary.meshCount, 1);
        assert.equal(res.summary.maxMorphTargets, 2);
        assert.deepEqual(res.summary.targetNames, ['eyeBlinkLeft', 'jawOpen']);
    }
});

test('validateGlbBuffer rejects malformed headers, oversized files, external URIs, and disallowed extensions', () => {
    // 1. Truncated / bad magic / wrong version / length mismatch
    const shortRes = validateGlbBuffer(new Uint8Array(4));
    assert.equal(shortRes.ok, false);
    if (!shortRes.ok) assert.equal(shortRes.code, 'INVALID_HEADER');

    const badMagic = buildTestGlb({ asset: { version: '2.0' } });
    badMagic[0] = 0x58;
    const badMagicRes = validateGlbBuffer(badMagic);
    assert.equal(badMagicRes.ok, false);
    if (!badMagicRes.ok) assert.equal(badMagicRes.code, 'BAD_MAGIC');

    const badVer = buildTestGlb({ asset: { version: '2.0' } });
    new DataView(badVer.buffer).setUint32(4, 1, true);
    const badVerRes = validateGlbBuffer(badVer);
    assert.equal(badVerRes.ok, false);
    if (!badVerRes.ok) assert.equal(badVerRes.code, 'UNSUPPORTED_VERSION');

    const badLen = buildTestGlb({ asset: { version: '2.0' } });
    new DataView(badLen.buffer).setUint32(8, badLen.byteLength + 4, true);
    const badLenRes = validateGlbBuffer(badLen);
    assert.equal(badLenRes.ok, false);
    if (!badLenRes.ok) assert.equal(badLenRes.code, 'LENGTH_MISMATCH');

    // 2. Oversized file (> MAX_AVATAR_GLB_BYTES)
    const oversized = new Uint8Array(MAX_AVATAR_GLB_BYTES + 1);
    const overRes = validateGlbBuffer(oversized);
    assert.equal(overRes.ok, false);
    if (!overRes.ok) assert.equal(overRes.code, 'FILE_TOO_LARGE');

    // 3. Oversized JSON chunk (> MAX_GLB_JSON_CHUNK_BYTES)
    const hugeJson = buildTestGlb({
        asset: { version: '2.0' },
        extras: { pad: 'x'.repeat(MAX_GLB_JSON_CHUNK_BYTES) },
    });
    const hugeJsonRes = validateGlbBuffer(hugeJson);
    assert.equal(hugeJsonRes.ok, false);
    if (!hugeJsonRes.ok) assert.equal(hugeJsonRes.code, 'CHUNK_TOO_LARGE');

    // 4. Trailing bytes after BIN chunk
    const valid = buildTestGlb({ asset: { version: '2.0' } }, new Uint8Array(4));
    const trailing = new Uint8Array(valid.byteLength + 4);
    trailing.set(valid, 0);
    new DataView(trailing.buffer).setUint32(8, trailing.byteLength, true);
    const trailingRes = validateGlbBuffer(trailing);
    assert.equal(trailingRes.ok, false);
    if (!trailingRes.ok) assert.equal(trailingRes.code, 'INVALID_CHUNK');

    // 5. External & data URIs forbidden on buffers[] and images[]
    for (const uri of ['https://evil.example/a.bin', 'data:application/octet-stream;base64,AA==', '../secret.bin']) {
        const bufUri = buildTestGlb({ asset: { version: '2.0' }, buffers: [{ byteLength: 4, uri }] }, new Uint8Array(4));
        const r1 = validateGlbBuffer(bufUri);
        assert.equal(r1.ok, false);
        if (!r1.ok) assert.equal(r1.code, 'EXTERNAL_URI_FORBIDDEN');

        const imgUri = buildTestGlb({ asset: { version: '2.0' }, images: [{ uri }] });
        const r2 = validateGlbBuffer(imgUri);
        assert.equal(r2.ok, false);
        if (!r2.ok) assert.equal(r2.code, 'EXTERNAL_URI_FORBIDDEN');
    }

    // 6. Disallowed extensions (both extensionsUsed and extensionsRequired)
    const badExtUsed = buildTestGlb({ asset: { version: '2.0' }, extensionsUsed: ['VENDOR_unknown_exec'] });
    const rExt1 = validateGlbBuffer(badExtUsed);
    assert.equal(rExt1.ok, false);
    if (!rExt1.ok) assert.equal(rExt1.code, 'EXTENSION_NOT_ALLOWED');

    const badExtReq = buildTestGlb({ asset: { version: '2.0' }, extensionsRequired: ['KHR_lights_punctual'] });
    const rExt2 = validateGlbBuffer(badExtReq);
    assert.equal(rExt2.ok, false);
    if (!rExt2.ok) assert.equal(rExt2.code, 'EXTENSION_NOT_ALLOWED');

    // 7. Missing BIN chunk when buffers[] declared
    const noBin = buildTestGlb({ asset: { version: '2.0' }, buffers: [{ byteLength: 4 }] });
    const rNoBin = validateGlbBuffer(noBin);
    assert.equal(rNoBin.ok, false);
    if (!rNoBin.ok) assert.equal(rNoBin.code, 'MISSING_BIN_CHUNK');

    // 8. Structural limits exceeded
    const tooManyMats = buildTestGlb({
        asset: { version: '2.0' },
        materials: Array.from({ length: GLB_STRUCTURAL_LIMITS.maxMaterials + 1 }, () => ({})),
    });
    const rMat = validateGlbBuffer(tooManyMats);
    assert.equal(rMat.ok, false);
    if (!rMat.ok) assert.equal(rMat.code, 'LIMIT_EXCEEDED');

    const tooManyTargets = buildTestGlb({
        asset: { version: '2.0' },
        meshes: [
            {
                primitives: [
                    {
                        targets: Array.from({ length: GLB_STRUCTURAL_LIMITS.maxMorphTargetsPerPrimitive + 1 }, () => ({})),
                    },
                ],
            },
        ],
    });
    const rTgt = validateGlbBuffer(tooManyTargets);
    assert.equal(rTgt.ok, false);
    if (!rTgt.ok) assert.equal(rTgt.code, 'LIMIT_EXCEEDED');
});

test('optimize-avatar-glb CLI constants & ARKit normalization stay in sync with r2Media.ts', async () => {
    const cliUrl = new URL('./optimize-avatar-glb.mjs', import.meta.url);
    const cli = await import(cliUrl.href);

    assert.equal(cli.MAX_AVATAR_GLB_BYTES, MAX_AVATAR_GLB_BYTES);
    assert.equal(cli.MAX_GLB_JSON_CHUNK_BYTES, MAX_GLB_JSON_CHUNK_BYTES);
    assert.deepEqual(cli.ALLOWED_GLB_EXTENSIONS, [...ALLOWED_GLB_EXTENSIONS]);
    assert.deepEqual(cli.GLB_STRUCTURAL_LIMITS, { ...GLB_STRUCTURAL_LIMITS });
    assert.equal(cli.ARKIT_52.length, 52);

    // Alias normalization checks (standard, LiveLink, MetaHuman ControlRig)
    assert.equal(cli.normalizeMorphTargetName('eyeBlinkLeft'), 'eyeBlinkLeft');
    assert.equal(cli.normalizeMorphTargetName('EyeBlink_L'), 'eyeBlinkLeft');
    assert.equal(cli.normalizeMorphTargetName('CTRL_expressions_eyeBlinkL'), 'eyeBlinkLeft');
    assert.equal(cli.normalizeMorphTargetName('CTRL_expressions_jawOpen'), 'jawOpen');
    assert.equal(cli.normalizeMorphTargetName('head_mouthSmile_R'), 'mouthSmileRight');
    assert.equal(cli.normalizeMorphTargetName('AK_09_EyeBlinkLeft'), 'eyeBlinkLeft');
    assert.equal(cli.normalizeMorphTargetName('AK_24_JawLeft'), 'jawLeft');
    assert.equal(cli.normalizeMorphTargetName('AK_44_MouthSmileLeft'), 'mouthSmileLeft');
    assert.equal(cli.normalizeMorphTargetName('unknown_random_shape'), null);

    // Audit pass on valid synthetic GLB with MetaHuman target names
    const glb = buildTestGlb(
        {
            asset: { version: '2.0' },
            buffers: [{ byteLength: 4 }],
            nodes: [{ name: 'head', mesh: 0 }, { name: 'FACIAL_L_Eye' }],
            meshes: [
                {
                    extras: { targetNames: ['CTRL_expressions_eyeBlinkL', 'CTRL_expressions_jawOpen'] },
                    primitives: [{ attributes: {}, targets: [{}, {}] }],
                },
            ],
        },
        new Uint8Array(4),
    );
    const audit = cli.auditGlbBytes(glb, { pilot: 'pilot-aegis', version: 1 });
    assert.equal(audit.ok, true);
    assert.equal(audit.report.arkitMatched, 2);
    assert.equal(audit.report.r2Key, 'avatars/3d/pilot-aegis/v1/bust.glb');
    assert.ok(audit.report.foundBones.includes('head'));
    assert.ok(audit.report.foundBones.includes('FACIAL_L_Eye'));
});
