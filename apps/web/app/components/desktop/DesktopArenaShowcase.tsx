'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { onReducedMotionChange, prefersReducedMotion } from '@3077/client/motion';
import { SHARED_PATH } from '@3077/engine/boardLayout';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { DiceCubeIcon } from '../icons';

export interface DesktopArenaShowcaseProps {
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    matchType: '1v1' | '2v2' | '4P';
    theme?: string;
    tokenStyle?: 'orb' | 'chess';
}

type CameraAngle = 'tactical' | 'synergy' | 'overhead';

export function DesktopArenaShowcase({
    gameMode,
    matchType,
    theme = '3077',
    tokenStyle = 'orb',
}: DesktopArenaShowcaseProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [isRolling, setIsRolling] = useState(false);
    const [lastRoll, setLastRoll] = useState<number>(6);
    const [angle, setAngle] = useState<CameraAngle>('tactical');
    const [seedPreview, setSeedPreview] = useState('0x7f9a2e8c…e1f0a9');

    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const diceMeshRef = useRef<THREE.Mesh | null>(null);
    const pawnsRef = useRef<THREE.Group[]>([]);
    const synergyLinesRef = useRef<THREE.Line[]>([]);
    const rimMatRef = useRef<THREE.LineBasicMaterial | null>(null);
    const coreMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
    const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
    const pawnProgressRef = useRef<number[]>([34, 8, 21, 47]);
    const isAnimatingMoveRef = useRef(false);
    const reducedMotionRef = useRef(false);
    const isVisibleRef = useRef(true);

    const applyCameraAngle = useCallback((nextAngle: CameraAngle) => {
        setAngle(nextAngle);
        const cam = cameraRef.current;
        if (!cam) return;
        if (nextAngle === 'tactical') {
            cam.position.set(0, 15.5, 16.2);
            cam.lookAt(0, 0, 0);
            synergyLinesRef.current.forEach((l) => {
                (l.material as THREE.LineBasicMaterial).opacity = 0;
            });
        } else if (nextAngle === 'synergy') {
            cam.position.set(10.5, 13.8, 13.8);
            cam.lookAt(0, 0, 0);
            synergyLinesRef.current.forEach((l) => {
                (l.material as THREE.LineBasicMaterial).opacity = 0.85;
            });
        } else {
            cam.position.set(0, 21.5, 3.8);
            cam.lookAt(0, 0, 0);
            synergyLinesRef.current.forEach((l) => {
                (l.material as THREE.LineBasicMaterial).opacity = 0;
            });
        }
    }, []);

    // Automatically sync camera + accent lighting when formation or theme changes
    useEffect(() => {
        if (matchType === '2v2') {
            applyCameraAngle('synergy');
        } else if (gameMode === 'snakes' || gameMode === 'ctf') {
            applyCameraAngle('overhead');
        } else {
            applyCameraAngle('tactical');
        }

        const accentHex =
            theme === 'light'
                ? matchType === '2v2'
                    ? 0xb45309
                    : 0x0d6d87
                : matchType === '2v2'
                  ? 0xf59e0b
                  : theme === 'retro'
                    ? 0x22d3ee
                    : 0x00e5ff;

        if (rimMatRef.current) rimMatRef.current.color.setHex(accentHex);
        if (coreMatRef.current) coreMatRef.current.color.setHex(accentHex);
        if (keyLightRef.current) keyLightRef.current.color.setHex(accentHex);
    }, [matchType, gameMode, theme, applyCameraAngle]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        reducedMotionRef.current = prefersReducedMotion();
        const unsubMotion = onReducedMotionChange((reduced) => {
            reducedMotionRef.current = reduced;
        });

        const isDaybreak = theme === 'light';
        const width = container.clientWidth || 440;
        const height = container.clientHeight || 240;

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
        camera.position.set(0, 15.5, 16.2);
        camera.lookAt(0, 0, 0);
        cameraRef.current = camera;

        let renderer: THREE.WebGLRenderer;
        try {
            renderer = new THREE.WebGLRenderer({
                antialias: true,
                alpha: true,
                powerPreference: 'high-performance',
            });
        } catch {
            return () => unsubMotion();
        }
        renderer.setSize(width, height);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        const ambientLight = new THREE.AmbientLight(0xffffff, isDaybreak ? 1.35 : 0.9);
        scene.add(ambientLight);

        const keyLight = new THREE.DirectionalLight(isDaybreak ? 0x0d6d87 : 0x00e5ff, isDaybreak ? 1.5 : 2.2);
        keyLight.position.set(8, 18, 12);
        scene.add(keyLight);
        keyLightRef.current = keyLight;

        const rimLight = new THREE.PointLight(0xf59e0b, isDaybreak ? 0.8 : 1.3, 26);
        rimLight.position.set(-10, 6, -10);
        scene.add(rimLight);

        // Board Chassis Slab
        const chassisGeo = new THREE.BoxGeometry(15.6, 0.55, 15.6);
        const chassisMat = new THREE.MeshStandardMaterial({
            color: isDaybreak ? 0xe5e0d5 : 0x080c14,
            metalness: isDaybreak ? 0.25 : 0.86,
            roughness: isDaybreak ? 0.55 : 0.24,
        });
        const chassis = new THREE.Mesh(chassisGeo, chassisMat);
        chassis.position.y = -0.28;
        scene.add(chassis);

        const rimGeo = new THREE.EdgesGeometry(chassisGeo);
        const rimMat = new THREE.LineBasicMaterial({
            color: isDaybreak ? 0x0d6d87 : 0x00e5ff,
            linewidth: 1,
        });
        rimMatRef.current = rimMat;
        const rimLine = new THREE.LineSegments(rimGeo, rimMat);
        rimLine.position.y = -0.28;
        scene.add(rimLine);

        // Single-draw-call 15x15 Instanced Tile Grid
        const TILE_COUNT = 225;
        const tileGeo = new THREE.BoxGeometry(0.86, 0.09, 0.86);
        const tileMat = new THREE.MeshStandardMaterial({
            metalness: isDaybreak ? 0.18 : 0.62,
            roughness: isDaybreak ? 0.62 : 0.36,
        });
        const instancedTiles = new THREE.InstancedMesh(tileGeo, tileMat, TILE_COUNT);

        const dummy = new THREE.Object3D();
        const colorTrack = new THREE.Color(isDaybreak ? 0xfaf8f5 : 0x182232);
        const colorSafe = new THREE.Color(0xf59e0b);
        const colorGreen = new THREE.Color(isDaybreak ? 0x16a34a : 0x00ff66);
        const colorBlue = new THREE.Color(isDaybreak ? 0x0284c7 : 0x0099ff);
        const colorRed = new THREE.Color(isDaybreak ? 0xdc2626 : 0xff0055);
        const colorYellow = new THREE.Color(isDaybreak ? 0xd97706 : 0xffd000);

        let idx = 0;
        for (let r = 0; r < 15; r++) {
            for (let c = 0; c < 15; c++) {
                dummy.position.set((c - 7) * 0.95, 0.04, (r - 7) * 0.95);
                dummy.updateMatrix();
                instancedTiles.setMatrixAt(idx, dummy.matrix);

                if (
                    (r === 6 && c === 1) ||
                    (r === 1 && c === 8) ||
                    (r === 8 && c === 13) ||
                    (r === 13 && c === 6)
                ) {
                    instancedTiles.setColorAt(idx, colorSafe);
                } else if ((r >= 9 && c <= 5) || (r === 7 && c >= 1 && c <= 6)) {
                    instancedTiles.setColorAt(idx, colorGreen);
                } else if ((r <= 5 && c >= 9) || (c === 7 && r >= 1 && r <= 5)) {
                    instancedTiles.setColorAt(idx, colorBlue);
                } else if ((r >= 9 && c >= 9) || (r === 7 && c >= 8 && c <= 13)) {
                    instancedTiles.setColorAt(idx, colorRed);
                } else if ((r <= 5 && c <= 5) || (c === 7 && r >= 9 && r <= 13)) {
                    instancedTiles.setColorAt(idx, colorYellow);
                } else {
                    instancedTiles.setColorAt(idx, colorTrack);
                }
                idx++;
            }
        }
        instancedTiles.instanceMatrix.needsUpdate = true;
        if (instancedTiles.instanceColor) instancedTiles.instanceColor.needsUpdate = true;
        scene.add(instancedTiles);

        // Center Core Hexagon
        const coreGeo = new THREE.CylinderGeometry(1.55, 1.55, 0.2, 6);
        const coreMat = new THREE.MeshStandardMaterial({
            color: isDaybreak ? 0x0d6d87 : 0x00e5ff,
            emissive: isDaybreak ? 0x063847 : 0x003b55,
            metalness: 0.85,
            roughness: 0.15,
        });
        coreMatRef.current = coreMat;
        const coreHex = new THREE.Mesh(coreGeo, coreMat);
        coreHex.position.y = 0.11;
        scene.add(coreHex);

        // Floating Center Die
        const diceGeo = new THREE.BoxGeometry(0.84, 0.84, 0.84);
        const diceMat = new THREE.MeshStandardMaterial({
            color: isDaybreak ? 0xffffff : 0x070a10,
            emissive: isDaybreak ? 0x000000 : 0x002b3d,
            metalness: isDaybreak ? 0.2 : 0.92,
            roughness: 0.18,
        });
        const diceMesh = new THREE.Mesh(diceGeo, diceMat);
        diceMesh.position.set(0, 1.75, 0);
        scene.add(diceMesh);
        diceMeshRef.current = diceMesh;

        const diceEdgesGeo = new THREE.EdgesGeometry(diceGeo);
        const diceEdgesMat = new THREE.LineBasicMaterial({
            color: isDaybreak ? 0x0d6d87 : 0x00e5ff,
        });
        diceMesh.add(new THREE.LineSegments(diceEdgesGeo, diceEdgesMat));

        // 4 Orbital / Chess Tokens
        const pawnHexes = isDaybreak
            ? [0x16a34a, 0x0284c7, 0xdc2626, 0xd97706]
            : [0x00ff66, 0x0099ff, 0xff0055, 0xffd000];
        const pawns: THREE.Group[] = [];

        pawnHexes.forEach((hex, i) => {
            const group = new THREE.Group();
            if (tokenStyle === 'chess') {
                const base = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.34, 0.4, 0.2, 16),
                    new THREE.MeshStandardMaterial({ color: hex, metalness: 0.75, roughness: 0.25 }),
                );
                const stem = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.17, 0.27, 0.48, 16),
                    new THREE.MeshStandardMaterial({ color: hex, metalness: 0.68, roughness: 0.3 }),
                );
                stem.position.y = 0.34;
                const head = new THREE.Mesh(
                    new THREE.SphereGeometry(0.23, 16, 16),
                    new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.35 }),
                );
                head.position.y = 0.68;
                group.add(base, stem, head);
            } else {
                const sphere = new THREE.Mesh(
                    new THREE.SphereGeometry(0.35, 22, 22),
                    new THREE.MeshStandardMaterial({
                        color: hex,
                        emissive: hex,
                        emissiveIntensity: isDaybreak ? 0.22 : 0.55,
                        metalness: 0.85,
                        roughness: 0.14,
                    }),
                );
                sphere.position.y = 0.4;
                const ring = new THREE.Mesh(
                    new THREE.TorusGeometry(0.48, 0.038, 8, 24),
                    new THREE.MeshBasicMaterial({ color: hex }),
                );
                ring.position.y = 0.4;
                ring.rotation.x = Math.PI / 2.4;
                group.add(sphere, ring);
            }

            const pt = SHARED_PATH[pawnProgressRef.current[i]] || { r: 8, c: 8 };
            group.position.set((pt.c - 8) * 0.95, 0.1, (pt.r - 8) * 0.95);
            scene.add(group);
            pawns.push(group);
        });
        pawnsRef.current = pawns;

        // 2v2 Diagonal Synergy Links
        const lineMatA = new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0 });
        const lineA = new THREE.Line(new THREE.BufferGeometry().setFromPoints([pawns[0].position, pawns[1].position]), lineMatA);
        scene.add(lineA);

        const lineMatB = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0 });
        const lineB = new THREE.Line(new THREE.BufferGeometry().setFromPoints([pawns[2].position, pawns[3].position]), lineMatB);
        scene.add(lineB);
        synergyLinesRef.current = [lineA, lineB];

        const handleResize = () => {
            if (!container) return;
            const w = container.clientWidth || 440;
            const h = container.clientHeight || 240;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
        };
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
        ro?.observe(container);

        const io = new IntersectionObserver(([entry]) => {
            isVisibleRef.current = entry.isIntersecting;
        });
        io.observe(container);

        let targetRotY = 0;
        let targetRotX = 0;
        const onMouseMove = (e: MouseEvent) => {
            const rect = container.getBoundingClientRect();
            const x = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
            const y = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
            targetRotY = x * 0.22;
            targetRotX = y * 0.12;
        };
        container.addEventListener('mousemove', onMouseMove);

        let rafId = 0;
        const clock = new THREE.Clock();
        const animate = () => {
            rafId = requestAnimationFrame(animate);
            if (!isVisibleRef.current) return;
            clock.getDelta();
            const t = clock.getElapsedTime();

            chassis.rotation.y += (targetRotY - chassis.rotation.y) * 0.05;
            chassis.rotation.x += (targetRotX - chassis.rotation.x) * 0.05;
            rimLine.rotation.y = chassis.rotation.y;
            rimLine.rotation.x = chassis.rotation.x;
            instancedTiles.rotation.y = chassis.rotation.y;
            instancedTiles.rotation.x = chassis.rotation.x;

            if (!reducedMotionRef.current) {
                diceMesh.position.y = 1.75 + Math.sin(t * 2.4) * 0.1;
                diceMesh.rotation.y += 0.008;
            }

            pawns.forEach((p, i) => {
                if (!reducedMotionRef.current && !isAnimatingMoveRef.current) {
                    p.position.y = 0.1 + Math.sin(t * 2.8 + i) * 0.05;
                }
            });

            if (pawns[0] && pawns[1]) {
                lineA.geometry.setFromPoints([
                    new THREE.Vector3(pawns[0].position.x, pawns[0].position.y + 0.4, pawns[0].position.z),
                    new THREE.Vector3(pawns[1].position.x, pawns[1].position.y + 0.4, pawns[1].position.z),
                ]);
            }
            if (pawns[2] && pawns[3]) {
                lineB.geometry.setFromPoints([
                    new THREE.Vector3(pawns[2].position.x, pawns[2].position.y + 0.4, pawns[2].position.z),
                    new THREE.Vector3(pawns[3].position.x, pawns[3].position.y + 0.4, pawns[3].position.z),
                ]);
            }

            renderer.render(scene, camera);
        };
        animate();

        return () => {
            unsubMotion();
            ro?.disconnect();
            io.disconnect();
            container.removeEventListener('mousemove', onMouseMove);
            cancelAnimationFrame(rafId);
            chassisGeo.dispose();
            chassisMat.dispose();
            rimGeo.dispose();
            rimMat.dispose();
            tileGeo.dispose();
            tileMat.dispose();
            coreGeo.dispose();
            coreMat.dispose();
            diceGeo.dispose();
            diceMat.dispose();
            diceEdgesGeo.dispose();
            diceEdgesMat.dispose();
            renderer.dispose();
            renderer.forceContextLoss();
            container.innerHTML = '';
        };
    }, [theme, tokenStyle]);

    const handleTestRoll = useCallback(() => {
        if (isRolling) return;
        getSoundEngine().play('ui_click');
        setIsRolling(true);

        const rollVal = Math.floor(Math.random() * 6) + 1;
        setLastRoll(rollVal);
        const randHex = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
        setSeedPreview(`0x${randHex.slice(0, 8)}…${randHex.slice(-4)}`);

        const dice = diceMeshRef.current;
        if (!dice) {
            setIsRolling(false);
            return;
        }

        const startX = dice.rotation.x;
        const startY = dice.rotation.y;
        const extra = 4 * Math.PI;
        const dur = reducedMotionRef.current ? 0.15 : 0.65;
        let elapsed = 0;

        const timer = window.setInterval(() => {
            elapsed += 0.03;
            const p = Math.min(elapsed / dur, 1);
            const ease = 1 - Math.pow(1 - p, 3);
            dice.rotation.x = startX + extra * ease;
            dice.rotation.y = startY + extra * 1.4 * ease;

            if (p >= 1) {
                window.clearInterval(timer);
                setIsRolling(false);

                const pawn0 = pawnsRef.current[0];
                if (pawn0 && !reducedMotionRef.current) {
                    isAnimatingMoveRef.current = true;
                    const nextIdx = (pawnProgressRef.current[0] + rollVal) % SHARED_PATH.length;
                    pawnProgressRef.current[0] = nextIdx;
                    const pt = SHARED_PATH[nextIdx] || { r: 8, c: 8 };
                    const tx = (pt.c - 8) * 0.95;
                    const tz = (pt.r - 8) * 0.95;
                    const sx = pawn0.position.x;
                    const sz = pawn0.position.z;
                    let ht = 0;
                    const hopTimer = window.setInterval(() => {
                        ht += 0.045;
                        const hp = Math.min(ht / 0.45, 1);
                        pawn0.position.x = sx + (tx - sx) * hp;
                        pawn0.position.z = sz + (tz - sz) * hp;
                        pawn0.position.y = 0.1 + 3.6 * hp * (1 - hp);
                        if (hp >= 1) {
                            window.clearInterval(hopTimer);
                            pawn0.position.y = 0.1;
                            isAnimatingMoveRef.current = false;
                        }
                    }, 28);
                }
            }
        }, 28);
    }, [isRolling]);

    return (
        <div className="relative w-full h-[228px] xl:h-[248px] rounded-[12px] overflow-hidden border border-line-soft bg-surface-page/75">
            <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

            {/* Top HUD Overlay */}
            <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none text-ludo-xs font-mono">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-panel/85 backdrop-blur-md border border-line-soft">
                    <span className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot" />
                    <span className="font-bold uppercase tracking-wider text-ink-strong">
                        LIVE 3D PREVIEW
                    </span>
                </div>

                <div className="px-2.5 py-1 rounded-md bg-surface-panel/85 backdrop-blur-md border border-line-soft text-ink-muted tabular-nums">
                    RNG <span className="text-accent font-semibold">{seedPreview}</span>
                </div>
            </div>

            {/* Bottom Camera & Interactive Test Die Bar */}
            <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-surface-panel/90 backdrop-blur-md border border-line-soft">
                    {(
                        [
                            { id: 'tactical', label: 'Orbit' },
                            { id: 'synergy', label: '2v2 Link' },
                            { id: 'overhead', label: 'Top-Down' },
                        ] as const
                    ).map((cam) => (
                        <button
                            key={cam.id}
                            type="button"
                            onClick={() => applyCameraAngle(cam.id)}
                            className={`px-2 py-1 rounded text-ludo-xs font-mono uppercase font-semibold transition-colors cursor-pointer ${
                                angle === cam.id
                                    ? 'bg-accent text-accent-ink'
                                    : 'text-ink-muted hover:text-ink-strong'
                            }`}
                        >
                            {cam.label}
                        </button>
                    ))}
                </div>

                <button
                    type="button"
                    onClick={handleTestRoll}
                    disabled={isRolling}
                    className="h-7 px-2.5 rounded-md bg-surface-panel/90 hover:bg-surface-hover backdrop-blur-md border border-accent/45 text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                    <DiceCubeIcon className="w-3.5 h-3.5 text-accent" active />
                    <span>{isRolling ? 'Rolling…' : 'Test Roll'}</span>
                    <span className="px-1.5 py-0.5 rounded bg-accent/15 text-accent tabular-nums">
                        {lastRoll}
                    </span>
                </button>
            </div>
        </div>
    );
}

export default DesktopArenaShowcase;
