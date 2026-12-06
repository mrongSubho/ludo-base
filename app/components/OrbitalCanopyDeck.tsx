'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import { onReducedMotionChange, prefersReducedMotion } from '@/lib/motion';
import { type DeployModeId, useDeployTheme } from '@/lib/deployTheme';
import type { LobbyGameMode, LobbyMatchType } from './LobbyCommandDeck';

interface OrbitalCanopyDeckProps {
    gameMode: LobbyGameMode;
    onChangeGameMode: (mode: LobbyGameMode) => void;
    matchType: LobbyMatchType;
    onChangeMatchType: (type: LobbyMatchType) => void;
    sfxEnabled: boolean;
    hapticsEnabled: boolean;
    feeDock: React.ReactNode;
    /** Theme palette selector — 3077 uses Hyper-Cyan/Amber/Matrix Green; retro uses Ice Cyan/Solar Amber/Phosphor Emerald. */
    themeVariant?: '3077' | 'retro';
}

interface CanopyPalette {
    hex: string;
    bright: string;
    fillMid: string;
    fillBot: string;
    idleTop: string;
    idleBot: string;
    outerTrack: string;
    innerTrack: string;
}

const RETRO_PALETTES: Record<DeployModeId, CanopyPalette> = {
    arena: {
        hex: '#5CE1FF',
        bright: '#A5F3FC',
        fillMid: '#14223B',
        fillBot: '#09101E',
        idleTop: '#101A2E',
        idleBot: '#070C17',
        outerTrack: 'rgba(5, 9, 18, 0.72)',
        innerTrack: 'rgba(4, 7, 14, 0.84)',
    },
    team: {
        hex: '#FBBF24',
        bright: '#FDE68A',
        fillMid: '#1D1812',
        fillBot: '#0B0907',
        idleTop: '#16141C',
        idleBot: '#070C17',
        outerTrack: 'rgba(5, 9, 18, 0.72)',
        innerTrack: 'rgba(4, 7, 14, 0.84)',
    },
    offline: {
        hex: '#34D399',
        bright: '#A7F3D0',
        fillMid: '#0F221C',
        fillBot: '#07110E',
        idleTop: '#0E1C1A',
        idleBot: '#070C17',
        outerTrack: 'rgba(5, 9, 18, 0.72)',
        innerTrack: 'rgba(4, 7, 14, 0.84)',
    },
};

const CANOPY_MODES: readonly { id: LobbyGameMode; label: string; startDeg: number; endDeg: number }[] = [
    { id: 'power', label: 'POWER', startDeg: -37.5, endDeg: -23.3 },
    { id: 'classic', label: 'CLASSIC', startDeg: -22.3, endDeg: -8.1 },
    { id: 'quicky', label: 'QUICKY', startDeg: -7.1, endDeg: 7.1 },
    { id: 'snakes', label: 'SNAKES', startDeg: 8.1, endDeg: 22.3 },
    { id: 'ctf', label: 'CTF', startDeg: 23.3, endDeg: 37.5 },
];

const CANOPY_FORMATIONS: readonly { id: LobbyMatchType; label: string; startDeg: number; endDeg: number }[] = [
    { id: '1v1', label: '1v1', startDeg: -26.5, endDeg: -9.3 },
    { id: '2v2', label: '2v2', startDeg: -8.3, endDeg: 8.3 },
    { id: '4P', label: '4P', startDeg: 9.3, endDeg: 26.5 },
];

const CX = 190;
const CY = 280;
const OUTER_R_OUT = 272;
const OUTER_R_IN = 226;
const INNER_R_OUT = 216;
const INNER_R_IN = 176;

function polar(cx: number, cy: number, r: number, deg: number): { x: number; y: number } {
    const rad = (deg * Math.PI) / 180;
    return {
        x: cx + r * Math.sin(rad),
        y: cy - r * Math.cos(rad),
    };
}

function describeAnnularWedge(
    cx: number,
    cy: number,
    rInner: number,
    rOuter: number,
    startDeg: number,
    endDeg: number,
): string {
    const oStart = polar(cx, cy, rOuter, startDeg);
    const oEnd = polar(cx, cy, rOuter, endDeg);
    const iEnd = polar(cx, cy, rInner, endDeg);
    const iStart = polar(cx, cy, rInner, startDeg);
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    return [
        `M ${oStart.x.toFixed(2)} ${oStart.y.toFixed(2)}`,
        `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${oEnd.x.toFixed(2)} ${oEnd.y.toFixed(2)}`,
        `L ${iEnd.x.toFixed(2)} ${iEnd.y.toFixed(2)}`,
        `A ${rInner} ${rInner} 0 ${largeArc} 0 ${iStart.x.toFixed(2)} ${iStart.y.toFixed(2)}`,
        'Z',
    ].join(' ');
}

function describeTopArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
    const p1 = polar(cx, cy, r, startDeg);
    const p2 = polar(cx, cy, r, endDeg);
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
}

let orbitalAudioCtx: AudioContext | null = null;

function playOrbitalClick(freq: number, sfxEnabled: boolean): void {
    if (!sfxEnabled || typeof window === 'undefined') return;
    try {
        const Ctor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        if (!orbitalAudioCtx) orbitalAudioCtx = new Ctor();
        const ctx = orbitalAudioCtx;
        if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => undefined);
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.58, now + 0.024);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.03);
    } catch {
        /* ignore WebAudio restriction */
    }
}

function triggerOrbitalHaptic(enabled: boolean): void {
    if (!enabled) return;
    try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(8);
        }
    } catch {
        /* ignore */
    }
}

/** Option B — Orbital Canopy Lobby Selector (supports 3077 & Retro palettes). */
export function OrbitalCanopyDeck({
    gameMode,
    onChangeGameMode,
    matchType,
    onChangeMatchType,
    sfxEnabled,
    hapticsEnabled,
    feeDock,
    themeVariant = '3077',
}: OrbitalCanopyDeckProps) {
    const { mode: deployMode, theme: deployTheme } = useDeployTheme();
    const palette: CanopyPalette =
        themeVariant === '3077'
            ? {
                  hex: deployTheme.hex,
                  bright: deployTheme.bright,
                  fillMid: '#0D1422',
                  fillBot: '#05070A',
                  idleTop: '#0E1420',
                  idleBot: '#05080F',
                  outerTrack: 'rgba(5, 7, 11, 0.78)',
                  innerTrack: 'rgba(3, 5, 9, 0.88)',
              }
            : (RETRO_PALETTES[deployMode] ?? RETRO_PALETTES.arena);
    const uid = useId().replace(/:/g, '');
    const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);

    useEffect(() => onReducedMotionChange(setReducedMotion), []);

    const selectMode = useCallback(
        (next: LobbyGameMode) => {
            if (next === gameMode) return;
            playOrbitalClick(next === 'power' ? 740 : next === 'snakes' ? 680 : 580, sfxEnabled);
            triggerOrbitalHaptic(hapticsEnabled);
            onChangeGameMode(next);
            if (next === 'snakes' && matchType === '2v2') {
                onChangeMatchType('1v1');
            }
        },
        [gameMode, matchType, sfxEnabled, hapticsEnabled, onChangeGameMode, onChangeMatchType],
    );

    const selectFormation = useCallback(
        (next: LobbyMatchType) => {
            if (next === matchType) return;
            if (gameMode === 'snakes' && next === '2v2') return;
            const freq = next === '1v1' ? 620 : next === '2v2' ? 720 : 820;
            playOrbitalClick(freq, sfxEnabled);
            triggerOrbitalHaptic(hapticsEnabled);
            onChangeMatchType(next);
        },
        [gameMode, matchType, sfxEnabled, hapticsEnabled, onChangeMatchType],
    );

    const outerHousingPath = describeAnnularWedge(CX, CY, OUTER_R_IN, OUTER_R_OUT, -37.8, 37.8);
    const innerHousingPath = describeAnnularWedge(CX, CY, INNER_R_IN, INNER_R_OUT, -26.8, 26.8);

    const handleModeKeyDown = (idx: number, e: React.KeyboardEvent<SVGGElement>) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            selectMode(CANOPY_MODES[(idx + 1) % CANOPY_MODES.length].id);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            selectMode(CANOPY_MODES[(idx - 1 + CANOPY_MODES.length) % CANOPY_MODES.length].id);
        } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectMode(CANOPY_MODES[idx].id);
        }
    };

    const handleFormationKeyDown = (idx: number, e: React.KeyboardEvent<SVGGElement>) => {
        const available = CANOPY_FORMATIONS.filter((f) => !(gameMode === 'snakes' && f.id === '2v2'));
        const curIdx = Math.max(0, available.findIndex((f) => f.id === CANOPY_FORMATIONS[idx]?.id));
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            selectFormation(available[(curIdx + 1) % available.length].id);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            selectFormation(available[(curIdx - 1 + available.length) % available.length].id);
        } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectFormation(CANOPY_FORMATIONS[idx].id);
        }
    };

    const transitionStyle = reducedMotion
        ? undefined
        : { transition: 'fill 160ms ease-out, stroke 160ms ease-out, opacity 160ms ease-out' };

    return (
        <section
            aria-label="Orbital Canopy Deployment Setup"
            className="w-full max-w-[390px] mx-auto flex flex-col items-center relative"
        >
            <svg
                viewBox="0 0 380 128"
                className="w-full h-auto overflow-visible select-none"
                role="presentation"
            >
                <defs>
                    <linearGradient id={`${uid}-active-fill`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={palette.hex} stopOpacity="0.28" />
                        <stop offset="55%" stopColor={palette.fillMid} stopOpacity="0.92" />
                        <stop offset="100%" stopColor={palette.fillBot} stopOpacity="0.96" />
                    </linearGradient>
                    <linearGradient id={`${uid}-idle-fill`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={palette.idleTop} stopOpacity="0.76" />
                        <stop offset="100%" stopColor={palette.idleBot} stopOpacity="0.92" />
                    </linearGradient>
                    <filter id={`${uid}-glow`} x="-15%" y="-15%" width="130%" height="130%">
                        <feDropShadow dx="0" dy="0" stdDeviation="3.2" floodColor={palette.hex} floodOpacity="0.52" />
                    </filter>
                </defs>

                {/* Backing canopy tracks */}
                <path
                    d={outerHousingPath}
                    fill={palette.outerTrack}
                    stroke="rgba(148, 163, 184, 0.16)"
                    strokeWidth="1"
                />
                <path
                    d={innerHousingPath}
                    fill={palette.innerTrack}
                    stroke="rgba(148, 163, 184, 0.14)"
                    strokeWidth="1"
                />

                {/* Outer Arc: POWER vs CLASSIC */}
                <g role="radiogroup" aria-label="Select Game Mode">
                    {CANOPY_MODES.map((m, idx) => {
                        const active = gameMode === m.id;
                        const pathD = describeAnnularWedge(
                            CX,
                            CY,
                            OUTER_R_IN + 1.5,
                            OUTER_R_OUT - 1.5,
                            m.startDeg,
                            m.endDeg,
                        );
                        const rimD = describeTopArc(CX, CY, OUTER_R_OUT - 3.5, m.startDeg + 1, m.endDeg - 1);
                        const midDeg = (m.startDeg + m.endDeg) / 2;
                        const labelPt = polar(CX, CY, (OUTER_R_IN + OUTER_R_OUT) / 2 + 1, midDeg);

                        return (
                            <g
                                key={m.id}
                                role="radio"
                                aria-checked={active}
                                aria-label={m.id === 'classic' ? 'Classic Mode' : m.id === 'quicky' ? 'Quicky Mode' : m.id === 'snakes' ? 'Snakes Mode' : m.id === 'ctf' ? 'Capture the Flag Mode' : 'Power Mode'}
                                tabIndex={active ? 0 : -1}
                                onClick={() => selectMode(m.id)}
                                onKeyDown={(e) => handleModeKeyDown(idx, e)}
                                className="cursor-pointer outline-none focus-visible:outline-none"
                                filter={active && !reducedMotion ? `url(#${uid}-glow)` : undefined}
                            >
                                <path
                                    d={pathD}
                                    fill={active ? `url(#${uid}-active-fill)` : `url(#${uid}-idle-fill)`}
                                    stroke={active ? palette.hex : 'rgba(148, 163, 184, 0.24)'}
                                    strokeWidth={active ? 1.8 : 1}
                                    style={transitionStyle}
                                />
                                {active && (
                                    <path
                                        d={rimD}
                                        fill="none"
                                        stroke={palette.bright}
                                        strokeWidth="1"
                                        strokeOpacity="0.65"
                                        pointerEvents="none"
                                    />
                                )}
                                <g
                                    transform={`translate(${labelPt.x.toFixed(2)}, ${labelPt.y.toFixed(2)}) rotate(${(midDeg * 0.45).toFixed(2)})`}
                                    pointerEvents="none"
                                >
                                    {m.id === 'power' ? (
                                        <g transform="translate(-24, -5)">
                                            <path
                                                d="M5.5 0.8L1.5 6.8H5L4.2 11.2L8.8 5.2H5.2L5.5 0.8Z"
                                                fill={active ? palette.bright : 'rgba(155, 176, 201, 0.55)'}
                                            />
                                            <text
                                                x="29"
                                                y="6.5"
                                                textAnchor="middle"
                                                dominantBaseline="middle"
                                                fill={active ? palette.bright : 'rgba(155, 176, 201, 0.62)'}
                                                fontSize="9.5"
                                                fontWeight="700"
                                                letterSpacing="1.2"
                                                style={{ fontFamily: 'var(--font-mono)' }}
                                            >
                                                POWER
                                            </text>
                                        </g>
                                    ) : (
                                        <text
                                            x="0"
                                            y="1"
                                            textAnchor="middle"
                                            dominantBaseline="middle"
                                            fill={active ? palette.bright : 'rgba(155, 176, 201, 0.62)'}
                                            fontSize="9.5"
                                            fontWeight="700"
                                            letterSpacing="1.2"
                                            style={{ fontFamily: 'var(--font-mono)' }}
                                        >
                                            {m.label}
                                        </text>
                                    )}
                                </g>
                            </g>
                        );
                    })}
                </g>

                {/* Inner Arc: 1v1 / 2v2 / 4P */}
                <g role="radiogroup" aria-label="Match Type">
                    {CANOPY_FORMATIONS.map((f, idx) => {
                        const active = matchType === f.id;
                        const disabled = gameMode === 'snakes' && f.id === '2v2';
                        const pathD = describeAnnularWedge(
                            CX,
                            CY,
                            INNER_R_IN + 1.5,
                            INNER_R_OUT - 1.5,
                            f.startDeg,
                            f.endDeg,
                        );
                        const rimD = describeTopArc(CX, CY, INNER_R_OUT - 3.5, f.startDeg + 0.8, f.endDeg - 0.8);
                        const midDeg = (f.startDeg + f.endDeg) / 2;
                        const labelPt = polar(CX, CY, (INNER_R_IN + INNER_R_OUT) / 2 + 1, midDeg);

                        return (
                            <g
                                key={f.id}
                                role="radio"
                                aria-checked={active}
                                aria-disabled={disabled}
                                aria-label={`${f.label} Formation`}
                                tabIndex={active && !disabled ? 0 : -1}
                                opacity={disabled ? 0.32 : 1}
                                onClick={() => selectFormation(f.id)}
                                onKeyDown={(e) => handleFormationKeyDown(idx, e)}
                                className={disabled ? 'cursor-not-allowed outline-none' : 'cursor-pointer outline-none focus-visible:outline-none'}
                                filter={active && !reducedMotion ? `url(#${uid}-glow)` : undefined}
                            >
                                <path
                                    d={pathD}
                                    fill={active ? `url(#${uid}-active-fill)` : 'transparent'}
                                    stroke={active ? palette.hex : 'rgba(148, 163, 184, 0.12)'}
                                    strokeWidth={active ? 1.8 : 0.8}
                                    style={transitionStyle}
                                />
                                {active && (
                                    <path
                                        d={rimD}
                                        fill="none"
                                        stroke={palette.bright}
                                        strokeWidth="1"
                                        strokeOpacity="0.6"
                                        pointerEvents="none"
                                    />
                                )}
                                <text
                                    x={labelPt.x.toFixed(2)}
                                    y={labelPt.y.toFixed(2)}
                                    transform={`rotate(${(midDeg * 0.45).toFixed(2)} ${labelPt.x.toFixed(2)} ${labelPt.y.toFixed(2)})`}
                                    textAnchor="middle"
                                    dominantBaseline="middle"
                                    fill={active ? palette.bright : 'rgba(155, 176, 201, 0.72)'}
                                    fontSize="12"
                                    fontWeight="700"
                                    letterSpacing="1.4"
                                    pointerEvents="none"
                                    style={{ fontFamily: 'var(--font-mono)' }}
                                >
                                    {f.label}
                                </text>
                            </g>
                        );
                    })}
                </g>
            </svg>

            {/* Entry Fee Capsule tucked cleanly into the concave pocket below inner arc */}
            <div className="w-full max-w-[320px] -mt-2 relative z-40">
                {feeDock}
            </div>
        </section>
    );
}
