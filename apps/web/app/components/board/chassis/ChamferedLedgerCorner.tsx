'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { computeQuickyScore, getBoardProfile, QUICKY_WIN_TARGET } from '@3077/engine/core';
import type { BoardVariant, Corner, PlayerColor } from '@3077/engine/types';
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
    const isCtf = (localGameState?.gameMode ?? 'classic') === 'ctf';
    const ctfCarrier: PlayerColor | null = isCtf ? (localGameState?.ctfState?.carrier ?? null) : null;
    const currentPlayer: PlayerColor | undefined = localGameState?.currentPlayer;

    const duelRows = useMemo(() => {
        const seated: PlayerColor[] =
            players.length > 0
                ? players.map((p) => p.color).slice(0, 2)
                : (['green', 'yellow'] as PlayerColor[]);
        const positions = localGameState?.positions || {};
        const matchStats = localGameState?.matchStats;
        const stealsByColor = localGameState?.ctfState?.stealsByColor;

        return seated.map((color) => {
            const p = players.find((pl) => pl.color === color);
            const arr: number[] = positions[color] || [];
            const home = arr.filter((pos) => Number(pos) === profile.finishIndex).length;
            const kicks = matchStats?.[color]?.kicks ?? 0;
            const steals = stealsByColor?.[color] ?? 0;
            const q = computeQuickyScore(positions, matchStats, color, profile.variant);
            return {
                color,
                name: p?.name || color.toUpperCase(),
                initial: color[0].toUpperCase(),
                home,
                kicks,
                steals,
                score: isCtf ? steals : isQuicky ? Math.min(QUICKY_WIN_TARGET, q.total) : home,
                isTurn: currentPlayer === color,
                isCarrier: ctfCarrier === color,
            };
        });
    }, [players, localGameState, profile.finishIndex, profile.variant, isQuicky, isCtf, ctfCarrier, currentPlayer]);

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
    const netRot = (((cornerRot - counterRotationDeg) % 360) + 360) % 360;
    const flipText = netRot >= 135 && netRot < 315;
    const plaqueRot = flipText ? 135 : -45;

    const palette =
        theme === 'daybreak'
            ? {
                  pocket0: '#f2ead9',
                  pocket1: '#e6dcc8',
                  pocketBorder: 'rgba(166, 146, 114, 0.55)',
                  plaque0: '#fbf8f2',
                  plaque1: '#f1eadc',
                  plaqueBorder: 'rgba(166, 146, 114, 0.45)',
                  labelInk: '#44403c',
                  scoreInk: '#1c1917',
                  tab0: '#d6303e',
                  tab1: '#b51c2c',
                  tab2: '#7a111e',
                  tabCrest: 'rgba(255, 255, 255, 0.34)',
                  pin: '#a89270',
                  glowColor: 'none',
              }
            : theme === 'retro'
              ? {
                    pocket0: '#262d38',
                    pocket1: '#181d26',
                    pocketBorder: '#22d3ee',
                    plaque0: '#2d3542',
                    plaque1: '#191f28',
                    plaqueBorder: 'rgba(148, 163, 184, 0.38)',
                    labelInk: '#cbd5e1',
                    scoreInk: '#f8fafc',
                    tab0: '#67e8f9',
                    tab1: '#0891b2',
                    tab2: '#0e3f52',
                    tabCrest: 'rgba(255, 255, 255, 0.34)',
                    pin: '#64748b',
                    glowColor: '#22d3ee',
                }
              : {
                    pocket0: '#2a3038',
                    pocket1: '#1a1f26',
                    pocketBorder: '#00e5ff',
                    plaque0: '#323944',
                    plaque1: '#1b2028',
                    plaqueBorder: 'rgba(148, 163, 184, 0.4)',
                    labelInk: '#cbd5e1',
                    scoreInk: '#f8fafc',
                    tab0: '#5cf4ff',
                    tab1: '#06b6d4',
                    tab2: '#0b4457',
                    tabCrest: 'rgba(255, 255, 255, 0.38)',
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
                        <stop offset="28%" stopColor={palette.tab0} />
                        <stop offset="68%" stopColor={palette.tab1} />
                        <stop offset="100%" stopColor={palette.tab2} />
                    </linearGradient>

                    <pattern id={`twill-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,0.16)" strokeWidth="2" />
                    </pattern>

                    <filter id={`plaque-sh-${uid}`} x="-20%" y="-20%" width="140%" height="155%">
                        <feDropShadow dx="0" dy="7" stdDeviation="6" floodColor="rgba(0,0,0,0.52)" />
                    </filter>

                    {palette.glowColor !== 'none' && (
                        <filter id={`rim-glow-${uid}`} x="-10%" y="-10%" width="120%" height="120%">
                            <feGaussianBlur stdDeviation="1.8" result="blur" />
                            <feMerge>
                                <feMergeNode in="blur" />
                                <feMergeNode in="SourceGraphic" />
                            </feMerge>
                        </filter>
                    )}
                </defs>

                <g transform={cornerRot !== 0 ? `rotate(${cornerRot} 200 200)` : undefined}>
                    {/* 0. Recessed Warm Parchment Tray peeking behind diagonal chamfer (Daybreak heirloom folio) */}
                    {theme === 'daybreak' && (
                        <path
                            d="M 18 112 L 112 18 L 368 18 L 18 368 Z"
                            fill="#ddd2bc"
                            stroke="rgba(166, 146, 114, 0.42)"
                            strokeWidth="2"
                        />
                    )}
                    {/* 1. Flared 3D Folded Ribbon Pull-Tab anchored flush on diagonal bevel (x+y=386) */}
                    <g transform="translate(184 202) rotate(-45)">
                        <g className={`chassis-pull-tab-inner${tabNudged ? ' is-nudged' : ''}`}>
                            {/* Flared ribbon loop emerging from behind the 45° chamfer */}
                            <path
                                d="M -18 12 L -21 -44 Q -21 -54 -11 -54 L 11 -54 Q 21 -54 21 -44 L 18 12 Z"
                                fill={`url(#tab-${uid})`}
                            />
                            <path
                                d="M -18 12 L -21 -44 Q -21 -54 -11 -54 L 11 -54 Q 21 -54 21 -44 L 18 12 Z"
                                fill={`url(#twill-${uid})`}
                            />
                            {/* Specular folded loop crest */}
                            <line
                                x1="-15"
                                y1="-44"
                                x2="15"
                                y2="-44"
                                stroke={palette.tabCrest}
                                strokeWidth="2.4"
                                strokeLinecap="round"
                            />
                            {/* Deep tuck shadow directly beneath the bevel edge */}
                            <rect x="-22" y="-6" width="44" height="14" fill="rgba(0,0,0,0.55)" />
                        </g>
                    </g>

                    {/* 2. Recessed Rounded-Knee Triangular Pocket */}
                    <path
                        d="M 384 36 Q 384 14 364 26 L 26 364 Q 14 384 36 384 L 368 384 Q 384 384 384 368 Z"
                        fill={`url(#pocket-${uid})`}
                        stroke={palette.pocketBorder}
                        strokeWidth={theme === 'daybreak' ? '2.5' : '2.8'}
                        filter={palette.glowColor !== 'none' ? `url(#rim-glow-${uid})` : undefined}
                    />
                    <line
                        x1="40"
                        y1="364"
                        x2="364"
                        y2="40"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="1.4"
                    />

                    {/* 3. 45°-Angled Machined MATCH LEDGER Plaque (scaled +12% for crisp legibility) */}
                    <g
                        transform={`translate(242 242) rotate(${plaqueRot})`}
                        filter={`url(#plaque-sh-${uid})`}
                    >
                        <rect
                            x="-108"
                            y="-39"
                            width="216"
                            height="78"
                            rx="10"
                            fill={`url(#plaque-${uid})`}
                            stroke={palette.plaqueBorder}
                            strokeWidth="2.2"
                        />
                        <line
                            x1="-96"
                            y1="-37"
                            x2="96"
                            y2="-37"
                            stroke="rgba(255,255,255,0.34)"
                            strokeWidth="1.5"
                        />
                        <circle cx="-95" cy="-26" r="2.4" fill={palette.pin} opacity="0.78" />
                        <circle cx="95" cy="-26" r="2.4" fill={palette.pin} opacity="0.78" />
                        <circle cx="-95" cy="26" r="2.4" fill={palette.pin} opacity="0.78" />
                        <circle cx="95" cy="26" r="2.4" fill={palette.pin} opacity="0.78" />

                        <text
                            x="0"
                            y="-11"
                            textAnchor="middle"
                            fill={palette.labelInk}
                            fontSize="15"
                            fontWeight="800"
                            letterSpacing="2.6"
                            fontFamily="var(--font-mono, ui-monospace, monospace)"
                        >
                            {isCtf ? 'FLAG STEALS' : 'MATCH LEDGER'}
                        </text>

                        {p0 && p1 && (
                            <g transform="translate(0 21)">
                                {p0.isCarrier && (
                                    <circle cx="-68" cy="-7" r="9" fill="none" stroke="#F59E0B" strokeWidth="2" />
                                )}
                                <circle
                                    cx="-68"
                                    cy="-7"
                                    r={p0.isTurn || p0.isCarrier ? '5.6' : '4.4'}
                                    fill={dotMap[p0.color]}
                                />
                                <text
                                    x="-36"
                                    y="0"
                                    textAnchor="middle"
                                    fill={palette.scoreInk}
                                    fontSize="24"
                                    fontWeight="900"
                                    letterSpacing="1.8"
                                    fontFamily="var(--font-mono, ui-monospace, monospace)"
                                >
                                    {`${p0.initial} ${p0.score}`}
                                </text>
                                <circle cx="0" cy="-7" r="2.8" fill={palette.labelInk} opacity="0.72" />
                                {p1.isCarrier && (
                                    <circle cx="24" cy="-7" r="9" fill="none" stroke="#F59E0B" strokeWidth="2" />
                                )}
                                <circle
                                    cx="24"
                                    cy="-7"
                                    r={p1.isTurn || p1.isCarrier ? '5.6' : '4.4'}
                                    fill={dotMap[p1.color]}
                                />
                                <text
                                    x="56"
                                    y="0"
                                    textAnchor="middle"
                                    fill={palette.scoreInk}
                                    fontSize="24"
                                    fontWeight="900"
                                    letterSpacing="1.8"
                                    fontFamily="var(--font-mono, ui-monospace, monospace)"
                                >
                                    {`${p1.initial} ${p1.score}`}
                                </text>
                            </g>
                        )}
                    </g>
                </g>
            </svg>
        </div>
    );
}
