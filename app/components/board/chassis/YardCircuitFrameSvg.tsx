'use client';

import React, { useId } from 'react';
import type { Corner, PlayerColor } from '@/lib/types';
import type { ChassisTheme } from './OctagonalChassisSvg';

interface YardCircuitFrameSvgProps {
    color: PlayerColor;
    corner: Corner;
    theme: ChassisTheme;
}

const FACTION_STROKE: Record<ChassisTheme, Record<PlayerColor, string>> = {
    '3077': {
        green: '#00FF66',
        red: '#FF0055',
        yellow: '#FFD000',
        blue: '#0099FF',
    },
    retro: {
        green: '#34D399',
        red: '#FB7185',
        yellow: '#FBBF24',
        blue: '#38BDF8',
    },
    daybreak: {
        green: '#15803D',
        red: '#B91C1C',
        yellow: '#B45309',
        blue: '#1D4ED8',
    },
};

// Canonical geometry authored for BL (outer chamfer at bottom-left x=0,y=400).
// Rotate around center (200,200) to map cleanly to TL, TR, BR.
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
    const stroke = FACTION_STROKE[theme][color];
    const transform = CORNER_TRANSFORM[corner];

    // Outer shallow-chamfered frame path in BL space (chamfer cut on bottom-left corner)
    const outerFrame =
        'M 22 14 L 378 14 Q 386 14 386 22 L 386 378 Q 386 386 378 386 ' +
        'L 112 386 Q 102 386 95 379 L 21 305 Q 14 298 14 288 L 14 22 Q 14 14 22 14 Z';

    const innerFrame =
        'M 34 26 L 366 26 Q 374 26 374 34 L 374 366 Q 374 374 366 374 ' +
        'L 118 374 L 26 282 L 26 34 Q 26 26 34 26 Z';

    return (
        <svg
            className="yard-circuit-frame-svg"
            viewBox="0 0 400 400"
            preserveAspectRatio="none"
            aria-hidden="true"
        >
            <defs>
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
                {theme === 'daybreak' ? (
                    /* Daybreak: Refined inlaid enamel & antique brass corner brackets */
                    <>
                        <path
                            d={outerFrame}
                            fill="none"
                            stroke="rgba(255, 255, 255, 0.55)"
                            strokeWidth="2.4"
                        />
                        <path
                            d={innerFrame}
                            fill="none"
                            stroke="rgba(28, 25, 23, 0.16)"
                            strokeWidth="1.4"
                        />
                        {/* Corner brass inlay L-brackets */}
                        <path d="M 32 58 L 32 32 L 58 32" fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="2.5" strokeLinecap="round" />
                        <path d="M 342 32 L 368 32 L 368 58" fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="2.5" strokeLinecap="round" />
                        <path d="M 368 342 L 368 368 L 342 368" fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="2.5" strokeLinecap="round" />
                    </>
                ) : (
                    /* 3077 & Retro: Glowing shallow-chamfered tactical frame + 45° PCB traces + vent hashes */
                    <>
                        <path
                            d={outerFrame}
                            fill="none"
                            stroke={stroke}
                            strokeWidth={theme === '3077' ? '3.4' : '2.6'}
                            filter={`url(#yglow-${uid})`}
                        />
                        <path
                            d={innerFrame}
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.2"
                            opacity="0.32"
                        />

                        {/* 45°-routed PCB circuit traces tucked into upper/side/lower margins */}
                        <path
                            d="M 42 54 L 84 54 L 106 76 L 106 112"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.6"
                            opacity="0.38"
                        />
                        <circle cx="42" cy="54" r="3" fill={stroke} opacity="0.55" />
                        <circle cx="106" cy="112" r="2.6" fill={stroke} opacity="0.5" />

                        <path
                            d="M 358 120 L 358 286 L 332 312 L 292 312"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.6"
                            opacity="0.36"
                        />
                        <circle cx="358" cy="120" r="2.8" fill={stroke} opacity="0.5" />

                        <path
                            d="M 52 292 L 104 344 L 154 344"
                            fill="none"
                            stroke={stroke}
                            strokeWidth="1.6"
                            opacity="0.38"
                        />
                        <circle cx="154" cy="344" r="2.6" fill={stroke} opacity="0.5" />

                        {/* Diagonal vent hash bars (////) in upper-left margin */}
                        <g stroke={stroke} strokeWidth="3.2" strokeLinecap="round" opacity="0.45">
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
