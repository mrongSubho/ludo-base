'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { getBoardProfile, isHomeGateLocked } from '@/lib/engine/core';
import type { BoardVariant, Corner, PlayerColor } from '@/lib/types';
import type { Player } from '@/hooks/useGameEngine';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import type { ChassisTheme } from './OctagonalChassisSvg';

interface CurledPeelCornerProps {
    corner: Corner;
    gridRow: string;
    gridCol: string;
    counterRotationDeg?: number;
    players?: Player[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches BoardGrid localGameState shape
    localGameState: any;
    boardVariant?: BoardVariant;
    theme: ChassisTheme;
}

// Canonical geometry is authored for BR (0deg); rotate for other physical corners
const CORNER_ROT_DEG: Record<Corner, number> = {
    BR: 0,
    BL: 90,
    TL: 180,
    TR: 270,
};

export function CurledPeelCorner({
    corner,
    gridRow,
    gridCol,
    counterRotationDeg = 0,
    players = [],
    localGameState,
    boardVariant = 'standard',
    theme,
}: CurledPeelCornerProps) {
    const uid = useId().replace(/:/g, '');
    const reduced = useReducedMotion();
    const [unlockPulse, setUnlockPulse] = useState(false);

    const profile = getBoardProfile(boardVariant);
    const isQuicky = (localGameState?.gameMode ?? 'classic') === 'quicky';

    const gateInfo = useMemo(() => {
        const seated: PlayerColor[] =
            players.length > 0
                ? players.map((p) => p.color).slice(0, 2)
                : (['green', 'yellow'] as PlayerColor[]);
        const matchStats = localGameState?.matchStats;
        let totalKicks = 0;
        let anyUnlocked = false;
        let anyLocked = false;
        for (const color of seated) {
            const kicks = matchStats?.[color]?.kicks ?? 0;
            totalKicks += kicks;
            if (kicks >= 1) anyUnlocked = true;
            if (localGameState && isHomeGateLocked(localGameState, color)) anyLocked = true;
        }
        return { totalKicks, anyUnlocked, anyLocked, profileVariant: profile.variant };
    }, [players, localGameState, profile.variant]);

    const prevUnlockedRef = useRef(gateInfo.anyUnlocked);
    useEffect(() => {
        if (gateInfo.anyUnlocked && !prevUnlockedRef.current && !reduced) {
            setUnlockPulse(true);
            const t = window.setTimeout(() => setUnlockPulse(false), 700);
            prevUnlockedRef.current = true;
            return () => window.clearTimeout(t);
        }
        prevUnlockedRef.current = gateInfo.anyUnlocked;
    }, [gateInfo.anyUnlocked, reduced]);

    const cornerRot = CORNER_ROT_DEG[corner];
    const netRot = (((cornerRot - counterRotationDeg) % 360) + 360) % 360;
    const flipSeal = netRot >= 135 && netRot < 315;
    const sealRot = flipSeal ? 135 : -45;

    const unlocked = isQuicky && gateInfo.anyUnlocked;
    const sealAccent =
        theme === 'daybreak'
            ? (unlocked ? '#15803d' : '#78350f')
            : theme === 'retro'
              ? (unlocked ? '#34d399' : '#22d3ee')
              : (unlocked ? '#00ff66' : '#00e5ff');

    const palette =
        theme === 'daybreak'
            ? {
                  pocket0: '#e7dfd0',
                  pocket1: '#d8ceba',
                  pocketBorder: 'rgba(180, 83, 9, 0.55)',
                  underLip: '#9e8d71',
                  peelBase: '#ccbda2',
                  peelHi: 'rgba(255, 250, 240, 0.52)',
                  peelMid: 'rgba(180, 155, 118, 0.08)',
                  peelDark: 'rgba(68, 48, 22, 0.44)',
                  peelRim: 'rgba(255, 250, 240, 0.72)',
                  patternStroke: 'rgba(104, 72, 34, 0.22)',
                  coin0: '#d4a353',
                  coin1: '#a87528',
                  coin2: '#6b4714',
              }
            : theme === 'retro'
              ? {
                    pocket0: '#101a2e',
                    pocket1: '#080e1c',
                    pocketBorder: '#22d3ee',
                    underLip: '#050912',
                    peelBase: '#182236',
                    peelHi: 'rgba(148, 163, 184, 0.24)',
                    peelMid: 'rgba(15, 23, 42, 0.1)',
                    peelDark: 'rgba(2, 6, 16, 0.78)',
                    peelRim: 'rgba(34, 211, 238, 0.48)',
                    patternStroke: 'rgba(148, 163, 184, 0.14)',
                    coin0: '',
                    coin1: '',
                    coin2: '',
                }
              : {
                    pocket0: '#1c222a',
                    pocket1: '#101419',
                    pocketBorder: '#00e5ff',
                    underLip: '#090c10',
                    peelBase: '#1c2128',
                    peelHi: 'rgba(226, 232, 240, 0.26)',
                    peelMid: 'rgba(20, 24, 30, 0.08)',
                    peelDark: 'rgba(0, 0, 0, 0.82)',
                    peelRim: 'rgba(148, 163, 184, 0.38)',
                    patternStroke: 'rgba(255, 255, 255, 0.11)',
                    coin0: '',
                    coin1: '',
                    coin2: '',
                };

    // Hand-tuned cubic Bézier curled sheet replicating the exact S-curve lift & 45° diagonal roll
    const peelPath =
        'M 108 118 ' +
        'C 104 106 112 98 124 100 ' +
        'C 198 106 276 110 342 82 ' +
        'C 368 71 384 48 388 20 ' +
        'C 374 114 330 226 266 290 ' +
        'C 202 354 112 384 20 388 ' +
        'C 52 382 78 364 90 334 ' +
        'C 114 274 112 194 108 118 Z';

    const ariaLabel = isQuicky
        ? (unlocked ? 'Quicky Home Gate Open' : 'Quicky Home Gate Locked — Score 1 kick to unlock 2nd token home gate')
        : `1v1 Duel Codex — ${gateInfo.totalKicks} kicks`;

    return (
        <div
            className="chassis-corner-mount"
            data-corner={corner}
            data-corner-role="peel"
            style={{ gridRow, gridColumn: gridCol }}
        >
            <svg
                className={`chassis-corner-svg chassis-peel-svg${unlockPulse ? ' is-unlocked-pulse' : ''}`}
                viewBox="0 0 400 400"
                role="img"
                aria-label={ariaLabel}
            >
                <title>{ariaLabel}</title>
                <defs>
                    <linearGradient id={`upocket-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor={palette.pocket0} />
                        <stop offset="100%" stopColor={palette.pocket1} />
                    </linearGradient>

                    {/* Specular curved shading normal to the 45° diagonal roll */}
                    <linearGradient id={`peel-shade-${uid}`} x1="16%" y1="16%" x2="88%" y2="88%">
                        <stop offset="0%" stopColor={palette.peelDark} stopOpacity="0.28" />
                        <stop offset="32%" stopColor={palette.peelMid} />
                        <stop offset="56%" stopColor={palette.peelHi} />
                        <stop offset="76%" stopColor={palette.peelDark} stopOpacity="0.65" />
                        <stop offset="100%" stopColor={palette.peelDark} stopOpacity="0.95" />
                    </linearGradient>

                    {/* Theme-native micro-texture weave */}
                    {theme === 'daybreak' ? (
                        <pattern id={`weave-${uid}`} width="10" height="10" patternUnits="userSpaceOnUse">
                            <path d="M 0 5 L 5 0 L 10 5 M 0 10 L 5 5 L 10 10" fill="none" stroke={palette.patternStroke} strokeWidth="1.4" />
                        </pattern>
                    ) : theme === 'retro' ? (
                        <pattern id={`weave-${uid}`} width="12" height="10.4" patternUnits="userSpaceOnUse">
                            <path d="M 3 0 L 9 0 L 12 5.2 L 9 10.4 L 3 10.4 L 0 5.2 Z" fill="none" stroke={palette.patternStroke} strokeWidth="1" />
                        </pattern>
                    ) : (
                        <pattern id={`weave-${uid}`} width="8" height="8" patternUnits="userSpaceOnUse">
                            <rect width="8" height="8" fill={palette.peelBase} />
                            <rect x="0" y="0" width="4" height="4" fill={palette.patternStroke} />
                            <rect x="4" y="4" width="4" height="4" fill={palette.patternStroke} />
                            <line x1="0" y1="8" x2="8" y2="0" stroke="rgba(0,0,0,0.34)" strokeWidth="1.1" />
                        </pattern>
                    )}

                    {theme === 'daybreak' && (
                        <radialGradient id={`coin-${uid}`} cx="35%" cy="32%" r="68%">
                            <stop offset="0%" stopColor={palette.coin0} />
                            <stop offset="58%" stopColor={palette.coin1} />
                            <stop offset="100%" stopColor={palette.coin2} />
                        </radialGradient>
                    )}

                    <filter id={`peel-shadow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
                        <feGaussianBlur stdDeviation="11" />
                    </filter>

                    <filter id={`seal-glow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
                        <feGaussianBlur stdDeviation="3" result="b" />
                        <feMerge>
                            <feMergeNode in="b" />
                            <feMergeNode in="SourceGraphic" />
                        </feMerge>
                    </filter>

                    <clipPath id={`peel-clip-${uid}`}>
                        <path d={peelPath} />
                    </clipPath>
                </defs>

                <g transform={cornerRot !== 0 ? `rotate(${cornerRot} 200 200)` : undefined}>
                    {/* Layer 1: Recessed Glowing Under-Pocket */}
                    <path
                        d="M 16 32 Q 16 16 32 16 L 364 16 Q 384 16 372 34 L 34 372 Q 16 384 16 364 Z"
                        fill={`url(#upocket-${uid})`}
                        stroke={palette.pocketBorder}
                        strokeWidth={theme === 'daybreak' ? '2.5' : '3.2'}
                        filter={theme === 'daybreak' ? undefined : `url(#seal-glow-${uid})`}
                    />

                    {/* Layer 2: Tucked Dark Under-Curl Lip for Authentic Sheet Thickness */}
                    <path
                        d="M 386 24 C 392 84 362 186 296 258 C 228 332 118 378 24 386 L 106 312 L 312 106 Z"
                        fill={palette.underLip}
                        opacity="0.82"
                    />

                    {/* Layer 3: Feathered Multi-Stage Bézier Cast Shadow on Pocket Floor */}
                    <path
                        d={peelPath}
                        transform="translate(-14 -12)"
                        fill="rgba(0, 0, 0, 0.56)"
                        filter={`url(#peel-shadow-${uid})`}
                        opacity={theme === 'daybreak' ? '0.42' : '0.78'}
                    />

                    {/* Layer 4: Tensioned Cubic-Bézier Curled Sheet + Theme Micro-Texture + Specular Ridge */}
                    <g className="chassis-peel-leaf">
                        <path d={peelPath} fill={palette.peelBase} />
                        <path d={peelPath} fill={`url(#weave-${uid})`} />
                        <path d={peelPath} fill={`url(#peel-shade-${uid})`} />
                        <path
                            d={peelPath}
                            fill="none"
                            stroke={palette.peelRim}
                            strokeWidth="2"
                        />

                        {/* Layer 5: Engraved Live Gate Seal Tilted -45° */}
                        <g
                            clipPath={`url(#peel-clip-${uid})`}
                            transform={`translate(204 204) rotate(${sealRot})`}
                        >
                            {theme === 'daybreak' ? (
                                /* Daybreak: Engraved Antique Brass Coin Medallion */
                                <g>
                                    <circle cx="0" cy="0" r="54" fill={`url(#coin-${uid})`} stroke="#5c3b0e" strokeWidth="2.4" />
                                    <circle cx="0" cy="0" r="46" fill="none" stroke="rgba(255,244,214,0.45)" strokeWidth="1.4" strokeDasharray="4 3" />
                                    <g transform="translate(-14 -28) scale(1.18)" stroke={sealAccent} fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                        {isQuicky ? (
                                            unlocked ? (
                                                <>
                                                    <rect x="4" y="11" width="16" height="10" rx="2.5" />
                                                    <path d="M8 11V7a4.5 4.5 0 0 1 8.4-2" />
                                                </>
                                            ) : (
                                                <>
                                                    <rect x="4" y="11" width="16" height="10" rx="2.5" />
                                                    <path d="M8 11V7a4.5 4.5 0 0 1 9 0v4" />
                                                </>
                                            )
                                        ) : (
                                            <>
                                                <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
                                                <path d="M9 12l2 2 4-4" />
                                            </>
                                        )}
                                    </g>
                                    <text
                                        x="0"
                                        y="14"
                                        textAnchor="middle"
                                        fill="#2b1904"
                                        fontSize="11.5"
                                        fontWeight="900"
                                        letterSpacing="1.2"
                                        fontFamily="var(--font-mono, ui-monospace, monospace)"
                                    >
                                        {isQuicky ? (unlocked ? 'GATE' : '1 KICK') : '1V1'}
                                    </text>
                                    <text
                                        x="0"
                                        y="29"
                                        textAnchor="middle"
                                        fill="#2b1904"
                                        fontSize="10.5"
                                        fontWeight="800"
                                        letterSpacing="1"
                                        fontFamily="var(--font-mono, ui-monospace, monospace)"
                                    >
                                        {isQuicky ? (unlocked ? 'OPEN' : '→ GATE') : 'DUEL'}
                                    </text>
                                </g>
                            ) : (
                                /* 3077 & Retro: Engraved Glowing Cyan / Emerald Chamfered Seal */
                                <g filter={`url(#seal-glow-${uid})`}>
                                    <rect
                                        x="-54"
                                        y="-48"
                                        width="108"
                                        height="96"
                                        rx="14"
                                        fill="rgba(5, 10, 16, 0.56)"
                                        stroke={sealAccent}
                                        strokeWidth="2.4"
                                        strokeDasharray={unlocked ? undefined : '16 6'}
                                    />
                                    <g transform="translate(-17 -36) scale(1.42)" stroke={sealAccent} fill="none" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                        {isQuicky ? (
                                            unlocked ? (
                                                <>
                                                    <rect x="4" y="11" width="16" height="10" rx="2.5" fill={sealAccent} fillOpacity="0.18" />
                                                    <path d="M8 11V7a4.5 4.5 0 0 1 8.4-2" />
                                                </>
                                            ) : (
                                                <>
                                                    <rect x="4" y="11" width="16" height="10" rx="2.5" fill={sealAccent} fillOpacity="0.18" />
                                                    <path d="M8 11V7a4.5 4.5 0 0 1 9 0v4" />
                                                </>
                                            )
                                        ) : (
                                            <>
                                                <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" fill={sealAccent} fillOpacity="0.18" />
                                                <path d="M9 12l2 2 4-4" />
                                            </>
                                        )}
                                    </g>
                                    <text
                                        x="0"
                                        y="17"
                                        textAnchor="middle"
                                        fill={sealAccent}
                                        fontSize="13"
                                        fontWeight="900"
                                        letterSpacing="1.4"
                                        fontFamily="var(--font-mono, ui-monospace, monospace)"
                                    >
                                        {isQuicky ? (unlocked ? 'GATE' : '1 KICK') : 'DUEL'}
                                    </text>
                                    <text
                                        x="0"
                                        y="34"
                                        textAnchor="middle"
                                        fill={sealAccent}
                                        fontSize="12"
                                        fontWeight="800"
                                        letterSpacing="1.2"
                                        fontFamily="var(--font-mono, ui-monospace, monospace)"
                                        opacity="0.92"
                                    >
                                        {isQuicky ? (unlocked ? 'OPEN' : '→ GATE') : `${gateInfo.totalKicks} KICKS`}
                                    </text>
                                </g>
                            )}
                        </g>
                    </g>
                </g>
            </svg>
        </div>
    );
}
