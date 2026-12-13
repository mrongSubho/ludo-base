'use client';

import React, { useId } from 'react';
import type { Corner } from '@3077/engine/types';

export type ChassisTheme = '3077' | 'daybreak' | 'retro';

interface OctagonalChassisSvgProps {
    gridSize: 11 | 15;
    inactiveCorners: readonly Corner[];
    theme: ChassisTheme;
    teamCornerAccents?: Partial<Record<Corner, 'teamA' | 'teamB'>>;
}

/**
 * Builds an 8-sided chamfered SVG path with smooth CNC-filleted knees (`Q`).
 * Inactive corners get a deep 45° chamfer (matching the full 4×4 or 6×6 bay);
 * active corners get a parallel shallow 45° tactical bevel synced to YardCircuitFrameSvg.
 */
function buildChamferedOctagonPath(
    x0: number,
    y0: number,
    size: number,
    inactiveSet: ReadonlySet<Corner>,
    deepCut: number,
    shallowCut: number,
    kneeRadius: number,
): string {
    const x1 = x0 + size;
    const y1 = y0 + size;
    const tl = inactiveSet.has('TL') ? deepCut : shallowCut;
    const tr = inactiveSet.has('TR') ? deepCut : shallowCut;
    const br = inactiveSet.has('BR') ? deepCut : shallowCut;
    const bl = inactiveSet.has('BL') ? deepCut : shallowCut;

    const verts: [number, number][] = [
        [x0 + tl, y0],
        [x1 - tr, y0],
        [x1, y0 + tr],
        [x1, y1 - br],
        [x1 - br, y1],
        [x0 + bl, y1],
        [x0, y1 - bl],
        [x0, y0 + tl],
    ];

    const n = verts.length;
    const parts: string[] = [];

    for (let i = 0; i < n; i++) {
        const prev = verts[(i - 1 + n) % n];
        const curr = verts[i];
        const next = verts[(i + 1) % n];

        const dx1 = prev[0] - curr[0];
        const dy1 = prev[1] - curr[1];
        const len1 = Math.hypot(dx1, dy1) || 1;
        const dx2 = next[0] - curr[0];
        const dy2 = next[1] - curr[1];
        const len2 = Math.hypot(dx2, dy2) || 1;

        const r = Math.min(kneeRadius, len1 * 0.35, len2 * 0.35);
        const p1x = curr[0] + (dx1 / len1) * r;
        const p1y = curr[1] + (dy1 / len1) * r;
        const p2x = curr[0] + (dx2 / len2) * r;
        const p2y = curr[1] + (dy2 / len2) * r;

        if (i === 0) {
            parts.push(`M ${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
        } else {
            parts.push(`L ${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
        }
        parts.push(`Q ${curr[0].toFixed(1)} ${curr[1].toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`);
    }

    parts.push('Z');
    return parts.join(' ');
}

export function OctagonalChassisSvg({
    gridSize,
    inactiveCorners,
    theme,
    teamCornerAccents,
}: OctagonalChassisSvgProps) {
    const uid = useId().replace(/:/g, '');
    const W = gridSize * 100;
    const pad = Math.round(W * 0.032);
    const total = W + pad * 2;
    const inactiveSet = new Set<Corner>(inactiveCorners);

    // Exact parallel sync with YardCircuitFrameSvg (108/400 yard cut = 27% of bay)
    const deepCut = (gridSize === 11 ? 400 : 600) + pad * 0.52;
    const shallowCut = (gridSize === 11 ? 88 : 132) + pad * 2.05;
    const outerPath = buildChamferedOctagonPath(-pad, -pad, total, inactiveSet, deepCut, shallowCut, 22);
    const innerGroovePath = buildChamferedOctagonPath(
        -pad * 0.36,
        -pad * 0.36,
        W + pad * 0.72,
        inactiveSet,
        deepCut - pad * 0.48,
        shallowCut - pad * 0.85,
        16,
    );

    const centerStart = gridSize === 11 ? 400 : 600;
    const centerSize = 300;

    // 5-Step Studio Gunmetal / Limestone Lighting Ladder
    const palette =
        theme === 'daybreak'
            ? {
                  body0: '#f2ebdc',
                  body1: '#e6ddc9',
                  body2: '#d9ceb5',
                  outerRim: '#c4b69b',
                  specular: 'rgba(255, 255, 255, 0.92)',
                  groove: 'rgba(138, 118, 86, 0.24)',
                  centerBay: '#ede5d5',
                  centerBorder: 'rgba(138, 118, 86, 0.24)',
                  chamferAccent: '#b8a88a',
                  shadowColor: 'rgba(42, 34, 24, 0.22)',
                  grainOpacity: 0.03,
              }
            : theme === 'retro'
              ? {
                    body0: '#353d4a',
                    body1: '#232934',
                    body2: '#171c25',
                    outerRim: '#4d586b',
                    specular: 'rgba(226, 232, 240, 0.34)',
                    groove: 'rgba(15, 23, 42, 0.65)',
                    centerBay: '#1d232d',
                    centerBorder: 'rgba(148, 163, 184, 0.24)',
                    chamferAccent: '#22d3ee',
                    shadowColor: 'rgba(0, 0, 0, 0.84)',
                    grainOpacity: 0.045,
                }
              : {
                    body0: '#3a414c',
                    body1: '#262b33',
                    body2: '#1a1e25',
                    outerRim: '#525d6d',
                    specular: 'rgba(241, 245, 249, 0.36)',
                    groove: 'rgba(0, 0, 0, 0.62)',
                    centerBay: '#1e232a',
                    centerBorder: 'rgba(148, 163, 184, 0.26)',
                    chamferAccent: '#00e5ff',
                    shadowColor: 'rgba(0, 0, 0, 0.88)',
                    grainOpacity: 0.05,
                };

    const chamferEdges: { key: Corner; x1: number; y1: number; x2: number; y2: number }[] = [];
    if (inactiveSet.has('TL')) {
        chamferEdges.push({ key: 'TL', x1: -pad + 16, y1: -pad + deepCut - 16, x2: -pad + deepCut - 16, y2: -pad + 16 });
    }
    if (inactiveSet.has('TR')) {
        chamferEdges.push({ key: 'TR', x1: W + pad - deepCut + 16, y1: -pad + 16, x2: W + pad - 16, y2: -pad + deepCut - 16 });
    }
    if (inactiveSet.has('BR')) {
        chamferEdges.push({ key: 'BR', x1: W + pad - 16, y1: W + pad - deepCut + 16, x2: W + pad - deepCut + 16, y2: W + pad - 16 });
    }
    if (inactiveSet.has('BL')) {
        chamferEdges.push({ key: 'BL', x1: -pad + deepCut - 16, y1: W + pad - 16, x2: -pad + 16, y2: W + pad - deepCut + 16 });
    }

    // Subtle diagonal Team A / Team B bevel accents for 2v2 active corners
    const teamBevelEdges: { key: Corner; x1: number; y1: number; x2: number; y2: number; stroke: string }[] = [];
    if (teamCornerAccents) {
        const teamAColor = theme === 'daybreak' ? '#0891b2' : '#00e5ff';
        const teamBColor = theme === 'daybreak' ? '#b45309' : '#f59e0b';
        const inset = 18;
        const coords: Record<Corner, [number, number, number, number]> = {
            TL: [-pad + inset, -pad + shallowCut - inset, -pad + shallowCut - inset, -pad + inset],
            TR: [W + pad - shallowCut + inset, -pad + inset, W + pad - inset, -pad + shallowCut - inset],
            BR: [W + pad - inset, W + pad - shallowCut + inset, W + pad - shallowCut + inset, W + pad - inset],
            BL: [-pad + shallowCut - inset, W + pad - inset, -pad + inset, W + pad - shallowCut + inset],
        };
        for (const c of ['TL', 'TR', 'BR', 'BL'] as const) {
            const team = teamCornerAccents[c];
            if (!team || inactiveSet.has(c)) continue;
            const [x1, y1, x2, y2] = coords[c];
            teamBevelEdges.push({
                key: c,
                x1,
                y1,
                x2,
                y2,
                stroke: team === 'teamA' ? teamAColor : teamBColor,
            });
        }
    }

    return (
        <svg
            className="octagonal-chassis-svg"
            viewBox={`${-pad} ${-pad} ${total} ${total}`}
            preserveAspectRatio="none"
            aria-hidden="true"
        >
            <defs>
                <linearGradient id={`body-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor={palette.body0} />
                    <stop offset="50%" stopColor={palette.body1} />
                    <stop offset="100%" stopColor={palette.body2} />
                </linearGradient>

                <linearGradient id={`rim-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor={palette.specular} />
                    <stop offset="45%" stopColor={palette.outerRim} />
                    <stop offset="100%" stopColor={palette.body2} />
                </linearGradient>

                <filter id={`shadow-${uid}`} x="-8%" y="-8%" width="116%" height="116%">
                    <feDropShadow dx="0" dy="18" stdDeviation="20" floodColor={palette.shadowColor} />
                </filter>

                <filter id={`grain-${uid}`} x="0%" y="0%" width="100%" height="100%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
                    <feColorMatrix type="saturate" values="0" />
                </filter>

                <filter id={`glow-${uid}`} x="-12%" y="-12%" width="124%" height="124%">
                    <feGaussianBlur stdDeviation="1.8" result="b" />
                    <feMerge>
                        <feMergeNode in="b" />
                        <feMergeNode in="SourceGraphic" />
                    </feMerge>
                </filter>

                <clipPath id={`chassis-clip-${uid}`}>
                    <path d={outerPath} />
                </clipPath>
            </defs>

            {/* 1. Solid Brushed-Gunmetal / Limestone Chassis Body (no pitch-black center void) */}
            <g filter={`url(#shadow-${uid})`}>
                <path d={outerPath} fill={`url(#body-${uid})`} />
            </g>

            {/* 2. Subtle Zero-KB Brushed-Metal / Stone Micro-Grain */}
            <rect
                x={-pad}
                y={-pad}
                width={total}
                height={total}
                filter={`url(#grain-${uid})`}
                clipPath={`url(#chassis-clip-${uid})`}
                opacity={palette.grainOpacity}
            />

            {/* 3. Recessed Machined Center 3×3 Dial Bay */}
            <rect
                x={centerStart + 3}
                y={centerStart + 3}
                width={centerSize - 6}
                height={centerSize - 6}
                rx="12"
                fill={palette.centerBay}
                stroke={palette.centerBorder}
                strokeWidth="2"
            />

            {/* 4. Machined Double-Bevel Perimeter Rim + Recessed Cell-Bed Groove */}
            <path
                d={outerPath}
                fill="none"
                stroke={`url(#rim-${uid})`}
                strokeWidth="4.2"
            />
            <path
                d={innerGroovePath}
                fill="none"
                stroke={palette.groove}
                strokeWidth="2.2"
            />

            {/* 5. Razor Optical Rim Catch-Light along Inactive 45° Chamfers */}
            {chamferEdges.map((edge) => (
                <line
                    key={edge.key}
                    x1={edge.x1}
                    y1={edge.y1}
                    x2={edge.x2}
                    y2={edge.y2}
                    stroke={palette.chamferAccent}
                    strokeWidth={theme === 'daybreak' ? '2.4' : '2.6'}
                    strokeLinecap="round"
                    opacity={theme === 'daybreak' ? 0.65 : 0.92}
                    filter={theme === 'daybreak' ? undefined : `url(#glow-${uid})`}
                />
            ))}

            {/* 6. Subtle Diagonal Team A / Team B Bevel Catch-Lights (2v2) */}
            {teamBevelEdges.map((edge) => (
                <line
                    key={`team-${edge.key}`}
                    x1={edge.x1}
                    y1={edge.y1}
                    x2={edge.x2}
                    y2={edge.y2}
                    stroke={edge.stroke}
                    strokeWidth={theme === 'daybreak' ? '3.2' : '3.4'}
                    strokeLinecap="round"
                    opacity={theme === 'daybreak' ? 0.78 : 0.88}
                    filter={theme === 'daybreak' ? undefined : `url(#glow-${uid})`}
                />
            ))}
        </svg>
    );
}
