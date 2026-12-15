'use client';

import React from 'react';
import type { PlayerColor } from '@3077/engine/types';
import { SEAT_VARS } from './characterVisuals';

interface DuelVsTetherSvgProps {
    leftColor: PlayerColor;
    rightColor: PlayerColor;
    activeColor: PlayerColor;
}

/**
 * Plan C dual-faction plasma VS tether spanning between the Left & Right 1v1 Commanders.
 * Uses pure CSS opacity transitions on pre-styled SVG gradient beams (zero paint churn).
 */
export function DuelVsTetherSvg({
    leftColor,
    rightColor,
    activeColor,
}: DuelVsTetherSvgProps) {
    const leftSeat = SEAT_VARS[leftColor];
    const rightSeat = SEAT_VARS[rightColor];
    const leftLit = activeColor === leftColor;
    const rightLit = activeColor === rightColor;

    return (
        <div
            className="w-full max-w-2xl mx-auto flex items-center justify-center gap-0 px-2 shrink-0 select-none"
            aria-hidden="true"
        >
            {/* Left Faction Plasma Beam */}
            <div className="relative flex-1 h-4 flex items-center">
                <div
                    className="w-full h-[2px] rounded-full transition-opacity duration-200"
                    style={{
                        background: `linear-gradient(90deg, transparent 0%, ${leftSeat.colorVar} 100%)`,
                        opacity: leftLit ? 0.95 : 0.38,
                    }}
                />
                <div
                    className="absolute inset-x-0 h-2.5 rounded-full blur-sm pointer-events-none transition-opacity duration-200"
                    style={{
                        background: `linear-gradient(90deg, transparent 10%, ${leftSeat.colorVar} 100%)`,
                        opacity: leftLit ? 0.42 : 0.1,
                    }}
                />
            </div>

            {/* Chamfered Center VS Medallion */}
            <div
                className="px-3 py-0.5 rounded-md bg-surface-panel border text-ludo-xs font-mono font-extrabold tracking-[0.2em] text-ink-strong shrink-0 shadow-sm"
                style={{
                    borderColor: leftLit ? leftSeat.colorVar : rightLit ? rightSeat.colorVar : 'var(--line-strong)',
                }}
            >
                VS
            </div>

            {/* Right Faction Plasma Beam */}
            <div className="relative flex-1 h-4 flex items-center">
                <div
                    className="w-full h-[2px] rounded-full transition-opacity duration-200"
                    style={{
                        background: `linear-gradient(270deg, transparent 0%, ${rightSeat.colorVar} 100%)`,
                        opacity: rightLit ? 0.95 : 0.38,
                    }}
                />
                <div
                    className="absolute inset-x-0 h-2.5 rounded-full blur-sm pointer-events-none transition-opacity duration-200"
                    style={{
                        background: `linear-gradient(270deg, transparent 10%, ${rightSeat.colorVar} 100%)`,
                        opacity: rightLit ? 0.42 : 0.1,
                    }}
                />
            </div>
        </div>
    );
}

export default DuelVsTetherSvg;
