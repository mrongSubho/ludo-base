'use client';

import React from 'react';

interface CharacterHexPodiumSvgProps {
    isActive: boolean;
    isUrgent?: boolean;
}

/**
 * Plan A (3077 theme · 4P / 2v2) precision double-walled CNC hexagon frame.
 * Zero per-frame SVG stroke-dashoffset paint — active illumination uses
 * compositor-only opacity transitions on pre-rendered strokes.
 */
export function CharacterHexPodiumSvg({
    isActive,
    isUrgent = false,
}: CharacterHexPodiumSvgProps) {
    const strokeColor = isUrgent ? 'var(--warn)' : 'var(--seat-color)';

    return (
        <svg
            viewBox="0 0 180 196"
            className="plan-a-hex-svg absolute inset-0 w-full h-full pointer-events-none"
            fill="none"
            aria-hidden="true"
        >
            {/* Outer soft halo stroke (animated strictly via opacity) */}
            <polygon
                points="90,8 168,51 168,145 90,188 12,145 12,51"
                stroke={strokeColor}
                strokeWidth={isActive ? 5 : 2}
                opacity={isActive ? 0.34 : 0.12}
                className="transition-opacity duration-200"
            />
            {/* Main obsidian glass chamber */}
            <polygon
                points="90,10 166,52 166,144 90,186 14,144 14,52"
                fill="var(--surface-panel)"
                fillOpacity="0.88"
                stroke={strokeColor}
                strokeWidth={isActive ? 2.4 : 1.5}
                strokeOpacity={isActive ? 0.96 : 0.55}
            />
            {/* Recessed inner precision bevel */}
            <polygon
                points="90,18 159,56 159,140 90,178 21,140 21,56"
                stroke={strokeColor}
                strokeWidth="0.9"
                strokeOpacity={isActive ? 0.45 : 0.2}
            />
            {/* Top CNC corner ticks */}
            <path
                d="M72 20 L90 10 L108 20"
                stroke={strokeColor}
                strokeWidth="2.2"
                strokeLinecap="round"
                opacity={isActive ? 1 : 0.45}
            />
            <path
                d="M72 176 L90 186 L108 176"
                stroke={strokeColor}
                strokeWidth="2.2"
                strokeLinecap="round"
                opacity={isActive ? 1 : 0.45}
            />
        </svg>
    );
}

export default CharacterHexPodiumSvg;
