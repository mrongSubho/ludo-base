'use client';

import React from 'react';
import type { GameState, PlayerColor } from '@/lib/types';
import type { Player } from '@/hooks/useGameEngine';
import type { SnakesVisualTheme } from './SnakesOverlaySvg';

interface SnakesStagingTrayProps {
    leftCorner: 'TL' | 'BL';
    rightCorner: 'TR' | 'BR';
    uiSlots: Record<string, PlayerColor | null>;
    players: Player[];
    gameState: GameState;
    myColor?: PlayerColor;
    canInteract: boolean;
    theme: SnakesVisualTheme;
    onTokenClick: (color: PlayerColor, tokenIndex: number) => void;
}

const MARBLE_PALETTE: Record<
    PlayerColor,
    { hi: string; mid: string; deep: string; glow: string }
> = {
    green: {
        hi: '#6ee7b7',
        mid: '#10b981',
        deep: '#065f46',
        glow: 'rgba(16, 185, 129, 0.65)',
    },
    red: {
        hi: '#fca5a5',
        mid: '#ef4444',
        deep: '#7f1d1d',
        glow: 'rgba(239, 68, 68, 0.65)',
    },
    yellow: {
        hi: '#fef08a',
        mid: '#eab308',
        deep: '#854d0e',
        glow: 'rgba(234, 179, 8, 0.65)',
    },
    blue: {
        hi: '#93c5fd',
        mid: '#3b82f6',
        deep: '#1e3a8a',
        glow: 'rgba(59, 130, 246, 0.65)',
    },
};

/**
 * Dual-socket machined staging pill tray sitting between TL/TR and BL/BR avatars.
 * Holds un-entered (pos === 0) player marbles until they roll a 6 to launch onto Tile 1.
 */
export const SnakesStagingTray: React.FC<SnakesStagingTrayProps> = ({
    leftCorner,
    rightCorner,
    uiSlots,
    players,
    gameState,
    myColor,
    canInteract,
    theme,
    onTokenClick,
}) => {
    const renderSocket = (corner: 'TL' | 'TR' | 'BL' | 'BR') => {
        const color = uiSlots[corner];
        const player = color ? players.find((p) => p.color === color) : undefined;
        const pos = color ? Number(gameState.positions?.[color]?.[0] ?? 0) : -1;
        const isWaiting = Boolean(player && pos <= 0);
        const isTurn = Boolean(color && gameState.currentPlayer === color);
        const isMovable =
            isWaiting &&
            canInteract &&
            isTurn &&
            gameState.gamePhase === 'moving' &&
            Number(gameState.diceValue) === 6 &&
            (!myColor || myColor === color);

        const pal = color ? MARBLE_PALETTE[color] : null;

        return (
            <div
                key={corner}
                className={`snakes-staging-socket${isWaiting ? ' has-marble' : ' is-empty'}${isMovable ? ' is-movable' : ''}`}
                data-corner={corner}
            >
                {isWaiting && color && pal && (
                    <button
                        type="button"
                        className={`snakes-staging-marble snakes-marble-${color}${isMovable ? ' is-movable' : ''}`}
                        style={
                            {
                                '--marble-hi': pal.hi,
                                '--marble-mid': pal.mid,
                                '--marble-deep': pal.deep,
                                '--marble-glow': pal.glow,
                            } as React.CSSProperties
                        }
                        onClick={() => {
                            if (isMovable) onTokenClick(color, 0);
                        }}
                        disabled={!isMovable}
                        aria-label={`${player?.name ?? color} waiting to roll 6`}
                        title={isMovable ? 'Tap to launch onto Tile 1' : `${player?.name ?? color} · Roll 6 to enter`}
                    >
                        <span className="snakes-marble-glint" aria-hidden="true" />
                    </button>
                )}
            </div>
        );
    };

    return (
        <div
            className={`snakes-staging-tray snakes-tray-${theme}`}
            aria-label={`${leftCorner} and ${rightCorner} staging bay`}
        >
            {renderSocket(leftCorner)}
            <span className="snakes-staging-divider" aria-hidden="true" />
            {renderSocket(rightCorner)}
        </div>
    );
};
