'use client';

import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import type { GameState, PlayerColor } from '@3077/engine/types';
import type { Player } from '@/hooks/useGameEngine';
import type { AnimationBarrier } from '@3077/engine/animationBarrier';
import {
    SNAKES_JUMP_MAP,
    SNAKES_SERPENTS,
    SNAKES_SVG_SIZE,
    computeSnakesCubicBezier,
    evalCubicBezier,
    evalCubicBezierTangent,
    snakeHalfWidthFactor,
    tileToSvgCenter,
} from '@3077/engine/engine/snakes';
import { prefersReducedMotion } from '@3077/client/motion';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { isLocalControlledSeat } from '@3077/engine/audio/boardAudioState';

interface SnakesTokenLayerProps {
    players: Player[];
    gameState: GameState;
    myColor?: PlayerColor;
    spectatorMode?: boolean;
    isPassAndPlay?: boolean;
    playerCount?: '1v1' | '4P' | '2v2';
    canInteract: boolean;
    onTokenClick: (color: PlayerColor, tokenIndex: number) => void;
    onActiveLinkChange?: (linkId: string | null) => void;
    animationBarrier?: AnimationBarrier | null;
}

const COLOR_RING: Record<PlayerColor, { fill: string; rim: string; glow: string }> = {
    green: { fill: '#10b981', rim: '#6ee7b7', glow: 'rgba(16, 185, 129, 0.55)' },
    red: { fill: '#ef4444', rim: '#fca5a5', glow: 'rgba(239, 68, 68, 0.55)' },
    yellow: { fill: '#eab308', rim: '#fef08a', glow: 'rgba(234, 179, 8, 0.55)' },
    blue: { fill: '#3b82f6', rim: '#93c5fd', glow: 'rgba(59, 130, 246, 0.55)' },
};

/** Multi-token cluster offsets in SVG units (1000×1000 space, 100 units per tile). */
function clusterOffset(indexInCluster: number, clusterSize: number): { dx: number; dy: number } {
    if (clusterSize <= 1) return { dx: 0, dy: 0 };
    if (clusterSize === 2) {
        return indexInCluster === 0 ? { dx: -17, dy: 0 } : { dx: 17, dy: 0 };
    }
    if (clusterSize === 3) {
        const pts = [
            { dx: 0, dy: -16 },
            { dx: -18, dy: 14 },
            { dx: 18, dy: 14 },
        ];
        return pts[indexInCluster] ?? { dx: 0, dy: 0 };
    }
    const pts = [
        { dx: -17, dy: -15 },
        { dx: 17, dy: -15 },
        { dx: -17, dy: 15 },
        { dx: 17, dy: 15 },
    ];
    return pts[indexInCluster] ?? { dx: 0, dy: 0 };
}

/** Entry launch point right below Tile 1 when launching from off-board staging tray. */
function launchOriginPoint(): { x: number; y: number } {
    const base = tileToSvgCenter(1); // (50, 950)
    return { x: base.x, y: 1015 };
}

export const SnakesTokenLayer: React.FC<SnakesTokenLayerProps> = ({
    players,
    gameState,
    myColor,
    spectatorMode = false,
    isPassAndPlay = false,
    playerCount = '4P',
    canInteract,
    onTokenClick,
    onActiveLinkChange,
    animationBarrier,
}) => {
    const tokenElsRef = useRef<Partial<Record<PlayerColor, HTMLButtonElement | null>>>({});
    // Compositor-only consumption VFX refs (zero React re-renders per frame)
    const mouthElRef = useRef<HTMLDivElement | null>(null);
    const bulgeElRef = useRef<HTMLDivElement | null>(null);
    const spitRingElRef = useRef<HTMLDivElement | null>(null);

    // Track each seat's last committed tile so animations ONLY fire on actual tile changes
    // (immune to timer ticks, dice rolls, turn passes, or stale lastSnakesJump).
    const prevPositionsRef = useRef<Partial<Record<PlayerColor, number>>>({});
    const initializedRef = useRef(false);
    const [animatingColor, setAnimatingColor] = useState<PlayerColor | null>(null);
    const activeTlRef = useRef<gsap.core.Timeline | null>(null);

    const seatedColors = players.map((p) => p.color);
    const positionsKey = seatedColors
        .map((c) => `${c}:${Number(gameState.positions?.[c]?.[0] ?? 0)}`)
        .join('|');

    const resetConsumeVfx = () => {
        if (mouthElRef.current) mouthElRef.current.style.opacity = '0';
        if (bulgeElRef.current) bulgeElRef.current.style.opacity = '0';
        if (spitRingElRef.current) spitRingElRef.current.style.opacity = '0';
    };

    // Compute static resting SVG positions for all on-board seated players
    const restingCoords = (() => {
        const byTile = new Map<number, PlayerColor[]>();
        for (const color of seatedColors) {
            const tile = Number(gameState.positions?.[color]?.[0] ?? 0);
            if (tile <= 0) continue;
            const list = byTile.get(tile) ?? [];
            list.push(color);
            byTile.set(tile, list);
        }
        const out: Partial<Record<PlayerColor, { x: number; y: number; tile: number }>> = {};
        for (const color of seatedColors) {
            const tile = Number(gameState.positions?.[color]?.[0] ?? 0);
            if (tile <= 0) continue;
            const peers = byTile.get(tile) ?? [color];
            const idx = Math.max(0, peers.indexOf(color));
            const center = tileToSvgCenter(tile);
            const off = clusterOffset(idx, peers.length);
            out[color] = { x: center.x + off.dx, y: center.y + off.dy, tile };
        }
        return out;
    })();

    // Sync non-animating token positions cleanly via compositor-only translate3d
    useEffect(() => {
        for (const color of seatedColors) {
            if (color === animatingColor) continue;
            const el = tokenElsRef.current[color];
            const coord = restingCoords[color];
            if (!el || !coord) continue;
            const xPct = (coord.x / SNAKES_SVG_SIZE) * 100;
            const yPct = (coord.y / SNAKES_SVG_SIZE) * 100;
            el.style.left = `${xPct.toFixed(3)}%`;
            el.style.top = `${yPct.toFixed(3)}%`;
            el.style.opacity = '1';
            el.style.transform = 'translate3d(-50%, -50%, 0) scale(1)';
        }
    }, [positionsKey, animatingColor]);

    // 2-Phase GSAP animation triggered strictly when a seat's actual tile position changes
    useEffect(() => {
        if (!initializedRef.current) {
            for (const color of seatedColors) {
                prevPositionsRef.current[color] = Number(gameState.positions?.[color]?.[0] ?? 0);
            }
            initializedRef.current = true;
            return;
        }

        // Find the seat that moved onto a board tile (updating prevPositions for all changed seats,
        // including any enemy token kicked back to safe Tile 1 on the same transition).
        const preferredMover = gameState.lastSnakesJump?.color ?? null;
        let movedColor: PlayerColor | null = null;
        let fromPos = 0;
        let toPos = 0;
        for (const color of seatedColors) {
            const cur = Number(gameState.positions?.[color]?.[0] ?? 0);
            const prev = prevPositionsRef.current[color] ?? 0;
            if (cur !== prev) {
                prevPositionsRef.current[color] = cur;
                const wasKickedToStart = prev > 1 && cur === 1;
                if (cur > 0 && !wasKickedToStart && (movedColor === null || color === preferredMover)) {
                    movedColor = color;
                    fromPos = prev;
                    toPos = cur;
                }
            }
        }

        if (!movedColor || toPos <= 0) return;

        const isLocalActor = isLocalControlledSeat(movedColor, {
            myColor,
            playerCount,
            spectatorMode,
            isPassAndPlay,
            botColors: new Set(players.filter((pl) => pl.isAi).map((pl) => pl.color)),
            state: gameState,
        });

        const nearSnakeHead = SNAKES_SERPENTS.some((s) => s.from - toPos >= 1 && s.from - toPos <= 3);
        const el = tokenElsRef.current[movedColor];
        if (!el || prefersReducedMotion()) {
            resetConsumeVfx();
            onActiveLinkChange?.(null);
            if (nearSnakeHead) getSoundEngine().play('snakes_snake_hiss', { haptic: isLocalActor });
            return;
        }

        if (activeTlRef.current) {
            activeTlRef.current.kill();
            activeTlRef.current = null;
            resetConsumeVfx();
        }

        // Check if authoritative lastSnakesJump matches this exact transition
        const authJump = gameState.lastSnakesJump;
        const matchedJump =
            authJump &&
            authJump.color === movedColor &&
            authJump.fromPos === fromPos &&
            authJump.finalTile === toPos
                ? authJump
                : null;

        const landedTile = matchedJump ? matchedJump.landedTile : toPos;
        const jumpKind = matchedJump ? matchedJump.kind : 'walk';

        const lockName = `snakes-move-${movedColor}`;
        const stepCount = fromPos <= 0 ? 1 : Math.max(1, landedTile - fromPos);
        const glideMs = jumpKind === 'ladder' ? 660 : jumpKind === 'snake' ? 1160 : 0;
        const totalEstMs = (fromPos <= 0 ? 300 : stepCount * 145) + glideMs + 90;
        animationBarrier?.acquireLock(lockName, totalEstMs);

        setAnimatingColor(movedColor);

        const setElPos = (x: number, y: number, liftPx = 0, scale = 1, opacity = 1) => {
            el.style.left = `${((x / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
            el.style.top = `${((y / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
            el.style.opacity = opacity.toFixed(3);
            el.style.transform = `translate3d(-50%, calc(-50% - ${liftPx.toFixed(1)}px), 0) scale(${scale.toFixed(3)})`;
        };

        const tl = gsap.timeline({
            onComplete: () => {
                resetConsumeVfx();
                el.style.opacity = '1';
                setAnimatingColor(null);
                onActiveLinkChange?.(null);
                animationBarrier?.releaseLock(lockName);
                activeTlRef.current = null;
            },
        });
        activeTlRef.current = tl;

        // Phase 1: Step-by-step arc hops from fromPos -> landedTile
        const startPt = fromPos <= 0 ? launchOriginPoint() : tileToSvgCenter(fromPos);
        setElPos(startPt.x, startPt.y, 0, 1, 1);

        const waypoints: Array<{ x: number; y: number }> = [];
        if (fromPos <= 0) {
            waypoints.push(tileToSvgCenter(landedTile));
        } else if (landedTile > fromPos) {
            for (let t = fromPos + 1; t <= landedTile; t++) {
                waypoints.push(tileToSvgCenter(t));
            }
        } else {
            waypoints.push(tileToSvgCenter(landedTile));
        }

        let prevPt = startPt;
        waypoints.forEach((wp, idx) => {
            const fromP = prevPt;
            const proxy = { p: 0 };
            const hopSec = fromPos <= 0 ? 0.28 : 0.14;
            tl.to(proxy, {
                p: 1,
                duration: hopSec,
                ease: 'power1.inOut',
                onStart: () => {
                    getSoundEngine().play('token_hop', { step: idx, totalSteps: waypoints.length, haptic: isLocalActor });
                },
                onUpdate: () => {
                    const p = proxy.p;
                    const x = fromP.x + (wp.x - fromP.x) * p;
                    const y = fromP.y + (wp.y - fromP.y) * p;
                    const arc = Math.sin(p * Math.PI) * 13;
                    const sc = 1 + Math.sin(p * Math.PI) * 0.14;
                    setElPos(x, y, arc, sc, 1);
                },
            });
            prevPt = wp;
        });

        // Phase 2: Ladder climb OR 3-Stage Mouth-to-Tail Snake Consumption
        const link = jumpKind !== 'walk' ? SNAKES_JUMP_MAP.get(landedTile) ?? null : null;
        if (link && jumpKind === 'ladder') {
            const segments = computeSnakesCubicBezier(link);
            const glideProxy = { t: 0 };
            tl.to(glideProxy, {
                t: 1,
                duration: 0.64,
                ease: 'power2.inOut',
                onStart: () => {
                    onActiveLinkChange?.(link.id);
                },
                onUpdate: () => {
                    const pt = evalCubicBezier(segments, glideProxy.t);
                    const lift = 8 + Math.sin(glideProxy.t * Math.PI) * 10;
                    const sc = 1.12;
                    setElPos(pt.x, pt.y, lift, sc, 1);
                },
            });
        } else if (link && jumpKind === 'snake') {
            const segments = computeSnakesCubicBezier(link);
            const palette = COLOR_RING[movedColor];
            const headPt = evalCubicBezier(segments, 0);
            const headTan = evalCubicBezierTangent(segments, 0);
            const headFaceDeg = (Math.atan2(-headTan.y, -headTan.x) * 180) / Math.PI;
            const tailPt = evalCubicBezier(segments, 1);
            const isBoss = link.id === 'S3';

            // Stage 1 (0 -> 240ms): Strike & Gulp — open jaws flash, token shrinks into mouth & vanishes
            const gulpProxy = { p: 0 };
            tl.to(gulpProxy, {
                p: 1,
                duration: 0.24,
                ease: 'power2.in',
                onStart: () => {
                    onActiveLinkChange?.(link.id);
                    getSoundEngine().play('snakes_snake_gulp', { haptic: isLocalActor });
                    if (mouthElRef.current) {
                        mouthElRef.current.style.left = `${((headPt.x / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
                        mouthElRef.current.style.top = `${((headPt.y / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
                        mouthElRef.current.style.setProperty('--vfx-fill', palette.fill);
                        mouthElRef.current.style.setProperty('--vfx-glow', palette.glow);
                    }
                    if (bulgeElRef.current) {
                        bulgeElRef.current.style.setProperty('--vfx-fill', palette.fill);
                        bulgeElRef.current.style.setProperty('--vfx-rim', palette.rim);
                        bulgeElRef.current.style.setProperty('--vfx-glow', palette.glow);
                    }
                    if (spitRingElRef.current) {
                        spitRingElRef.current.style.left = `${((tailPt.x / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
                        spitRingElRef.current.style.top = `${((tailPt.y / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
                        spitRingElRef.current.style.setProperty('--vfx-rim', palette.rim);
                        spitRingElRef.current.style.setProperty('--vfx-glow', palette.glow);
                    }
                },
                onUpdate: () => {
                    const p = gulpProxy.p;
                    const pt = evalCubicBezier(segments, p * 0.05);
                    const sc = 1 - p * 0.78;
                    const op = Math.max(0, 1 - p * 1.15);
                    setElPos(pt.x, pt.y, (1 - p) * 4, sc, op);

                    if (mouthElRef.current) {
                        const jawScale = (isBoss ? 1.24 : 1.0) * (0.55 + Math.sin(p * Math.PI) * 0.72);
                        const jawOp = Math.sin(p * Math.PI);
                        mouthElRef.current.style.opacity = jawOp.toFixed(3);
                        mouthElRef.current.style.transform = `translate3d(-50%, -50%, 0) rotate(${headFaceDeg.toFixed(1)}deg) scale(${jawScale.toFixed(3)})`;
                    }
                },
                onComplete: () => {
                    el.style.opacity = '0';
                    if (mouthElRef.current) mouthElRef.current.style.opacity = '0';
                },
            });

            // Stage 2 (240 -> 900ms): Internal Digestive Bulge travels down the 3D snake's spine
            const digestProxy = { t: 0.07 };
            tl.to(digestProxy, {
                t: 0.93,
                duration: 0.66,
                ease: 'sine.inOut',
                onStart: () => {
                    getSoundEngine().play('snakes_snake_digest', { haptic: isLocalActor });
                },
                onUpdate: () => {
                    const t = digestProxy.t;
                    const pt = evalCubicBezier(segments, t);
                    const tan = evalCubicBezierTangent(segments, t);
                    const angleDeg = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
                    const widthFactor = snakeHalfWidthFactor(t);
                    const progress = (t - 0.07) / 0.86;
                    const env = Math.sin(Math.max(0, Math.min(1, progress)) * Math.PI);
                    const op = Math.min(0.96, 0.25 + env * 0.85);
                    const bossMult = isBoss ? 1.22 : 1.0;
                    const sx = bossMult * (0.95 + widthFactor * 0.65);
                    const sy = bossMult * (0.72 + widthFactor * 0.52);

                    if (bulgeElRef.current) {
                        bulgeElRef.current.style.left = `${((pt.x / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
                        bulgeElRef.current.style.top = `${((pt.y / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
                        bulgeElRef.current.style.opacity = op.toFixed(3);
                        bulgeElRef.current.style.transform = `translate3d(-50%, -50%, 0) rotate(${angleDeg.toFixed(1)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
                    }
                },
                onComplete: () => {
                    if (bulgeElRef.current) bulgeElRef.current.style.opacity = '0';
                },
            });

            // Stage 3 (900 -> 1140ms): Tail Ejection — token pops out of tail with impact shockwave
            const spitProxy = { p: 0 };
            tl.to(spitProxy, {
                p: 1,
                duration: 0.24,
                ease: 'back.out(1.7)',
                onStart: () => {
                    getSoundEngine().play('snakes_snake_spit', { haptic: isLocalActor });
                },
                onUpdate: () => {
                    const p = spitProxy.p;
                    const clampedP = Math.max(0, Math.min(1, p));
                    const pt = evalCubicBezier(segments, 0.96 + clampedP * 0.04);
                    const lift = Math.sin(clampedP * Math.PI) * 14;
                    const sc = 0.28 + p * 0.72;
                    const op = Math.min(1, clampedP * 2.4);
                    setElPos(pt.x, pt.y, lift, sc, op);

                    if (spitRingElRef.current) {
                        const ringSc = 0.35 + clampedP * 1.25;
                        const ringOp = Math.max(0, 1 - clampedP);
                        spitRingElRef.current.style.opacity = ringOp.toFixed(3);
                        spitRingElRef.current.style.transform = `translate3d(-50%, -50%, 0) scale(${ringSc.toFixed(3)})`;
                    }
                },
                onComplete: () => {
                    if (spitRingElRef.current) spitRingElRef.current.style.opacity = '0';
                },
            });
        }

        // Trigger menacing angry hiss when a token lands 1..3 tiles in front of any snake head
        if (nearSnakeHead && jumpKind === 'walk') {
            tl.call(() => {
                getSoundEngine().play('snakes_snake_hiss', { haptic: isLocalActor });
            });
        }

        // Settle cleanly onto final resting cluster offset
        const finalRest = restingCoords[movedColor];
        if (finalRest) {
            const settleProxy = { p: 0 };
            const fromFinal = link ? tileToSvgCenter(toPos) : prevPt;
            tl.to(settleProxy, {
                p: 1,
                duration: 0.08,
                ease: 'power2.out',
                onUpdate: () => {
                    const p = settleProxy.p;
                    setElPos(
                        fromFinal.x + (finalRest.x - fromFinal.x) * p,
                        fromFinal.y + (finalRest.y - fromFinal.y) * p,
                        0,
                        1,
                        1,
                    );
                },
            });
        }

        return () => {
            tl.kill();
            resetConsumeVfx();
            animationBarrier?.releaseLock(lockName);
        };
    }, [positionsKey]);

    return (
        <div className="snakes-token-layer" aria-label="Snakes & Ladders tokens">
            {/* Compositor-only Mouth-to-Tail Snake Consumption VFX */}
            <div ref={mouthElRef} className="snakes-consume-mouth" aria-hidden="true">
                <img
                    src="/snakes/head-strike.png"
                    width={256}
                    height={256}
                    alt=""
                    aria-hidden="true"
                    decoding="async"
                    className="snakes-consume-head-img"
                />
            </div>
            <div ref={bulgeElRef} className="snakes-consume-bulge" aria-hidden="true" />
            <div ref={spitRingElRef} className="snakes-consume-spit-ring" aria-hidden="true" />

            {players.map((p) => {
                const color = p.color;
                const tile = Number(gameState.positions?.[color]?.[0] ?? 0);
                // Un-entered (pos === 0) tokens rest in the board-attached SnakesStagingTray until rolling a 6.
                if (tile <= 0 && animatingColor !== color) return null;
                const palette = COLOR_RING[color];
                const isTurn = gameState.currentPlayer === color;
                const isMovable =
                    canInteract &&
                    isTurn &&
                    gameState.gamePhase === 'moving' &&
                    (!myColor || myColor === color);

                return (
                    <button
                        key={color}
                        ref={(el) => {
                            tokenElsRef.current[color] = el;
                        }}
                        type="button"
                        className={`snakes-token snakes-token-${color}${isMovable ? ' is-movable' : ''}${isTurn ? ' is-turn' : ''}`}
                        style={
                            {
                                '--token-fill': palette.fill,
                                '--token-rim': palette.rim,
                                '--token-glow': palette.glow,
                            } as React.CSSProperties
                        }
                        onClick={() => {
                            if (isMovable) onTokenClick(color, 0);
                        }}
                        aria-label={`${p.name} token on tile ${tile}`}
                    >
                        <span className="snakes-token-core" aria-hidden="true">
                            <span className="snakes-token-dot" />
                        </span>
                    </button>
                );
            })}
        </div>
    );
};
