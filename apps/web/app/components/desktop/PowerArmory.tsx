'use client';

/**
 * PowerArmory.tsx — the single Q/W/E/R power control surface.
 *
 * `strip` docks above CommandDeckConsole (4P / 2v2, and 1v1 when the flank is
 * narrower than 196px). `grid` docks beside the local 1v1 commander.
 * The mobile `PowerInventoryDock` stays untouched in the board footer.
 */

import React, { useEffect, useState } from 'react';
import type { PlayerColor, PowerItem, PowerType } from '@3077/engine/types';
import {
    POWER_META,
    formatPowerCountdown,
    getPowerExpiryRingState,
} from '@3077/engine/powerDockLogic';
import { PowerEmblem } from '../PowerInventoryDock';
import { factionColorVar } from './character/characterVisuals';

const POWER_SLOTS: ReadonlyArray<{ type: PowerType; keycap: string }> = [
    { type: 'boost', keycap: 'Q' },
    { type: 'shield', keycap: 'W' },
    { type: 'teleport', keycap: 'E' },
    { type: 'nuke', keycap: 'R' },
];

export interface PowerArmoryProps {
    powers: PowerItem[];
    canUsePowers: boolean;
    targetingType: PowerType | null;
    onUsePower?: (type: PowerType) => void;
    variant: 'strip' | 'grid';
    color?: PlayerColor;
}

export function PowerArmory({
    powers,
    canUsePowers,
    targetingType,
    onUsePower,
    variant,
    color,
}: PowerArmoryProps) {
    const [now, setNow] = useState(() => Date.now());
    const hasPowers = powers.length > 0;

    useEffect(() => {
        if (!hasPowers) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [hasPowers]);

    const live = powers.filter((power) => power.expiresAt > now);
    const seatColor = color ? factionColorVar(color) : undefined;

    const slots = POWER_SLOTS.map(({ type, keycap }) => {
        const matching = live.filter((power) => power.type === type);
        const count = matching.length;
        const soonest = count > 0 ? Math.min(...matching.map((power) => power.expiresAt)) : 0;
        const ringState = count > 0 ? getPowerExpiryRingState(type, soonest, now) : null;
        const isArmed = targetingType === type;
        const eligible = count > 0 && canUsePowers;
        const meta = POWER_META[type];

        return (
            <button
                key={type}
                type="button"
                disabled={!eligible}
                onClick={() => onUsePower?.(type)}
                title={`${meta.title}: ${meta.summary}`}
                aria-label={`${meta.title}${count > 0 ? ` (${count} held)` : ''}`}
                data-armed={isArmed ? 'true' : 'false'}
                className={
                    variant === 'strip'
                        ? `power-armory-slot flex-1 min-w-0 h-9 px-2 rounded-lg border flex items-center justify-center gap-1.5 transition-colors ${
                              isArmed
                                  ? 'bg-warn/15 border-warn cursor-pointer'
                                  : eligible
                                    ? 'bg-surface-recessed border-accent hover:bg-surface-hover cursor-pointer'
                                    : 'bg-surface-recessed/40 border-line-soft opacity-45 cursor-not-allowed'
                          }`
                        : `power-armory-card min-w-0 overflow-hidden p-2 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                              isArmed
                                  ? 'bg-warn/15 border-warn cursor-pointer'
                                  : eligible
                                    ? 'bg-surface-recessed border-accent hover:bg-surface-hover cursor-pointer'
                                    : 'bg-surface-recessed/40 border-line-soft opacity-45 cursor-not-allowed'
                          }`
                }
                style={{
                    borderColor: isArmed || eligible ? undefined : seatColor,
                }}
            >
                <span className="w-5 h-5 flex items-center justify-center shrink-0">
                    <PowerEmblem type={type} size="dock" />
                </span>

                <span className="flex flex-col items-start min-w-0 flex-1">
                    <span className="block w-full text-ludo-xs font-bold uppercase text-ink-strong truncate">
                        {meta.title}
                    </span>
                    {variant === 'grid' && (
                        <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                            {count > 0 && ringState
                                ? `x${count} · ${formatPowerCountdown(ringState.remainingMs)}`
                                : `x${count}`}
                        </span>
                    )}
                    {variant === 'strip' && count > 1 && (
                        <span className="text-ludo-xs font-mono text-ink-faint tabular-nums leading-none">
                            x{count}
                        </span>
                    )}
                </span>

                <span className={`keycap-badge shrink-0 ${eligible ? 'keycap-badge-active' : ''}`}>
                    {keycap}
                </span>
            </button>
        );
    });

    if (variant === 'strip') {
        return (
            <div className="power-armory-strip w-full max-w-xl mx-auto shrink-0 flex items-center gap-1.5">
                {slots}
            </div>
        );
    }

    return <div className="power-armory-grid grid grid-cols-2 gap-2">{slots}</div>;
}

export default PowerArmory;
