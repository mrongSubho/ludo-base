'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { ThinkingOrb } from '../../ThinkingOrb';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import type { MatchmakingStatus } from '@/hooks/useMatchmaking';

interface BoardRadarOverlayProps {
    mmStatus: MatchmakingStatus;
    searchTime: number;
    gameMode: string;
    matchType: '1v1' | '2v2' | '4P';
    lockInSecondsLeft: number | null;
    isLockInActive: boolean;
    secondsToJoin: number | null;
    seatedCount: number;
    totalSeats: number;
}

function formatClock(sec: number): string {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function BoardRadarOverlay({
    mmStatus,
    searchTime,
    gameMode,
    matchType,
    lockInSecondsLeft,
    isLockInActive,
    secondsToJoin,
    seatedCount,
    totalSeats,
}: BoardRadarOverlayProps) {
    const reduced = useReducedMotion();
    const isMatched = mmStatus === 'matched' || isLockInActive;
    const isError = mmStatus === 'error' || mmStatus === 'timeout';
    const isExpanding = mmStatus === 'expanding';

    const statusLine = isError
        ? mmStatus === 'timeout'
            ? 'LINK TIMEOUT'
            : 'SIGNAL FAULT'
        : isLockInActive && lockInSecondsLeft !== null
          ? `TABLE LOCKED · ${lockInSecondsLeft}S`
          : isMatched
            ? secondsToJoin !== null
                ? `MATCH FOUND · ${secondsToJoin}S`
                : 'MATCH FOUND'
            : isExpanding
              ? 'WIDENING POOL'
              : 'SCANNING ARENA';

    const ringStrokeClass = isMatched
        ? 'text-positive'
        : isError
          ? 'text-negative'
          : 'text-accent';

    return (
        <div
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
            role="status"
            aria-live="polite"
        >
            <div className="relative w-[72%] h-[72%] flex items-center justify-center">
                {/* Ambient radar halo */}
                <div className="arena-radar-halo absolute inset-[-4%] rounded-full" aria-hidden="true" />

                {/* High-contrast SVG concentric rings + calibrated ticks (vivid on both Daybreak & 3077) */}
                <svg
                    viewBox="0 0 200 200"
                    className={`absolute inset-0 w-full h-full ${ringStrokeClass}`}
                    aria-hidden="true"
                >
                    <circle
                        cx="100"
                        cy="100"
                        r="92"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.25"
                        strokeDasharray="6 5"
                        opacity="0.52"
                    />
                    <circle
                        cx="100"
                        cy="100"
                        r="72"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeDasharray="3 4"
                        opacity="0.62"
                    />
                    <circle
                        cx="100"
                        cy="100"
                        r="54"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.1"
                        opacity="0.38"
                    />
                    {/* Cardinal crosshairs */}
                    <line x1="100" y1="6" x2="100" y2="18" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
                    <line x1="100" y1="182" x2="100" y2="194" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
                    <line x1="6" y1="100" x2="18" y2="100" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
                    <line x1="182" y1="100" x2="194" y2="100" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
                </svg>

                {/* Counter-rotating accent outer dashed ring */}
                <motion.div
                    animate={
                        reduced
                            ? undefined
                            : {
                                  rotate: -360,
                                  scale: isMatched ? 0.92 : 1,
                              }
                    }
                    transition={{
                        rotate: { duration: isMatched ? 30 : 18, repeat: Infinity, ease: 'linear' },
                        scale: { duration: 0.35, ease: [0.22, 1, 0.36, 1] },
                    }}
                    className={`absolute inset-[14%] rounded-full border border-dashed ${
                        isMatched
                            ? 'border-positive/65'
                            : isError
                              ? 'border-negative/60'
                              : 'border-accent/60'
                    }`}
                    aria-hidden="true"
                />

                {/* Orbiting signal ping blips during active scan */}
                {!isMatched &&
                    !reduced &&
                    [0, 120, 240].map((angle, idx) => (
                        <motion.div
                            key={angle}
                            animate={{ rotate: 360 }}
                            transition={{
                                duration: 8 + idx * 2.4,
                                repeat: Infinity,
                                ease: 'linear',
                            }}
                            className="absolute inset-[14%] flex items-start justify-center"
                            style={{ transform: `rotate(${angle}deg)` }}
                        >
                            <span className="relative -mt-1.5 flex items-center justify-center">
                                <span className="w-3 h-3 rounded-full bg-accent/30" />
                                <span className="absolute w-1.5 h-1.5 rounded-full bg-accent shadow-sm" />
                            </span>
                        </motion.div>
                    ))}

                {/* Conic rotating scanner sweep + crisp leading needle */}
                {!isMatched && !isError && (
                    <motion.div
                        animate={reduced ? undefined : { rotate: 360 }}
                        transition={{ duration: 2.6, repeat: Infinity, ease: 'linear' }}
                        className="arena-radar-sweep absolute inset-[4%] rounded-full"
                        aria-hidden="true"
                    >
                        <span className="absolute top-0 left-1/2 -translate-x-1/2 w-[1.5px] h-1/2 bg-gradient-to-t from-accent/15 via-accent/70 to-accent" />
                    </motion.div>
                )}

                {/* Central frosted telemetry core */}
                <div
                    className={`relative z-10 w-24 h-24 sm:w-28 sm:h-28 rounded-full border-2 backdrop-blur-xl bg-surface-panel/95 shadow-xl flex flex-col items-center justify-center overflow-hidden transition-colors ${
                        isMatched
                            ? 'border-positive/70'
                            : isError
                              ? 'border-negative/70'
                              : 'border-accent/60'
                    }`}
                >
                    {!isMatched && !reduced && (
                        <motion.div
                            initial={{ y: -48 }}
                            animate={{ y: 64 }}
                            transition={{ duration: 2.3, repeat: Infinity, ease: 'linear' }}
                            className="absolute inset-x-0 top-0 h-0.5 bg-accent/65"
                            aria-hidden="true"
                        />
                    )}

                    <span
                        className={`text-2xl font-mono font-extrabold tabular-nums tracking-tight leading-none ${
                            isMatched
                                ? 'text-positive'
                                : isError
                                  ? 'text-negative'
                                  : 'text-accent'
                        }`}
                    >
                        {isLockInActive && lockInSecondsLeft !== null
                            ? `${lockInSecondsLeft}s`
                            : formatClock(searchTime)}
                    </span>

                    <span className="mt-1 text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                        {isMatched
                            ? `${seatedCount}/${totalSeats} SEATED`
                            : `${matchType} · ${gameMode}`}
                    </span>
                </div>

                {/* Compact status pill anchored cleanly below center core */}
                <div className="absolute top-[69%] left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3.5 py-1 rounded-full bg-surface-panel/96 border border-line-strong backdrop-blur-md shadow-lg whitespace-nowrap">
                    {!isMatched && !isError ? (
                        <ThinkingOrb state="searching" size={20} />
                    ) : (
                        <span
                            className={`w-2 h-2 rounded-full ${
                                isMatched ? 'bg-positive desktop-live-dot' : 'bg-negative'
                            }`}
                            aria-hidden="true"
                        />
                    )}
                    <span
                        className={`text-ludo-xs font-mono font-extrabold uppercase tracking-[0.16em] ${
                            isMatched
                                ? 'text-positive'
                                : isError
                                  ? 'text-negative'
                                  : 'text-accent'
                        }`}
                    >
                        {statusLine}
                    </span>
                </div>
            </div>
        </div>
    );
}
