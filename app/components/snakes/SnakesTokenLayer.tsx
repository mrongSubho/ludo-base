'use client';

import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import type { GameState, PlayerColor } from '@/lib/types';
import type { Player } from '@/hooks/useGameEngine';
import type { AnimationBarrier } from '@/lib/animationBarrier';
import {
    SNAKES_JUMP_MAP,
    SNAKES_SVG_SIZE,
    computeSnakesCubicBezier,
    evalCubicBezier,
    tileToSvgCenter,
} from '@/lib/engine/snakes';
import { prefersReducedMotion } from '@/lib/motion';
import { getSoundEngine } from '@/lib/audio/SoundEngine';

interface SnakesTokenLayerProps {
    players: Player[];
    gameState: GameState;
    myColor?: PlayerColor;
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
    canInteract,
    onTokenClick,
    onActiveLinkChange,
    animationBarrier,
}) => {
    const tokenElsRef = useRef<Partial<Record<PlayerColor, HTMLButtonElement | null>>>({});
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

        // Find the seat whose position actually changed since the last render
        let movedColor: PlayerColor | null = null;
        let fromPos = 0;
        let toPos = 0;
        for (const color of seatedColors) {
            const cur = Number(gameState.positions?.[color]?.[0] ?? 0);
            const prev = prevPositionsRef.current[color] ?? 0;
            if (cur !== prev) {
                movedColor = color;
                fromPos = prev;
                toPos = cur;
                prevPositionsRef.current[color] = cur;
            }
        }

        if (!movedColor || toPos <= 0) return;

        const el = tokenElsRef.current[movedColor];
        if (!el || prefersReducedMotion()) {
            onActiveLinkChange?.(null);
            return;
        }

        if (activeTlRef.current) {
            activeTlRef.current.kill();
            activeTlRef.current = null;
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
        const glideMs = jumpKind === 'ladder' ? 660 : jumpKind === 'snake' ? 740 : 0;
        const totalEstMs = (fromPos <= 0 ? 300 : stepCount * 145) + glideMs + 80;
        animationBarrier?.acquireLock(lockName, totalEstMs);

        setAnimatingColor(movedColor);

        const setElPos = (x: number, y: number, liftPx = 0, scale = 1) => {
            el.style.left = `${((x / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
            el.style.top = `${((y / SNAKES_SVG_SIZE) * 100).toFixed(3)}%`;
            el.style.transform = `translate3d(-50%, calc(-50% - ${liftPx.toFixed(1)}px), 0) scale(${scale.toFixed(3)})`;
        };

        const tl = gsap.timeline({
            onComplete: () => {
                setAnimatingColor(null);
                onActiveLinkChange?.(null);
                animationBarrier?.releaseLock(lockName);
                activeTlRef.current = null;
            },
        });
        activeTlRef.current = tl;

        // Phase 1: Step-by-step arc hops from fromPos -> landedTile
        const startPt = fromPos <= 0 ? launchOriginPoint() : tileToSvgCenter(fromPos);
        setElPos(startPt.x, startPt.y, 0, 1);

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
                    getSoundEngine().play('token_hop', { step: idx, totalSteps: waypoints.length });
                },
                onUpdate: () => {
                    const p = proxy.p;
                    const x = fromP.x + (wp.x - fromP.x) * p;
                    const y = fromP.y + (wp.y - fromP.y) * p;
                    const arc = Math.sin(p * Math.PI) * 13;
                    const sc = 1 + Math.sin(p * Math.PI) * 0.14;
                    setElPos(x, y, arc, sc);
                },
            });
            prevPt = wp;
        });

        // Phase 2: Parametric cubic Bézier climb (ladder) or slide (snake)
        const link = jumpKind !== 'walk' ? SNAKES_JUMP_MAP.get(landedTile) ?? null : null;
        if (link) {
            const segments = computeSnakesCubicBezier(link);
            const glideProxy = { t: 0 };
            const glideSec = jumpKind === 'ladder' ? 0.64 : 0.72;
            const glideEase = jumpKind === 'ladder' ? 'power2.inOut' : 'sine.inOut';
            tl.to(glideProxy, {
                t: 1,
                duration: glideSec,
                ease: glideEase,
                onStart: () => {
                    onActiveLinkChange?.(link.id);
                },
                onUpdate: () => {
                    const pt = evalCubicBezier(segments, glideProxy.t);
                    const lift = jumpKind === 'ladder' ? 8 + Math.sin(glideProxy.t * Math.PI) * 10 : 4;
                    const sc = jumpKind === 'ladder' ? 1.12 : 0.96 + Math.sin(glideProxy.t * Math.PI) * 0.08;
                    setElPos(pt.x, pt.y, lift, sc);
                },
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
                    );
                },
            });
        }

        return () => {
            tl.kill();
            animationBarrier?.releaseLock(lockName);
        };
    }, [positionsKey]);

    return (
        <div className="snakes-token-layer" aria-label="Snakes & Ladders tokens">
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
