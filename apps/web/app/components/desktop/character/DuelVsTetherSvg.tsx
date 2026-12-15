'use client';

/**
 * DuelVsTetherSvg.tsx — Plan C bottom dual-faction plasma `VS` bridge.
 * Static SVG; the pulse is an opacity-only CSS animation.
 */

import React from 'react';
import type { PlayerColor } from '@3077/engine/types';
import { factionColorVar } from './characterVisuals';

export function DuelVsTetherSvg({
    leftColor,
    rightColor,
    className = '',
}: {
    leftColor: PlayerColor;
    rightColor: PlayerColor;
    className?: string;
}) {
    return (
        <svg
            viewBox="0 0 600 44"
            className={`duel-vs-tether ${className}`}
            aria-hidden="true"
            focusable="false"
            style={
                {
                    '--tether-left': factionColorVar(leftColor),
                    '--tether-right': factionColorVar(rightColor),
                } as React.CSSProperties
            }
        >
            <path className="duel-tether-beam duel-tether-beam-left" d="M0 22 H280" />
            <path className="duel-tether-beam duel-tether-beam-right" d="M320 22 H600" />
            <circle className="duel-tether-medallion" cx="300" cy="22" r="17" />
            <text className="duel-tether-vs" x="300" y="26.5" textAnchor="middle">
                VS
            </text>
        </svg>
    );
}

export default DuelVsTetherSvg;
