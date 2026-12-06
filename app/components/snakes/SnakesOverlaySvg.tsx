'use client';

import React, { useMemo } from 'react';
import {
    SNAKES_LADDERS,
    SNAKES_SERPENTS,
    SNAKES_SVG_SIZE,
    computeSnakesCubicBezier,
    evalCubicBezier,
    evalCubicBezierTangent,
    bezierSegmentsToSvgPath,
    buildTaperedSnakeBodyPath,
    tileToSvgCenter,
    type SnakesLink,
} from '@/lib/engine/snakes';

export type SnakesVisualTheme = '3077' | 'retro' | 'daybreak';

interface SnakesOverlaySvgProps {
    theme: SnakesVisualTheme;
    activeLinkId?: string | null;
}

interface LadderGeometry {
    link: SnakesLink;
    rail1: string;
    rail2: string;
    rungs: Array<{ x1: number; y1: number; x2: number; y2: number }>;
    isSuper: boolean;
}

interface SerpentGeometry {
    link: SnakesLink;
    bodyPath: string;
    spinePath: string;
    head: { x: number; y: number; angleDeg: number };
    scales: Array<{ x: number; y: number; angleDeg: number; r: number }>;
    isBoss: boolean;
}

const PALETTES: Record<
    SnakesVisualTheme,
    {
        ladderRail: string;
        ladderRailHi: string;
        ladderRung: string;
        ladderGlow: string;
        snakeBodyStart: string;
        snakeBodyEnd: string;
        snakeStroke: string;
        snakeScale: string;
        snakeEye: string;
        snakeTongue: string;
        shadowOpacity: number;
    }
> = {
    '3077': {
        ladderRail: '#0891b2',
        ladderRailHi: '#67e8f9',
        ladderRung: '#00e5ff',
        ladderGlow: 'rgba(0, 229, 255, 0.42)',
        snakeBodyStart: '#00ff66',
        snakeBodyEnd: '#15803d',
        snakeStroke: '#052e16',
        snakeScale: 'rgba(187, 247, 208, 0.55)',
        snakeEye: '#facc15',
        snakeTongue: '#ff2e63',
        shadowOpacity: 0.48,
    },
    retro: {
        ladderRail: '#0284c7',
        ladderRailHi: '#7dd3fc',
        ladderRung: '#38bdf8',
        ladderGlow: 'rgba(56, 189, 248, 0.45)',
        snakeBodyStart: '#22c55e',
        snakeBodyEnd: '#166534',
        snakeStroke: '#052e16',
        snakeScale: 'rgba(253, 224, 71, 0.55)',
        snakeEye: '#fde047',
        snakeTongue: '#f43f5e',
        shadowOpacity: 0.46,
    },
    daybreak: {
        ladderRail: '#6b3e18',
        ladderRailHi: '#c58b4e',
        ladderRung: '#8c5322',
        ladderGlow: 'rgba(139, 83, 34, 0.25)',
        snakeBodyStart: '#16a34a',
        snakeBodyEnd: '#14532d',
        snakeStroke: '#0d3b1e',
        snakeScale: 'rgba(254, 240, 138, 0.65)',
        snakeEye: '#f59e0b',
        snakeTongue: '#dc2626',
        shadowOpacity: 0.28,
    },
};

export const SnakesOverlaySvg: React.FC<SnakesOverlaySvgProps> = React.memo(function SnakesOverlaySvg({
    theme,
    activeLinkId = null,
}) {
    const palette = PALETTES[theme];

    const ladders = useMemo<LadderGeometry[]>(() => {
        return SNAKES_LADDERS.map((link) => {
            const start = tileToSvgCenter(link.from);
            const end = tileToSvgCenter(link.to);
            const dx = end.x - start.x;
            const dy = end.y - start.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len;
            const ny = dx / len;
            const halfW = 14.5;

            const rail1 = `M ${(start.x + nx * halfW).toFixed(1)} ${(start.y + ny * halfW).toFixed(1)} L ${(end.x + nx * halfW).toFixed(1)} ${(end.y + ny * halfW).toFixed(1)}`;
            const rail2 = `M ${(start.x - nx * halfW).toFixed(1)} ${(start.y - ny * halfW).toFixed(1)} L ${(end.x - nx * halfW).toFixed(1)} ${(end.y - ny * halfW).toFixed(1)}`;

            const rungCount = Math.max(3, Math.round(len / 42));
            const rungs: LadderGeometry['rungs'] = [];
            for (let i = 1; i <= rungCount; i++) {
                const t = i / (rungCount + 1);
                const cx = start.x + dx * t;
                const cy = start.y + dy * t;
                rungs.push({
                    x1: cx + nx * (halfW - 1),
                    y1: cy + ny * (halfW - 1),
                    x2: cx - nx * (halfW - 1),
                    y2: cy - ny * (halfW - 1),
                });
            }

            return {
                link,
                rail1,
                rail2,
                rungs,
                isSuper: link.id === 'L2',
            };
        });
    }, []);

    const serpents = useMemo<SerpentGeometry[]>(() => {
        return SNAKES_SERPENTS.map((link) => {
            const segments = computeSnakesCubicBezier(link);
            const isBoss = link.id === 'S5';
            const bodyPath = buildTaperedSnakeBodyPath(segments, 46, isBoss ? 17 : 13.8);
            const spinePath = bezierSegmentsToSvgPath(segments);
            const headPt = evalCubicBezier(segments, 0);
            const headTan = evalCubicBezierTangent(segments, 0);
            const angleDeg = (Math.atan2(headTan.y, headTan.x) * 180) / Math.PI;

            const scaleCount = Math.max(5, Math.min(18, segments.length * 6));
            const scales: SerpentGeometry['scales'] = [];
            for (let i = 1; i < scaleCount; i++) {
                const t = 0.1 + (i / scaleCount) * 0.78;
                const pt = evalCubicBezier(segments, t);
                const tan = evalCubicBezierTangent(segments, t);
                const deg = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
                const r = Math.max(2.4, (1 - t) * (isBoss ? 7.5 : 6));
                scales.push({ x: pt.x, y: pt.y, angleDeg: deg, r });
            }

            return {
                link,
                bodyPath,
                spinePath,
                head: { x: headPt.x, y: headPt.y, angleDeg },
                scales,
                isBoss,
            };
        });
    }, []);

    return (
        <svg
            className="snakes-overlay-svg"
            viewBox={`0 0 ${SNAKES_SVG_SIZE} ${SNAKES_SVG_SIZE}`}
            preserveAspectRatio="none"
            aria-hidden="true"
        >
            <defs>
                <linearGradient id={`snakes-serpent-grad-${theme}`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor={palette.snakeBodyStart} />
                    <stop offset="100%" stopColor={palette.snakeBodyEnd} />
                </linearGradient>
                <linearGradient id={`snakes-ladder-grad-${theme}`} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor={palette.ladderRailHi} />
                    <stop offset="100%" stopColor={palette.ladderRail} />
                </linearGradient>
            </defs>

            {/* Layer 1: Ladders */}
            <g className="snakes-ladders-layer">
                {ladders.map((l) => {
                    const isActive = activeLinkId === l.link.id;
                    return (
                        <g
                            key={l.link.id}
                            className={`snakes-ladder-group${isActive ? ' is-active' : ''}${l.isSuper ? ' is-super' : ''}`}
                        >
                            {/* Cast shadow */}
                            <g transform="translate(4, 6)" opacity={palette.shadowOpacity}>
                                <path d={l.rail1} stroke="#000" strokeWidth={7} strokeLinecap="round" fill="none" />
                                <path d={l.rail2} stroke="#000" strokeWidth={7} strokeLinecap="round" fill="none" />
                                {l.rungs.map((rg, idx) => (
                                    <line
                                        key={idx}
                                        x1={rg.x1}
                                        y1={rg.y1}
                                        x2={rg.x2}
                                        y2={rg.y2}
                                        stroke="#000"
                                        strokeWidth={5.5}
                                        strokeLinecap="round"
                                    />
                                ))}
                            </g>

                            {/* Active glow aura */}
                            {isActive && (
                                <g opacity={0.9}>
                                    <path d={l.rail1} stroke={palette.ladderGlow} strokeWidth={16} strokeLinecap="round" fill="none" />
                                    <path d={l.rail2} stroke={palette.ladderGlow} strokeWidth={16} strokeLinecap="round" fill="none" />
                                </g>
                            )}

                            {/* Rungs */}
                            {l.rungs.map((rg, idx) => (
                                <g key={idx}>
                                    <line
                                        x1={rg.x1}
                                        y1={rg.y1}
                                        x2={rg.x2}
                                        y2={rg.y2}
                                        stroke={palette.ladderRung}
                                        strokeWidth={5.2}
                                        strokeLinecap="round"
                                    />
                                    <line
                                        x1={rg.x1}
                                        y1={rg.y1}
                                        x2={rg.x2}
                                        y2={rg.y2}
                                        stroke={palette.ladderRailHi}
                                        strokeWidth={1.6}
                                        strokeLinecap="round"
                                        opacity={0.75}
                                    />
                                </g>
                            ))}

                            {/* Outer rails */}
                            <path
                                d={l.rail1}
                                stroke={`url(#snakes-ladder-grad-${theme})`}
                                strokeWidth={6.4}
                                strokeLinecap="round"
                                fill="none"
                            />
                            <path
                                d={l.rail2}
                                stroke={`url(#snakes-ladder-grad-${theme})`}
                                strokeWidth={6.4}
                                strokeLinecap="round"
                                fill="none"
                            />
                            {/* Specular highlight edge */}
                            <path
                                d={l.rail1}
                                stroke={palette.ladderRailHi}
                                strokeWidth={1.6}
                                strokeLinecap="round"
                                fill="none"
                                opacity={0.85}
                            />
                            <path
                                d={l.rail2}
                                stroke={palette.ladderRailHi}
                                strokeWidth={1.6}
                                strokeLinecap="round"
                                fill="none"
                                opacity={0.85}
                            />
                        </g>
                    );
                })}
            </g>

            {/* Layer 2: Sculpted Tapered Bézier Serpents */}
            <g className="snakes-serpents-layer">
                {serpents.map((s) => {
                    const isActive = activeLinkId === s.link.id;
                    // Head faces opposite of the downward spine tangent so mouth greets incoming token
                    const faceDeg = s.head.angleDeg + 180;
                    const headScale = s.isBoss ? 1.2 : 1;
                    return (
                        <g
                            key={s.link.id}
                            className={`snakes-serpent-group${isActive ? ' is-active' : ''}${s.isBoss ? ' is-boss' : ''}`}
                        >
                            {/* Cast shadow */}
                            <path
                                d={s.bodyPath}
                                transform="translate(5, 8)"
                                fill="#000"
                                opacity={palette.shadowOpacity}
                            />

                            {/* Tapered muscular body */}
                            <path
                                d={s.bodyPath}
                                fill={`url(#snakes-serpent-grad-${theme})`}
                                stroke={palette.snakeStroke}
                                strokeWidth={2.4}
                                strokeLinejoin="round"
                            />

                            {/* Specular dorsal ridge */}
                            <path
                                d={s.spinePath}
                                fill="none"
                                stroke={palette.snakeScale}
                                strokeWidth={s.isBoss ? 3.2 : 2.2}
                                strokeLinecap="round"
                                strokeDasharray="6 14"
                                opacity={0.75}
                            />

                            {/* Dorsal diamond scales */}
                            {s.scales.map((sc, idx) => (
                                <ellipse
                                    key={idx}
                                    cx={sc.x}
                                    cy={sc.y}
                                    rx={sc.r * 1.1}
                                    ry={sc.r * 0.55}
                                    transform={`rotate(${sc.angleDeg.toFixed(1)} ${sc.x.toFixed(1)} ${sc.y.toFixed(1)})`}
                                    fill={palette.snakeScale}
                                />
                            ))}

                            {/* Sculpted viper head */}
                            <g
                                transform={`translate(${s.head.x.toFixed(1)} ${s.head.y.toFixed(1)}) rotate(${faceDeg.toFixed(1)}) scale(${headScale})`}
                            >
                                {/* Forked tongue */}
                                <path
                                    d="M 14 0 L 25 0 M 25 0 L 30 -4 M 25 0 L 30 4"
                                    stroke={palette.snakeTongue}
                                    strokeWidth={2.1}
                                    strokeLinecap="round"
                                    fill="none"
                                />
                                {/* Angular diamond head */}
                                <path
                                    d="M -11 -9 Q 2 -14 16 -5 Q 20 0 16 5 Q 2 14 -11 9 Q -15 0 -11 -9 Z"
                                    fill={palette.snakeBodyStart}
                                    stroke={palette.snakeStroke}
                                    strokeWidth={2.3}
                                />
                                {/* Eyes */}
                                <ellipse cx={4} cy={-5.2} rx={3.1} ry={2.2} fill={palette.snakeEye} />
                                <ellipse cx={4} cy={5.2} rx={3.1} ry={2.2} fill={palette.snakeEye} />
                                <circle cx={5.1} cy={-5.2} r={1.15} fill="#09090b" />
                                <circle cx={5.1} cy={5.2} r={1.15} fill="#09090b" />
                            </g>
                        </g>
                    );
                })}
            </g>
        </svg>
    );
});
