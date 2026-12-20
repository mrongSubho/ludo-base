'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { CharacterReactionKind } from '../useCharacterReactionEngine';
import type { CharacterVisualTheme } from '../characterVisuals';
import { Avatar3DExpressionSolver } from './Avatar3DExpressionSolver';
import { disposeAvatarScene, loadAvatar3DRig, type LoadedAvatarRig } from './Avatar3DAssetLoader';

export interface Avatar3DInspectorCanvasProps {
    glbUrl: string;
    fallbackSrc?: string;
    label: string;
    defaultTheme?: CharacterVisualTheme;
    emissiveMaterials?: readonly string[];
    cameraDistance?: number;
    cameraOffsetY?: number;
}

const THEME_LIGHTING: Readonly<
    Record<
        CharacterVisualTheme,
        { key: number; keyInt: number; fill: number; fillInt: number; hemiInt: number; rim: number; rimInt: number }
    >
> = {
    '3077': { key: 0xd8f7ff, keyInt: 1.45, fill: 0x3b5f80, fillInt: 0.45, hemiInt: 0.42, rim: 0x00e5ff, rimInt: 1.6 },
    daybreak: { key: 0xfff7ec, keyInt: 1.55, fill: 0xe8eef5, fillInt: 0.65, hemiInt: 0.55, rim: 0x0d6d87, rimInt: 1.3 },
    retro: { key: 0xccf6ff, keyInt: 1.4, fill: 0xd966ff, fillInt: 0.55, hemiInt: 0.42, rim: 0x5ce1ff, rimInt: 1.55 },
};

const TEST_EXPRESSIONS: ReadonlyArray<{ id: 'idle' | CharacterReactionKind; label: string }> = [
    { id: 'idle', label: 'Idle' },
    { id: 'rolled_six', label: 'Roll 6' },
    { id: 'capture_attacker', label: 'Capture' },
    { id: 'capture_victim', label: 'Hit' },
    { id: 'nuke_hit', label: 'Nuke' },
    { id: 'victory', label: 'Victory' },
];

/**
 * Interactive standalone 3D avatar showcase inside Marketplace Right Inspector:
 *   - 360° damped OrbitControls
 *   - Live cursor gaze tracking
 *   - Wireframe topology rig toggle
 *   - 3-theme PBR lighting switcher (3077 · Daybreak · Retro)
 *   - 6-button ARKit expression test strip
 *   - Graceful 2D portrait fallback on 404 / invalid GLB / context loss
 */
export function Avatar3DInspectorCanvas({
    glbUrl,
    fallbackSrc,
    label,
    defaultTheme = '3077',
    emissiveMaterials,
    cameraDistance,
    cameraOffsetY,
}: Avatar3DInspectorCanvasProps) {
    const mountRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const solverRef = useRef<Avatar3DExpressionSolver>(new Avatar3DExpressionSolver('left', 0));
    const rigRef = useRef<LoadedAvatarRig | null>(null);
    const lightsRef = useRef<{
        key: THREE.DirectionalLight;
        fill: THREE.DirectionalLight;
        hemi: THREE.HemisphereLight;
        rim: THREE.DirectionalLight;
    } | null>(null);
    const seqRef = useRef(0);

    const [ready, setReady] = useState(false);
    const [failed, setFailed] = useState(false);
    const [wireframe, setWireframe] = useState(false);
    const [theme, setTheme] = useState<CharacterVisualTheme>(defaultTheme);
    const [activeExpr, setActiveExpr] = useState<'idle' | CharacterReactionKind>('idle');

    useEffect(() => {
        const host = mountRef.current;
        const canvas = canvasRef.current;
        if (!host || !canvas) return;

        let disposed = false;
        let rafId: number | null = null;
        let lastMs = performance.now();

        const renderer = new THREE.WebGLRenderer({
            canvas,
            alpha: true,
            antialias: true,
            powerPreference: 'high-performance',
        });
        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.92;

        const scene = new THREE.Scene();
        const pmrem = new THREE.PMREMGenerator(renderer);
        const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
        scene.environment = envRT.texture;
        scene.environmentIntensity = 0.45;

        const preset = THEME_LIGHTING[theme];
        const key = new THREE.DirectionalLight(preset.key, preset.keyInt);
        key.position.set(1.5, 1.8, 2.2);
        scene.add(key);

        const fill = new THREE.DirectionalLight(preset.fill, preset.fillInt);
        fill.position.set(-1.8, 0.5, 1.6);
        scene.add(fill);

        const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, preset.hemiInt);
        scene.add(hemi);

        const rim = new THREE.DirectionalLight(preset.rim, preset.rimInt);
        rim.position.set(-1.0, 1.2, -2.0);
        scene.add(rim);
        lightsRef.current = { key, fill, hemi, rim };

        const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 12);
        const controls = new OrbitControls(camera, canvas);
        controls.enableDamping = true;
        controls.enablePan = false;
        controls.minDistance = 0.45;
        controls.maxDistance = 2.6;
        controls.minPolarAngle = Math.PI * 0.25;
        controls.maxPolarAngle = Math.PI * 0.72;

        const resize = () => {
            const rect = host.getBoundingClientRect();
            const w = Math.max(1, Math.round(rect.width));
            const h = Math.max(1, Math.round(rect.height));
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
            renderer.setSize(w, h, false);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
        };
        resize();
        const ro = new ResizeObserver(resize);
        ro.observe(host);

        const onContextLost = (e: Event) => {
            e.preventDefault();
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            rafId = null;
            setReady(false);
            setFailed(true);
        };
        canvas.addEventListener('webglcontextlost', onContextLost, false);

        const tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');
        const tempQuat = new THREE.Quaternion();

        void loadAvatar3DRig(glbUrl, renderer, {
            emissiveMaterials,
            cameraDistance,
            cameraOffsetY,
        })
            .then((rig) => {
                if (disposed) {
                    disposeAvatarScene(rig.scene);
                    return;
                }
                rigRef.current = rig;
                scene.add(rig.rigRoot);
                camera.position.set(0, rig.focusY, rig.recommendedDistance);
                controls.target.set(0, rig.focusY, 0);
                controls.update();
                setFailed(false);
                setReady(true);
            })
            .catch(() => {
                if (!disposed) {
                    setReady(false);
                    setFailed(true);
                }
            });

        const loop = (now: number) => {
            if (disposed) return;
            rafId = window.requestAnimationFrame(loop);
            const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
            lastMs = now;

            const rig = rigRef.current;
            if (rig) {
                const pose = solverRef.current.step(dt);
                rig.rigRoot.position.set(pose.offsetX, pose.offsetY, pose.offsetZ);
                if (rig.headBone) {
                    tempEuler.set(pose.headPitch * 0.72, pose.headYaw * 0.72, pose.headRoll * 0.72, 'YXZ');
                    tempQuat.setFromEuler(tempEuler);
                    rig.headBone.quaternion.copy(rig.headRestQuat).multiply(tempQuat);
                } else {
                    rig.rigRoot.rotation.set(pose.headPitch, pose.headYaw, pose.headRoll, 'YXZ');
                }
                if (rig.neckBone) {
                    tempEuler.set(pose.headPitch * 0.28, pose.headYaw * 0.28, pose.headRoll * 0.28, 'YXZ');
                    tempQuat.setFromEuler(tempEuler);
                    rig.neckBone.quaternion.copy(rig.neckRestQuat).multiply(tempQuat);
                }
                if (rig.leftEyeBone && rig.rightEyeBone) {
                    tempEuler.set((pose.eyePitch - pose.headPitch) * 0.6, (pose.eyeYaw - pose.headYaw) * 0.6, 0, 'YXZ');
                    tempQuat.setFromEuler(tempEuler);
                    rig.leftEyeBone.quaternion.copy(rig.leftEyeRestQuat).multiply(tempQuat);
                    rig.rightEyeBone.quaternion.copy(rig.rightEyeRestQuat).multiply(tempQuat);
                }
                for (const b of rig.morphBindings) {
                    const inf = b.mesh.morphTargetInfluences!;
                    for (const [mIdx, aIdx] of b.pairs) {
                        inf[mIdx] = pose.weights[aIdx];
                    }
                }
            }
            controls.update();
            renderer.render(scene, camera);
        };
        rafId = window.requestAnimationFrame(loop);

        return () => {
            disposed = true;
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            ro.disconnect();
            canvas.removeEventListener('webglcontextlost', onContextLost);
            controls.dispose();
            if (rigRef.current) {
                scene.remove(rigRef.current.rigRoot);
                disposeAvatarScene(rigRef.current.scene);
                rigRef.current = null;
            }
            lightsRef.current = null;
            envRT.dispose();
            pmrem.dispose();
            renderer.dispose();
        };
    }, [glbUrl, emissiveMaterials, cameraDistance, cameraOffsetY]);

    // Update theme studio lighting without rebuilding the WebGL context
    useEffect(() => {
        const l = lightsRef.current;
        if (!l) return;
        const p = THEME_LIGHTING[theme];
        l.key.color.setHex(p.key);
        l.key.intensity = p.keyInt;
        l.fill.color.setHex(p.fill);
        l.fill.intensity = p.fillInt;
        l.hemi.intensity = p.hemiInt;
        l.rim.color.setHex(p.rim);
        l.rim.intensity = p.rimInt;
    }, [theme]);

    // Toggle wireframe rig inspection mode
    useEffect(() => {
        const rig = rigRef.current;
        if (!rig) return;
        rig.scene.traverse((obj) => {
            if (!(obj instanceof THREE.Mesh)) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
                if ('wireframe' in m) {
                    (m as THREE.MeshStandardMaterial).wireframe = wireframe;
                    m.needsUpdate = true;
                }
            }
        });
    }, [wireframe, ready]);

    const triggerExpression = (id: 'idle' | CharacterReactionKind) => {
        setActiveExpr(id);
        if (id === 'idle') {
            solverRef.current.setInputs({ isWinner: false, isDefeated: false });
            return;
        }
        solverRef.current.setInputs({
            isWinner: id === 'victory',
            isDefeated: false,
            reaction: { seq: ++seqRef.current, kind: id },
        });
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
        const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
        solverRef.current.setInputs({ pointerX: nx, pointerY: ny });
    };

    return (
        <div className="flex flex-col gap-2">
            <div
                ref={mountRef}
                onPointerMove={handlePointerMove}
                onPointerLeave={() => solverRef.current.setInputs({ pointerX: 0, pointerY: 0 })}
                className="relative h-[220px] w-full rounded-2xl border border-line-soft bg-surface-recessed overflow-hidden flex items-center justify-center"
            >
                {fallbackSrc && (
                    <img
                        src={fallbackSrc}
                        alt={label}
                        width={196}
                        height={196}
                        draggable={false}
                        className={`character-cutout-fade absolute inset-0 w-full h-full object-contain object-bottom pointer-events-none select-none ${
                            ready ? 'opacity-0' : 'opacity-100'
                        }`}
                    />
                )}

                <canvas
                    ref={canvasRef}
                    className={`relative z-10 w-full h-full cursor-grab active:cursor-grabbing ${ready ? 'opacity-100' : 'opacity-0'}`}
                    aria-label={`${label} 3D interactive preview`}
                />

                {/* Top Controls: Wireframe Rig Toggle + 3-Theme Lighting Switcher */}
                <div className="absolute bottom-2 left-2 right-2 z-20 flex items-center justify-between gap-1.5 pointer-events-none">
                    <button
                        type="button"
                        onClick={() => setWireframe((w) => !w)}
                        disabled={!ready}
                        className={`pointer-events-auto px-2 py-0.5 rounded-md border text-ludo-xs font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-45 ${
                            wireframe
                                ? 'bg-accent-soft border-accent text-accent'
                                : 'bg-surface-panel/90 border-line-soft text-ink-muted hover:text-ink-strong'
                        }`}
                    >
                        Wireframe
                    </button>

                    <div className="pointer-events-auto inline-flex items-center rounded-md border border-line-soft bg-surface-panel/90 p-0.5 gap-0.5">
                        {(['3077', 'daybreak', 'retro'] as const).map((t) => (
                            <button
                                key={t}
                                type="button"
                                onClick={() => setTheme(t)}
                                className={`px-1.5 py-0.5 rounded text-ludo-xs font-mono font-bold uppercase cursor-pointer transition-colors ${
                                    theme === t ? 'bg-accent text-accent-ink' : 'text-ink-muted hover:text-ink-strong'
                                }`}
                            >
                                {t === 'daybreak' ? 'Day' : t === 'retro' ? 'Ret' : '3077'}
                            </button>
                        ))}
                    </div>
                </div>

                {failed && (
                    <div className="absolute bottom-10 left-2 right-2 z-20 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-surface-panel/90 border border-line-soft text-ludo-xs font-mono text-ink-muted">
                            2D Preview · Upload GLB to R2 to unlock 3D orbit
                        </span>
                    </div>
                )}
            </div>

            {/* 6-Button Expression Test Strip */}
            <div className="grid grid-cols-6 gap-1">
                {TEST_EXPRESSIONS.map((expr) => (
                    <button
                        key={expr.id}
                        type="button"
                        onClick={() => triggerExpression(expr.id)}
                        disabled={!ready}
                        className={`h-7 rounded-md border text-ludo-xs font-mono font-bold transition-colors cursor-pointer disabled:opacity-45 ${
                            activeExpr === expr.id
                                ? 'bg-accent-soft border-accent text-accent'
                                : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong hover:border-line-strong'
                        }`}
                    >
                        {expr.label}
                    </button>
                ))}
            </div>
        </div>
    );
}

export default Avatar3DInspectorCanvas;
