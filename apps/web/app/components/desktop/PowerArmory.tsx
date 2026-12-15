'use client';

import React, { useEffect, useState } from 'react';
import type { PowerItem, PowerType } from '@3077/engine/types';
import {
    POWER_META,
    formatPowerCountdown,
    getPowerExpiryRingState,
} from '@3077/engine/powerDockLogic';
import { PowerEmblem } from '../PowerInventoryDock';
import { OverdriveBoltIcon } from '../icons';

export interface PowerArmoryProps {
    variant: 'strip' | 'grid';
    items: PowerItem[];
    canUsePowers: boolean;
    targetingType: PowerType | null;
    onUsePower?: (type: PowerType) => void;
    readOnly?: boolean;
}

const POWER_SLOTS: ReadonlyArray<{ type: PowerType; shortLabel: string; keycap: string }> = [
    { type: 'boost', shortLabel: 'BOOST', keycap: 'Q' },
    { type: 'shield', shortLabel: 'SHIELD', keycap: 'W' },
    { type: 'teleport', shortLabel: 'TELEPORT', keycap: 'E' },
    { type: 'nuke', shortLabel: 'NUKE', keycap: 'R' },
];

export function PowerArmory({
    variant,
    items,
    canUsePowers,
    targetingType,
    onUsePower,
    readOnly = false,
}: PowerArmoryProps) {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        if (items.length === 0) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [items.length]);

    const activePowers = items.filter((p) => p.expiresAt > now);

    if (variant === 'strip') {
        return (
            <div
                className="desktop-card px-2.5 py-1.5 flex items-center justify-between gap-2 w-full max-w-xl mx-auto shrink-0"
                aria-label="Power Armory"
            >
                <div className="flex items-center gap-1.5 shrink-0 pr-1 border-r border-line-soft">
                    <OverdriveBoltIcon className="w-3.5 h-3.5 text-accent" active />
                    <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted hidden xl:inline">
                        {targetingType ? `ARMED: ${targetingType}` : 'Armory'}
                    </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5 flex-1 min-w-0">
                    {POWER_SLOTS.map(({ type, shortLabel, keycap }) => {
                        const matching = activePowers.filter((p) => p.type === type);
                        const count = matching.length;
                        const soonest = count > 0 ? Math.min(...matching.map((p) => p.expiresAt)) : 0;
                        const ringState = count > 0 ? getPowerExpiryRingState(type, soonest, now) : null;
                        const isArmed = targetingType === type;
                        const hasCard = count > 0;
                        const eligible = !readOnly && hasCard && canUsePowers;
                        const meta = POWER_META[type];

                        return (
                            <button
                                key={type}
                                type="button"
                                disabled={!eligible}
                                onClick={() => onUsePower?.(type)}
                                title={`${meta.title}: ${meta.summary}`}
                                className={`h-8 px-2 rounded-lg border flex items-center justify-between gap-1.5 min-w-0 overflow-hidden transition-colors ${
                                    isArmed
                                        ? 'bg-warn/15 border-warn cursor-pointer'
                                        : eligible
                                          ? 'bg-surface-recessed border-accent hover:bg-surface-hover cursor-pointer'
                                          : 'bg-surface-recessed/50 border-line-soft opacity-50 cursor-not-allowed'
                                }`}
                            >
                                <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                                    <span className="w-4 h-4 flex items-center justify-center shrink-0">
                                        <PowerEmblem type={type} size="dock" />
                                    </span>
                                    <span className="text-ludo-xs font-mono font-bold text-ink-strong truncate">
                                        {shortLabel}
                                    </span>
                                    <span className="text-ludo-xs font-mono text-ink-faint tabular-nums shrink-0">
                                        {hasCard && ringState
                                            ? `x${count}·${formatPowerCountdown(ringState.remainingMs)}`
                                            : `x${count}`}
                                    </span>
                                </div>
                                <span
                                    className={`keycap-badge shrink-0 ${
                                        eligible ? 'keycap-badge-active' : ''
                                    }`}
                                >
                                    {keycap}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }

    // 2×2 Grid variant docked cleanly BELOW local commander nameplate in 1v1 Plan C (flank >= 196px)
    return (
        <div
            className="desktop-card p-2.5 flex flex-col gap-2 w-full shrink-0"
            aria-label="Power Armory"
        >
            <div className="flex items-center justify-between border-b border-line-soft pb-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                    <OverdriveBoltIcon className="w-3.5 h-3.5 text-accent shrink-0" active />
                    <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong truncate">
                        Power Armory
                    </span>
                </div>
                <span className="text-ludo-xs font-mono text-accent tabular-nums shrink-0">
                    {targetingType ? targetingType.toUpperCase() : `${activePowers.length} HELD`}
                </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
                {POWER_SLOTS.map(({ type, shortLabel, keycap }) => {
                    const matching = activePowers.filter((p) => p.type === type);
                    const count = matching.length;
                    const soonest = count > 0 ? Math.min(...matching.map((p) => p.expiresAt)) : 0;
                    const ringState = count > 0 ? getPowerExpiryRingState(type, soonest, now) : null;
                    const isArmed = targetingType === type;
                    const hasCard = count > 0;
                    const eligible = !readOnly && hasCard && canUsePowers;
                    const meta = POWER_META[type];

                    return (
                        <button
                            key={type}
                            type="button"
                            disabled={!eligible}
                            onClick={() => onUsePower?.(type)}
                            title={`${meta.title}: ${meta.summary}`}
                            className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-1 min-w-0 overflow-hidden transition-colors ${
                                isArmed
                                    ? 'bg-warn/15 border-warn cursor-pointer'
                                    : eligible
                                      ? 'bg-surface-recessed border-accent hover:bg-surface-hover cursor-pointer'
                                      : 'bg-surface-recessed/55 border-line-soft opacity-55 cursor-not-allowed'
                            }`}
                        >
                            <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                                <span className="w-4 h-4 flex items-center justify-center shrink-0">
                                    <PowerEmblem type={type} size="dock" />
                                </span>
                                <div className="flex flex-col items-start min-w-0 overflow-hidden leading-tight">
                                    <span className="text-ludo-xs font-bold uppercase text-ink-strong truncate w-full">
                                        {shortLabel}
                                    </span>
                                    <span className="text-ludo-xs font-mono text-ink-faint tabular-nums truncate w-full">
                                        {hasCard && ringState
                                            ? `x${count} · ${formatPowerCountdown(ringState.remainingMs)}`
                                            : `x${count}`}
                                    </span>
                                </div>
                            </div>
                            <span
                                className={`keycap-badge shrink-0 ${
                                    eligible ? 'keycap-badge-active' : ''
                                }`}
                            >
                                {keycap}
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

export default PowerArmory;
