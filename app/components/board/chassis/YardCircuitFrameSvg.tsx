'use client';

import React, { useId } from 'react';
import type { Corner, PlayerColor } from '@/lib/types';
import type { ChassisTheme } from './OctagonalChassisSvg';

interface YardCircuitFrameSvgProps {
    color: PlayerColor;
    corner: Corner;
    theme: ChassisTheme;
}

const FACTION_PALETTE: Record<
    ChassisTheme,
    Record<PlayerColor, { stroke: string; fill0: string; fill1: string }>
> = {
    '3077': {
        green: { stroke: '#00FF66', fill0: '#0f3b24', fill1: '#071f13' },
        red: { stroke: '#FF0055', fill0: '#3f0e20', fill1: '#200610' },
        yellow: { stroke: '#FFD000', fill0: '#45340d', fill1: '#251b06' },
        blue: { stroke: '#0099FF', fill0: '#0c2d4d', fill1: '#06182b' },
    },
    retro: {
        green: { stroke: '#34D399', fill0: '#0e3723', fill1: '#071d12' },
        red: { stroke: '#FB7185', fill0: '#3c1120', fill1: '#1e0710' },
        yellow: { stroke: '#FBBF24', fill0: '#42310d', fill1: '#221806' },
        blue: { stroke: '#38BDF8', fill0: '#0c2c4a', fill1: '#061627' },
    },
    daybreak: {
        green: { stroke: '#15803D', fill0: '#22c55e', fill1: '#16a34a' },
        red: { stroke: '#B91C1C', fill0: '#ef4444', fill1: '#dc2626' },
        yellow: { stroke: '#B45309', fill0: '#facc15', fill1: '#eab308' },
        blue: { stroke: '#1D4ED8', fill0: '#3b82f6', fill1: '#2563eb' },
    },
};

const CORNER_TRANSFORM: Record<Corner, string | undefined> = {
    BL: undefined,
    TL: 'rotate(90 200 200)',
    TR: 'rotate(180 200 200)',
    BR: 'rotate(270 200 200)',
};

export function YardCircuitFrameSvg({
    color,
    corner,
    theme,
}: YardCircuitFrameSvgProps) {
    const uid = useId().replace(/:/g, '');
    const { stroke, fill0, fill1 } = FACTION_PALETTE[theme][color];
    const transform = CORNER_TRANSFORM[corner];

    // Exact parallel inset of OctagonalChassisSvg's shallowCut (108 units on 400×400 bay)
    const outerFrame =
        'M 22 14 L 378 14 Q 386 14 386 22 L 386 378 Q 386 386 378 386 ' +
        'L 124 386 Q 114 386 107 379 L 21 293 Q 14 286 14 276 L 14 22 Q 14 14 22 14 Z';

    const innerFrame =
        'M 34 26 L 366 26 Q 374 26 374 34 L 374 366 Q 374 374 366 374 ' +
        'L 130 374 L 26 270 L 26 34 Q 26 26 34 26 Z';

    return (
        <svg
            className="yard-circuit-frame-svg"
            viewBox="0 0 400 400"
            preserveAspectRatio="none"
            aria-hidden="true"
        >
            <defs>
                <radialGradient id={`yfill-${uid}`} cx="50%" cy="46%" r="64%">
                    <stop offset="0%" stopColor={fill0} />
                    <stop offset="100%" stopColor={fill1} />
                </radialGradient>

                {theme !== 'daybreak' && (
                    <filter id={`yglow-${uid}`} x="-12%" y="-12%" width="124%" height="124%">
                        <feGaussianBlur stdDeviation="3.5" result="b" />
                        <feMerge>
                            <feMergeNode in="b" />
                            <feMergeNode in="SourceGraphic" />
                        </feMerge>
                    </filter>
                )}
            </defs>

            <g transform={transform}>
                {/* Rich tinted yard enamel fill strictly inside the parallel-chamfered path */}
                <path d={outerFrame} fill={`url(#yfill-${uid})`} />

                {theme === 'daybreak' ? (
                    <>
                        <path
                            d={outerFrame}
                            fill="none"
                            stroke="rgba(255, 255, 255, 0.62)"
                            strokeWidth="2.6"
                        />
                        <path
                            d={innerFrame}
                            fill="none"
                            stroke="rgba(28, 25, 23, 0.16)"
                            strokeWidth="1.4"
                        />
                        <path d="M 32 58 L 32 32 L 58 32" fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="2.5" strokeLinecap="round" />
                        <path d="M 342 32 L 368 32 L 368 58" fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="2.5" strokeLinecap="round" />
                        <path d="M 368 342 L 368 368 L 342 368" fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="2.5" strokeLinecap="round" />
                    </>
                ) : (
                    <>
                        <path
                            d={outerFrame}
                            fill="none"
                            stroke={stroke}
                            strokeWidth={theme === '3077' ? '3.6' : '3'}
                            filter={`url(#yglow-${uid})`}
                        />
                        <path
                            d={innerFrame}
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.3"
                            opacity="0.34"
                        />

                        {/* 45°-routed PCB circuit traces */}
                        <path
                            d="M 42 54 L 84 54 L 106 76 L 106 112"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.6"
                            opacity="0.4"
                        />
                        <circle cx="42" cy="54" r="3" fill={stroke} opacity="0.58" />
                        <circle cx="106" cy="112" r="2.6" fill={stroke} opacity="0.52" />

                        <path
                            d="M 358 120 L 358 286 L 332 312 L 292 312"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.6"
                            opacity="0.38"
                        />
                        <circle cx="358" cy="120" r="2.8" fill={stroke} opacity="0.52" />

                        <path
                            d="M 56 286 L 114 344 L 164 344"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.6"
                            opacity="0.4"
                        />
                        <circle cx="164" cy="344" r="2.6" fill={stroke} opacity="0.52" />

                        {/* Diagonal vent hash bars (////) */}
                        <g stroke={stroke} strokeWidth="3.4" strokeLinecap="round" opacity="0.48">
                            <line x1="126" y1="36" x2="116" y2="50" />
                            <line x1="140" y1="36" x2="130" y2="50" />
                            <line x1="154" y1="36" x2="144" y2="50" />
                            <line x1="168" y1="36" x2="158" y2="50" />
                        </g>
                    </>
                )}
            </g>
        </svg>
    );
}
