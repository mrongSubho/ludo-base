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

import { getPublicEnv } from './env';

const SAFE_R2_KEY_RE = /^(avatars|clans|replays)\/[a-z0-9_-]+(\/[a-z0-9._-]+)+$/i;

export function resolveR2AssetUrl(
    ref: string | null | undefined,
    baseUrl?: string,
): string | null {
    if (!ref || !ref.startsWith('r2:')) return null;
    const key = ref.slice(3).replace(/^\/+/, '');
    if (!SAFE_R2_KEY_RE.test(key) || key.includes('..')) return null;
    const envBase = getPublicEnv('ASSETS_BASE_URL')?.trim() || undefined;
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

// ─── GLB 2.0 avatar model validation (Pipeline 2 · Milestone 0) ─────────────

export const MAX_AVATAR_GLB_BYTES = 2 * 1024 * 1024; // 2 MB compressed
export const MAX_GLB_JSON_CHUNK_BYTES = 256 * 1024; // 256 KB
export const MAX_GLB_BIN_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB

export const GLB_MAGIC_UINT32 = 0x46546c67; // "glTF" (little-endian)
export const GLB_VERSION_SUPPORTED = 2;
export const GLB_CHUNK_JSON = 0x4e4f534a; // "JSON" (little-endian)
export const GLB_CHUNK_BIN = 0x004e4942; // "BIN\0" (little-endian)

export type SupportedModelMime = 'model/gltf-binary';

export const ALLOWED_GLB_EXTENSIONS: readonly string[] = [
    'EXT_meshopt_compression',
    'EXT_texture_webp',
    'KHR_draco_mesh_compression',
    'KHR_texture_basisu',
    'KHR_materials_emissive_strength',
    'KHR_mesh_quantization',
] as const;

const ALLOWED_GLB_EXTENSION_SET = new Set<string>(ALLOWED_GLB_EXTENSIONS);

export const GLB_STRUCTURAL_LIMITS = {
    maxNodes: 256,
    maxMeshes: 16,
    maxMaterials: 8,
    maxImages: 16,
    maxMorphTargetsPerPrimitive: 128,
} as const;

export const SAFE_AVATAR_GLB_KEY_RE = /^avatars\/3d\/[a-z0-9_-]+\/v[1-9]\d*\/[a-z0-9._-]+\.glb$/i;

export type GlbValidationErrorCode =
    | 'INVALID_HEADER'
    | 'BAD_MAGIC'
    | 'UNSUPPORTED_VERSION'
    | 'LENGTH_MISMATCH'
    | 'FILE_TOO_LARGE'
    | 'INVALID_CHUNK'
    | 'CHUNK_TOO_LARGE'
    | 'INVALID_JSON'
    | 'INVALID_GLTF_VERSION'
    | 'EXTERNAL_URI_FORBIDDEN'
    | 'EXTENSION_NOT_ALLOWED'
    | 'LIMIT_EXCEEDED'
    | 'MISSING_BIN_CHUNK';

export interface GlbSummary {
    byteLength: number;
    jsonChunkBytes: number;
    binChunkBytes: number;
    nodeCount: number;
    meshCount: number;
    materialCount: number;
    imageCount: number;
    maxMorphTargets: number;
    extensionsUsed: string[];
    extensionsRequired: string[];
    /** Unique morph target names harvested from mesh `extras.targetNames`, if present. */
    targetNames: string[];
}

export type GlbValidationResult =
    | { ok: true; mime: SupportedModelMime; summary: GlbSummary }
    | { ok: false; code: GlbValidationErrorCode; error: string };

/**
 * Fast 12-byte GLB 2.0 header probe (magic "glTF" + version 2 + declared length >= 12).
 * Does NOT substitute for full structural validation via `validateGlbBuffer`.
 */
export function detectGlbMime(bytes: Uint8Array): SupportedModelMime | null {
    if (!bytes || bytes.byteLength < 12) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, true);
    const version = view.getUint32(4, true);
    const totalLength = view.getUint32(8, true);
    if (magic !== GLB_MAGIC_UINT32 || version !== GLB_VERSION_SUPPORTED || totalLength < 12) {
        return null;
    }
    return 'model/gltf-binary';
}

export function isSafeAvatarGlbKey(key: string): boolean {
    if (!key || key.includes('..') || key.includes('\\')) return false;
    return SAFE_AVATAR_GLB_KEY_RE.test(key);
}

/**
 * Build a versioned immutable R2 key for an authored 3D avatar bust.
 * Example: `avatars/3d/pilot-aegis/v1/bust.glb`
 */
export function buildAvatar3DModelKey(
    pilotId: string,
    version: number,
    filename = 'bust.glb',
): string {
    const cleanPilot = pilotId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanPilot) throw new Error('pilotId must contain at least one alphanumeric character');
    if (!Number.isInteger(version) || version < 1) {
        throw new Error('version must be a positive integer');
    }
    const cleanFile = filename.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!cleanFile || !cleanFile.endsWith('.glb') || cleanFile.includes('..')) {
        throw new Error('filename must be a safe .glb basename');
    }
    return `avatars/3d/${cleanPilot}/v${version}/${cleanFile}`;
}

function asRecord(v: unknown): Record<string, unknown> | null {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asArray(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

/**
 * Enforceable glTF 2.0 binary (.glb) validator shared across Node CLI, Workers, and tests.
 * Validates binary header, chunk alignment/caps, JSON schema basics, forbids ALL external/data
 * URIs on buffers/images, enforces the explicit extension allowlist, and checks structural limits.
 */
export function validateGlbBuffer(
    bytes: Uint8Array,
    opts?: { maxBytes?: number; allowedExtensions?: readonly string[] },
): GlbValidationResult {
    const maxBytes = opts?.maxBytes ?? MAX_AVATAR_GLB_BYTES;
    const allowedExt = opts?.allowedExtensions
        ? new Set(opts.allowedExtensions)
        : ALLOWED_GLB_EXTENSION_SET;

    if (!bytes || bytes.byteLength < 12) {
        return { ok: false, code: 'INVALID_HEADER', error: 'GLB payload is shorter than the 12-byte header' };
    }
    if (bytes.byteLength > maxBytes) {
        return {
            ok: false,
            code: 'FILE_TOO_LARGE',
            error: `GLB exceeds maximum size (${bytes.byteLength} > ${maxBytes} bytes)`,
        };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, true);
    if (magic !== GLB_MAGIC_UINT32) {
        return { ok: false, code: 'BAD_MAGIC', error: 'Invalid GLB magic header (expected "glTF")' };
    }
    const version = view.getUint32(4, true);
    if (version !== GLB_VERSION_SUPPORTED) {
        return { ok: false, code: 'UNSUPPORTED_VERSION', error: `Unsupported GLB version ${version} (expected 2)` };
    }
    const totalLength = view.getUint32(8, true);
    if (totalLength !== bytes.byteLength) {
        return {
            ok: false,
            code: 'LENGTH_MISMATCH',
            error: `Declared GLB length (${totalLength}) does not match actual size (${bytes.byteLength})`,
        };
    }

    // Chunk 0 MUST be JSON
    let offset = 12;
    if (offset + 8 > totalLength) {
        return { ok: false, code: 'INVALID_CHUNK', error: 'Missing required JSON chunk header' };
    }
    const jsonChunkLength = view.getUint32(offset, true);
    const jsonChunkType = view.getUint32(offset + 4, true);
    offset += 8;

    if (jsonChunkType !== GLB_CHUNK_JSON) {
        return { ok: false, code: 'INVALID_CHUNK', error: 'First GLB chunk must be JSON' };
    }
    if (jsonChunkLength === 0 || jsonChunkLength % 4 !== 0) {
        return { ok: false, code: 'INVALID_CHUNK', error: 'JSON chunk length must be a positive multiple of 4' };
    }
    if (jsonChunkLength > MAX_GLB_JSON_CHUNK_BYTES) {
        return {
            ok: false,
            code: 'CHUNK_TOO_LARGE',
            error: `JSON chunk exceeds ${MAX_GLB_JSON_CHUNK_BYTES} bytes (${jsonChunkLength})`,
        };
    }
    if (offset + jsonChunkLength > totalLength) {
        return { ok: false, code: 'INVALID_CHUNK', error: 'JSON chunk extends past end of GLB' };
    }

    const jsonBytes = bytes.subarray(offset, offset + jsonChunkLength);
    offset += jsonChunkLength;

    let doc: Record<string, unknown> | null;
    try {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes);
        doc = asRecord(JSON.parse(decoded));
    } catch {
        return { ok: false, code: 'INVALID_JSON', error: 'JSON chunk is not valid UTF-8 JSON' };
    }
    if (!doc) {
        return { ok: false, code: 'INVALID_JSON', error: 'glTF JSON root must be an object' };
    }

    const asset = asRecord(doc.asset);
    if (!asset || String(asset.version || '') !== '2.0') {
        return { ok: false, code: 'INVALID_GLTF_VERSION', error: 'glTF asset.version must be "2.0"' };
    }

    // Optional Chunk 1: BIN
    let binChunkBytes = 0;
    let hasBinChunk = false;
    if (offset < totalLength) {
        if (offset + 8 > totalLength) {
            return { ok: false, code: 'INVALID_CHUNK', error: 'Truncated secondary GLB chunk header' };
        }
        const chunkLen = view.getUint32(offset, true);
        const chunkType = view.getUint32(offset + 4, true);
        offset += 8;

        if (chunkType !== GLB_CHUNK_BIN) {
            return { ok: false, code: 'INVALID_CHUNK', error: 'Second GLB chunk must be BIN (unknown chunks rejected)' };
        }
        if (chunkLen % 4 !== 0) {
            return { ok: false, code: 'INVALID_CHUNK', error: 'BIN chunk length must be a multiple of 4' };
        }
        if (chunkLen > MAX_GLB_BIN_CHUNK_BYTES) {
            return {
                ok: false,
                code: 'CHUNK_TOO_LARGE',
                error: `BIN chunk exceeds ${MAX_GLB_BIN_CHUNK_BYTES} bytes (${chunkLen})`,
            };
        }
        if (offset + chunkLen > totalLength) {
            return { ok: false, code: 'INVALID_CHUNK', error: 'BIN chunk extends past end of GLB' };
        }
        hasBinChunk = true;
        binChunkBytes = chunkLen;
        offset += chunkLen;
    }

    if (offset !== totalLength) {
        return { ok: false, code: 'INVALID_CHUNK', error: 'Unexpected trailing chunks or bytes after BIN chunk' };
    }

    // Extension allowlist checks
    const extensionsUsed = asArray(doc.extensionsUsed).map((e) => String(e));
    const extensionsRequired = asArray(doc.extensionsRequired).map((e) => String(e));
    for (const ext of [...extensionsUsed, ...extensionsRequired]) {
        if (!allowedExt.has(ext)) {
            return {
                ok: false,
                code: 'EXTENSION_NOT_ALLOWED',
                error: `Disallowed glTF extension "${ext}"`,
            };
        }
    }

    // Forbid ALL external or data URIs on buffers and images
    const buffers = asArray(doc.buffers);
    for (let i = 0; i < buffers.length; i++) {
        const buf = asRecord(buffers[i]);
        if (!buf) {
            return { ok: false, code: 'INVALID_JSON', error: `buffers[${i}] must be an object` };
        }
        if ('uri' in buf && buf.uri !== undefined) {
            return {
                ok: false,
                code: 'EXTERNAL_URI_FORBIDDEN',
                error: `buffers[${i}].uri is forbidden; embed binary data in the BIN chunk`,
            };
        }
    }
    if (buffers.length > 0 && !hasBinChunk) {
        return {
            ok: false,
            code: 'MISSING_BIN_CHUNK',
            error: 'glTF declares buffers[] but GLB has no embedded BIN chunk',
        };
    }

    const images = asArray(doc.images);
    for (let i = 0; i < images.length; i++) {
        const img = asRecord(images[i]);
        if (!img) {
            return { ok: false, code: 'INVALID_JSON', error: `images[${i}] must be an object` };
        }
        if ('uri' in img && img.uri !== undefined) {
            return {
                ok: false,
                code: 'EXTERNAL_URI_FORBIDDEN',
                error: `images[${i}].uri is forbidden; embed images via bufferView`,
            };
        }
    }

    // Structural complexity bounds
    const nodes = asArray(doc.nodes);
    const meshes = asArray(doc.meshes);
    const materials = asArray(doc.materials);

    if (nodes.length > GLB_STRUCTURAL_LIMITS.maxNodes) {
        return {
            ok: false,
            code: 'LIMIT_EXCEEDED',
            error: `Too many nodes (${nodes.length} > ${GLB_STRUCTURAL_LIMITS.maxNodes})`,
        };
    }
    if (meshes.length > GLB_STRUCTURAL_LIMITS.maxMeshes) {
        return {
            ok: false,
            code: 'LIMIT_EXCEEDED',
            error: `Too many meshes (${meshes.length} > ${GLB_STRUCTURAL_LIMITS.maxMeshes})`,
        };
    }
    if (materials.length > GLB_STRUCTURAL_LIMITS.maxMaterials) {
        return {
            ok: false,
            code: 'LIMIT_EXCEEDED',
            error: `Too many materials (${materials.length} > ${GLB_STRUCTURAL_LIMITS.maxMaterials})`,
        };
    }
    if (images.length > GLB_STRUCTURAL_LIMITS.maxImages) {
        return {
            ok: false,
            code: 'LIMIT_EXCEEDED',
            error: `Too many images (${images.length} > ${GLB_STRUCTURAL_LIMITS.maxImages})`,
        };
    }

    let maxMorphTargets = 0;
    const targetNamesSet = new Set<string>();
    for (let m = 0; m < meshes.length; m++) {
        const mesh = asRecord(meshes[m]);
        if (!mesh) continue;
        const extras = asRecord(mesh.extras);
        if (extras && Array.isArray(extras.targetNames)) {
            for (const name of extras.targetNames) {
                if (typeof name === 'string' && name.trim()) targetNamesSet.add(name.trim());
            }
        }
        for (const rawPrim of asArray(mesh.primitives)) {
            const prim = asRecord(rawPrim);
            if (!prim) continue;
            const targets = asArray(prim.targets);
            if (targets.length > GLB_STRUCTURAL_LIMITS.maxMorphTargetsPerPrimitive) {
                return {
                    ok: false,
                    code: 'LIMIT_EXCEEDED',
                    error: `Mesh ${m} exceeds morph target cap (${targets.length} > ${GLB_STRUCTURAL_LIMITS.maxMorphTargetsPerPrimitive})`,
                };
            }
            if (targets.length > maxMorphTargets) maxMorphTargets = targets.length;
        }
    }

    return {
        ok: true,
        mime: 'model/gltf-binary',
        summary: {
            byteLength: bytes.byteLength,
            jsonChunkBytes: jsonChunkLength,
            binChunkBytes,
            nodeCount: nodes.length,
            meshCount: meshes.length,
            materialCount: materials.length,
            imageCount: images.length,
            maxMorphTargets,
            extensionsUsed,
            extensionsRequired,
            targetNames: Array.from(targetNamesSet),
        },
    };
}
