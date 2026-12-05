'use client';

import React, { useId } from 'react';
import type { Corner } from '@/lib/types';

export type ChassisTheme = '3077' | 'daybreak' | 'retro';

interface OctagonalChassisSvgProps {
    gridSize: 11 | 15;
    inactiveCorners: readonly Corner[];
    theme: ChassisTheme;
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
}: OctagonalChassisSvgProps) {
    const uid = useId().replace(/:/g, '');
    const W = gridSize * 100;
    const pad = Math.round(W * 0.022);
    const total = W + pad * 2;
    const inactiveSet = new Set<Corner>(inactiveCorners);

    // Exact parallel sync with YardCircuitFrameSvg (108/400 yard cut = 27% of bay)
    const deepCut = (gridSize === 11 ? 400 : 600) + pad * 0.5;
    const shallowCut = (gridSize === 11 ? 88 : 132) + pad * 2;
    const outerPath = buildChamferedOctagonPath(-pad, -pad, total, inactiveSet, deepCut, shallowCut, 24);
    const innerGroovePath = buildChamferedOctagonPath(
        -pad * 0.38,
        -pad * 0.38,
        W + pad * 0.76,
        inactiveSet,
        deepCut - pad * 0.48,
        shallowCut - pad * 0.85,
        18,
    );

    const holeStart = gridSize === 11 ? 400 : 600;
    const holeSize = 300;

    // 5-Step Studio Gunmetal / Limestone Lighting Ladder
    const palette =
        theme === 'daybreak'
            ? {
                  body0: '#f5f0e5',
                  body1: '#eae2d2',
                  body2: '#ddd3bf',
                  outerRim: '#b8a98f',
                  specular: 'rgba(255, 255, 255, 0.88)',
                  groove: 'rgba(120, 82, 38, 0.22)',
                  chamferAccent: '#b45309',
                  shadowColor: 'rgba(28, 25, 23, 0.24)',
                  grainOpacity: 0.035,
              }
            : theme === 'retro'
              ? {
                    body0: '#2d3440',
                    body1: '#1d232d',
                    body2: '#131720',
                    outerRim: '#3e4756',
                    specular: 'rgba(226, 232, 240, 0.28)',
                    groove: 'rgba(34, 211, 238, 0.16)',
                    chamferAccent: '#22d3ee',
                    shadowColor: 'rgba(0, 0, 0, 0.82)',
                    grainOpacity: 0.045,
                }
              : {
                    body0: '#323842',
                    body1: '#1f242c',
                    body2: '#13171d',
                    outerRim: '#434d5b',
                    specular: 'rgba(241, 245, 249, 0.3)',
                    groove: 'rgba(0, 229, 255, 0.16)',
                    chamferAccent: '#00e5ff',
                    shadowColor: 'rgba(0, 0, 0, 0.88)',
                    grainOpacity: 0.05,
                };

    const chamferEdges: { key: Corner; x1: number; y1: number; x2: number; y2: number }[] = [];
    if (inactiveSet.has('TL')) {
        chamferEdges.push({ key: 'TL', x1: -pad + 18, y1: -pad + deepCut - 18, x2: -pad + deepCut - 18, y2: -pad + 18 });
    }
    if (inactiveSet.has('TR')) {
        chamferEdges.push({ key: 'TR', x1: W + pad - deepCut + 18, y1: -pad + 18, x2: W + pad - 18, y2: -pad + deepCut - 18 });
    }
    if (inactiveSet.has('BR')) {
        chamferEdges.push({ key: 'BR', x1: W + pad - 18, y1: W + pad - deepCut + 18, x2: W + pad - deepCut + 18, y2: W + pad - 18 });
    }
    if (inactiveSet.has('BL')) {
        chamferEdges.push({ key: 'BL', x1: -pad + deepCut - 18, y1: W + pad - 18, x2: -pad + 18, y2: W + pad - deepCut + 18 });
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
                    <stop offset="48%" stopColor={palette.body1} />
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

                <filter id={`glow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="4" result="b" />
                    <feMerge>
                        <feMergeNode in="b" />
                        <feMergeNode in="SourceGraphic" />
                    </feMerge>
                </filter>

                <mask id={`hole-${uid}`}>
                    <rect x={-pad} y={-pad} width={total} height={total} fill="white" />
                    <rect x={holeStart} y={holeStart} width={holeSize} height={holeSize} rx="22" fill="black" />
                </mask>

                <clipPath id={`chassis-clip-${uid}`}>
                    <path d={outerPath} />
                </clipPath>
            </defs>

            {/* 1. Grounded Brushed-Gunmetal / Limestone Chassis Body */}
            <g filter={`url(#shadow-${uid})`}>
                <path
                    d={outerPath}
                    fill={`url(#body-${uid})`}
                    mask={`url(#hole-${uid})`}
                />
            </g>

            {/* 2. Subtle Zero-KB Brushed-Metal / Stone Micro-Grain */}
            <rect
                x={-pad}
                y={-pad}
                width={total}
                height={total}
                filter={`url(#grain-${uid})`}
                clipPath={`url(#chassis-clip-${uid})`}
                mask={`url(#hole-${uid})`}
                opacity={palette.grainOpacity}
            />

            {/* 3. Machined Double-Bevel Perimeter Rim + Recessed Cell-Bed Groove */}
            <path
                d={outerPath}
                fill="none"
                stroke={`url(#rim-${uid})`}
                strokeWidth="3.8"
            />
            <path
                d={innerGroovePath}
                fill="none"
                stroke={palette.groove}
                strokeWidth="1.8"
            />

            {/* 4. Luminous Optical Rim Catch-Light along Inactive 45° Chamfers */}
            {chamferEdges.map((edge) => (
                <line
                    key={edge.key}
                    x1={edge.x1}
                    y1={edge.y1}
                    x2={edge.x2}
                    y2={edge.y2}
                    stroke={palette.chamferAccent}
                    strokeWidth={theme === 'daybreak' ? '2.4' : '3.2'}
                    strokeLinecap="round"
                    opacity={theme === 'daybreak' ? 0.65 : 0.9}
                    filter={theme === 'daybreak' ? undefined : `url(#glow-${uid})`}
                />
            ))}
        </svg>
    );
}
