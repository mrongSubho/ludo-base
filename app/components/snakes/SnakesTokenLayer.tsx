'use client';

import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import type { GameState, PlayerColor, SnakesJumpEvent } from '@/lib/types';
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

/** Staging coordinates along bottom-left edge of Tile 1 for off-board (pos = 0) tokens. */
function stagingSvgPoint(seatIdx: number, totalSeats: number): { x: number; y: number } {
    const base = tileToSvgCenter(1); // (50, 950)
    const offset = clusterOffset(seatIdx, totalSeats);
    return {
        x: Math.max(22, Math.min(96, base.x + offset.dx * 0.72)),
        y: Math.max(918, Math.min(984, base.y + 18 + offset.dy * 0.5)),
    };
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
    const prevJumpKeyRef = useRef<string>('');
    const [animatingColor, setAnimatingColor] = useState<PlayerColor | null>(null);
    const activeTlRef = useRef<gsap.core.Timeline | null>(null);

    // Compute static resting SVG positions for all seated players
    const seatedColors = players.map((p) => p.color);
    const restingCoords = (() => {
        const byTile = new Map<number, PlayerColor[]>();
        for (const color of seatedColors) {
            const tile = Number(gameState.positions?.[color]?.[0] ?? 0);
            const list = byTile.get(tile) ?? [];
            list.push(color);
            byTile.set(tile, list);
        }
        const out: Partial<Record<PlayerColor, { x: number; y: number; tile: number }>> = {};
        for (const color of seatedColors) {
            const tile = Number(gameState.positions?.[color]?.[0] ?? 0);
            const peers = byTile.get(tile) ?? [color];
            const idx = Math.max(0, peers.indexOf(color));
            if (tile <= 0) {
                const pt = stagingSvgPoint(idx, peers.length);
                out[color] = { x: pt.x, y: pt.y, tile: 0 };
            } else {
                const center = tileToSvgCenter(tile);
                const off = clusterOffset(idx, peers.length);
                out[color] = { x: center.x + off.dx, y: center.y + off.dy, tile };
            }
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
    }, [seatedColors, restingCoords, animatingColor]);

    // 2-Phase GSAP animation on authoritative `lastSnakesJump`
    useEffect(() => {
        const jump: SnakesJumpEvent | null | undefined = gameState.lastSnakesJump;
        if (!jump) return;
        const jumpKey = `${jump.color}|${jump.fromPos}|${jump.landedTile}|${jump.finalTile}|${gameState.lastUpdate}`;
        if (jumpKey === prevJumpKeyRef.current) return;
        prevJumpKeyRef.current = jumpKey;

        const el = tokenElsRef.current[jump.color];
        if (!el || prefersReducedMotion()) {
            onActiveLinkChange?.(null);
            return;
        }

        if (activeTlRef.current) {
            activeTlRef.current.kill();
            activeTlRef.current = null;
        }

        const lockName = `snakes-move-${jump.color}`;
        const stepCount = jump.fromPos <= 0 ? 1 : Math.max(1, jump.landedTile - jump.fromPos);
        const glideMs = jump.kind === 'ladder' ? 660 : jump.kind === 'snake' ? 740 : 0;
        const totalEstMs = (jump.fromPos <= 0 ? 300 : stepCount * 145) + glideMs + 80;
        animationBarrier?.acquireLock(lockName, totalEstMs);

        setAnimatingColor(jump.color);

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
        const startPt =
            jump.fromPos <= 0
                ? stagingSvgPoint(Math.max(0, seatedColors.indexOf(jump.color)), seatedColors.length)
                : tileToSvgCenter(jump.fromPos);
        setElPos(startPt.x, startPt.y, 0, 1);

        const waypoints: Array<{ x: number; y: number }> = [];
        if (jump.fromPos <= 0) {
            waypoints.push(tileToSvgCenter(jump.landedTile));
        } else {
            for (let t = jump.fromPos + 1; t <= jump.landedTile; t++) {
                waypoints.push(tileToSvgCenter(t));
            }
        }

        let prevPt = startPt;
        waypoints.forEach((wp, idx) => {
            const fromP = prevPt;
            const proxy = { p: 0 };
            const hopSec = jump.fromPos <= 0 ? 0.28 : 0.14;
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
        const link = jump.kind !== 'walk' ? SNAKES_JUMP_MAP.get(jump.landedTile) ?? null : null;
        if (link) {
            const segments = computeSnakesCubicBezier(link);
            const glideProxy = { t: 0 };
            const glideSec = jump.kind === 'ladder' ? 0.64 : 0.72;
            const glideEase = jump.kind === 'ladder' ? 'power2.inOut' : 'sine.inOut';
            tl.to(glideProxy, {
                t: 1,
                duration: glideSec,
                ease: glideEase,
                onStart: () => {
                    onActiveLinkChange?.(link.id);
                },
                onUpdate: () => {
                    const pt = evalCubicBezier(segments, glideProxy.t);
                    const lift = jump.kind === 'ladder' ? 8 + Math.sin(glideProxy.t * Math.PI) * 10 : 4;
                    const sc = jump.kind === 'ladder' ? 1.12 : 0.96 + Math.sin(glideProxy.t * Math.PI) * 0.08;
                    setElPos(pt.x, pt.y, lift, sc);
                },
            });
        }

        // Settle cleanly onto final resting cluster offset
        const finalRest = restingCoords[jump.color];
        if (finalRest) {
            const settleProxy = { p: 0 };
            const fromFinal = link ? tileToSvgCenter(jump.finalTile) : prevPt;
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
    }, [gameState.lastSnakesJump, gameState.lastUpdate]);

    return (
        <div className="snakes-token-layer" aria-label="Snakes & Ladders tokens">
            {players.map((p) => {
                const color = p.color;
                const tile = Number(gameState.positions?.[color]?.[0] ?? 0);
                // Un-entered (pos === 0) tokens rest in the off-board SnakesStagingTray until rolling a 6.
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
