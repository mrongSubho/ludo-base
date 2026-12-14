"use client";

import React, { useState } from 'react';
import { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';
import {
    CheckGlyphIcon,
    ClassicGridIcon,
    CtfFlagBeaconIcon,
    OverdriveBoltIcon,
    PlayArenaIcon,
    QuickDeployIcon,
    SnakesLadderIcon,
} from '../icons';

interface LandingCombatModesProps {
    onEnterArena: (config?: ArenaLaunchConfig) => void;
}

const MODES = [
    {
        id: 'power',
        name: 'Power Arena',
        eyebrow: '15×15 Board · 6 Power Tiles',
        desc: 'Six respawning power tiles turn the perimeter track into a tactical battlefield. Chain +6 Overdrive Boosts, Aegis Shields, Quantum Teleports, and Blast Nukes with instant keyboard casting.',
        features: [
            'Server-authoritative hidden power pickups',
            'Live expiry countdown rings per held item',
            'Instant Q / W / E / R tactical hotkeys',
        ],
        spec: '1v1 · 2v2 · 4P',
        config: { gameMode: 'power' as const, matchType: '1v1' as const },
        Icon: OverdriveBoltIcon,
    },
    {
        id: 'classic',
        name: 'Classic Ludo',
        eyebrow: '15×15 Board · Pure Positional',
        desc: 'Zero items or modifiers. Pure four-token positional calculation across 52 shared perimeter cells, 8 star sanctuaries, double-pawn blockades, and exact-roll home lanes.',
        features: [
            'Diagonal 1v1 duels and 2v2 co-op synergy',
            '8 non-combat star sanctuary cells',
            'Strict exact-roll home base entry math',
        ],
        spec: '1v1 · 2v2 · 4P',
        config: { gameMode: 'classic' as const, matchType: '2v2' as const },
        Icon: ClassicGridIcon,
    },
    {
        id: 'quicky',
        name: 'Quicky Blitz',
        eyebrow: '11×11 Court · 2-Token Sprint',
        desc: 'Engineered for rapid four-minute competitive matches and high-tempo stake duels. Every seat commands two tokens on a tightened track where contact happens within seconds.',
        features: [
            '2 active tokens per seat for rapid pacing',
            '4-minute average match duration',
            'Full Match Vault & CHIPS stake support',
        ],
        spec: '1v1 · 2v2 · 4P',
        config: { gameMode: 'quicky' as const, matchType: '1v1' as const },
        Icon: QuickDeployIcon,
    },
    {
        id: 'snakes',
        name: 'Snakes 100',
        eyebrow: '10×10 Grid · 100-Tile Serpentine',
        desc: 'A competitive 100-tile serpentine climb featuring warp ladders, hazard chutes, and direct rival knockbacks whenever you land squarely on an opponent.',
        features: [
            '10×10 serpentine coordinate geometry',
            'Direct rival knockback captures + bonus turns',
            'Exact roll required to claim Tile 100',
        ],
        spec: '1v1 · 4P',
        config: { gameMode: 'snakes' as const, matchType: '4P' as const },
        Icon: SnakesLadderIcon,
    },
    {
        id: 'ctf',
        name: 'Capture Flag',
        eyebrow: 'Objective Arena · Beacon Extraction',
        desc: 'Claim the neutral center beacon, intercept enemy flag-carriers via pass-over steals on the perimeter track, and escort the objective safely back to your home base.',
        features: [
            'Dynamic pass-over flag interception',
            '2v2 teammate escort & blockade tactics',
            'Live steal counters & carrier telemetry',
        ],
        spec: '1v1 · 2v2 · 4P',
        config: { gameMode: 'ctf' as const, matchType: '2v2' as const },
        Icon: CtfFlagBeaconIcon,
    },
] as const;

function ModeBlueprintSvg({ modeId }: { modeId: string }) {
    return (
        <svg
            viewBox="0 0 360 220"
            className="w-full h-auto max-h-[220px]"
            fill="none"
            aria-hidden="true"
        >
            {/* Subtle Coordinate Frame */}
            <rect
                x="12"
                y="12"
                width="336"
                height="196"
                rx="12"
                fill="var(--surface-page)"
                stroke="var(--line-soft)"
            />
            <line x1="180" y1="24" x2="180" y2="196" stroke="var(--line-soft)" strokeDasharray="3 3" />
            <line x1="28" y1="110" x2="332" y2="110" stroke="var(--line-soft)" strokeDasharray="3 3" />

            {modeId === 'power' && (
                <>
                    <rect x="116" y="46" width="128" height="128" rx="14" stroke="var(--line-strong)" />
                    <polygon
                        points="180,82 204,96 204,124 180,138 156,124 156,96"
                        fill="var(--accent-soft)"
                        stroke="var(--accent)"
                        strokeWidth="1.5"
                    />
                    {[
                        [116, 76],
                        [244, 76],
                        [116, 144],
                        [244, 144],
                        [150, 46],
                        [210, 174],
                    ].map(([cx, cy], idx) => (
                        <g key={idx}>
                            <circle cx={cx} cy={cy} r="9" fill="var(--surface-panel)" stroke="var(--accent)" strokeWidth="1.5" />
                            <circle cx={cx} cy={cy} r="3" fill="var(--accent)" />
                        </g>
                    ))}
                </>
            )}

            {modeId === 'classic' && (
                <>
                    <rect x="112" y="42" width="52" height="52" rx="8" stroke="var(--positive)" strokeWidth="1.5" />
                    <rect x="196" y="42" width="52" height="52" rx="8" stroke="var(--accent)" strokeWidth="1.5" />
                    <rect x="112" y="126" width="52" height="52" rx="8" stroke="var(--warn)" strokeWidth="1.5" />
                    <rect x="196" y="126" width="52" height="52" rx="8" stroke="var(--negative)" strokeWidth="1.5" />
                    <circle cx="180" cy="110" r="14" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="1.5" />
                </>
            )}

            {modeId === 'quicky' && (
                <>
                    <path
                        d="M92 150 L180 62 L268 150"
                        stroke="var(--accent)"
                        strokeWidth="2"
                        strokeDasharray="5 4"
                    />
                    <circle cx="92" cy="150" r="12" fill="var(--surface-panel)" stroke="var(--positive)" strokeWidth="2" />
                    <circle cx="180" cy="62" r="14" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="2" />
                    <circle cx="268" cy="150" r="12" fill="var(--surface-panel)" stroke="var(--warn)" strokeWidth="2" />
                </>
            )}

            {modeId === 'snakes' && (
                <>
                    {[62, 94, 126, 158].map((y, idx) => (
                        <line key={idx} x1="90" y1={y} x2="270" y2={y} stroke="var(--line-strong)" strokeWidth="1.5" />
                    ))}
                    <path d="M126 158 L166 62" stroke="var(--positive)" strokeWidth="2.5" />
                    <path d="M226 62 C244 96, 198 124, 214 158" stroke="var(--negative)" strokeWidth="2.5" strokeDasharray="4 3" />
                    <circle cx="166" cy="62" r="6" fill="var(--positive)" />
                    <circle cx="214" cy="158" r="6" fill="var(--negative)" />
                </>
            )}

            {modeId === 'ctf' && (
                <>
                    <circle cx="180" cy="110" r="46" stroke="var(--line-strong)" strokeDasharray="4 4" />
                    <circle cx="180" cy="110" r="18" fill="var(--accent-soft)" stroke="var(--warn)" strokeWidth="2" />
                    <path d="M176 118 V98 L190 103 L176 108" stroke="var(--warn)" strokeWidth="2" strokeLinejoin="round" />
                    <circle cx="134" cy="110" r="7" fill="var(--positive)" />
                    <circle cx="226" cy="110" r="7" fill="var(--accent)" />
                </>
            )}
        </svg>
    );
}

export default function LandingCombatModes({ onEnterArena }: LandingCombatModesProps) {
    const [selectedModeId, setSelectedModeId] = useState<string>('power');
    const active = MODES.find((m) => m.id === selectedModeId) ?? MODES[0];
    const ActiveIcon = active.Icon;

    return (
        <section id="modes" className="w-full max-w-7xl mx-auto px-6 lg:px-8 py-20 lg:py-24">
            {/* Section Header + Segmented Mode Pills */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
                <div className="flex flex-col gap-2 max-w-xl">
                    <span className="text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
                        Game Modes
                    </span>
                    <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink-strong">
                        Five distinct engines. One shared arena.
                    </h2>
                </div>

                <div
                    role="tablist"
                    aria-label="Combat modes"
                    className="inline-flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-surface-recessed border border-line-soft w-fit"
                >
                    {MODES.map((m) => {
                        const selected = m.id === active.id;
                        const Icon = m.Icon;
                        return (
                            <button
                                key={m.id}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                onClick={() => setSelectedModeId(m.id)}
                                className={`h-9 px-3.5 rounded-lg text-ludo-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                                    selected
                                        ? 'bg-surface-panel text-ink-strong border border-line-strong'
                                        : 'text-ink-muted hover:text-ink-strong border border-transparent'
                                }`}
                            >
                                <Icon className={`w-3.5 h-3.5 ${selected ? 'text-accent' : ''}`} active={selected} />
                                <span>{m.name}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Spacious Single-Card Master-Detail Mode Stage */}
            <div className="landing-card p-7 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
                <div className="lg:col-span-6 flex flex-col gap-5">
                    <div className="flex items-center gap-3">
                        <span className="w-10 h-10 rounded-[10px] bg-surface-recessed border border-line-soft flex items-center justify-center text-accent">
                            <ActiveIcon className="w-5 h-5" active />
                        </span>
                        <div className="flex flex-col">
                            <span className="text-ludo-xs font-mono text-accent">{active.eyebrow}</span>
                            <h3 className="text-2xl font-bold text-ink-strong">{active.name}</h3>
                        </div>
                    </div>

                    <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
                        {active.desc}
                    </p>

                    <div className="flex flex-col gap-2.5 pt-1">
                        {active.features.map((f) => (
                            <div key={f} className="flex items-center gap-2.5 text-ludo-sm text-ink-strong">
                                <CheckGlyphIcon className="w-4 h-4 text-positive shrink-0" />
                                <span>{f}</span>
                            </div>
                        ))}
                    </div>

                    <div className="pt-3 flex flex-wrap items-center gap-4">
                        <button
                            type="button"
                            onClick={() => onEnterArena(active.config)}
                            className="h-10 px-5 rounded-[10px] bg-accent text-accent-ink text-ludo-sm font-bold inline-flex items-center gap-2 hover:brightness-105 transition-opacity cursor-pointer"
                        >
                            <PlayArenaIcon className="w-4 h-4" active />
                            <span>Play {active.name}</span>
                        </button>

                        <span className="text-ludo-xs font-mono text-ink-faint">
                            Formations: {active.spec}
                        </span>
                    </div>
                </div>

                <div className="lg:col-span-6 flex items-center justify-center">
                    <ModeBlueprintSvg modeId={active.id} />
                </div>
            </div>
        </section>
    );
}
