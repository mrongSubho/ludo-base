'use client';

import React, { useMemo } from 'react';
import {
    SNAKES_LADDERS,
    SNAKES_SERPENTS,
    SNAKES_SVG_SIZE,
    computeSnakesCubicBezier,
    bezierSegmentsToSvgPath,
    tileToSvgCenter,
    type SnakesLink,
} from '@/lib/engine/snakes';
import { SNAKES_SPRITE_MANIFEST } from '@/lib/snakesSpriteManifest';

export type SnakesVisualTheme = '3077' | 'retro' | 'daybreak';

interface SnakesOverlaySvgProps {
    theme: SnakesVisualTheme;
    activeLinkId?: string | null;
    agitatedSnakeIds?: ReadonlySet<string>;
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
        snakeActiveGlow: string;
        tongueFill: string;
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
        snakeActiveGlow: 'rgba(16, 185, 129, 0.42)',
        tongueFill: '#f43f5e',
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
        snakeActiveGlow: 'rgba(52, 211, 153, 0.42)',
        tongueFill: '#fb7185',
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
        snakeActiveGlow: 'rgba(22, 163, 74, 0.32)',
        tongueFill: '#dc2626',
        shadowOpacity: 0.3,
    },
};

export const SnakesOverlaySvg: React.FC<SnakesOverlaySvgProps> = React.memo(function SnakesOverlaySvg({
    theme,
    activeLinkId = null,
    agitatedSnakeIds,
}) {
    const ladderTheme = LADDER_THEMES[theme];

    const ladders = useMemo<LadderGeometry[]>(() => {
        return SNAKES_LADDERS.map((link) => {
            const start = tileToSvgCenter(link.from);
            const end = tileToSvgCenter(link.to);
            const dx = end.x - start.x;
            const dy = end.y - start.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len;
            const ny = dx / len;
            const halfW = link.id === 'L1' ? 16 : 14.5;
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
                isSuper: link.id === 'L1',
            };
        });
    }, []);

    const activeSerpentSpine = useMemo(() => {
        if (!activeLinkId) return null;
        const found = SNAKES_SERPENTS.find((s) => s.id === activeLinkId);
        if (!found) return null;
        return bezierSegmentsToSvgPath(computeSnakesCubicBezier(found));
    }, [activeLinkId]);

    return (
        <>
            {/* Layer 1: Bespoke 3D Architectural / Carved Timber Ladders + Active Serpent Under-Glow */}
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
                </defs>

                <g className="snakes-ladders-layer">
                    {ladders.map((l) => {
                        const isActive = activeLinkId === l.link.id;
                        return (
                            <g
                                key={l.link.id}
                                className={`snakes-ladder-group${isActive ? ' is-active' : ''}${l.isSuper ? ' is-super' : ''}`}
                            >
                                <g transform="translate(5, 7)" opacity={ladderTheme.shadowOpacity}>
                                    <path d={l.rail1} stroke="#000" strokeWidth={8.5} strokeLinecap="round" fill="none" />
                                    <path d={l.rail2} stroke="#000" strokeWidth={8.5} strokeLinecap="round" fill="none" />
                                    {l.rungs.map((rg, idx) => (
                                        <line key={idx} x1={rg.x1} y1={rg.y1} x2={rg.x2} y2={rg.y2} stroke="#000" strokeWidth={6} strokeLinecap="round" />
                                    ))}
                                </g>

                                {isActive && (
                                    <g opacity={0.9}>
                                        <path d={l.rail1} stroke={ladderTheme.activeGlow} strokeWidth={18} strokeLinecap="round" fill="none" />
                                        <path d={l.rail2} stroke={ladderTheme.activeGlow} strokeWidth={18} strokeLinecap="round" fill="none" />
                                    </g>
                                )}

                                {l.rungs.map((rg, idx) => (
                                    <g key={idx}>
                                        <line x1={rg.x1} y1={rg.y1} x2={rg.x2} y2={rg.y2} stroke={ladderTheme.casing} strokeWidth={7.4} strokeLinecap="round" />
                                        <line x1={rg.x1} y1={rg.y1} x2={rg.x2} y2={rg.y2} stroke={ladderTheme.rungFill} strokeWidth={4.6} strokeLinecap="round" />
                                        <line x1={rg.x1} y1={rg.y1} x2={rg.x2} y2={rg.y2} stroke={ladderTheme.rungHi} strokeWidth={1.3} strokeLinecap="round" opacity={0.78} />
                                        <circle cx={rg.mx} cy={rg.my} r={1.4} fill={ladderTheme.casing} opacity={0.55} />
                                    </g>
                                ))}

                                <path d={l.rail1} stroke={ladderTheme.casing} strokeWidth={9.2} strokeLinecap="round" fill="none" />
                                <path d={l.rail2} stroke={ladderTheme.casing} strokeWidth={9.2} strokeLinecap="round" fill="none" />

                                <path d={l.rail1} stroke={`url(#snakes-ladder-grad-${theme})`} strokeWidth={5.8} strokeLinecap="round" fill="none" />
                                <path d={l.rail2} stroke={`url(#snakes-ladder-grad-${theme})`} strokeWidth={5.8} strokeLinecap="round" fill="none" />

                                <path d={l.rail1} stroke={ladderTheme.railHi} strokeWidth={1.45} strokeLinecap="round" fill="none" opacity={0.85} />
                                <path d={l.rail2} stroke={ladderTheme.railHi} strokeWidth={1.45} strokeLinecap="round" fill="none" opacity={0.85} />

                                {[l.startCap1, l.startCap2, l.endCap1, l.endCap2].map((cap, idx) => (
                                    <g key={idx}>
                                        <circle cx={cap.x} cy={cap.y} r={5.2} fill={ladderTheme.capOuter} stroke={ladderTheme.casing} strokeWidth={1.6} />
                                        <circle cx={cap.x} cy={cap.y} r={2.1} fill={ladderTheme.capInner} />
                                    </g>
                                ))}
                            </g>
                        );
                    })}
                </g>

                {activeSerpentSpine && (
                    <g className="snakes-serpent-group is-active">
                        <path
                            d={activeSerpentSpine}
                            fill="none"
                            stroke={ladderTheme.snakeActiveGlow}
                            strokeWidth={34}
                            strokeLinecap="round"
                        />
                    </g>
                )}
            </svg>

            {/* Layer 2: Articulated 2-Part Living 3D Serpents (Deep S-Coiled Bodies + Independent 3/4 Sculpted Heads) */}
            <div className="snakes-serpents-3d-layer" aria-hidden="true">
                {/* 2a: Coiled 3D Scaled Bodies */}
                {SNAKES_SPRITE_MANIFEST.map((m) => {
                    const isStriking = activeLinkId === m.id;
                    const isAgitated = Boolean(agitatedSnakeIds?.has(m.id)) && !isStriking;
                    return (
                        <div
                            key={m.id}
                            className={[
                                'snakes-serpent-3d',
                                m.isBoss ? 'is-boss' : '',
                                isAgitated ? 'is-agitated' : '',
                                isStriking ? 'is-striking' : '',
                            ]
                                .filter(Boolean)
                                .join(' ')}
                            style={
                                {
                                    left: `${(m.x / SNAKES_SVG_SIZE) * 100}%`,
                                    top: `${(m.y / SNAKES_SVG_SIZE) * 100}%`,
                                    width: `${(m.width / SNAKES_SVG_SIZE) * 100}%`,
                                    height: `${(m.height / SNAKES_SVG_SIZE) * 100}%`,
                                    transformOrigin: `${m.pivotXPct}% ${m.pivotYPct}%`,
                                    '--snake-idle-sec': `${m.idleSec}s`,
                                    '--snake-idle-delay': `${m.idleDelaySec}s`,
                                } as React.CSSProperties
                            }
                        >
                            <img
                                src={`/snakes/${theme}/${m.id}.png`}
                                width={m.pxWidth}
                                height={m.pxHeight}
                                alt=""
                                aria-hidden="true"
                                decoding="async"
                                className="snakes-serpent-3d-img"
                            />
                        </div>
                    );
                })}

                {/* 2b: Independently Articulated 3/4 Raised Predator Heads (clearly visible sway, bob, and threat recoil) */}
                {SNAKES_SPRITE_MANIFEST.map((m) => {
                    const isStriking = activeLinkId === m.id;
                    const isAgitated = Boolean(agitatedSnakeIds?.has(m.id)) && !isStriking;
                    return (
                        <div
                            key={`head-${m.id}`}
                            className={`snakes-head-3d-wrap${m.isBoss ? ' is-boss' : ''}${isStriking ? ' is-striking' : ''}`}
                            style={{
                                left: `${(m.headX / SNAKES_SVG_SIZE) * 100}%`,
                                top: `${(m.headY / SNAKES_SVG_SIZE) * 100}%`,
                                width: `${(m.headSize / SNAKES_SVG_SIZE) * 100}%`,
                                height: `${(m.headSize / SNAKES_SVG_SIZE) * 100}%`,
                                transform: `translate3d(-50%, -50%, 0) scaleX(${m.headFlipX ? -1 : 1}) rotate(${m.headTiltDeg}deg)`,
                            }}
                        >
                            <div
                                className={[
                                    'snakes-head-3d',
                                    m.isBoss ? 'is-boss' : '',
                                    isAgitated ? 'is-agitated' : '',
                                ]
                                    .filter(Boolean)
                                    .join(' ')}
                                style={
                                    {
                                        '--snake-idle-sec': `${m.idleSec}s`,
                                        '--snake-idle-delay': `${m.idleDelaySec}s`,
                                    } as React.CSSProperties
                                }
                            >
                                <img
                                    src={`/snakes/${theme}/head-${m.species}.png`}
                                    width={m.headPxSize}
                                    height={m.headPxSize}
                                    alt=""
                                    aria-hidden="true"
                                    decoding="async"
                                    className="snakes-head-3d-img"
                                />
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Layer 3: Animated Forked Tongues at Each 3/4 Snout */}
            <svg
                className="snakes-tongue-svg"
                viewBox={`0 0 ${SNAKES_SVG_SIZE} ${SNAKES_SVG_SIZE}`}
                preserveAspectRatio="none"
                aria-hidden="true"
            >
                {SNAKES_SPRITE_MANIFEST.map((m) => {
                    const isStriking = activeLinkId === m.id;
                    const isAgitated = Boolean(agitatedSnakeIds?.has(m.id)) && !isStriking;
                    if (isStriking) return null;
                    return (
                        <g
                            key={`tongue-${m.id}`}
                            transform={`translate(${m.snoutX.toFixed(1)} ${m.snoutY.toFixed(1)}) rotate(${m.faceDeg.toFixed(1)})`}
                        >
                            <path
                                d="M -2 0 Q 6 -1.4 11 0 M 11 0 L 18 -4.4 M 11 0 L 18 4.4"
                                stroke={ladderTheme.tongueFill}
                                strokeWidth={m.isBoss ? 2.6 : 2.1}
                                strokeLinecap="round"
                                fill="none"
                                className={`snakes-tongue-flick${isAgitated ? ' is-agitated' : ''}`}
                                style={
                                    {
                                        '--tongue-delay': `${m.idleDelaySec}s`,
                                    } as React.CSSProperties
                                }
                            />
                        </g>
                    );
                })}
            </svg>
        </>
    );
});
