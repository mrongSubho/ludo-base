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
    snakeHalfWidthFactor,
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
    startCap1: { x: number; y: number };
    startCap2: { x: number; y: number };
    endCap1: { x: number; y: number };
    endCap2: { x: number; y: number };
    rungs: Array<{ x1: number; y1: number; x2: number; y2: number; mx: number; my: number }>;
    angleDeg: number;
    isSuper: boolean;
}

interface SnakeSkin {
    id: string;
    bodyStart: string;
    bodyMid: string;
    bodyEnd: string;
    bellyRim: string;
    stroke: string;
    saddleFill: string;
    saddleEdge: string;
    headFill: string;
    headCrest: string;
    eyeFill: string;
    tongueFill: string;
}

interface SerpentGeometry {
    link: SnakesLink;
    skinIdx: number;
    bodyPath: string;
    specularPath: string;
    spinePath: string;
    head: { x: number; y: number; angleDeg: number };
    saddles: Array<{ x: number; y: number; angleDeg: number; w: number; h: number }>;
    isBoss: boolean;
}

const LADDER_THEMES: Record<
    SnakesVisualTheme,
    {
        casing: string;
        railStart: string;
        railEnd: string;
        railHi: string;
        rungFill: string;
        rungHi: string;
        capOuter: string;
        capInner: string;
        activeGlow: string;
        shadowOpacity: number;
    }
> = {
    '3077': {
        casing: '#06202b',
        railStart: '#67e8f9',
        railEnd: '#0891b2',
        railHi: '#cffafe',
        rungFill: '#06b6d4',
        rungHi: '#a5f3fc',
        capOuter: '#0e7490',
        capInner: '#00e5ff',
        activeGlow: 'rgba(0, 229, 255, 0.5)',
        shadowOpacity: 0.52,
    },
    retro: {
        casing: '#091a33',
        railStart: '#7dd3fc',
        railEnd: '#0284c7',
        railHi: '#e0f2fe',
        rungFill: '#38bdf8',
        rungHi: '#bae6fd',
        capOuter: '#0369a1',
        capInner: '#fbbf24',
        activeGlow: 'rgba(56, 189, 248, 0.5)',
        shadowOpacity: 0.5,
    },
    daybreak: {
        casing: '#3b210d',
        railStart: '#b0723b',
        railEnd: '#6b3e18',
        railHi: '#e2b580',
        rungFill: '#8c5322',
        rungHi: '#d9a870',
        capOuter: '#926026',
        capInner: '#e7c47a',
        activeGlow: 'rgba(180, 110, 40, 0.38)',
        shadowOpacity: 0.3,
    },
};

const SNAKE_SKINS: Record<SnakesVisualTheme, readonly SnakeSkin[]> = {
    '3077': [
        {
            // 0: Emerald Viper
            id: 'emerald',
            bodyStart: '#10b981',
            bodyMid: '#059669',
            bodyEnd: '#064e3b',
            bellyRim: '#6ee7b7',
            stroke: '#022c22',
            saddleFill: '#065f46',
            saddleEdge: '#34d399',
            headFill: '#10b981',
            headCrest: '#064e3b',
            eyeFill: '#fbbf24',
            tongueFill: '#fb7185',
        },
        {
            // 1: Venom Teal Viper
            id: 'teal',
            bodyStart: '#14b8a6',
            bodyMid: '#0d9488',
            bodyEnd: '#115e59',
            bellyRim: '#5eead4',
            stroke: '#042f2e',
            saddleFill: '#0f766e',
            saddleEdge: '#2dd4bf',
            headFill: '#14b8a6',
            headCrest: '#134e4a',
            eyeFill: '#facc15',
            tongueFill: '#f43f5e',
        },
        {
            // 2: Olive-Jade Viper
            id: 'jade',
            bodyStart: '#22c55e',
            bodyMid: '#15803d',
            bodyEnd: '#14532d',
            bellyRim: '#86efac',
            stroke: '#052e16',
            saddleFill: '#166534',
            saddleEdge: '#4ade80',
            headFill: '#22c55e',
            headCrest: '#14532d',
            eyeFill: '#fb923c',
            tongueFill: '#f43f5e',
        },
        {
            // 3: Gilded Boss Cobra (S5: 77 -> 28)
            id: 'boss',
            bodyStart: '#00e676',
            bodyMid: '#059669',
            bodyEnd: '#064e3b',
            bellyRim: '#fde68a',
            stroke: '#022c22',
            saddleFill: '#064e3b',
            saddleEdge: '#fbbf24',
            headFill: '#059669',
            headCrest: '#fbbf24',
            eyeFill: '#f59e0b',
            tongueFill: '#ff2e63',
        },
    ],
    retro: [
        {
            id: 'emerald',
            bodyStart: '#22c55e',
            bodyMid: '#15803d',
            bodyEnd: '#14532d',
            bellyRim: '#86efac',
            stroke: '#052e16',
            saddleFill: '#14532d',
            saddleEdge: '#4ade80',
            headFill: '#22c55e',
            headCrest: '#14532d',
            eyeFill: '#fde047',
            tongueFill: '#fb7185',
        },
        {
            id: 'teal',
            bodyStart: '#06b6d4',
            bodyMid: '#0e7490',
            bodyEnd: '#164e63',
            bellyRim: '#67e8f9',
            stroke: '#083344',
            saddleFill: '#155e75',
            saddleEdge: '#22d3ee',
            headFill: '#06b6d4',
            headCrest: '#164e63',
            eyeFill: '#fbbf24',
            tongueFill: '#f43f5e',
        },
        {
            id: 'jade',
            bodyStart: '#10b981',
            bodyMid: '#047857',
            bodyEnd: '#064e3b',
            bellyRim: '#a7f3d0',
            stroke: '#022c22',
            saddleFill: '#065f46',
            saddleEdge: '#34d399',
            headFill: '#10b981',
            headCrest: '#064e3b',
            eyeFill: '#f59e0b',
            tongueFill: '#f43f5e',
        },
        {
            id: 'boss',
            bodyStart: '#34d399',
            bodyMid: '#047857',
            bodyEnd: '#064e3b',
            bellyRim: '#fde68a',
            stroke: '#022c22',
            saddleFill: '#064e3b',
            saddleEdge: '#fbbf24',
            headFill: '#059669',
            headCrest: '#fbbf24',
            eyeFill: '#fbbf24',
            tongueFill: '#f43f5e',
        },
    ],
    daybreak: [
        {
            id: 'emerald',
            bodyStart: '#2f855a',
            bodyMid: '#226344',
            bodyEnd: '#16422d',
            bellyRim: '#c6f6d5',
            stroke: '#0f2d1e',
            saddleFill: '#194730',
            saddleEdge: '#9ae6b4',
            headFill: '#2f855a',
            headCrest: '#16422d',
            eyeFill: '#f59e0b',
            tongueFill: '#dc2626',
        },
        {
            id: 'teal',
            bodyStart: '#2c7a7b',
            bodyMid: '#235e61',
            bodyEnd: '#164044',
            bellyRim: '#b2f5ea',
            stroke: '#0e2a2d',
            saddleFill: '#1b494c',
            saddleEdge: '#81e6d9',
            headFill: '#2c7a7b',
            headCrest: '#164044',
            eyeFill: '#eab308',
            tongueFill: '#dc2626',
        },
        {
            id: 'jade',
            bodyStart: '#4d7c0f',
            bodyMid: '#3f6212',
            bodyEnd: '#27400b',
            bellyRim: '#d9f99d',
            stroke: '#1a2e05',
            saddleFill: '#2e4a0d',
            saddleEdge: '#bef264',
            headFill: '#4d7c0f',
            headCrest: '#27400b',
            eyeFill: '#f59e0b',
            tongueFill: '#dc2626',
        },
        {
            id: 'boss',
            bodyStart: '#1f7a4c',
            bodyMid: '#155736',
            bodyEnd: '#0e3b24',
            bellyRim: '#fef08a',
            stroke: '#082616',
            saddleFill: '#114229',
            saddleEdge: '#d97706',
            headFill: '#19663f',
            headCrest: '#d97706',
            eyeFill: '#f59e0b',
            tongueFill: '#dc2626',
        },
    ],
};

/** Build a specular highlight path offset slightly toward top-left light source along spine. */
function buildSpecularRidgePath(
    segments: ReturnType<typeof computeSnakesCubicBezier>,
    maxHalfWidth: number,
    samples = 40,
): string {
    const parts: string[] = [];
    for (let i = 2; i <= samples - 2; i++) {
        const t = i / samples;
        const pt = evalCubicBezier(segments, t);
        const tan = evalCubicBezierTangent(segments, t);
        const len = Math.hypot(tan.x, tan.y) || 1;
        const nx = -tan.y / len;
        const ny = tan.x / len;
        // Offset toward the upper-left lit flank
        const dotLight = nx * -0.7 + ny * -0.7;
        const sign = dotLight >= 0 ? 1 : -1;
        const offset = maxHalfWidth * snakeHalfWidthFactor(t) * 0.42 * sign;
        const x = pt.x + nx * offset;
        const y = pt.y + ny * offset;
        parts.push(`${i === 2 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return parts.join(' ');
}

export const SnakesOverlaySvg: React.FC<SnakesOverlaySvgProps> = React.memo(function SnakesOverlaySvg({
    theme,
    activeLinkId = null,
}) {
    const ladderTheme = LADDER_THEMES[theme];
    const skins = SNAKE_SKINS[theme];

    const ladders = useMemo<LadderGeometry[]>(() => {
        return SNAKES_LADDERS.map((link) => {
            const start = tileToSvgCenter(link.from);
            const end = tileToSvgCenter(link.to);
            const dx = end.x - start.x;
            const dy = end.y - start.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len;
            const ny = dx / len;
            const halfW = link.id === 'L2' ? 16 : 14.5;
            const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

            const startCap1 = { x: start.x + nx * halfW, y: start.y + ny * halfW };
            const startCap2 = { x: start.x - nx * halfW, y: start.y - ny * halfW };
            const endCap1 = { x: end.x + nx * halfW, y: end.y + ny * halfW };
            const endCap2 = { x: end.x - nx * halfW, y: end.y - ny * halfW };

            const rail1 = `M ${startCap1.x.toFixed(1)} ${startCap1.y.toFixed(1)} L ${endCap1.x.toFixed(1)} ${endCap1.y.toFixed(1)}`;
            const rail2 = `M ${startCap2.x.toFixed(1)} ${startCap2.y.toFixed(1)} L ${endCap2.x.toFixed(1)} ${endCap2.y.toFixed(1)}`;

            const rungCount = Math.max(3, Math.round(len / 40));
            const rungs: LadderGeometry['rungs'] = [];
            for (let i = 1; i <= rungCount; i++) {
                const t = i / (rungCount + 1);
                const cx = start.x + dx * t;
                const cy = start.y + dy * t;
                rungs.push({
                    x1: cx + nx * (halfW - 1.5),
                    y1: cy + ny * (halfW - 1.5),
                    x2: cx - nx * (halfW - 1.5),
                    y2: cy - ny * (halfW - 1.5),
                    mx: cx,
                    my: cy,
                });
            }

            return {
                link,
                rail1,
                rail2,
                startCap1,
                startCap2,
                endCap1,
                endCap2,
                rungs,
                angleDeg,
                isSuper: link.id === 'L2',
            };
        });
    }, []);

    const serpents = useMemo<SerpentGeometry[]>(() => {
        return SNAKES_SERPENTS.map((link, idx) => {
            const segments = computeSnakesCubicBezier(link);
            const isBoss = link.id === 'S5';
            const maxHalfW = isBoss ? 16.5 : 13.4;
            const bodyPath = buildTaperedSnakeBodyPath(segments, 60, maxHalfW);
            const specularPath = buildSpecularRidgePath(segments, maxHalfW, 44);
            const spinePath = bezierSegmentsToSvgPath(segments);
            const headPt = evalCubicBezier(segments, 0);
            const headTan = evalCubicBezierTangent(segments, 0);
            const angleDeg = (Math.atan2(headTan.y, headTan.x) * 180) / Math.PI;

            // Interlocking diamond/chevron dorsal saddle markings along the muscular body
            const saddleCount = Math.max(6, Math.min(20, segments.length * 4));
            const saddles: SerpentGeometry['saddles'] = [];
            for (let i = 1; i < saddleCount; i++) {
                const t = 0.09 + (i / saddleCount) * 0.78;
                const pt = evalCubicBezier(segments, t);
                const tan = evalCubicBezierTangent(segments, t);
                const deg = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
                const halfW = maxHalfW * snakeHalfWidthFactor(t);
                if (halfW < 2.2) continue;
                saddles.push({
                    x: pt.x,
                    y: pt.y,
                    angleDeg: deg,
                    w: halfW * 1.15,
                    h: halfW * 0.72,
                });
            }

            return {
                link,
                skinIdx: isBoss ? 3 : idx % 3,
                bodyPath,
                specularPath,
                spinePath,
                head: { x: headPt.x, y: headPt.y, angleDeg },
                saddles,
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
                <linearGradient id={`snakes-ladder-grad-${theme}`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor={ladderTheme.railStart} />
                    <stop offset="100%" stopColor={ladderTheme.railEnd} />
                </linearGradient>
                {skins.map((skin) => (
                    <linearGradient
                        key={skin.id}
                        id={`snakes-skin-${theme}-${skin.id}`}
                        x1="0%"
                        y1="0%"
                        x2="100%"
                        y2="100%"
                    >
                        <stop offset="0%" stopColor={skin.bodyStart} />
                        <stop offset="52%" stopColor={skin.bodyMid} />
                        <stop offset="100%" stopColor={skin.bodyEnd} />
                    </linearGradient>
                ))}
            </defs>

            {/* Layer 1: Bespoke 3D Architectural / Carved Timber Ladders */}
            <g className="snakes-ladders-layer">
                {ladders.map((l) => {
                    const isActive = activeLinkId === l.link.id;
                    return (
                        <g
                            key={l.link.id}
                            className={`snakes-ladder-group${isActive ? ' is-active' : ''}${l.isSuper ? ' is-super' : ''}`}
                        >
                            {/* Soft grounded drop shadow */}
                            <g transform="translate(5, 7)" opacity={ladderTheme.shadowOpacity}>
                                <path d={l.rail1} stroke="#000" strokeWidth={8.5} strokeLinecap="round" fill="none" />
                                <path d={l.rail2} stroke="#000" strokeWidth={8.5} strokeLinecap="round" fill="none" />
                                {l.rungs.map((rg, idx) => (
                                    <line
                                        key={idx}
                                        x1={rg.x1}
                                        y1={rg.y1}
                                        x2={rg.x2}
                                        y2={rg.y2}
                                        stroke="#000"
                                        strokeWidth={6}
                                        strokeLinecap="round"
                                    />
                                ))}
                            </g>

                            {/* Active climb aura */}
                            {isActive && (
                                <g opacity={0.9}>
                                    <path d={l.rail1} stroke={ladderTheme.activeGlow} strokeWidth={18} strokeLinecap="round" fill="none" />
                                    <path d={l.rail2} stroke={ladderTheme.activeGlow} strokeWidth={18} strokeLinecap="round" fill="none" />
                                </g>
                            )}

                            {/* Recessed mortised rungs with casing + highlight + center grip */}
                            {l.rungs.map((rg, idx) => (
                                <g key={idx}>
                                    <line
                                        x1={rg.x1}
                                        y1={rg.y1}
                                        x2={rg.x2}
                                        y2={rg.y2}
                                        stroke={ladderTheme.casing}
                                        strokeWidth={7.4}
                                        strokeLinecap="round"
                                    />
                                    <line
                                        x1={rg.x1}
                                        y1={rg.y1}
                                        x2={rg.x2}
                                        y2={rg.y2}
                                        stroke={ladderTheme.rungFill}
                                        strokeWidth={4.6}
                                        strokeLinecap="round"
                                    />
                                    <line
                                        x1={rg.x1}
                                        y1={rg.y1}
                                        x2={rg.x2}
                                        y2={rg.y2}
                                        stroke={ladderTheme.rungHi}
                                        strokeWidth={1.3}
                                        strokeLinecap="round"
                                        opacity={0.78}
                                    />
                                    <circle cx={rg.mx} cy={rg.my} r={1.4} fill={ladderTheme.casing} opacity={0.55} />
                                </g>
                            ))}

                            {/* Dark outer rail casing for crisp 3D separation */}
                            <path d={l.rail1} stroke={ladderTheme.casing} strokeWidth={9.2} strokeLinecap="round" fill="none" />
                            <path d={l.rail2} stroke={ladderTheme.casing} strokeWidth={9.2} strokeLinecap="round" fill="none" />

                            {/* Beveled metallic / walnut rail core */}
                            <path
                                d={l.rail1}
                                stroke={`url(#snakes-ladder-grad-${theme})`}
                                strokeWidth={5.8}
                                strokeLinecap="round"
                                fill="none"
                            />
                            <path
                                d={l.rail2}
                                stroke={`url(#snakes-ladder-grad-${theme})`}
                                strokeWidth={5.8}
                                strokeLinecap="round"
                                fill="none"
                            />

                            {/* Razor-thin specular highlight rim */}
                            <path
                                d={l.rail1}
                                stroke={ladderTheme.railHi}
                                strokeWidth={1.45}
                                strokeLinecap="round"
                                fill="none"
                                opacity={0.85}
                            />
                            <path
                                d={l.rail2}
                                stroke={ladderTheme.railHi}
                                strokeWidth={1.45}
                                strokeLinecap="round"
                                fill="none"
                                opacity={0.85}
                            />

                            {/* Docked anchor end-cap collars on start & finish tiles */}
                            {[l.startCap1, l.startCap2, l.endCap1, l.endCap2].map((cap, idx) => (
                                <g key={idx}>
                                    <circle
                                        cx={cap.x}
                                        cy={cap.y}
                                        r={5.2}
                                        fill={ladderTheme.capOuter}
                                        stroke={ladderTheme.casing}
                                        strokeWidth={1.6}
                                    />
                                    <circle
                                        cx={cap.x}
                                        cy={cap.y}
                                        r={2.1}
                                        fill={ladderTheme.capInner}
                                    />
                                </g>
                            ))}
                        </g>
                    );
                })}
            </g>

            {/* Layer 2: Sculpted Viper Serpents (C1-smooth, zero kinks, interlocking scales) */}
            <g className="snakes-serpents-layer">
                {serpents.map((s) => {
                    const skin = skins[s.skinIdx] ?? skins[0]!;
                    const isActive = activeLinkId === s.link.id;
                    const faceDeg = s.head.angleDeg + 180;
                    const headScale = s.isBoss ? 1.24 : 1.02;
                    return (
                        <g
                            key={s.link.id}
                            className={`snakes-serpent-group${isActive ? ' is-active' : ''}${s.isBoss ? ' is-boss' : ''}`}
                        >
                            {/* Directional cast shadow */}
                            <path
                                d={s.bodyPath}
                                transform="translate(5.5, 8.5)"
                                fill="#000"
                                opacity={ladderTheme.shadowOpacity}
                            />

                            {/* Tapered muscular body silhouette */}
                            <path
                                d={s.bodyPath}
                                fill={`url(#snakes-skin-${theme}-${skin.id})`}
                                stroke={skin.stroke}
                                strokeWidth={2.5}
                                strokeLinejoin="round"
                            />

                            {/* Interlocking chevron / diamond dorsal saddle markings */}
                            {s.saddles.map((sd, idx) => (
                                <path
                                    key={idx}
                                    d={`M ${(-sd.w * 0.7).toFixed(1)} 0 L 0 ${(-sd.h).toFixed(1)} L ${(sd.w * 0.85).toFixed(1)} 0 L 0 ${sd.h.toFixed(1)} Z`}
                                    transform={`translate(${sd.x.toFixed(1)} ${sd.y.toFixed(1)}) rotate(${sd.angleDeg.toFixed(1)})`}
                                    fill={skin.saddleFill}
                                    stroke={skin.saddleEdge}
                                    strokeWidth={1.1}
                                    opacity={0.86}
                                />
                            ))}

                            {/* Subtle upper-flank 3D cylindrical specular highlight */}
                            <path
                                d={s.specularPath}
                                fill="none"
                                stroke={skin.bellyRim}
                                strokeWidth={s.isBoss ? 2.6 : 1.9}
                                strokeLinecap="round"
                                opacity={0.45}
                            />

                            {/* Sculpted angular diamond viper head */}
                            <g
                                transform={`translate(${s.head.x.toFixed(1)} ${s.head.y.toFixed(1)}) rotate(${faceDeg.toFixed(1)}) scale(${headScale})`}
                            >
                                {/* Curved forked tongue */}
                                <path
                                    d="M 16 0 Q 23 -1.5 27 0 M 27 0 L 33 -4.5 M 27 0 L 33 4"
                                    stroke={skin.tongueFill}
                                    strokeWidth={2}
                                    strokeLinecap="round"
                                    fill="none"
                                />
                                {/* Head cast shadow */}
                                <path
                                    d="M -11 -4.5 L -6 -13.5 Q 2 -14.5 13 -6.5 L 19 -2 Q 21 0 19 2 L 13 6.5 Q 2 14.5 -6 13.5 L -11 4.5 Z"
                                    transform="translate(2.5, 4)"
                                    fill="#000"
                                    opacity={0.38}
                                />
                                {/* Angular viper cranium & flared jawbones */}
                                <path
                                    d="M -11 -4.5 L -6 -13.5 Q 2 -14.5 13 -6.5 L 19 -2 Q 21 0 19 2 L 13 6.5 Q 2 14.5 -6 13.5 L -11 4.5 Z"
                                    fill={skin.headFill}
                                    stroke={skin.stroke}
                                    strokeWidth={2.2}
                                    strokeLinejoin="round"
                                />
                                {/* Dorsal crown diamond plate */}
                                <path
                                    d="M -7 0 L 0 -5.5 L 8 0 L 0 5.5 Z"
                                    fill={skin.headCrest}
                                    stroke={skin.saddleEdge}
                                    strokeWidth={0.9}
                                    opacity={0.85}
                                />
                                {/* Angled brow ridges */}
                                <path
                                    d="M -1 -10.5 L 9 -6.2 M -1 10.5 L 9 6.2"
                                    stroke={skin.stroke}
                                    strokeWidth={1.6}
                                    strokeLinecap="round"
                                />
                                {/* Slit-pupil predator eyes */}
                                <g transform="translate(5.5, -6.4) rotate(16)">
                                    <ellipse cx={0} cy={0} rx={3.3} ry={2.0} fill={skin.eyeFill} stroke={skin.stroke} strokeWidth={0.9} />
                                    <ellipse cx={0.3} cy={0} rx={0.75} ry={1.85} fill="#09090b" />
                                    <circle cx={-0.9} cy={-0.6} r={0.6} fill="#fff" opacity={0.9} />
                                </g>
                                <g transform="translate(5.5, 6.4) rotate(-16)">
                                    <ellipse cx={0} cy={0} rx={3.3} ry={2.0} fill={skin.eyeFill} stroke={skin.stroke} strokeWidth={0.9} />
                                    <ellipse cx={0.3} cy={0} rx={0.75} ry={1.85} fill="#09090b" />
                                    <circle cx={-0.9} cy={-0.6} r={0.6} fill="#fff" opacity={0.9} />
                                </g>
                                {/* Twin nostril pits */}
                                <circle cx={14.5} cy={-2.2} r={0.85} fill={skin.stroke} />
                                <circle cx={14.5} cy={2.2} r={0.85} fill={skin.stroke} />
                            </g>
                        </g>
                    );
                })}
            </g>
        </svg>
    );
});
