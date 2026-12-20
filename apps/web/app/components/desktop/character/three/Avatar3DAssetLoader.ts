import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { validateGlbBuffer } from '@3077/protocol/r2Media';
import { ARKIT_INDEX, normalizeMorphTargetName } from './arkitPresets';

export interface MorphTargetBinding {
    mesh: THREE.Mesh;
    /** Sparse list of [morphIndex, arkitIndex] pairs for fast O(k) updates */
    pairs: Array<[number, number]>;
}

export interface LoadedAvatarRig {
    scene: THREE.Group;
    rigRoot: THREE.Group;
    headBone: THREE.Object3D | null;
    neckBone: THREE.Object3D | null;
    leftEyeBone: THREE.Object3D | null;
    rightEyeBone: THREE.Object3D | null;
    headRestQuat: THREE.Quaternion;
    neckRestQuat: THREE.Quaternion;
    leftEyeRestQuat: THREE.Quaternion;
    rightEyeRestQuat: THREE.Quaternion;
    morphBindings: MorphTargetBinding[];
    emissiveMaterials: THREE.MeshStandardMaterial[];
    /** Camera framing target (eye-line Y in rigRoot local space) & distance */
    focusY: number;
    recommendedDistance: number;
    /** Measured decoded CPU geometry/morph bytes & estimated GPU texture VRAM */
    decodedGeomBytes: number;
    estVramBytes: number;
    hasKtx2: boolean;
    triangles: number;
    drawCalls: number;
    matchedArkitCount: number;
    texturedMaterials: number;
    totalMaterials: number;
}

const cachedBuffers = new Map<string, Promise<ArrayBuffer>>();
let sharedDraco: DRACOLoader | null = null;
let sharedKtx2: KTX2Loader | null = null;

function ensureDecoders(renderer: THREE.WebGLRenderer): { draco: DRACOLoader; ktx2: KTX2Loader } {
    if (!sharedDraco) {
        sharedDraco = new DRACOLoader();
        sharedDraco.setDecoderPath('/3d/draco/');
    }
    if (!sharedKtx2) {
        sharedKtx2 = new KTX2Loader();
        sharedKtx2.setTranscoderPath('/3d/basis/');
    }
    sharedKtx2.detectSupport(renderer);
    return { draco: sharedDraco, ktx2: sharedKtx2 };
}

/**
 * Fetch and structurally validate a GLB buffer client-side (defense in depth on top of the R2 proxy).
 * Deduplicates concurrent requests per URL.
 */
function fetchValidatedGlbBuffer(url: string): Promise<ArrayBuffer> {
    const existing = cachedBuffers.get(url);
    if (existing) return existing;

    const promise = (async () => {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) {
            throw new Error(`Avatar GLB fetch failed (${res.status}): ${url}`);
        }
        const buf = await res.arrayBuffer();
        const check = validateGlbBuffer(new Uint8Array(buf));
        if (!check.ok) {
            throw new Error(`Avatar GLB validation failed (${check.code}): ${check.error}`);
        }
        return buf;
    })();

    cachedBuffers.set(url, promise);
    promise.catch(() => {
        cachedBuffers.delete(url);
    });
    return promise;
}

/**
 * Tune imported Rocketbox / MetaHuman PBR materials for clean skin, wet eye catchlights,
 * and artifact-free hair-card alpha cutout across 3077, Daybreak, and Retro lighting.
 */
function enhanceAvatarMaterials(
    root: THREE.Object3D,
    customEmissiveNames?: readonly string[],
): THREE.MeshStandardMaterial[] {
    const emissiveSet = new Set((customEmissiveNames ?? []).map((n) => n.toLowerCase()));
    const tinted: THREE.MeshStandardMaterial[] = [];

    root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const rawMat of mats) {
            if (!(rawMat instanceof THREE.MeshStandardMaterial)) continue;
            const name = (rawMat.name || '').toLowerCase();

            if (emissiveSet.has(name) || name.includes('visor_emissive') || name.includes('eyes_emissive')) {
                tinted.push(rawMat);
                continue;
            }
            if (name.includes('hair') || name.includes('lash') || name.includes('brow') || name.includes('beard')) {
                if (rawMat.map || rawMat.alphaMap) {
                    rawMat.alphaTest = Math.max(rawMat.alphaTest || 0, 0.42);
                    rawMat.transparent = false;
                    rawMat.depthWrite = true;
                    rawMat.side = THREE.DoubleSide;
                }
                rawMat.envMapIntensity = 0.65;
            } else if (name.includes('cornea') || name.includes('eye')) {
                rawMat.roughness = Math.min(rawMat.roughness, 0.08);
                rawMat.envMapIntensity = 1.45;
            } else if (name.includes('skin') || name.includes('head') || name.includes('face')) {
                rawMat.envMapIntensity = 0.78;
                if (rawMat.normalMap) {
                    rawMat.normalScale.set(0.9, 0.9);
                }
            }
            rawMat.needsUpdate = true;
        }
    });

    return tinted;
}

function measureDecodedBudget(root: THREE.Object3D): {
    decodedGeomBytes: number;
    estVramBytes: number;
    hasKtx2: boolean;
    triangles: number;
    drawCalls: number;
    texturedMaterials: number;
    totalMaterials: number;
} {
    const seenGeoms = new Set<string>();
    const seenMats = new Set<string>();
    const seenTextures = new Set<string>();
    let decodedGeomBytes = 0;
    let estVramBytes = 0;
    let hasKtx2 = false;
    let triangles = 0;
    let drawCalls = 0;
    let texturedMaterials = 0;
    let totalMaterials = 0;

    root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        drawCalls++;
        const geom = obj.geometry;
        if (geom && !seenGeoms.has(geom.uuid)) {
            seenGeoms.add(geom.uuid);
            if (geom.index) {
                decodedGeomBytes += geom.index.array.byteLength;
                triangles += Math.floor(geom.index.count / 3);
            } else if (geom.attributes.position) {
                triangles += Math.floor(geom.attributes.position.count / 3);
            }
            for (const attr of Object.values(geom.attributes) as THREE.BufferAttribute[]) {
                decodedGeomBytes += attr.array.byteLength;
            }
            for (const morphList of Object.values(geom.morphAttributes) as THREE.BufferAttribute[][]) {
                for (const attr of morphList) {
                    decodedGeomBytes += attr.array.byteLength;
                }
            }
        }

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
            if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
            if (!seenMats.has(mat.uuid)) {
                seenMats.add(mat.uuid);
                totalMaterials++;
                if (mat.map) texturedMaterials++;
            }
            const slots = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap, mat.emissiveMap];
            for (const tex of slots) {
                if (!tex || seenTextures.has(tex.uuid)) continue;
                seenTextures.add(tex.uuid);
                const img = tex.image as { width?: number; height?: number } | undefined;
                const w = img?.width || 0;
                const h = img?.height || 0;
                if (tex instanceof THREE.CompressedTexture) {
                    hasKtx2 = true;
                    // Conservative GPU-compressed estimate (~1 byte/pixel + mips)
                    estVramBytes += Math.round(w * h * 1.33);
                } else {
                    // Uncompressed RGBA8 / decoded WebP texture + mip chain
                    estVramBytes += Math.round(w * h * 4 * 1.33);
                }
            }
        }
    });

    return { decodedGeomBytes, estVramBytes, hasKtx2, triangles, drawCalls, texturedMaterials, totalMaterials };
}

function findBone(root: THREE.Object3D, candidates: readonly string[]): THREE.Object3D | null {
    const lowerSet = new Set(candidates.map((c) => c.toLowerCase()));
    let found: THREE.Object3D | null = null;
    root.traverse((obj) => {
        if (found) return;
        const n = (obj.name || '').toLowerCase();
        if (lowerSet.has(n)) found = obj;
    });
    return found;
}

export async function loadAvatar3DRig(
    url: string,
    renderer: THREE.WebGLRenderer,
    opts?: { emissiveMaterials?: readonly string[]; cameraDistance?: number; cameraOffsetY?: number },
): Promise<LoadedAvatarRig> {
    const rawBuffer = await fetchValidatedGlbBuffer(url);
    const { draco, ktx2 } = ensureDecoders(renderer);

    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    loader.setKTX2Loader(ktx2);
    loader.setMeshoptDecoder(MeshoptDecoder);

    const gltf = await new Promise<GLTF>((resolve, reject) => {
        loader.parse(rawBuffer.slice(0), '', resolve, reject);
    });

    const scene = gltf.scene;
    scene.updateMatrixWorld(true);

    const rigRoot = new THREE.Group();
    rigRoot.add(scene);

    // Bind morph targets across all meshes using ARKit/LiveLink/MetaHuman alias normalization
    const morphBindings: MorphTargetBinding[] = [];
    const matchedArkit = new Set<number>();
    scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !obj.morphTargetDictionary || !obj.morphTargetInfluences) return;
        const pairs: Array<[number, number]> = [];
        for (const [rawName, morphIdx] of Object.entries(obj.morphTargetDictionary)) {
            const canonical = normalizeMorphTargetName(rawName);
            if (!canonical) continue;
            const arkitIdx = ARKIT_INDEX[canonical];
            pairs.push([morphIdx, arkitIdx]);
            matchedArkit.add(arkitIdx);
        }
        if (pairs.length > 0) morphBindings.push({ mesh: obj, pairs });
    });

    // Auto-detect head, neck, and eye bones (supports Rocketbox, Mixamo, MetaHuman, and generic rigs)
    const headBone = findBone(scene, ['head', 'Head', 'mixamorigHead', 'CC_Base_Head', 'Bip01 Head', 'Bip01_Head']);
    const neckBone = findBone(scene, ['neck_01', 'neck', 'Neck', 'mixamorigNeck', 'CC_Base_NeckTwist01', 'Bip01 Neck']);
    const leftEyeBone = findBone(scene, ['FACIAL_L_Eye', 'LeftEye', 'eye_L', 'left_eye', 'mixamorigLeftEye']);
    const rightEyeBone = findBone(scene, ['FACIAL_R_Eye', 'RightEye', 'eye_R', 'right_eye', 'mixamorigRightEye']);

    // Auto-frame portrait head + shoulders regardless of whether GLB is cropped bust or full-body Rocketbox
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    let focusY = center.y;
    let portraitSpan = Math.max(0.28, size.y * 0.85);
    if (headBone) {
        const headPos = new THREE.Vector3();
        headBone.getWorldPosition(headPos);
        focusY = headPos.y + 0.03;
        // For full-body meshes (height > 1.0m), frame tightly around head+upper shoulders (~0.46m span)
        portraitSpan = size.y > 1.0 ? 0.46 : Math.max(0.28, size.y * 0.96);
    } else if (size.y > 1.0) {
        // Fallback when no named head bone exists on a full-body mesh
        focusY = box.max.y - size.y * 0.14;
        portraitSpan = 0.46;
    }

    // Center X/Z around bust centroid
    scene.position.x -= center.x;
    scene.position.z -= center.z;
    scene.position.y -= focusY;

    const fovRad = (28 * Math.PI) / 180;
    const defaultDist = (portraitSpan * 0.56) / Math.tan(fovRad / 2);
    const recommendedDistance = opts?.cameraDistance ?? Math.max(0.55, Math.min(2.6, defaultDist));
    const offsetY = opts?.cameraOffsetY ?? 0;

    const emissiveMaterials = enhanceAvatarMaterials(scene, opts?.emissiveMaterials);
    const budget = measureDecodedBudget(scene);
    if (budget.totalMaterials > 0 && budget.texturedMaterials === 0) {
        console.warn(
            `[Avatar3D] ${url} loaded ${budget.totalMaterials} standard materials with 0 base-color textures (check CSP connect-src blob: for GLTFLoader/ImageBitmapLoader decoding).`,
        );
    }

    return {
        scene,
        rigRoot,
        headBone,
        neckBone,
        leftEyeBone,
        rightEyeBone,
        headRestQuat: headBone ? headBone.quaternion.clone() : new THREE.Quaternion(),
        neckRestQuat: neckBone ? neckBone.quaternion.clone() : new THREE.Quaternion(),
        leftEyeRestQuat: leftEyeBone ? leftEyeBone.quaternion.clone() : new THREE.Quaternion(),
        rightEyeRestQuat: rightEyeBone ? rightEyeBone.quaternion.clone() : new THREE.Quaternion(),
        morphBindings,
        emissiveMaterials,
        focusY: offsetY,
        recommendedDistance,
        ...budget,
        matchedArkitCount: matchedArkit.size,
    };
}

export function disposeAvatarScene(root: THREE.Object3D): void {
    const disposedGeoms = new Set<string>();
    const disposedMats = new Set<string>();
    const disposedTextures = new Set<string>();

    root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const geom = obj.geometry;
        if (geom && !disposedGeoms.has(geom.uuid)) {
            disposedGeoms.add(geom.uuid);
            geom.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
            if (!mat || disposedMats.has(mat.uuid)) continue;
            disposedMats.add(mat.uuid);
            if (mat instanceof THREE.MeshStandardMaterial) {
                const slots = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap, mat.emissiveMap];
                for (const tex of slots) {
                    if (tex && !disposedTextures.has(tex.uuid)) {
                        disposedTextures.add(tex.uuid);
                        tex.dispose();
                    }
                }
            }
            mat.dispose();
        }
    });
}

export function disposeSharedDecoders(): void {
    sharedDraco?.dispose();
    sharedDraco = null;
    sharedKtx2?.dispose();
    sharedKtx2 = null;
    cachedBuffers.clear();
}
