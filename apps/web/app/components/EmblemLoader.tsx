'use client';

import React from 'react';
import { Ludo3077Emblem } from './Ludo3077Logo';

/**
 * EmblemLoader — the official emblem as the app's loading state.
 * The reticle and pips are the emblem's own compositor-only animations, so no
 * extra keyframes or spinners are needed.
 */
export function EmblemLoader({
    label = 'Entering Arena',
    size = 'lg',
    className = '',
}: {
    label?: string;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    className?: string;
}) {
    return (
        <div
            className={`flex-1 flex flex-col items-center justify-center gap-4 py-16 ${className}`}
            role="status"
            aria-live="polite"
        >
            <Ludo3077Emblem size={size} showReticle animatePips />
            <span className="text-ludo-xs font-bold label-chrome text-ink-faint uppercase tracking-[0.3em]">
                {label}
            </span>
        </div>
    );
}

export default EmblemLoader;
