'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { computeQuickyScore, getBoardProfile, QUICKY_WIN_TARGET } from '@/lib/engine/core';
import type { BoardVariant, Corner, PlayerColor } from '@/lib/types';
import type { Player } from '@/hooks/useGameEngine';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import type { ChassisTheme } from './OctagonalChassisSvg';

interface ChamferedLedgerCornerProps {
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
    TL: 0,
    TR: 90,
    BR: 180,
    BL: 270,
};

const FACTION_DOT: Record<ChassisTheme, Record<PlayerColor, string>> = {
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
        green: '#16A34A',
        red: '#DC2626',
        yellow: '#CA8A04',
        blue: '#2563EB',
    },
};

export function ChamferedLedgerCorner({
    corner,
    gridRow,
    gridCol,
    counterRotationDeg = 0,
    players = [],
    localGameState,
    boardVariant = 'standard',
    theme,
}: ChamferedLedgerCornerProps) {
    const uid = useId().replace(/:/g, '');
    const reduced = useReducedMotion();
    const [tabNudged, setTabNudged] = useState(false);

    const profile = getBoardProfile(boardVariant);
    const isQuicky = (localGameState?.gameMode ?? 'classic') === 'quicky';
    const currentPlayer: PlayerColor | undefined = localGameState?.currentPlayer;

    const duelRows = useMemo(() => {
        const seated: PlayerColor[] =
            players.length > 0
                ? players.map((p) => p.color).slice(0, 2)
                : (['green', 'yellow'] as PlayerColor[]);
        const positions = localGameState?.positions || {};
        const matchStats = localGameState?.matchStats;

        return seated.map((color) => {
            const p = players.find((pl) => pl.color === color);
            const arr: number[] = positions[color] || [];
            const home = arr.filter((pos) => Number(pos) === profile.finishIndex).length;
            const kicks = matchStats?.[color]?.kicks ?? 0;
            const q = computeQuickyScore(positions, matchStats, color, profile.variant);
            return {
                color,
                name: p?.name || color.toUpperCase(),
                initial: color[0].toUpperCase(),
                home,
                kicks,
                score: isQuicky ? Math.min(QUICKY_WIN_TARGET, q.total) : home,
                isTurn: currentPlayer === color,
            };
        });
    }, [players, localGameState, profile.finishIndex, profile.variant, isQuicky, currentPlayer]);

    const totalPulse = duelRows.reduce((s, r) => s + r.home + r.kicks, 0);
    const prevPulseRef = useRef(totalPulse);

    useEffect(() => {
        if (totalPulse > prevPulseRef.current && !reduced) {
            setTabNudged(true);
            const t = window.setTimeout(() => setTabNudged(false), 620);
            prevPulseRef.current = totalPulse;
            return () => window.clearTimeout(t);
        }
        prevPulseRef.current = totalPulse;
    }, [totalPulse, reduced]);

    const cornerRot = CORNER_ROT_DEG[corner];
    // Keep the -45° plaque upright on screen regardless of board rotation (0/90/180/270)
    const netRot = (((cornerRot - counterRotationDeg) % 360) + 360) % 360;
    const flipText = netRot >= 135 && netRot < 315;
    const plaqueRot = flipText ? 135 : -45;

    const palette =
        theme === 'daybreak'
            ? {
                  pocket0: '#f3ede0',
                  pocket1: '#e6decb',
                  pocketBorder: 'rgba(180, 83, 9, 0.52)',
                  plaque0: '#ffffff',
                  plaque1: '#f3ede1',
                  plaqueBorder: 'rgba(120, 82, 38, 0.34)',
                  labelInk: '#57534e',
                  scoreInk: '#1c1917',
                  tab0: '#d6303c',
                  tab1: '#b91c1c',
                  tab2: '#7f1d1d',
                  tabStripe: 'rgba(255, 255, 255, 0.16)',
                  pin: '#b45309',
                  glowColor: 'none',
              }
            : theme === 'retro'
              ? {
                    pocket0: '#101a2e',
                    pocket1: '#09101f',
                    pocketBorder: '#22d3ee',
                    plaque0: '#142038',
                    plaque1: '#0a1120',
                    plaqueBorder: 'rgba(34, 211, 238, 0.45)',
                    labelInk: '#94a3b8',
                    scoreInk: '#f8fafc',
                    tab0: '#fbbf24',
                    tab1: '#d97706',
                    tab2: '#78350f',
                    tabStripe: 'rgba(255, 255, 255, 0.14)',
                    pin: '#f59e0b',
                    glowColor: '#22d3ee',
                }
              : {
                    pocket0: '#272d35',
                    pocket1: '#181c22',
                    pocketBorder: '#00e5ff',
                    plaque0: '#2a313b',
                    plaque1: '#161b22',
                    plaqueBorder: 'rgba(148, 163, 184, 0.36)',
                    labelInk: '#94a3b8',
                    scoreInk: '#f8fafc',
                    tab0: '#38f2ff',
                    tab1: '#06b6d4',
                    tab2: '#0e4f63',
                    tabStripe: 'rgba(255, 255, 255, 0.18)',
                    pin: '#64748b',
                    glowColor: '#00e5ff',
                };

    const summaryText = duelRows
        .map((r) => `${r.name}: ${r.score} (${r.home} home, ${r.kicks} kicks)`)
        .join(' vs ');

    const dotMap = FACTION_DOT[theme];
    const p0 = duelRows[0];
    const p1 = duelRows[1];

    return (
        <div
            className="chassis-corner-mount"
            data-corner={corner}
            data-corner-role="ledger"
            style={{ gridRow, gridColumn: gridCol }}
        >
            <svg
                className="chassis-corner-svg"
                viewBox="0 0 400 400"
                role="img"
                aria-label={`Match Ledger — ${summaryText}`}
            >
                <title>{`Match Ledger — ${summaryText}`}</title>
                <defs>
                    <linearGradient id={`pocket-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor={palette.pocket0} />
                        <stop offset="100%" stopColor={palette.pocket1} />
                    </linearGradient>

                    <linearGradient id={`plaque-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor={palette.plaque0} />
                        <stop offset="100%" stopColor={palette.plaque1} />
                    </linearGradient>

                    <linearGradient id={`tab-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor={palette.tab2} />
                        <stop offset="32%" stopColor={palette.tab0} />
                        <stop offset="70%" stopColor={palette.tab1} />
                        <stop offset="100%" stopColor={palette.tab2} />
                    </linearGradient>

                    <pattern id={`twill-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <line x1="0" y1="0" x2="0" y2="6" stroke={palette.tabStripe} strokeWidth="2.2" />
                    </pattern>

                    <filter id={`plaque-sh-${uid}`} x="-20%" y="-20%" width="140%" height="150%">
                        <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="rgba(0,0,0,0.45)" />
                    </filter>

                    {palette.glowColor !== 'none' && (
                        <filter id={`rim-glow-${uid}`} x="-12%" y="-12%" width="124%" height="124%">
                            <feGaussianBlur stdDeviation="3" result="blur" />
                            <feMerge>
                                <feMergeNode in="blur" />
                                <feMergeNode in="SourceGraphic" />
                            </feMerge>
                        </filter>
                    )}
                </defs>

                <g transform={cornerRot !== 0 ? `rotate(${cornerRot} 200 200)` : undefined}>
                    {/* 1. Protruding 3D Textured Ribbon Pull-Tab along -45° Chamfer Normal */}
                    <g
                        className={`chassis-pull-tab${tabNudged ? ' is-nudged' : ''}`}
                        transform="translate(152 152) rotate(-45)"
                    >
                        <rect
                            x="-22"
                            y="-54"
                            width="44"
                            height="60"
                            rx="7"
                            fill={`url(#tab-${uid})`}
                        />
                        <rect
                            x="-22"
                            y="-54"
                            width="44"
                            height="60"
                            rx="7"
                            fill={`url(#twill-${uid})`}
                        />
                        {/* Slot shadow where ribbon tucks under diagonal bevel */}
                        <rect
                            x="-24"
                            y="-4"
                            width="48"
                            height="9"
                            fill="rgba(0,0,0,0.48)"
                        />
                    </g>

                    {/* 2. Recessed Rounded-Knee Triangular Pocket */}
                    <path
                        d="M 384 36 Q 384 14 364 26 L 26 364 Q 14 384 36 384 L 368 384 Q 384 384 384 368 Z"
                        fill={`url(#pocket-${uid})`}
                        stroke={palette.pocketBorder}
                        strokeWidth={theme === 'daybreak' ? '2.5' : '3.2'}
                        filter={palette.glowColor !== 'none' ? `url(#rim-glow-${uid})` : undefined}
                    />
                    {/* Subtle inner bevel highlight along diagonal lip */}
                    <line
                        x1="40"
                        y1="364"
                        x2="364"
                        y2="40"
                        stroke="rgba(255,255,255,0.16)"
                        strokeWidth="1.5"
                    />

                    {/* 3. 45°-Angled Machined MATCH LEDGER Plaque (Live Score) */}
                    <g
                        transform={`translate(236 236) rotate(${plaqueRot})`}
                        filter={`url(#plaque-sh-${uid})`}
                    >
                        <rect
                            x="-98"
                            y="-35"
                            width="196"
                            height="70"
                            rx="10"
                            fill={`url(#plaque-${uid})`}
                            stroke={palette.plaqueBorder}
                            strokeWidth="2"
                        />
                        {/* Top specular bevel line */}
                        <line
                            x1="-86"
                            y1="-33"
                            x2="86"
                            y2="-33"
                            stroke="rgba(255,255,255,0.22)"
                            strokeWidth="1.2"
                        />
                        {/* Corner micro-pins */}
                        <circle cx="-86" cy="-23" r="2.2" fill={palette.pin} opacity="0.7" />
                        <circle cx="86" cy="-23" r="2.2" fill={palette.pin} opacity="0.7" />
                        <circle cx="-86" cy="23" r="2.2" fill={palette.pin} opacity="0.7" />
                        <circle cx="86" cy="23" r="2.2" fill={palette.pin} opacity="0.7" />

                        <text
                            x="0"
                            y="-9"
                            textAnchor="middle"
                            fill={palette.labelInk}
                            fontSize="14"
                            fontWeight="800"
                            letterSpacing="2.4"
                            fontFamily="var(--font-mono, ui-monospace, monospace)"
                        >
                            MATCH LEDGER
                        </text>

                        {p0 && p1 && (
                            <g transform="translate(0 18)">
                                <circle
                                    cx="-56"
                                    cy="-6"
                                    r={p0.isTurn ? '5.5' : '4.2'}
                                    fill={dotMap[p0.color]}
                                />
                                <text
                                    x="-32"
                                    y="0"
                                    textAnchor="middle"
                                    fill={palette.scoreInk}
                                    fontSize="21"
                                    fontWeight="900"
                                    letterSpacing="1"
                                    fontFamily="var(--font-mono, ui-monospace, monospace)"
                                >
                                    {`${p0.initial}${p0.score}`}
                                </text>
                                <circle cx="0" cy="-6" r="2.5" fill={palette.labelInk} opacity="0.7" />
                                <circle
                                    cx="22"
                                    cy="-6"
                                    r={p1.isTurn ? '5.5' : '4.2'}
                                    fill={dotMap[p1.color]}
                                />
                                <text
                                    x="46"
                                    y="0"
                                    textAnchor="middle"
                                    fill={palette.scoreInk}
                                    fontSize="21"
                                    fontWeight="900"
                                    letterSpacing="1"
                                    fontFamily="var(--font-mono, ui-monospace, monospace)"
                                >
                                    {`${p1.initial}${p1.score}`}
                                </text>
                            </g>
                        )}
                    </g>
                </g>
            </svg>
        </div>
    );
}
