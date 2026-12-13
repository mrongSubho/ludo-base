'use client';

import React, { useMemo, useState } from 'react';
import type { GameState, PlayerColor } from '@3077/engine/types';
import type { Player } from '@/hooks/useGameEngine';
import type { AnimationBarrier } from '@3077/engine/animationBarrier';
import { SNAKES_SERPENTS, buildSnakesGridTiles } from '@3077/engine/engine/snakes';
import { SnakesOverlaySvg, type SnakesVisualTheme } from './SnakesOverlaySvg';
import { SnakesTokenLayer } from './SnakesTokenLayer';
import { SnakesStagingTray } from './SnakesStagingTray';

interface SnakesBoardProps {
    squarePx?: number;
    players: Player[];
    uiSlots: Record<string, PlayerColor | null>;
    gameState: GameState;
    myColor?: PlayerColor;
    spectatorMode?: boolean;
    isPassAndPlay?: boolean;
    playerCount?: '1v1' | '4P' | '2v2';
    canInteract: boolean;
    theme: SnakesVisualTheme;
    onTokenClick: (color: PlayerColor, tokenIndex: number) => void;
    animationBarrier?: AnimationBarrier | null;
}

export const SnakesBoard: React.FC<SnakesBoardProps> = ({
    squarePx,
    players,
    uiSlots,
    gameState,
    myColor,
    spectatorMode = false,
    isPassAndPlay = false,
    playerCount = '4P',
    canInteract,
    theme,
    onTokenClick,
    animationBarrier,
}) => {
    const tiles = useMemo(() => buildSnakesGridTiles(), []);
    const [activeLinkId, setActiveLinkId] = useState<string | null>(null);

    // Snakes become visibly agitated whenever any on-board token sits 1..3 tiles ahead of their head
    const agitatedSnakeIds = useMemo(() => {
        const set = new Set<string>();
        const activeTiles: number[] = [];
        for (const p of players) {
            const tile = Number(gameState.positions?.[p.color]?.[0] ?? 0);
            if (tile > 0 && tile < 100) activeTiles.push(tile);
        }
        for (const s of SNAKES_SERPENTS) {
            if (activeTiles.some((t) => s.from - t >= 1 && s.from - t <= 3)) {
                set.add(s.id);
            }
        }
        return set;
    }, [players, gameState.positions]);

    const sizeStyle: React.CSSProperties = squarePx
        ? { width: `${squarePx}px`, height: `${squarePx}px` }
        : {};

    return (
        <div
            className={`snakes-chassis snakes-theme-${theme}`}
            style={sizeStyle}
            data-board-variant="snakes10"
        >
            {/* Top-attached staging dock (TL / TR) — auto-hides once entered */}
            <SnakesStagingTray
                edge="top"
                leftCorner="TL"
                rightCorner="TR"
                uiSlots={uiSlots}
                players={players}
                gameState={gameState}
                myColor={myColor}
                canInteract={canInteract}
                theme={theme}
                onTokenClick={onTokenClick}
            />

            <div className="snakes-bezel">
                <div className="snakes-grid" role="grid" aria-label="10 by 10 Snakes and Ladders board">
                    {tiles.map((cell) => {
                        const isStart = cell.tile === 1;
                        const isFinish = cell.tile === 100;
                        const isLadderStart = cell.jump?.kind === 'ladder';
                        const isSnakeHead = cell.jump?.kind === 'snake';
                        const isSnakeThreat =
                            isSnakeHead && cell.jump ? agitatedSnakeIds.has(cell.jump.id) : false;

                        return (
                            <div
                                key={cell.tile}
                                role="gridcell"
                                className={[
                                    'snakes-tile',
                                    cell.isAlt ? 'is-alt' : 'is-base',
                                    isStart ? 'is-start' : '',
                                    isFinish ? 'is-finish' : '',
                                    isLadderStart ? 'is-ladder-foot' : '',
                                    isSnakeHead ? 'is-snake-head' : '',
                                    isSnakeThreat ? 'is-snake-threat' : '',
                                ]
                                    .filter(Boolean)
                                    .join(' ')}
                                data-tile={cell.tile}
                            >
                                <span className="snakes-tile-num">{cell.tile}</span>

                                {isStart && (
                                    <span className="snakes-tile-tag snakes-start-tag" aria-hidden="true">
                                        START
                                    </span>
                                )}

                                {isFinish && (
                                    <span className="snakes-finish-crown" aria-hidden="true">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M5 20V5l13 4.5L5 14" />
                                            <path d="M3 20h6" />
                                        </svg>
                                    </span>
                                )}

                                {!isFinish && !isStart && (
                                    <span
                                        className={`snakes-flow-arrow is-${cell.flow}`}
                                        aria-hidden="true"
                                    />
                                )}
                            </div>
                        );
                    })}

                    <SnakesOverlaySvg
                        theme={theme}
                        activeLinkId={activeLinkId}
                        agitatedSnakeIds={agitatedSnakeIds}
                    />

                    <SnakesTokenLayer
                        players={players}
                        gameState={gameState}
                        myColor={myColor}
                        spectatorMode={spectatorMode}
                        isPassAndPlay={isPassAndPlay}
                        playerCount={playerCount}
                        canInteract={canInteract}
                        onTokenClick={onTokenClick}
                        onActiveLinkChange={setActiveLinkId}
                        animationBarrier={animationBarrier}
                    />
                </div>
            </div>

            {/* Bottom-attached staging dock (BL / BR) — auto-hides once entered */}
            <SnakesStagingTray
                edge="bottom"
                leftCorner="BL"
                rightCorner="BR"
                uiSlots={uiSlots}
                players={players}
                gameState={gameState}
                myColor={myColor}
                canInteract={canInteract}
                theme={theme}
                onTokenClick={onTokenClick}
            />
        </div>
    );
};

export default SnakesBoard;
