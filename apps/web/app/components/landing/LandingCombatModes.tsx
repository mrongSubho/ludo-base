"use client";

import React, { useState } from 'react';
import { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';
import {
    ClassicGridIcon,
    CtfFlagBeaconIcon,
    OverdriveBoltIcon,
    QuickDeployIcon,
    SnakesLadderIcon,
} from '../icons';

interface LandingCombatModesProps {
    onEnterArena: (config?: ArenaLaunchConfig) => void;
}

const MODES = [
    {
        id: 'power',
        num: '01',
        name: 'Power Arena',
        tag: 'FLAGSHIP',
        desc: '6 tactical power tiles around the perimeter ring: +6 Overdrive Boost, Aegis Shield, Quantum Teleport, and +/-3 Blast Nuke.',
        features: ['Server-Authoritative Pickups', 'Live Expiry Countdown Rings', 'Q / W / E / R Instant Cast'],
        config: { gameMode: 'power' as const, matchType: '1v1' as const },
        Icon: OverdriveBoltIcon,
    },
    {
        id: 'classic',
        num: '02',
        name: 'Classic Ludo',
        tag: 'PURE SKILL',
        desc: 'Zero items. Pure 4-token positional calculation across 52 track cells, 8 star sanctuaries, and exact-roll home lanes.',
        features: ['Diagonal 1v1 & 2v2 Seating', '8 Star Sanctuary Cells', 'Exact Home Entry Math'],
        config: { gameMode: 'classic' as const, matchType: '2v2' as const },
        Icon: ClassicGridIcon,
    },
    {
        id: 'quicky',
        num: '03',
        name: 'Quicky Blitz',
        tag: 'RAPID',
        desc: '2-token high-tempo sprint engineered for fast competitive duels and quick tournament tiebreakers.',
        features: ['2 Active Tokens Per Seat', '4-Minute Average Match', 'Full Stake & Vault Support'],
        config: { gameMode: 'quicky' as const, matchType: '1v1' as const },
        Icon: QuickDeployIcon,
    },
    {
        id: 'snakes',
        num: '04',
        name: 'Snakes 100',
        tag: '10x10 RACE',
        desc: '100-tile serpentine board with ladders, hazards, and direct token kicks when landing on rival squares.',
        features: ['10x10 Serpentine Track', 'Opponent Knockback Kicks', 'Exact Tile-100 Finish'],
        config: { gameMode: 'snakes' as const, matchType: '4P' as const },
        Icon: SnakesLadderIcon,
    },
    {
        id: 'ctf',
        num: '05',
        name: 'Capture Flag',
        tag: 'OBJECTIVE',
        desc: 'Seize the neutral beacon, intercept enemy flag-carriers on pass-over, and escort the flag safely into home.',
        features: ['Pass-Over Flag Steals', 'Teammate Escort Synergy', 'Live Steal Telemetry'],
        config: { gameMode: 'ctf' as const, matchType: '2v2' as const },
        Icon: CtfFlagBeaconIcon,
    },
] as const;

export default function LandingCombatModes({ onEnterArena }: LandingCombatModesProps) {
    const [selectedModeId, setSelectedModeId] = useState<string>('power');

    return (
        <section id="modes" className="w-full max-w-7xl mx-auto px-6 py-10">
            <div className="flex flex-col gap-2 max-w-2xl mb-8">
                <span className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent font-bold">
                    // FIVE COMBAT MODES
                </span>
                <h2 className="text-ludo-2xl font-extrabold uppercase tracking-tight text-ink-strong">
                    Five Distinct Rule Engines. One Shared Arena.
                </h2>
                <p className="text-ludo-sm text-ink-muted leading-relaxed">
                    Every mode executes deterministically inside Cloudflare Durable Object rooms via{' '}
                    <code className="font-mono text-accent">@3077/engine</code>.
                </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
                {MODES.map((m) => {
                    const isSelected = selectedModeId === m.id;
                    const Icon = m.Icon;
                    return (
                        <div
                            key={m.id}
                            onClick={() => setSelectedModeId(m.id)}
                            className={`desktop-card p-5 flex flex-col justify-between gap-5 cursor-pointer ${
                                isSelected ? 'border-accent' : 'hover:border-line-strong'
                            }`}
                        >
                            <div className="flex flex-col gap-3.5">
                                <div className="flex items-center justify-between">
                                    <span className="w-8 h-8 rounded-lg bg-surface-recessed border border-line-soft flex items-center justify-center text-accent">
                                        <Icon className="w-4 h-4" active={isSelected} />
                                    </span>
                                    <span className="px-2 py-0.5 rounded text-ludo-xs font-mono font-semibold bg-surface-recessed text-accent border border-line-soft">
                                        {m.tag}
                                    </span>
                                </div>

                                <div>
                                    <span className="font-mono text-ludo-xs text-ink-faint block mb-0.5">
                                        {m.num}
                                    </span>
                                    <h3 className="text-ludo-md font-bold uppercase tracking-wide text-ink-strong mb-1.5">
                                        {m.name}
                                    </h3>
                                    <p className="text-ludo-xs text-ink-muted leading-relaxed">{m.desc}</p>
                                </div>

                                <div className="flex flex-col gap-1.5 pt-2.5 border-t border-line-soft text-ludo-xs text-ink-faint">
                                    {m.features.map((f) => (
                                        <div key={f} className="flex items-center gap-2">
                                            <span className="w-1 h-1 rounded-full bg-accent shrink-0" />
                                            <span>{f}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onEnterArena(m.config);
                                }}
                                className={`w-full h-9 px-3 rounded-lg text-ludo-xs uppercase tracking-wider font-bold transition-colors cursor-pointer ${
                                    isSelected
                                        ? 'bg-accent text-accent-ink hover:brightness-110'
                                        : 'bg-surface-recessed text-ink-strong border border-line-soft hover:border-accent'
                                }`}
                            >
                                Select {m.name}
                            </button>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
