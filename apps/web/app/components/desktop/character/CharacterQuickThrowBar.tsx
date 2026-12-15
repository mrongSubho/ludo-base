'use client';

import React from 'react';
import type { PlayerColor } from '@3077/engine/types';
import type { ProjectileId } from '@3077/tokens/emotes';

interface CharacterQuickThrowBarProps {
    targetColor: PlayerColor;
    targetName: string;
    variant: 'inline' | 'popover';
    onThrow: (toColor: PlayerColor, projectileId: ProjectileId) => void;
    onClose?: () => void;
}

const THROW_ITEMS: ReadonlyArray<{
    id: ProjectileId;
    label: string;
    title: string;
}> = [
    { id: 'emp-bomb', label: 'EMP', title: 'Throw EMP Bomb' },
    { id: 'holo-ghost', label: 'GHOST', title: 'Throw Holo-Ghost' },
    { id: 'cryo-balloon', label: 'CRYO', title: 'Throw Cryo Balloon' },
    { id: 'plasma-pie', label: 'PIE', title: 'Throw Plasma Pie' },
];

function ThrowGlyph({ id }: { id: ProjectileId }) {
    switch (id) {
        case 'emp-bomb':
            return (
                <svg viewBox="0 0 24 24" className="w-4 h-4 text-accent" fill="none" aria-hidden="true">
                    <path d="M13 2L4.5 13H11.5L10.5 22L19.5 11H12.5L13 2Z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                </svg>
            );
        case 'holo-ghost':
            return (
                <svg viewBox="0 0 24 24" className="w-4 h-4 text-ink-strong" fill="none" aria-hidden="true">
                    <path d="M5 20V11a7 7 0 0 1 14 0v9l-3-2.5L12 20l-4-2.5L5 20Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                    <circle cx="9.5" cy="11" r="1.2" fill="currentColor" />
                    <circle cx="14.5" cy="11" r="1.2" fill="currentColor" />
                </svg>
            );
        case 'cryo-balloon':
            return (
                <svg viewBox="0 0 24 24" className="w-4 h-4 text-accent" fill="none" aria-hidden="true">
                    <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    <circle cx="12" cy="12" r="2.2" fill="currentColor" />
                </svg>
            );
        case 'plasma-pie':
            return (
                <svg viewBox="0 0 24 24" className="w-4 h-4 text-warn" fill="none" aria-hidden="true">
                    <path d="M4 14h16l-1.5 5H5.5L4 14Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                    <path d="M5 14c1.5-4.5 12.5-4.5 14 0" stroke="currentColor" strokeWidth="1.8" />
                    <circle cx="12" cy="7.5" r="1.8" fill="currentColor" />
                </svg>
            );
    }
}

export function CharacterQuickThrowBar({
    targetColor,
    targetName,
    variant,
    onThrow,
    onClose,
}: CharacterQuickThrowBarProps) {
    if (variant === 'inline') {
        return (
            <div
                className="desktop-card p-2 w-full shrink-0"
                aria-label={`Throw reaction at ${targetName}`}
            >
                <div className="grid grid-cols-4 gap-1.5">
                    {THROW_ITEMS.map((item) => (
                        <button
                            key={item.id}
                            type="button"
                            data-press="tactile"
                            title={`${item.title} at ${targetName}`}
                            onClick={() => onThrow(targetColor, item.id)}
                            className="py-2 px-1 rounded-lg bg-surface-recessed/80 hover:bg-surface-hover border border-line-soft hover:border-line-strong flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer"
                        >
                            <ThrowGlyph id={item.id} />
                            <span className="text-ludo-xs font-mono font-semibold text-ink-muted leading-none">
                                {item.label}
                            </span>
                        </button>
                    ))}
                </div>
            </div>
        );
    }

    return (
        <div
            role="menu"
            aria-label={`Throw reaction at ${targetName}`}
            className="desktop-card p-1.5 flex items-center gap-1 shadow-xl z-40"
        >
            {THROW_ITEMS.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    title={`${item.title} at ${targetName}`}
                    onClick={() => {
                        onThrow(targetColor, item.id);
                        onClose?.();
                    }}
                    className="w-9 h-9 rounded-lg bg-surface-recessed hover:bg-surface-hover border border-line-soft hover:border-accent flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer"
                >
                    <ThrowGlyph id={item.id} />
                    <span className="text-ludo-xs font-mono text-ink-faint leading-none">
                        {item.label}
                    </span>
                </button>
            ))}
        </div>
    );
}

export default CharacterQuickThrowBar;
