'use client';

import React from 'react';
import type { GameState, PlayerColor } from '@3077/engine/types';
import type { Player } from '@/hooks/useGameEngine';
import type { SnakesVisualTheme } from './SnakesOverlaySvg';

interface SnakesStagingTrayProps {
    edge: 'top' | 'bottom';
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
    { hi: string; mid: string; deep: string; glow: string; rim: string; rimSoft: string }
> = {
    green: {
        hi: '#6ee7b7',
        mid: '#10b981',
        deep: '#065f46',
        glow: 'rgba(16, 185, 129, 0.65)',
        rim: 'rgba(16, 185, 129, 0.72)',
        rimSoft: 'rgba(16, 185, 129, 0.22)',
    },
    red: {
        hi: '#fca5a5',
        mid: '#ef4444',
        deep: '#7f1d1d',
        glow: 'rgba(239, 68, 68, 0.65)',
        rim: 'rgba(239, 68, 68, 0.72)',
        rimSoft: 'rgba(239, 68, 68, 0.22)',
    },
    yellow: {
        hi: '#fef08a',
        mid: '#eab308',
        deep: '#854d0e',
        glow: 'rgba(234, 179, 8, 0.65)',
        rim: 'rgba(234, 179, 8, 0.74)',
        rimSoft: 'rgba(234, 179, 8, 0.22)',
    },
    blue: {
        hi: '#93c5fd',
        mid: '#3b82f6',
        deep: '#1e3a8a',
        glow: 'rgba(59, 130, 246, 0.65)',
        rim: 'rgba(59, 130, 246, 0.74)',
        rimSoft: 'rgba(59, 130, 246, 0.22)',
    },
};

/**
 * Board-attached machined staging dock welded directly to the top (TL/TR) and
 * bottom (BL/BR) edges of the 10×10 Snakes chassis.
 *
 * - 1v1: renders a compact single socket for the 1 seated player on that edge.
 * - 4P: renders a dual socket with each socket rim color-coded to its player.
 * - Auto-hides completely once all seated players on that edge have entered the board (pos > 0).
 */
export const SnakesStagingTray: React.FC<SnakesStagingTrayProps> = ({
    edge,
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
    const seatedCorners = ([leftCorner, rightCorner] as const)
        .map((corner) => {
            const color = uiSlots[corner];
            const player = color ? players.find((p) => p.color === color) : undefined;
            if (!color || !player) return null;
            const pos = Number(gameState.positions?.[color]?.[0] ?? 0);
            return { corner, color, player, pos, isWaiting: pos <= 0 };
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    // Hide the tray completely once every seated player on this edge is on the board
    if (seatedCorners.length === 0 || seatedCorners.every((s) => !s.isWaiting)) {
        return null;
    }

    const isDual = seatedCorners.length > 1;

    return (
        <div
            className={`snakes-staging-tray snakes-tray-${theme} snakes-tray-${edge}${isDual ? ' is-dual' : ' is-single'}`}
            aria-label={`${edge} off-board token staging dock`}
        >
            {seatedCorners.map((slot, idx) => {
                const { corner, color, player, isWaiting } = slot;
                const pal = MARBLE_PALETTE[color];
                const isTurn = gameState.currentPlayer === color;
                const isMovable =
                    isWaiting &&
                    canInteract &&
                    isTurn &&
                    gameState.gamePhase === 'moving' &&
                    Number(gameState.diceValue) === 6 &&
                    (!myColor || myColor === color);

                return (
                    <React.Fragment key={corner}>
                        {isDual && idx === 1 && (
                            <span className="snakes-staging-divider" aria-hidden="true" />
                        )}
                        <div
                            className={`snakes-staging-socket snakes-socket-${color}${isWaiting ? ' has-marble' : ' is-empty'}${isMovable ? ' is-movable' : ''}`}
                            data-corner={corner}
                            style={
                                {
                                    '--socket-rim': pal.rim,
                                    '--socket-rim-soft': pal.rimSoft,
                                } as React.CSSProperties
                            }
                        >
                            {isWaiting && (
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
                                    aria-label={`${player.name} waiting to roll 6`}
                                    title={isMovable ? 'Tap to launch onto Tile 1' : `${player.name} · Roll 6 to enter`}
                                >
                                    <span className="snakes-marble-glint" aria-hidden="true" />
                                </button>
                            )}
                        </div>
                    </React.Fragment>
                );
            })}
        </div>
    );
};
