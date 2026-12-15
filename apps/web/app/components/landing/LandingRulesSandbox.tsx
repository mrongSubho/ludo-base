"use client";

import React, { useMemo, useState } from 'react';
import { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';
import { assignCornersForShape } from '@3077/engine/boardLayout';
import { TEAM_PAIRINGS, MAX_CONSECUTIVE_SIXES } from '@3077/engine/constants';
import {
    calculateNextPosition,
    handleThreeSixes,
    getStarIndices,
    getTeammateColor,
    getTeam,
} from '@3077/engine/core';
import { CheckGlyphIcon, DiceCubeIcon } from '../icons';

interface LandingRulesSandboxProps {
    onEnterArena: (config?: ArenaLaunchConfig) => void;
    ctaLabel?: string;
}

const RULES_TABS = [
    {
        id: 'synergy',
        title: '2v2 Teammate Synergy',
        subtitle: 'Diagonal co-op & trap truce',
        code: 'TEAM_PAIRINGS',
        explanation:
            'Teammates sit diagonally opposite (Green + Blue vs Red + Yellow). Landing on an ally forms a tactical blockade rather than a capture, and once one partner finishes all tokens, their rolls continue driving their teammate home.',
        points: [
            'Teammates never capture or trap each other',
            'Fixed diagonal axis: Green/Blue vs Red/Yellow',
            'First squad with all 8 tokens home takes the pot',
        ],
    },
    {
        id: 'gate',
        title: 'Exact Home Entry',
        subtitle: 'Home lane overshoot protection',
        code: 'calculateNextPosition()',
        explanation:
            'Tokens entering the final home stretch (cells 52–57) must land on cell 57 by exact count. Any roll that overshoots the finish cell holds position cleanly.',
        points: [
            'Smooth perimeter-to-home lane transition',
            'Exact face required to enter cell 57',
            'Overshoot moves are deterministically refused',
        ],
    },
    {
        id: 'threesixes',
        title: 'Triple-Six Guard',
        subtitle: 'Streak cap & turn rotation',
        code: 'handleThreeSixes()',
        explanation:
            'Rolling a 6 awards a bonus roll, up to two times in a row. A third consecutive 6 forfeits that roll and passes turn control to the next seat.',
        points: [
            'First 6: deploy or advance + bonus roll',
            'Second 6: advance + bonus roll',
            'Third consecutive 6: turn rotates immediately',
        ],
    },
    {
        id: 'captures',
        title: 'Star Sanctuaries & Captures',
        subtitle: '8 safe zones + capture bonus roll',
        code: 'getStarIndices()',
        explanation:
            'Eight star cells around the 52-tile track act as non-combat sanctuaries. On any other shared cell, landing on an opponent sends their token back to base and grants an immediate bonus roll.',
        points: [
            '8 perimeter star tiles grant capture immunity',
            'Captures return rival tokens to yard (-1)',
            'Every capture awards +1 immediate bonus roll',
        ],
    },
] as const;

export default function LandingRulesSandbox({
    onEnterArena,
    ctaLabel = 'Open Play Client →',
}: LandingRulesSandboxProps) {
    const [activeTabId, setActiveTabId] = useState<string>('synergy');
    const cc = useMemo(() => assignCornersForShape('2v2'), []);

    const [synergyColor, setSynergyColor] = useState<'green' | 'blue' | 'red' | 'yellow'>('green');
    const teammate = getTeammateColor(synergyColor, '2v2') ?? TEAM_PAIRINGS[synergyColor];
    const teamNum = getTeam(synergyColor, '2v2');

    const [gatePos, setGatePos] = useState<number>(54);
    const [gateRoll, setGateRoll] = useState<number>(4);
    const gateNext = useMemo(
        () => calculateNextPosition(gatePos, gateRoll, 'green', cc),
        [gatePos, gateRoll, cc],
    );
    const gateOutcome =
        gateNext === gatePos
            ? `Overshoot blocked — stays at #${gatePos} (needs ${57 - gatePos})`
            : gateNext === 57
              ? `Goal reached — #${gatePos} + ${gateRoll} -> Home #57`
              : `Advances — #${gatePos} + ${gateRoll} -> Home lane #${gateNext}`;

    const [sixCount, setSixCount] = useState<number>(0);
    const sixStep = useMemo(() => handleThreeSixes(sixCount, 6), [sixCount]);

    const greenStars = useMemo(() => getStarIndices('green', cc), [cc]);
    const [probeTile, setProbeTile] = useState<number>(greenStars[1] ?? 8);
    const isProbeStar = greenStars.includes(probeTile);

    const activeTab = RULES_TABS.find((t) => t.id === activeTabId) || RULES_TABS[0];

    return (
        <section id="sandbox" className="w-full max-w-7xl mx-auto px-6 lg:px-8 py-20 lg:py-24 border-t border-line-soft">
            <div className="flex flex-col gap-2 max-w-xl mb-10">
                <span className="text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
                    Deterministic Engine
                </span>
                <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink-strong">
                    Verify every rule live in the browser.
                </h2>
                <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
                    Client previews and Cloudflare Durable Object rooms share the exact same{' '}
                    <code className="font-mono text-accent">@3077/engine/core</code> functions.
                </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                {/* Left 5 Cols: Clean Rule Selector */}
                <div className="lg:col-span-5 flex flex-col justify-between gap-2.5">
                    <div role="tablist" aria-label="Engine rules" className="flex flex-col gap-2">
                        {RULES_TABS.map((tab) => {
                            const isActive = tab.id === activeTabId;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={isActive}
                                    onClick={() => setActiveTabId(tab.id)}
                                    className={`w-full text-left p-4 rounded-[12px] border transition-colors flex flex-col gap-1 cursor-pointer ${
                                        isActive
                                            ? 'border-accent bg-surface-panel'
                                            : 'border-line-soft bg-surface-recessed/45 hover:border-line-strong'
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-ludo-md font-bold text-ink-strong">
                                            {tab.title}
                                        </span>
                                        <span className="font-mono text-ludo-xs text-accent">
                                            {tab.code}
                                        </span>
                                    </div>
                                    <span className="text-ludo-xs text-ink-muted">{tab.subtitle}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="p-4 rounded-[12px] border border-line-soft bg-surface-recessed/45 flex items-center justify-between gap-4">
                        <div className="flex flex-col gap-0.5">
                            <span className="text-ludo-sm font-semibold text-ink-strong">
                                Test on a live board
                            </span>
                            <span className="text-ludo-xs text-ink-muted">
                                Instant offline match against AI bots.
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => onEnterArena({ startBotMatch: true })}
                            className="h-9 px-4 rounded-lg text-ludo-xs font-bold bg-accent text-accent-ink hover:brightness-105 transition-opacity cursor-pointer shrink-0"
                        >
                            Practice vs AI
                        </button>
                    </div>
                </div>

                {/* Right 7 Cols: Interactive Engine Evaluator */}
                <div className="lg:col-span-7 landing-card p-7 flex flex-col justify-between gap-6">
                    <div className="flex flex-col gap-4">
                        <div className="flex items-center justify-between border-b border-line-soft pb-4">
                            <h3 className="text-xl font-bold text-ink-strong">{activeTab.title}</h3>
                            <span className="px-2.5 py-1 rounded-md text-ludo-xs font-mono bg-surface-recessed text-accent border border-line-soft">
                                {activeTab.code}
                            </span>
                        </div>

                        <p className="text-sm text-ink-muted leading-relaxed">
                            {activeTab.explanation}
                        </p>

                        <div className="flex flex-col gap-2 py-1">
                            {activeTab.points.map((pt) => (
                                <div key={pt} className="flex items-center gap-2.5 text-ludo-sm text-ink-strong">
                                    <CheckGlyphIcon className="w-4 h-4 text-positive shrink-0" />
                                    <span>{pt}</span>
                                </div>
                            ))}
                        </div>

                        {/* Interactive Terminal Box */}
                        <div className="p-4 rounded-[12px] border border-line-strong bg-surface-page/75 font-mono text-ludo-xs flex flex-col gap-3">
                            <div className="flex items-center justify-between text-ink-faint">
                                <span>Interactive Evaluator</span>
                                <span className="text-positive">@3077/engine/core</span>
                            </div>

                            {activeTabId === 'synergy' && (
                                <>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-ink-muted">Seat:</span>
                                        {(['green', 'blue', 'red', 'yellow'] as const).map((c) => (
                                            <button
                                                key={c}
                                                type="button"
                                                onClick={() => setSynergyColor(c)}
                                                className={`px-2.5 py-1 rounded-md capitalize border cursor-pointer transition-colors ${
                                                    synergyColor === c
                                                        ? 'bg-accent text-accent-ink border-accent font-bold'
                                                        : 'bg-surface-panel text-ink-muted border-line-soft hover:border-line-strong'
                                                }`}
                                            >
                                                {c}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="text-accent font-semibold">
                                        Team {teamNum}: {synergyColor.toUpperCase()} + {teammate.toUpperCase()} ({cc[synergyColor]} ↔ {cc[teammate]}) · Friendly capture: disabled
                                    </div>
                                </>
                            )}

                            {activeTabId === 'gate' && (
                                <>
                                    <div className="flex flex-wrap items-center gap-3">
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-ink-muted">Cell:</span>
                                            {[52, 53, 54, 55, 56].map((p) => (
                                                <button
                                                    key={p}
                                                    type="button"
                                                    onClick={() => setGatePos(p)}
                                                    className={`px-2 py-1 rounded-md border cursor-pointer tabular-nums ${
                                                        gatePos === p
                                                            ? 'bg-accent text-accent-ink border-accent font-bold'
                                                            : 'bg-surface-panel text-ink-muted border-line-soft'
                                                    }`}
                                                >
                                                    {p}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-ink-muted">Roll:</span>
                                            {[1, 2, 3, 4, 5, 6].map((r) => (
                                                <button
                                                    key={r}
                                                    type="button"
                                                    onClick={() => setGateRoll(r)}
                                                    className={`px-2 py-1 rounded-md border cursor-pointer tabular-nums ${
                                                        gateRoll === r
                                                            ? 'bg-accent text-accent-ink border-accent font-bold'
                                                            : 'bg-surface-panel text-ink-muted border-line-soft'
                                                    }`}
                                                >
                                                    {r}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className={gateNext === gatePos ? 'text-warn font-semibold' : 'text-positive font-semibold'}>
                                        {gateOutcome}
                                    </div>
                                </>
                            )}

                            {activeTabId === 'threesixes' && (
                                <>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setSixCount((prev) =>
                                                    prev >= MAX_CONSECUTIVE_SIXES - 1 ? 0 : prev + 1,
                                                )
                                            }
                                            className="px-3 py-1.5 rounded-md bg-accent text-accent-ink font-bold inline-flex items-center gap-1.5 cursor-pointer hover:brightness-105"
                                        >
                                            <DiceCubeIcon className="w-3.5 h-3.5" active />
                                            <span>Roll 6 ({sixCount}/{MAX_CONSECUTIVE_SIXES})</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setSixCount(0)}
                                            className="px-2.5 py-1.5 rounded-md bg-surface-panel text-ink-muted border border-line-soft cursor-pointer"
                                        >
                                            Reset
                                        </button>
                                    </div>
                                    <div className={sixStep.isThreeSixes ? 'text-warn font-semibold' : 'text-accent font-semibold'}>
                                        {sixStep.isThreeSixes
                                            ? '3rd consecutive 6 -> Move forfeited, streak reset to 0'
                                            : `Consecutive 6s: ${sixStep.nextSixes} -> Bonus roll active`}
                                    </div>
                                </>
                            )}

                            {activeTabId === 'captures' && (
                                <>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-ink-muted">Tile:</span>
                                        {[
                                            greenStars[0],
                                            greenStars[1],
                                            greenStars[1] + 2,
                                            greenStars[2],
                                            greenStars[3] + 1,
                                        ].map((idx) => (
                                            <button
                                                key={idx}
                                                type="button"
                                                onClick={() => setProbeTile(idx)}
                                                className={`px-2 py-1 rounded-md border cursor-pointer tabular-nums ${
                                                    probeTile === idx
                                                        ? 'bg-accent text-accent-ink border-accent font-bold'
                                                        : 'bg-surface-panel text-ink-muted border-line-soft'
                                                }`}
                                            >
                                                #{idx}
                                            </button>
                                        ))}
                                    </div>
                                    <div className={isProbeStar ? 'text-positive font-semibold' : 'text-warn font-semibold'}>
                                        Tile #{probeTile}:{' '}
                                        {isProbeStar
                                            ? 'Star Sanctuary (immune to capture)'
                                            : 'Combat Tile (captures rival to yard + bonus roll)'}
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    <div className="pt-3 border-t border-line-soft flex items-center justify-between text-ludo-xs">
                        <span className="font-mono text-ink-faint">100% shared client/worker logic</span>
                        <button
                            type="button"
                            onClick={() => onEnterArena()}
                            className="font-semibold text-accent hover:underline cursor-pointer"
                        >
                            {ctaLabel}
                        </button>
                    </div>
                </div>
            </div>
        </section>
    );
}
