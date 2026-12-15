'use client';

/**
 * CharacterHexPodiumSvg.tsx — Plan A (3077 · 4P/2v2) double-wall CNC hexagon.
 * The countdown is a compositor-only transform rail driven by --turn-progress,
 * never an SVG stroke-dashoffset animation.
 */

import React from 'react';
import type { PlayerColor } from '@3077/engine/types';
import { factionColorVar } from './characterVisuals';

export function CharacterHexPodiumSvg({
    color,
    isActive,
}: {
    color: PlayerColor;
    isActive: boolean;
}) {
    return (
        <div
            className="character-hex"
            data-active={isActive ? 'true' : 'false'}
            style={{ '--seat-color': factionColorVar(color) } as React.CSSProperties}
            aria-hidden="true"
        >
            <svg viewBox="0 0 180 204" className="character-hex-svg" focusable="false">
                <polygon
                    className="character-hex-outer"
                    points="90,2 176,51 176,153 90,202 4,153 4,51"
                />
                <polygon
                    className="character-hex-inner"
                    points="90,16 164,59 164,145 90,188 16,145 16,59"
                />
            </svg>

            <div className="character-hex-halo" />

            <div className="character-turn-rail character-turn-rail-top">
                <span className="character-turn-rail-fill" />
            </div>
            <div className="character-turn-rail character-turn-rail-bottom">
                <span className="character-turn-rail-fill" />
            </div>
        </div>
    );
}

export default CharacterHexPodiumSvg;
