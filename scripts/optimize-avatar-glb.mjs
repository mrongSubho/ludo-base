#!/usr/bin/env node
/**
 * Avatar GLB 2.0 Audit, ARKit-52 Coverage & Optimization CLI (`scripts/optimize-avatar-glb.mjs`)
 *
 * Pipeline 2 · Milestone 0 harness for verifying exported Unreal MetaHuman / Blender / CC4
 * `.glb` busts BEFORE uploading to Cloudflare R2 (`LUDO_ASSETS`).
 *
 * Performs:
 *   1. Enforceable binary + JSON GLB 2.0 structural/security validation (matches `r2Media.ts`).
 *   2. 52-ARKit blendshape coverage audit (auto-normalizes ARKit, UE LiveLink, and MetaHuman
 *      `CTRL_expressions_*` target names).
 *   3. Triangle count, draw-call, bone list, bounding-box, and **decoded** CPU/VRAM estimates.
 *   4. Optional `--compress` optimization pass (`dedup`, `prune`, `meshopt`) via pinned
 *      `@gltf-transform/*` + `meshoptimizer` (run `pnpm install` once to enable `--compress`).
 *
 * Usage:
 *   node scripts/optimize-avatar-glb.mjs ./raw/aegis.glb --audit-only
 *   node scripts/optimize-avatar-glb.mjs ./raw/aegis.glb --pilot pilot-aegis --version 1 --compress --out ./dist/bust.glb
 *   node scripts/optimize-avatar-glb.mjs ./raw/aegis.glb --audit-only --json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Keep strictly in sync with `packages/protocol/src/r2Media.ts` (asserted in scripts/r2-media.test.ts).
export const MAX_AVATAR_GLB_BYTES = 2 * 1024 * 1024;
export const MAX_GLB_JSON_CHUNK_BYTES = 256 * 1024;
export const MAX_GLB_BIN_CHUNK_BYTES = 8 * 1024 * 1024;
export const ALLOWED_GLB_EXTENSIONS = [
    'EXT_meshopt_compression',
    'EXT_texture_webp',
    'KHR_draco_mesh_compression',
    'KHR_texture_basisu',
    'KHR_materials_emissive_strength',
    'KHR_mesh_quantization',
];
export const GLB_STRUCTURAL_LIMITS = {
    maxNodes: 256,
    maxMeshes: 16,
    maxMaterials: 8,
    maxImages: 16,
    maxMorphTargetsPerPrimitive: 128,
};

// Milestone 1/2 decoded hardware gates
export const PERFORMANCE_GATES = {
    maxTriangles: 15_000,
    maxDrawCalls: 4,
    maxDecodedGeomBytes: 12 * 1024 * 1024, // 12 MB
    maxDecodedVramCompressedBytes: 12 * 1024 * 1024, // 12 MB KTX2 BC7/ETC2 estimate
};

export const ARKIT_52 = [
    'eyeBlinkLeft', 'eyeLookDownLeft', 'eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookUpLeft',
    'eyeSquintLeft', 'eyeWideLeft',
    'eyeBlinkRight', 'eyeLookDownRight', 'eyeLookInRight', 'eyeLookOutRight', 'eyeLookUpRight',
    'eyeSquintRight', 'eyeWideRight',
    'jawForward', 'jawLeft', 'jawRight', 'jawOpen',
    'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight',
    'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight',
    'mouthDimpleLeft', 'mouthDimpleRight', 'mouthStretchLeft', 'mouthStretchRight',
    'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
    'mouthPressLeft', 'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight',
    'mouthUpperUpLeft', 'mouthUpperUpRight',
    'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
    'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
    'noseSneerLeft', 'noseSneerRight',
    'tongueOut',
];

export const CORE_ARKIT_REQUIRED = [
    'eyeBlinkLeft', 'eyeBlinkRight',
    'eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookInRight', 'eyeLookOutRight',
    'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
    'jawOpen',
    'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight',
    'cheekSquintLeft', 'cheekSquintRight',
    'noseSneerLeft', 'noseSneerRight',
];

const ARKIT_BY_LOWER = new Map(ARKIT_52.map((n) => [n.toLowerCase(), n]));

const METAHUMAN_CORE_BONES = [
    'head', 'neck_01', 'neck_02', 'FACIAL_C_Neck1Root', 'FACIAL_L_Eye', 'FACIAL_R_Eye',
    'Head', 'Neck', 'LeftEye', 'RightEye',
];

const ACCESSOR_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/**
 * Normalize ARKit camelCase, UE LiveLink PascalCase/underscore, and MetaHuman
 * `CTRL_expressions_*` morph target names onto canonical ARKit 52 identifiers.
 */
export function normalizeMorphTargetName(raw) {
    if (typeof raw !== 'string') return null;
    let s = raw.trim();
    if (!s) return null;
    // Microsoft Rocketbox exports canonical ARKit names as
    // `AK_<number>_<CanonicalName>` and viseme names as `AA_VI_<number>_<name>`.
    s = s.replace(/^AK_\d{1,3}_/i, '');
    // Strip common MetaHuman / Unreal / Blender prefixes
    s = s.replace(/^(CTRL_expressions_|mh_|head_|mesh_|FACIAL_)/i, '');
    // Convert trailing _L / _R -> Left / Right
    s = s.replace(/_L$/i, 'Left').replace(/_R$/i, 'Right');
    // Convert trailing capital L/R in MetaHuman shorthand (e.g. eyeBlinkL -> eyeBlinkLeft)
    if (/[a-z]L$/.test(s)) s = s.slice(0, -1) + 'Left';
    else if (/[a-z]R$/.test(s)) s = s.slice(0, -1) + 'Right';
    // Strip remaining underscores/spaces
    s = s.replace(/[_\s-]+/g, '');
    return ARKIT_BY_LOWER.get(s.toLowerCase()) ?? null;
}

function parseGlb(bytes) {
    if (bytes.byteLength < 12) return { ok: false, code: 'INVALID_HEADER', error: 'File shorter than 12-byte GLB header' };
    if (bytes.byteLength > MAX_AVATAR_GLB_BYTES) {
        return { ok: false, code: 'FILE_TOO_LARGE', error: `File ${bytes.byteLength} bytes exceeds ${MAX_AVATAR_GLB_BYTES} byte limit` };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) !== 0x46546c67) return { ok: false, code: 'BAD_MAGIC', error: 'Invalid GLB magic (expected "glTF")' };
    if (view.getUint32(4, true) !== 2) return { ok: false, code: 'UNSUPPORTED_VERSION', error: 'Only glTF binary v2 is supported' };
    const totalLength = view.getUint32(8, true);
    if (totalLength !== bytes.byteLength) return { ok: false, code: 'LENGTH_MISMATCH', error: `Header length ${totalLength} != file size ${bytes.byteLength}` };

    let offset = 12;
    if (offset + 8 > totalLength) return { ok: false, code: 'INVALID_CHUNK', error: 'Missing JSON chunk header' };
    const jsonLen = view.getUint32(offset, true);
    const jsonType = view.getUint32(offset + 4, true);
    offset += 8;
    if (jsonType !== 0x4e4f534a || jsonLen === 0 || jsonLen % 4 !== 0 || offset + jsonLen > totalLength) {
        return { ok: false, code: 'INVALID_CHUNK', error: 'Invalid JSON chunk' };
    }
    if (jsonLen > MAX_GLB_JSON_CHUNK_BYTES) {
        return { ok: false, code: 'CHUNK_TOO_LARGE', error: `JSON chunk ${jsonLen} > ${MAX_GLB_JSON_CHUNK_BYTES}` };
    }
    let doc;
    try {
        doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset, offset + jsonLen)));
    } catch {
        return { ok: false, code: 'INVALID_JSON', error: 'JSON chunk is not valid UTF-8 JSON' };
    }
    offset += jsonLen;

    let binLen = 0;
    if (offset < totalLength) {
        if (offset + 8 > totalLength) return { ok: false, code: 'INVALID_CHUNK', error: 'Truncated BIN chunk header' };
        const len = view.getUint32(offset, true);
        const type = view.getUint32(offset + 4, true);
        offset += 8;
        if (type !== 0x004e4942 || len % 4 !== 0 || offset + len > totalLength) {
            return { ok: false, code: 'INVALID_CHUNK', error: 'Invalid or unknown secondary chunk' };
        }
        if (len > MAX_GLB_BIN_CHUNK_BYTES) {
            return { ok: false, code: 'CHUNK_TOO_LARGE', error: `BIN chunk ${len} > ${MAX_GLB_BIN_CHUNK_BYTES}` };
        }
        binLen = len;
        offset += len;
    }
    if (offset !== totalLength) return { ok: false, code: 'INVALID_CHUNK', error: 'Unexpected trailing data after BIN chunk' };

    return { ok: true, doc, jsonLen, binLen };
}

function accessorByteSize(accessor) {
    if (!accessor) return 0;
    const comps = ACCESSOR_COMPONENTS[accessor.type] ?? 0;
    const bpc = COMPONENT_BYTES[accessor.componentType] ?? 0;
    return (accessor.count ?? 0) * comps * bpc;
}

export function auditGlbBytes(bytes, opts = {}) {
    const parsed = parseGlb(bytes);
    if (!parsed.ok) return { ok: false, errors: [`[${parsed.code}] ${parsed.error}`], warnings: [], report: null };

    const { doc, jsonLen, binLen } = parsed;
    const errors = [];
    const warnings = [];
    const allowedSet = new Set(ALLOWED_GLB_EXTENSIONS);

    if (String(doc?.asset?.version ?? '') !== '2.0') {
        errors.push('[INVALID_GLTF_VERSION] asset.version must be "2.0"');
    }

    const usedExt = Array.isArray(doc.extensionsUsed) ? doc.extensionsUsed : [];
    const reqExt = Array.isArray(doc.extensionsRequired) ? doc.extensionsRequired : [];
    for (const ext of [...usedExt, ...reqExt]) {
        if (!allowedSet.has(ext)) errors.push(`[EXTENSION_NOT_ALLOWED] Disallowed glTF extension: ${ext}`);
    }

    const buffers = Array.isArray(doc.buffers) ? doc.buffers : [];
    buffers.forEach((b, i) => {
        if (b && 'uri' in b && b.uri !== undefined) {
            errors.push(`[EXTERNAL_URI_FORBIDDEN] buffers[${i}].uri is forbidden`);
        }
    });
    if (buffers.length > 0 && binLen === 0) {
        errors.push('[MISSING_BIN_CHUNK] buffers[] declared with no BIN chunk');
    }

    const images = Array.isArray(doc.images) ? doc.images : [];
    images.forEach((img, i) => {
        if (img && 'uri' in img && img.uri !== undefined) {
            errors.push(`[EXTERNAL_URI_FORBIDDEN] images[${i}].uri is forbidden`);
        }
    });

    const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
    const meshes = Array.isArray(doc.meshes) ? doc.meshes : [];
    const materials = Array.isArray(doc.materials) ? doc.materials : [];
    const accessors = Array.isArray(doc.accessors) ? doc.accessors : [];

    if (nodes.length > GLB_STRUCTURAL_LIMITS.maxNodes) errors.push(`[LIMIT_EXCEEDED] nodes ${nodes.length} > ${GLB_STRUCTURAL_LIMITS.maxNodes}`);
    if (meshes.length > GLB_STRUCTURAL_LIMITS.maxMeshes) errors.push(`[LIMIT_EXCEEDED] meshes ${meshes.length} > ${GLB_STRUCTURAL_LIMITS.maxMeshes}`);
    if (materials.length > GLB_STRUCTURAL_LIMITS.maxMaterials) errors.push(`[LIMIT_EXCEEDED] materials ${materials.length} > ${GLB_STRUCTURAL_LIMITS.maxMaterials}`);
    if (images.length > GLB_STRUCTURAL_LIMITS.maxImages) errors.push(`[LIMIT_EXCEEDED] images ${images.length} > ${GLB_STRUCTURAL_LIMITS.maxImages}`);

    let triangles = 0;
    let drawCalls = 0;
    let maxMorphTargets = 0;
    let decodedGeomBytes = 0;
    const seenAccessors = new Set();
    const matchedArkit = new Set();
    const rawTargetNames = [];
    const bboxMin = [Infinity, Infinity, Infinity];
    const bboxMax = [-Infinity, -Infinity, -Infinity];

    for (let mi = 0; mi < meshes.length; mi++) {
        const mesh = meshes[mi];
        const targetNames = Array.isArray(mesh?.extras?.targetNames) ? mesh.extras.targetNames : [];
        for (const tn of targetNames) {
            rawTargetNames.push(tn);
            const norm = normalizeMorphTargetName(tn);
            if (norm) matchedArkit.add(norm);
        }

        for (const prim of Array.isArray(mesh?.primitives) ? mesh.primitives : []) {
            drawCalls++;
            const mode = prim.mode ?? 4; // TRIANGLES
            if (prim.indices !== undefined) {
                const idxAcc = accessors[prim.indices];
                if (mode === 4 && idxAcc) triangles += Math.floor((idxAcc.count ?? 0) / 3);
                if (!seenAccessors.has(prim.indices)) {
                    seenAccessors.add(prim.indices);
                    decodedGeomBytes += accessorByteSize(idxAcc);
                }
            } else if (prim.attributes?.POSITION !== undefined) {
                const posAcc = accessors[prim.attributes.POSITION];
                if (mode === 4 && posAcc) triangles += Math.floor((posAcc.count ?? 0) / 3);
            }

            if (prim.attributes?.POSITION !== undefined) {
                const posAcc = accessors[prim.attributes.POSITION];
                if (Array.isArray(posAcc?.min) && Array.isArray(posAcc?.max)) {
                    for (let k = 0; k < 3; k++) {
                        bboxMin[k] = Math.min(bboxMin[k], posAcc.min[k]);
                        bboxMax[k] = Math.max(bboxMax[k], posAcc.max[k]);
                    }
                }
            }

            for (const accIdx of Object.values(prim.attributes ?? {})) {
                if (!seenAccessors.has(accIdx)) {
                    seenAccessors.add(accIdx);
                    decodedGeomBytes += accessorByteSize(accessors[accIdx]);
                }
            }

            const targets = Array.isArray(prim.targets) ? prim.targets : [];
            if (targets.length > GLB_STRUCTURAL_LIMITS.maxMorphTargetsPerPrimitive) {
                errors.push(`[LIMIT_EXCEEDED] mesh[${mi}] morph targets ${targets.length} > ${GLB_STRUCTURAL_LIMITS.maxMorphTargetsPerPrimitive}`);
            }
            if (targets.length > maxMorphTargets) maxMorphTargets = targets.length;
            for (const t of targets) {
                for (const accIdx of Object.values(t ?? {})) {
                    if (!seenAccessors.has(accIdx)) {
                        seenAccessors.add(accIdx);
                        decodedGeomBytes += accessorByteSize(accessors[accIdx]);
                    }
                }
            }
        }
    }

    const foundBones = nodes
        .map((n) => n?.name)
        .filter((n) => typeof n === 'string' && METAHUMAN_CORE_BONES.includes(n));

    const missingCoreArkit = CORE_ARKIT_REQUIRED.filter((n) => !matchedArkit.has(n));
    const hasKtx2 = usedExt.includes('KHR_texture_basisu') || images.some((i) => i?.mimeType === 'image/ktx2');
    // Conservative VRAM estimate for 1K texture slots (KTX2 BC7/ETC2 ~1.33 MB w/ mips; raw RGBA8 ~5.33 MB w/ mips)
    const perImageVramEst = hasKtx2 ? 1.35 * 1024 * 1024 : 5.33 * 1024 * 1024;
    const estVramBytes = Math.round(images.length * perImageVramEst);

    if (triangles > PERFORMANCE_GATES.maxTriangles) {
        warnings.push(`Triangle count ${triangles} exceeds Milestone 1 gate (${PERFORMANCE_GATES.maxTriangles}). Use LOD2/LOD3.`);
    }
    if (drawCalls > PERFORMANCE_GATES.maxDrawCalls) {
        warnings.push(`Draw calls ${drawCalls} exceeds Milestone 1 gate (${PERFORMANCE_GATES.maxDrawCalls}). Merge materials.`);
    }
    if (decodedGeomBytes > PERFORMANCE_GATES.maxDecodedGeomBytes) {
        warnings.push(`Decoded geometry+morph buffers ~${mb(decodedGeomBytes)} MB exceed gate (${mb(PERFORMANCE_GATES.maxDecodedGeomBytes)} MB).`);
    }
    if (images.length > 0 && !hasKtx2) {
        warnings.push(`Textures are not KTX2/Basis compressed; estimated decoded VRAM ~${mb(estVramBytes)} MB (vs ~${mb(images.length * 1.35 * 1024 * 1024)} MB with KTX2).`);
    }
    if (estVramBytes > PERFORMANCE_GATES.maxDecodedVramCompressedBytes) {
        warnings.push(`Estimated texture VRAM ~${mb(estVramBytes)} MB exceeds gate (${mb(PERFORMANCE_GATES.maxDecodedVramCompressedBytes)} MB).`);
    }
    if (missingCoreArkit.length > 0) {
        warnings.push(`Missing ${missingCoreArkit.length} core ARKit morph targets: ${missingCoreArkit.join(', ')}`);
    }

    const bounds = Number.isFinite(bboxMin[0])
        ? {
            min: bboxMin.map((v) => Number(v.toFixed(4))),
            max: bboxMax.map((v) => Number(v.toFixed(4))),
            height: Number((bboxMax[1] - bboxMin[1]).toFixed(4)),
        }
        : null;

    const r2Key = opts.pilot
        ? `avatars/3d/${String(opts.pilot).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')}/v${opts.version ?? 1}/bust.glb`
        : null;

    return {
        ok: errors.length === 0,
        errors,
        warnings,
        report: {
            bytes: bytes.byteLength,
            jsonChunkBytes: jsonLen,
            binChunkBytes: binLen,
            triangles,
            drawCalls,
            nodes: nodes.length,
            meshes: meshes.length,
            materials: materials.length,
            images: images.length,
            hasKtx2,
            maxMorphTargets,
            decodedGeomBytes,
            estVramBytes,
            arkitMatched: matchedArkit.size,
            arkitTotal: ARKIT_52.length,
            missingCoreArkit,
            rawTargetNamesCount: rawTargetNames.length,
            foundBones,
            extensionsUsed: usedExt,
            extensionsRequired: reqExt,
            bounds,
            r2Key,
        },
    };
}

function mb(bytes) {
    return (bytes / (1024 * 1024)).toFixed(2);
}

function parseArgs(argv) {
    const args = { input: null, out: null, pilot: null, version: 1, auditOnly: false, compress: false, json: false, ktx2Hint: false, manifestOut: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--in' && argv[i + 1]) args.input = argv[++i];
        else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
        else if (a === '--pilot' && argv[i + 1]) args.pilot = argv[++i];
        else if (a === '--version' && argv[i + 1]) args.version = Number(argv[++i]);
        else if (a === '--manifest-out' && argv[i + 1]) args.manifestOut = argv[++i];
        else if (a === '--ktx2') args.ktx2Hint = true;
        else if (a === '--audit-only') args.auditOnly = true;
        else if (a === '--compress') args.compress = true;
        else if (a === '--json') args.json = true;
        else if (!a.startsWith('-') && !args.input) args.input = a;
    }
    return args;
}

async function compressWithGltfTransform(inPath, outPath) {
    let NodeIO, ALL_EXTENSIONS, dedup, prune, meshopt, MeshoptEncoder;
    try {
        ({ NodeIO } = await import('@gltf-transform/core'));
        ({ ALL_EXTENSIONS } = await import('@gltf-transform/extensions'));
        ({ dedup, prune, meshopt } = await import('@gltf-transform/functions'));
        ({ MeshoptEncoder } = await import('meshoptimizer'));
    } catch {
        console.error('[optimize-avatar-glb] `--compress` requires @gltf-transform/* and meshoptimizer.');
        console.error('Run `pnpm install` once in the repo root, or run with `--audit-only`.');
        process.exit(1);
    }

    await MeshoptEncoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
        'meshopt.encoder': MeshoptEncoder,
    });
    const doc = await io.read(inPath);
    await doc.transform(dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    mkdirSync(dirname(outPath), { recursive: true });
    const bin = await io.writeBinary(doc);
    writeFileSync(outPath, bin);
    return new Uint8Array(bin);
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (!args.input) {
        console.error('Usage: node scripts/optimize-avatar-glb.mjs <input.glb> [--pilot id] [--version 1] [--compress --out out.glb] [--ktx2] [--manifest-out manifest.json] [--audit-only] [--json]');
        process.exit(2);
    }
    const inPath = resolve(args.input);
    if (!existsSync(inPath)) {
        console.error(`[optimize-avatar-glb] File not found: ${inPath}`);
        process.exit(1);
    }

    let bytes = new Uint8Array(readFileSync(inPath));
    if (args.compress && !args.auditOnly) {
        if (!args.out) {
            console.error('[optimize-avatar-glb] `--compress` requires `--out <path.glb>`');
            process.exit(2);
        }
        bytes = await compressWithGltfTransform(inPath, resolve(args.out));
    }

    const result = auditGlbBytes(bytes, { pilot: args.pilot, version: args.version });
    if (args.manifestOut && result.ok && result.report.r2Key) {
        const entry = {
            pilotId: String(args.pilot).trim().toLowerCase(),
            model3d: {
                glbRef: `r2:${result.report.r2Key}`,
                version: args.version,
                supportsArkit: result.report.missingCoreArkit.length === 0,
            },
            audit: {
                bytes: result.report.bytes,
                triangles: result.report.triangles,
                drawCalls: result.report.drawCalls,
                arkitMatched: result.report.arkitMatched,
                hasKtx2: result.report.hasKtx2,
                estVramMB: Number(mb(result.report.estVramBytes)),
            },
        };
        const mfPath = resolve(args.manifestOut);
        mkdirSync(dirname(mfPath), { recursive: true });
        writeFileSync(mfPath, JSON.stringify(entry, null, 2) + '\n', 'utf8');
    }

    if (args.json) {
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.ok ? 0 : 1);
    }

    if (!result.ok) {
        console.error('[optimize-avatar-glb] VALIDATION FAILED:');
        for (const err of result.errors) console.error(`  ✗ ${err}`);
        process.exit(1);
    }

    const r = result.report;
    console.log(`[optimize-avatar-glb] PASSED validation (${mb(r.bytes)} MB compressed)`);
    console.log(`  Geometry:  ${r.triangles} tris · ${r.drawCalls} draw calls · ${r.nodes} nodes · ${r.meshes} meshes · ${r.materials} materials`);
    console.log(`  Memory:    ~${mb(r.decodedGeomBytes)} MB decoded geom+morph · ~${mb(r.estVramBytes)} MB est. texture VRAM (KTX2=${r.hasKtx2})`);
    console.log(`  ARKit-52:  ${r.arkitMatched}/${r.arkitTotal} matched (${r.maxMorphTargets} max targets/primitive)`);
    console.log(`  Bones:     ${r.foundBones.length > 0 ? r.foundBones.join(', ') : '(none detected)'}`);
    if (r.bounds) console.log(`  Bounds:    height=${r.bounds.height}m (min=${r.bounds.min.join(',')} max=${r.bounds.max.join(',')})`);
    if (r.extensionsUsed.length > 0) console.log(`  Ext used:  ${r.extensionsUsed.join(', ')}`);
    if (r.r2Key) console.log(`  R2 key:    ${r.r2Key} (Content-Type: model/gltf-binary, Cache-Control: public, max-age=31536000, immutable)`);
    if (args.manifestOut && r.r2Key) console.log(`  Manifest:  ${resolve(args.manifestOut)}`);

    for (const w of result.warnings) console.warn(`  ! WARN: ${w}`);
    if ((args.ktx2Hint || !r.hasKtx2) && r.images > 0 && r.estVramBytes > PERFORMANCE_GATES.maxDecodedVramCompressedBytes) {
        console.warn('  ! KTX2:    To cut decoded VRAM below 12 MB/seat, install Khronos KTX-Software (ktx CLI v4.3.x) and run:');
        console.warn(`             npx @gltf-transform/cli etc1s "${args.out || args.input}" "${(args.out || args.input).replace(/\.glb$/i, '.ktx2.glb')}" --quality 128`);
    }
}

const isDirectCli = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isDirectCli) {
    main();
}
