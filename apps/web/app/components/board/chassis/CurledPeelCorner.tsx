'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { getBoardProfile, isHomeGateLocked } from '@3077/engine/core';
import type { BoardVariant, Corner, PlayerColor } from '@3077/engine/types';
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
    const isCtf = (localGameState?.gameMode ?? 'classic') === 'ctf';
    const ctfHasCarrier = isCtf && localGameState?.ctfState?.status === 'carried' && Boolean(localGameState?.ctfState?.carrier);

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
        return { totalKicks, anyUnlocked: isCtf ? ctfHasCarrier : anyUnlocked, anyLocked, profileVariant: profile.variant };
    }, [players, localGameState, profile.variant, isCtf, ctfHasCarrier]);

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

    const unlocked = (isQuicky || isCtf) && gateInfo.anyUnlocked;
    const sealAccent =
        theme === 'daybreak'
            ? (unlocked ? '#15803d' : isCtf ? '#D97706' : '#78350f')
            : theme === 'retro'
              ? (unlocked ? '#34d399' : isCtf ? '#FBBF24' : '#22d3ee')
              : (unlocked ? '#00ff66' : isCtf ? '#F59E0B' : '#00e5ff');

    const palette =
        theme === 'daybreak'
            ? {
                  pocket0: '#e5b343',
                  pocket1: '#d19824',
                  pocketBorder: '#c4b69b',
                  backingBase: '#bfa882',
                  backingRim: 'rgba(116, 86, 46, 0.42)',
                  peelBase: '#d9c8ab',
                  peelHi: 'rgba(255, 252, 244, 0.62)',
                  peelMid: 'rgba(186, 160, 120, 0.06)',
                  peelDark: 'rgba(72, 50, 22, 0.46)',
                  peelRim: 'rgba(255, 250, 240, 0.86)',
                  patternStroke: 'rgba(112, 80, 40, 0.28)',
                  coin0: '#d6ae62',
                  coin1: '#9c7530',
                  coin2: '#593f11',
              }
            : theme === 'retro'
              ? {
                    pocket0: '#212936',
                    pocket1: '#121722',
                    pocketBorder: '#22d3ee',
                    backingBase: '#121822',
                    backingRim: 'rgba(148, 163, 184, 0.22)',
                    peelBase: '#283140',
                    peelHi: 'rgba(226, 232, 240, 0.28)',
                    peelMid: 'rgba(20, 28, 42, 0.08)',
                    peelDark: 'rgba(2, 6, 14, 0.84)',
                    peelRim: 'rgba(148, 163, 184, 0.46)',
                    patternStroke: 'rgba(255, 255, 255, 0.12)',
                    coin0: '',
                    coin1: '',
                    coin2: '',
                }
              : {
                    pocket0: '#242a32',
                    pocket1: '#14181e',
                    pocketBorder: '#00e5ff',
                    backingBase: '#14181f',
                    backingRim: 'rgba(148, 163, 184, 0.22)',
                    peelBase: '#2a3039',
                    peelHi: 'rgba(241, 245, 249, 0.3)',
                    peelMid: 'rgba(24, 29, 36, 0.08)',
                    peelDark: 'rgba(0, 0, 0, 0.88)',
                    peelRim: 'rgba(203, 213, 225, 0.42)',
                    patternStroke: 'rgba(255, 255, 255, 0.13)',
                    coin0: '',
                    coin1: '',
                    coin2: '',
                };

    // Sculpted rounded-90° lifted corner tip at (94,94) with taut arched top/left edges
    // and tight cylindrical S-tucks at both ends of the 45° diagonal roll.
    const peelPath =
        'M 94 114 ' +
        'Q 94 94 114 94 ' +
        'C 188 92 276 96 346 66 ' +
        'C 372 55 388 36 396 14 ' +
        'C 370 116 320 218 260 278 ' +
        'C 200 338 112 374 14 396 ' +
        'C 46 386 74 364 86 328 ' +
        'C 102 280 96 190 94 114 Z';

    // Textured backing corner plate aligned cleanly with the outer chamfer silhouette
    const backingSheetPath =
        'M 366 132 L 366 322 Q 366 366 322 366 L 132 366 Z';

    const ariaLabel = isCtf
        ? (unlocked ? 'Extraction Gate Open — Carrier may enter Home Lane' : 'Flag Gate Locked — Capture the Flag to unlock Extraction Lane')
        : isQuicky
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

                    {/* Cylindrical shading normal to the 45° diagonal roll with crisp white-silver spine */}
                    <linearGradient id={`peel-shade-${uid}`} x1="12%" y1="12%" x2="88%" y2="88%">
                        <stop offset="0%" stopColor={palette.peelHi} stopOpacity="0.48" />
                        <stop offset="28%" stopColor={palette.peelMid} />
                        <stop offset="47%" stopColor={palette.peelHi} stopOpacity="0.92" />
                        <stop offset="56%" stopColor={palette.peelHi} stopOpacity="0.45" />
                        <stop offset="74%" stopColor={palette.peelDark} stopOpacity="0.76" />
                        <stop offset="100%" stopColor={palette.peelDark} stopOpacity="0.98" />
                    </linearGradient>

                    {/* High-craft theme micro-texture patterns */}
                    {theme === 'daybreak' ? (
                        <pattern id={`weave-${uid}`} width="10" height="10" patternUnits="userSpaceOnUse">
                            <path d="M 0 5 L 5 0 L 10 5 M 0 10 L 5 5 L 10 10" fill="none" stroke={palette.patternStroke} strokeWidth="1.5" />
                        </pattern>
                    ) : (
                        /* Carbon-fiber diagonal twill weave for 3077 & Retro */
                        <pattern id={`weave-${uid}`} width="8" height="8" patternUnits="userSpaceOnUse">
                            <rect width="8" height="8" fill={palette.peelBase} />
                            <rect x="0" y="0" width="4" height="4" fill={palette.patternStroke} />
                            <rect x="4" y="4" width="4" height="4" fill={palette.patternStroke} />
                            <line x1="0" y1="8" x2="8" y2="0" stroke="rgba(0,0,0,0.42)" strokeWidth="1.2" />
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
                        <feGaussianBlur stdDeviation="10" />
                    </filter>

                    <filter id={`back-shadow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                        <feDropShadow dx="4" dy="8" stdDeviation="8" floodColor="rgba(0,0,0,0.68)" />
                    </filter>

                    <filter id={`seal-glow-${uid}`} x="-18%" y="-18%" width="136%" height="136%">
                        <feGaussianBlur stdDeviation="1.8" result="b" />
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
                    {/* Layer 1: Dark Textured Backing Corner Sheet peeking behind lower-right curl */}
                    <g filter={`url(#back-shadow-${uid})`}>
                        <path d={backingSheetPath} fill={palette.backingBase} />
                        <path d={backingSheetPath} fill={`url(#weave-${uid})`} opacity="0.52" />
                        <path d={backingSheetPath} fill="none" stroke={palette.backingRim} strokeWidth="1.6" />
                    </g>

                    {/* Layer 2: Recessed Glowing Under-Pocket */}
                    <path
                        d="M 16 32 Q 16 16 32 16 L 364 16 Q 384 16 372 34 L 34 372 Q 16 384 16 364 Z"
                        fill={`url(#upocket-${uid})`}
                        stroke={palette.pocketBorder}
                        strokeWidth={theme === 'daybreak' ? '2.5' : '2.8'}
                        filter={theme === 'daybreak' ? undefined : `url(#seal-glow-${uid})`}
                    />

                    {/* Layer 3: Tight Contact Shadow + Feathered Cast Shadow on Pocket Floor */}
                    <path
                        d={peelPath}
                        transform="translate(-14 -12)"
                        fill="rgba(0, 0, 0, 0.72)"
                        filter={`url(#peel-shadow-${uid})`}
                        opacity={theme === 'daybreak' ? '0.45' : '0.88'}
                    />

                    {/* Layer 4: Tensioned Cubic-Bézier Curled Sheet + Micro-Texture + Cylindrical Shading */}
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

                        {/* Layer 5: Engraved Live Gate Seal — outer <g> owns clipPath, inner <g> owns transform! */}
                        <g clipPath={`url(#peel-clip-${uid})`}>
                            <g transform={`translate(182 182) rotate(${sealRot})`}>
                                {theme === 'daybreak' ? (
                                    <g>
                                        <circle cx="0" cy="0" r="52" fill={`url(#coin-${uid})`} stroke="#5c3b0e" strokeWidth="2.4" />
                                        <circle cx="0" cy="0" r="44" fill="none" stroke="rgba(255,244,214,0.48)" strokeWidth="1.4" strokeDasharray="4 3" />
                                        <g transform="translate(-14 -28) scale(1.15)" stroke={sealAccent} fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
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
                                            y="13"
                                            textAnchor="middle"
                                            fill="#2b1904"
                                            fontSize="11.5"
                                            fontWeight="900"
                                            letterSpacing="1.1"
                                            fontFamily="var(--font-mono, ui-monospace, monospace)"
                                        >
                                            {isCtf ? (unlocked ? 'EXTRACT' : 'FLAG') : isQuicky ? (unlocked ? 'GATE' : '1 KICK') : '1V1'}
                                        </text>
                                        <text
                                            x="0"
                                            y="28"
                                            textAnchor="middle"
                                            fill="#2b1904"
                                            fontSize="10.5"
                                            fontWeight="800"
                                            letterSpacing="1"
                                            fontFamily="var(--font-mono, ui-monospace, monospace)"
                                        >
                                            {isCtf ? (unlocked ? 'OPEN' : 'GATE') : isQuicky ? (unlocked ? 'OPEN' : '→ GATE') : 'DUEL'}
                                        </text>
                                    </g>
                                ) : (
                                    <g filter={`url(#seal-glow-${uid})`}>
                                        <rect
                                            x="-48"
                                            y="-44"
                                            width="96"
                                            height="88"
                                            rx="14"
                                            fill="rgba(6, 12, 20, 0.58)"
                                            stroke={sealAccent}
                                            strokeWidth="2.4"
                                            strokeDasharray={unlocked ? undefined : '18 6'}
                                        />
                                        <g transform="translate(-16 -34) scale(1.34)" stroke={sealAccent} fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            {isQuicky ? (
                                                unlocked ? (
                                                    <>
                                                        <rect x="4" y="11" width="16" height="10" rx="2.5" fill={sealAccent} fillOpacity="0.22" />
                                                        <path d="M8 11V7a4.5 4.5 0 0 1 8.4-2" />
                                                    </>
                                                ) : (
                                                    <>
                                                        <rect x="4" y="11" width="16" height="10" rx="2.5" fill={sealAccent} fillOpacity="0.22" />
                                                        <path d="M8 11V7a4.5 4.5 0 0 1 9 0v4" />
                                                    </>
                                                )
                                            ) : (
                                                <>
                                                    <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" fill={sealAccent} fillOpacity="0.22" />
                                                    <path d="M9 12l2 2 4-4" />
                                                </>
                                            )}
                                        </g>
                                        <text
                                            x="0"
                                            y="15"
                                            textAnchor="middle"
                                            fill={sealAccent}
                                            fontSize="12.5"
                                            fontWeight="900"
                                            letterSpacing="1.3"
                                            fontFamily="var(--font-mono, ui-monospace, monospace)"
                                        >
                                            {isCtf ? (unlocked ? 'EXTRACT' : 'FLAG') : isQuicky ? (unlocked ? 'GATE' : '1 KICK') : 'DUEL'}
                                        </text>
                                        <text
                                            x="0"
                                            y="31"
                                            textAnchor="middle"
                                            fill={sealAccent}
                                            fontSize="11.5"
                                            fontWeight="800"
                                            letterSpacing="1.1"
                                            fontFamily="var(--font-mono, ui-monospace, monospace)"
                                            opacity="0.92"
                                        >
                                            {isCtf ? (unlocked ? 'OPEN' : 'GATE') : isQuicky ? (unlocked ? 'OPEN' : '→ GATE') : `${gateInfo.totalKicks} KICKS`}
                                        </text>
                                    </g>
                                )}
                            </g>
                        </g>
                    </g>
                </g>
            </svg>
        </div>
    );
}
