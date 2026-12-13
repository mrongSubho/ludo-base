'use client';

import React, { useId } from 'react';
import type { Corner, PlayerColor } from '@3077/engine/types';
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
        green: { stroke: '#00FF66', fill0: '#125031', fill1: '#0a2d1b' },
        red: { stroke: '#FF0055', fill0: '#4e1227', fill1: '#290914' },
        yellow: { stroke: '#FFD000', fill0: '#594516', fill1: '#33270b' },
        blue: { stroke: '#0099FF', fill0: '#103b63', fill1: '#082038' },
    },
    retro: {
        green: { stroke: '#34D399', fill0: '#11482c', fill1: '#092818' },
        red: { stroke: '#FB7185', fill0: '#491527', fill1: '#260a14' },
        yellow: { stroke: '#FBBF24', fill0: '#534015', fill1: '#2e230a' },
        blue: { stroke: '#38BDF8', fill0: '#10375c', fill1: '#081d33' },
    },
    daybreak: {
        green: { stroke: '#0c7c45', fill0: '#0f9b58', fill1: '#0a8248' },
        red: { stroke: '#b91c1c', fill0: '#dc2626', fill1: '#b91c1c' },
        yellow: { stroke: '#b58118', fill0: '#e0a82e', fill1: '#cf9520' },
        blue: { stroke: '#1d4ed8', fill0: '#2563eb', fill1: '#1d4ed8' },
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
        'M 20 12 L 380 12 Q 388 12 388 20 L 388 380 Q 388 388 380 388 ' +
        'L 124 388 Q 114 388 107 381 L 19 293 Q 12 286 12 276 L 12 20 Q 12 12 20 12 Z';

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
                <radialGradient id={`yfill-${uid}`} cx="50%" cy="46%" r="66%">
                    <stop offset="0%" stopColor={fill0} />
                    <stop offset="100%" stopColor={fill1} />
                </radialGradient>

                {theme !== 'daybreak' && (
                    <filter id={`yglow-${uid}`} x="-10%" y="-10%" width="120%" height="120%">
                        <feGaussianBlur stdDeviation="2.6" result="b" />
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
                        {/* Outer luminous perimeter frame */}
                        <path
                            d={outerFrame}
                            fill="none"
                            stroke={stroke}
                            strokeWidth={theme === '3077' ? '3.8' : '3.2'}
                            filter={`url(#yglow-${uid})`}
                        />
                        {/* Stepped inner armor channel */}
                        <path
                            d={innerFrame}
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.5"
                            opacity="0.42"
                        />

                        {/* Stepped PCB circuit traces & pad vias framing the stadium pod */}
                        <path
                            d="M 38 56 L 86 56 L 108 78 L 108 118"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.9"
                            opacity="0.46"
                        />
                        <circle cx="38" cy="56" r="3.4" fill={stroke} opacity="0.65" />
                        <circle cx="108" cy="118" r="2.8" fill={stroke} opacity="0.58" />

                        <path
                            d="M 358 112 L 358 290 L 330 318 L 282 318"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.9"
                            opacity="0.44"
                        />
                        <circle cx="358" cy="112" r="3" fill={stroke} opacity="0.6" />
                        <circle cx="282" cy="318" r="2.8" fill={stroke} opacity="0.55" />

                        <path
                            d="M 52 280 L 116 344 L 172 344"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.9"
                            opacity="0.46"
                        />
                        <circle cx="52" cy="280" r="2.8" fill={stroke} opacity="0.58" />
                        <circle cx="172" cy="344" r="3" fill={stroke} opacity="0.6" />

                        {/* Bolder diagonal vent louvers (////) + machined accent bar beside 0/3 notch */}
                        <g stroke={stroke} strokeWidth="4.2" strokeLinecap="round" opacity="0.58">
                            <line x1="112" y1="36" x2="100" y2="54" />
                            <line x1="128" y1="36" x2="116" y2="54" />
                            <line x1="144" y1="36" x2="132" y2="54" />
                            <line x1="160" y1="36" x2="148" y2="54" />
                        </g>
                        <path
                            d="M 176 42 L 228 42 L 236 52 L 170 52 Z"
                            fill={stroke}
                            opacity="0.28"
                        />
                    </>
                )}
            </g>
        </svg>
    );
}
