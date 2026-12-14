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
}

const RULES_TABS = [
    {
        id: 'synergy',
        title: '2v2 Teammate Synergy',
        subtitle: 'GB vs RY Tactical Co-op',
        code: 'TEAM_PAIRINGS',
        explanation:
            'Teammates are fixed by protocol: Green+Blue vs Red+Yellow. Teammates sit diagonally opposite. Landing on a teammate’s tile creates a collaborative block, never an accidental capture. If either teammate gets all tokens home, the entire team wins.',
        points: [
            'Trap Truce: Teammates never capture each other',
            'Diagonal Seating: Axis Green/Blue vs Red/Yellow',
            'Joint Victory: First team with 8 total home tokens takes pool',
        ],
    },
    {
        id: 'gate',
        title: 'Gate-Crossing Math',
        subtitle: 'Home Stretch (52–57)',
        code: 'calculateNextPosition()',
        explanation:
            'Entering the home stretch is strictly governed by corner geometry. Tokens cannot overshoot the finish cell. A token at position 55 needing 2 steps to hit 57 will stay put if a 4 is rolled.',
        points: [
            'Gate exit transitions smoothly into Home Lane 52–57',
            'Exact Roll Required to reach Home Base 57',
            'Overshoot protection refuses invalid moves automatically',
        ],
    },
    {
        id: 'threesixes',
        title: 'Three Consecutive Sixes',
        subtitle: 'Anti-Monopoly Penalty',
        code: 'handleThreeSixes()',
        explanation:
            'Rolling a 6 grants a bonus turn. However, if a player rolls three 6s consecutively, the third roll is forfeited, all bonus turns are revoked immediately, and the turn rotates to the next seated player.',
        points: [
            'Roll 1: Six — Token exits yard or advances + Roll Again',
            'Roll 2: Six — Advance + Roll Again',
            'Roll 3: Six — Forfeited immediately to next seat',
        ],
    },
    {
        id: 'captures',
        title: 'Safe Stars & Capture Bounties',
        subtitle: 'Combat Tile Dynamics',
        code: 'getStarIndices()',
        explanation:
            'The 8 Star tiles on the 52-cell perimeter are non-combat sanctuaries where tokens cannot be captured. Anywhere else on the shared path, landing on an opponent sends them back to their yard and awards +1 bonus roll.',
        points: [
            '8 Designated Star Tiles provide total sanctuary',
            'Capturing opponent returns token to yard (-1)',
            'Successful capture awards immediate bonus turn',
        ],
    },
] as const;

export default function LandingRulesSandbox({ onEnterArena }: LandingRulesSandboxProps) {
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
            ? `BLOCKED OVERSHOOT (stays at #${gatePos} — needs ${57 - gatePos} to finish)`
            : gateNext === 57
              ? `GOAL REACHED! #${gatePos} + ${gateRoll} -> HOME BASE #57`
              : `MOVED! #${gatePos} + ${gateRoll} -> HOME STRETCH #${gateNext}`;

    const [sixCount, setSixCount] = useState<number>(0);
    const sixStep = useMemo(() => handleThreeSixes(sixCount, 6), [sixCount]);

    const greenStars = useMemo(() => getStarIndices('green', cc), [cc]);
    const [probeTile, setProbeTile] = useState<number>(greenStars[1] ?? 8);
    const isProbeStar = greenStars.includes(probeTile);

    const activeTab = RULES_TABS.find((t) => t.id === activeTabId) || RULES_TABS[0];

    return (
        <section id="sandbox" className="w-full max-w-7xl mx-auto px-6 py-10">
            <div className="flex flex-col gap-2 max-w-2xl mb-8">
                <span className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent font-bold">
                    // LIVE ENGINE SANDBOX
                </span>
                <h2 className="text-ludo-2xl font-extrabold uppercase tracking-tight text-ink-strong">
                    Deterministic Rules. Verify Live.
                </h2>
                <p className="text-ludo-sm text-ink-muted leading-relaxed">
                    Test-drive live calls directly against{' '}
                    <code className="font-mono text-accent">@3077/engine/core</code>.
                </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                <div className="lg:col-span-5 flex flex-col gap-2.5">
                    {RULES_TABS.map((tab) => {
                        const isActive = tab.id === activeTabId;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTabId(tab.id)}
                                className={`w-full text-left p-4 rounded-xl border transition-colors flex flex-col gap-1 cursor-pointer ${
                                    isActive
                                        ? 'border-accent bg-surface-panel'
                                        : 'border-line-soft bg-surface-recessed/60 hover:border-line-strong text-ink-muted'
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <span
                                        className={`text-ludo-sm font-bold uppercase tracking-wider ${
                                            isActive ? 'text-accent' : 'text-ink-strong'
                                        }`}
                                    >
                                        {tab.title}
                                    </span>
                                    <span className="font-mono text-ludo-xs text-ink-faint">{tab.code}</span>
                                </div>
                                <span className="text-ludo-xs text-ink-muted">{tab.subtitle}</span>
                            </button>
                        );
                    })}

                    <div className="p-4 rounded-xl border border-line-soft bg-surface-recessed flex items-center justify-between gap-4 mt-1">
                        <div>
                            <span className="text-ludo-xs uppercase font-bold text-ink-strong block">
                                Practice Live on the Board
                            </span>
                            <span className="text-ludo-xs text-ink-muted">
                                Launch an instant match against Pro AI bots.
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => onEnterArena({ startBotMatch: true })}
                            className="h-9 px-3.5 rounded-lg text-ludo-xs uppercase font-bold bg-accent text-accent-ink hover:brightness-110 transition-opacity cursor-pointer shrink-0"
                        >
                            Play vs AI
                        </button>
                    </div>
                </div>

                <div className="lg:col-span-7 desktop-card p-6 flex flex-col justify-between gap-5">
                    <div className="flex flex-col gap-4">
                        <div className="flex items-center justify-between border-b border-line-soft pb-3.5">
                            <span className="text-ludo-lg font-extrabold uppercase tracking-wide text-ink-strong">
                                {activeTab.title}
                            </span>
                            <span className="px-2.5 py-1 rounded-md text-ludo-xs font-mono font-semibold bg-surface-recessed text-accent border border-line-soft">
                                {activeTab.code}
                            </span>
                        </div>

                        <p className="text-ludo-sm text-ink-muted leading-relaxed">
                            {activeTab.explanation}
                        </p>

                        <div className="flex flex-col gap-2 p-4 rounded-xl bg-surface-recessed border border-line-soft text-ludo-xs">
                            <span className="font-bold uppercase tracking-wider text-ink-strong">
                                Engine Invariants
                            </span>
                            {activeTab.points.map((pt) => (
                                <div key={pt} className="flex items-center gap-2 text-ink-muted">
                                    <CheckGlyphIcon className="w-3.5 h-3.5 text-positive shrink-0" />
                                    <span>{pt}</span>
                                </div>
                            ))}
                        </div>

                        <div className="p-4 rounded-xl border border-accent/35 bg-surface-recessed/80 font-mono text-ludo-xs flex flex-col gap-3">
                            <div className="flex items-center justify-between">
                                <span className="text-ink-faint uppercase">Live Engine Evaluator</span>
                                <span className="text-positive font-semibold">@3077/engine</span>
                            </div>

                            {activeTabId === 'synergy' && (
                                <>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-ink-muted">ACTING SEAT:</span>
                                        {(['green', 'blue', 'red', 'yellow'] as const).map((c) => (
                                            <button
                                                key={c}
                                                type="button"
                                                onClick={() => setSynergyColor(c)}
                                                className={`px-2.5 py-1 rounded-md uppercase border cursor-pointer transition-colors ${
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
                                        TEAM {teamNum} ({synergyColor.toUpperCase()} + {teammate.toUpperCase()}) · AXIS: {cc[synergyColor]} / {cc[teammate]} · TRAP TRUCE: IMMUNE
                                    </div>
                                </>
                            )}

                            {activeTabId === 'gate' && (
                                <>
                                    <div className="flex flex-wrap items-center gap-3">
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-ink-muted">POS:</span>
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
                                            <span className="text-ink-muted">ROLL:</span>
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
                                        calculateNextPosition({gatePos}, {gateRoll}, &apos;green&apos;) -&gt; {gateOutcome}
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
                                            className="px-3 py-1.5 rounded-lg bg-accent text-accent-ink font-bold uppercase inline-flex items-center gap-1.5 cursor-pointer hover:brightness-110"
                                        >
                                            <DiceCubeIcon className="w-3.5 h-3.5" active />
                                            <span>Roll 6 ({sixCount}/{MAX_CONSECUTIVE_SIXES})</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setSixCount(0)}
                                            className="px-2.5 py-1.5 rounded-lg bg-surface-panel text-ink-muted border border-line-soft uppercase cursor-pointer"
                                        >
                                            Reset Streak
                                        </button>
                                    </div>
                                    <div className={sixStep.isThreeSixes ? 'text-warn font-semibold' : 'text-accent font-semibold'}>
                                        {sixStep.isThreeSixes
                                            ? 'isThreeSixes=true -> 3rd Six! Move forfeited & streak reset to 0.'
                                            : `handleThreeSixes(${sixCount}, 6) -> nextSixes=${sixStep.nextSixes}, bonusTurn=ACTIVE`}
                                    </div>
                                </>
                            )}

                            {activeTabId === 'captures' && (
                                <>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-ink-muted">PROBE CELL:</span>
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
                                        Tile #{probeTile} -&gt;{' '}
                                        {isProbeStar
                                            ? 'STAR SANCTUARY (0 captures possible)'
                                            : 'COMBAT TILE (Enemy captured to yard -1 + Bonus Roll)'}
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    <div className="pt-3.5 border-t border-line-soft flex items-center justify-between">
                        <span className="text-ludo-xs font-mono text-ink-faint">
                            VERIFIED IN @3077/ENGINE SUITE
                        </span>
                        <button
                            type="button"
                            onClick={() => onEnterArena()}
                            className="text-ludo-xs uppercase font-bold text-accent hover:underline cursor-pointer"
                        >
                            Return to Play Center
                        </button>
                    </div>
                </div>
            </div>
        </section>
    );
}
