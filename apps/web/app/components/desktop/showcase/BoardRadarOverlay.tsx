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

    return (
        <div
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
            role="status"
            aria-live="polite"
        >
            <div className="relative w-[68%] h-[68%] flex items-center justify-center">
                {/* Ambient radar halo */}
                <div className="arena-radar-halo absolute inset-[-8%] rounded-full" aria-hidden="true" />

                {/* 3 Counter-rotating concentric tactical rings */}
                {[1, 2, 3].map((ring) => (
                    <motion.div
                        key={ring}
                        animate={
                            reduced
                                ? undefined
                                : {
                                      rotate: ring % 2 === 0 ? 360 : -360,
                                      scale: isMatched ? 0.92 : 1,
                                  }
                        }
                        transition={{
                            rotate: {
                                duration: isMatched ? 28 + ring * 6 : 14 + ring * 5,
                                repeat: Infinity,
                                ease: 'linear',
                            },
                            scale: { duration: 0.35, ease: [0.22, 1, 0.36, 1] },
                        }}
                        className={`absolute rounded-full border ${
                            ring % 2 === 0 ? 'border-dashed' : 'border-dotted'
                        } ${isMatched ? 'border-positive/45' : isError ? 'border-negative/45' : 'border-accent/35'}`}
                        style={{
                            inset: `${ring * 12}%`,
                        }}
                    />
                ))}

                {/* Orbiting signal nodes during active scan */}
                {!isMatched &&
                    !reduced &&
                    [0, 120, 240].map((angle, idx) => (
                        <motion.div
                            key={angle}
                            animate={{ rotate: 360 }}
                            transition={{
                                duration: 9 + idx * 2.5,
                                repeat: Infinity,
                                ease: 'linear',
                            }}
                            className="absolute inset-[12%] flex items-start justify-center"
                            style={{ transform: `rotate(${angle}deg)` }}
                        >
                            <span className="w-2 h-2 -mt-1 rounded-full bg-accent shadow-md" />
                        </motion.div>
                    ))}

                {/* Conic rotating scanner sweep */}
                {!isMatched && !isError && (
                    <motion.div
                        animate={reduced ? undefined : { rotate: 360 }}
                        transition={{ duration: 2.8, repeat: Infinity, ease: 'linear' }}
                        className="arena-radar-sweep absolute inset-[12%] rounded-full"
                        aria-hidden="true"
                    />
                )}

                {/* Central frosted telemetry core */}
                <div
                    className={`relative z-10 w-24 h-24 sm:w-28 sm:h-28 rounded-full border backdrop-blur-xl bg-surface-panel/92 shadow-xl flex flex-col items-center justify-center overflow-hidden transition-colors ${
                        isMatched
                            ? 'border-positive/60'
                            : isError
                              ? 'border-negative/60'
                              : 'border-accent/45'
                    }`}
                >
                    {!isMatched && !reduced && (
                        <motion.div
                            initial={{ y: -48 }}
                            animate={{ y: 64 }}
                            transition={{ duration: 2.4, repeat: Infinity, ease: 'linear' }}
                            className="absolute inset-x-0 top-0 h-0.5 bg-accent/55"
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

                {/* Compact status pill below center core */}
                <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3.5 py-1 rounded-full bg-surface-panel/95 border border-line-strong backdrop-blur-md shadow-lg whitespace-nowrap">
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
