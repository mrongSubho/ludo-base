'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildPathCellsDynamic, type ColorCorner, type Corner } from '@3077/engine/boardLayout';
import { getBoardProfile, resolveBoardVariant } from '@3077/engine/core';
import { INITIAL_GAME_STATE } from '@3077/engine/gameLogic';
import { SNAKES_JUMP_MAP } from '@3077/engine/engine/snakes';
import type { BoardVariant, GameState, PlayerColor, SnakesJumpEvent } from '@3077/engine/types';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import type { Player } from '@/hooks/useGameEngine';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { BoardGrid } from '../BoardGrid';
import { HomeBlock } from '../BoardHome';
import { BoardTokens } from '../BoardTokens';
import { SnakesBoard } from '../snakes/SnakesBoard';
import type { SnakesVisualTheme } from '../snakes/SnakesOverlaySvg';
import { DiceCubeIcon } from '../icons';

export interface DesktopArenaShowcaseProps {
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    matchType: '1v1' | '2v2' | '4P';
    theme?: string;
    tokenStyle?: 'orb' | 'chess';
    size?: 'compact' | 'hero';
}

type ShowcaseViewMode = '3d' | 'top';

const SHOWCASE_COLOR_CORNER: ColorCorner = {
    green: 'BL',
    yellow: 'TL',
    blue: 'TR',
    red: 'BR',
};

const ALL_COLORS: readonly PlayerColor[] = ['green', 'yellow', 'blue', 'red'];

const NOOP_TOKEN_CLICK = () => {};

function buildShowcasePlayers(matchType: '1v1' | '2v2' | '4P'): Player[] {
    if (matchType === '1v1') {
        return [
            { name: 'Vanguard', level: 18, avatar: '', color: 'green', position: 'bottom-left', isAi: true },
            { name: 'Cipher', level: 21, avatar: '', color: 'blue', position: 'top-right', isAi: true },
        ];
    }
    return [
        { name: 'Vanguard', level: 18, avatar: '', color: 'green', position: 'bottom-left', isAi: true },
        { name: 'Helios', level: 15, avatar: '', color: 'yellow', position: 'top-left', isAi: true },
        { name: 'Cipher', level: 21, avatar: '', color: 'blue', position: 'top-right', isAi: true },
        { name: 'Nova', level: 19, avatar: '', color: 'red', position: 'bottom-right', isAi: true },
    ];
}

function buildShowcaseUiSlots(matchType: '1v1' | '2v2' | '4P'): Record<Corner, PlayerColor | null> {
    if (matchType === '1v1') {
        return { BL: 'green', TR: 'blue', TL: null, BR: null };
    }
    return { BL: 'green', TL: 'yellow', TR: 'blue', BR: 'red' };
}

function createShowcaseState(
    gameMode: DesktopArenaShowcaseProps['gameMode'],
    matchType: DesktopArenaShowcaseProps['matchType'],
    boardVariant: BoardVariant,
): GameState {
    const profile = getBoardProfile(boardVariant);

    if (boardVariant === 'snakes10') {
        return {
            ...INITIAL_GAME_STATE,
            matchId: `showcase-snakes-${matchType}`,
            gameMode: 'snakes',
            boardVariant: 'snakes10',
            playerCount: matchType,
            status: 'playing',
            isStarted: true,
            currentPlayer: 'green',
            diceValue: null,
            gamePhase: 'rolling',
            lastSnakesJump: null,
            positions:
                matchType === '1v1'
                    ? { green: [19], blue: [34], yellow: [0], red: [0] }
                    : { green: [19], blue: [16], yellow: [29], red: [34] },
        };
    }

    if (boardVariant === 'mini11_1v1') {
        const isCtf = gameMode === 'ctf';
        return {
            ...INITIAL_GAME_STATE,
            matchId: `showcase-mini11-${gameMode}`,
            gameMode,
            boardVariant: 'mini11_1v1',
            playerCount: '1v1',
            status: 'playing',
            isStarted: true,
            currentPlayer: 'green',
            diceValue: null,
            gamePhase: 'rolling',
            positions: {
                green: [4, -1],
                blue: [22, -1],
                yellow: [-1, -1],
                red: [-1, -1],
            },
            powerTiles: [],
            ctfState: isCtf
                ? {
                      tileIndex: 11,
                      carrier: null,
                      status: 'ground',
                      stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                      totalSteals: 0,
                      lastEvent: null,
                  }
                : null,
        };
    }

    // Standard 15×15 board (Power, Classic, Quicky 2v2/4P, CTF 2v2/4P)
    const isQuicky = gameMode === 'quicky';
    const isPower = gameMode === 'power';
    const isCtf = gameMode === 'ctf';
    const is1v1 = matchType === '1v1';

    const positions: Record<PlayerColor, number[]> = isQuicky
        ? is1v1
            ? { green: [38, -1], blue: [12, -1], yellow: [-1, -1], red: [-1, -1] }
            : { green: [38, -1], yellow: [50, -1], blue: [12, -1], red: [25, -1] }
        : is1v1
          ? {
                green: [38, 45, -1, -1],
                blue: [12, 19, -1, -1],
                yellow: [-1, -1, -1, -1],
                red: [-1, -1, -1, -1],
            }
          : {
                green: [38, -1, -1, -1],
                yellow: [51, -1, -1, -1],
                blue: [13, -1, -1, -1],
                red: [26, -1, -1, -1],
            };

    const powerIndices = [4, 10, 17, 23, 30, 43];
    const powerTiles = isPower
        ? powerIndices
              .map((idx) => profile.sharedPath[idx])
              .filter((pt): pt is { r: number; c: number } => Boolean(pt))
              .map((pt) => ({ r: pt.r, c: pt.c }))
        : [];

    return {
        ...INITIAL_GAME_STATE,
        matchId: `showcase-std-${gameMode}-${matchType}`,
        gameMode,
        boardVariant: 'standard',
        playerCount: matchType,
        status: 'playing',
        isStarted: true,
        currentPlayer: 'green',
        diceValue: null,
        gamePhase: 'rolling',
        positions,
        powerTiles,
        activeShields: isPower ? [{ color: 'green', tokenIdx: 0 }] : [],
        ctfState: isCtf
            ? {
                  tileIndex: 18,
                  carrier: null,
                  status: 'ground',
                  stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                  totalSteals: 0,
                  lastEvent: null,
              }
            : null,
    };
}

export function DesktopArenaShowcase({
    gameMode,
    matchType,
    theme = '3077',
    size = 'compact',
}: DesktopArenaShowcaseProps) {
    const reduced = useReducedMotion();
    const stageRef = useRef<HTMLDivElement>(null);
    const rollTimerRef = useRef<number | null>(null);
    const clearDiceTimerRef = useRef<number | null>(null);

    const [viewMode, setViewMode] = useState<ShowcaseViewMode>('3d');
    const [isRolling, setIsRolling] = useState(false);
    const [lastRoll, setLastRoll] = useState<number>(6);
    const [boardSquarePx, setBoardSquarePx] = useState<number>(size === 'hero' ? 420 : 356);
    const [tiltOffset, setTiltOffset] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });

    const boardVariant = useMemo(
        () => resolveBoardVariant(gameMode, matchType),
        [gameMode, matchType],
    );
    const profile = useMemo(() => getBoardProfile(boardVariant), [boardVariant]);
    const pathCells = useMemo(
        () => (boardVariant === 'snakes10' ? [] : buildPathCellsDynamic(SHOWCASE_COLOR_CORNER, boardVariant)),
        [boardVariant],
    );
    const players = useMemo(() => buildShowcasePlayers(matchType), [matchType]);
    const uiSlots = useMemo(() => buildShowcaseUiSlots(matchType), [matchType]);
    const activeSeatColors = useMemo(() => players.map((p) => p.color), [players]);

    const [demoState, setDemoState] = useState<GameState>(() =>
        createShowcaseState(gameMode, matchType, boardVariant),
    );

    // Sync showcase board immediately whenever user switches ruleset or formation
    useEffect(() => {
        if (rollTimerRef.current) window.clearTimeout(rollTimerRef.current);
        if (clearDiceTimerRef.current) window.clearTimeout(clearDiceTimerRef.current);
        setIsRolling(false);
        setDemoState(createShowcaseState(gameMode, matchType, boardVariant));
    }, [gameMode, matchType, boardVariant]);

    useEffect(() => {
        return () => {
            if (rollTimerRef.current) window.clearTimeout(rollTimerRef.current);
            if (clearDiceTimerRef.current) window.clearTimeout(clearDiceTimerRef.current);
        };
    }, []);

    // Responsive square sizing so the tilted 3D board always fits cleanly with breathing room
    useEffect(() => {
        const el = stageRef.current;
        if (!el) return;

        const updateSize = () => {
            const w = el.clientWidth || 520;
            const h = el.clientHeight || 420;
            const maxDim = Math.min(w * 0.78, h * 0.94);
            const cap = size === 'hero' ? 460 : 400;
            const floor = size === 'hero' ? 300 : 268;
            setBoardSquarePx(Math.round(Math.max(floor, Math.min(cap, maxDim))));
        };

        updateSize();
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
        ro?.observe(el);
        return () => ro?.disconnect();
    }, [size]);

    const handlePointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (reduced || viewMode !== '3d') return;
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
            const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
            setTiltOffset({
                rx: -ny * 7,
                ry: nx * 8,
            });
        },
        [reduced, viewMode],
    );

    const handlePointerLeave = useCallback(() => {
        setTiltOffset({ rx: 0, ry: 0 });
    }, []);

    const handleTestRoll = useCallback(() => {
        if (isRolling) return;
        getSoundEngine().play('ui_click');
        setIsRolling(true);

        const rollVal = Math.floor(Math.random() * 6) + 1;
        setLastRoll(rollVal);

        const delay = reduced ? 80 : 280;
        rollTimerRef.current = window.setTimeout(() => {
            setDemoState((prev) => {
                const actor = activeSeatColors.includes(prev.currentPlayer)
                    ? prev.currentPlayer
                    : activeSeatColors[0];
                const actorIdx = activeSeatColors.indexOf(actor);
                const nextActor = activeSeatColors[(actorIdx + 1) % activeSeatColors.length];

                if (prev.boardVariant === 'snakes10') {
                    const currentTile = Math.max(1, Number(prev.positions[actor]?.[0] ?? 1));
                    let landed = currentTile + rollVal;
                    if (landed >= 99) {
                        landed = 1 + ((landed - 99) % 18);
                    }
                    const link = SNAKES_JUMP_MAP.get(landed);
                    const finalTile = link ? link.to : landed;
                    const jumpEvent: SnakesJumpEvent = {
                        color: actor,
                        fromPos: currentTile,
                        dice: rollVal,
                        landedTile: landed,
                        finalTile,
                        kind: link ? link.kind : 'walk',
                        linkId: link?.id ?? null,
                    };
                    return {
                        ...prev,
                        currentPlayer: nextActor,
                        diceValue: rollVal,
                        lastSnakesJump: jumpEvent,
                        positions: {
                            ...prev.positions,
                            [actor]: [finalTile],
                        },
                        lastUpdate: Date.now(),
                    };
                }

                // Standard 15×15 & Mini 11×11 track step animation
                const nextProfile = getBoardProfile(prev.boardVariant);
                const prevTokens = [...(prev.positions[actor] ?? [-1, -1, -1, -1])];
                const movingIdx = prevTokens.findIndex((p) => p >= 0 && p < nextProfile.pathLen);
                const targetIdx = movingIdx >= 0 ? movingIdx : 0;
                const currentPos = prevTokens[targetIdx];
                const startIdx = nextProfile.cornerSlots[SHOWCASE_COLOR_CORNER[actor]].startIdx;
                const nextPos =
                    currentPos < 0
                        ? startIdx
                        : (currentPos + rollVal) % nextProfile.pathLen;
                prevTokens[targetIdx] = nextPos;

                return {
                    ...prev,
                    currentPlayer: nextActor,
                    diceValue: rollVal,
                    positions: {
                        ...prev.positions,
                        [actor]: prevTokens,
                    },
                    lastUpdate: Date.now(),
                };
            });

            setIsRolling(false);
            clearDiceTimerRef.current = window.setTimeout(() => {
                setDemoState((cur) => ({ ...cur, diceValue: null }));
            }, 1350);
        }, delay);
    }, [isRolling, reduced, activeSeatColors]);

    const snakesTheme: SnakesVisualTheme =
        theme === 'light' || theme === 'daybreak'
            ? 'daybreak'
            : theme === 'retro'
              ? 'retro'
              : '3077';

    const baseRotateX = viewMode === '3d' ? (boardVariant === 'snakes10' ? 42 : 46) : 0;
    const baseRotateZ = viewMode === '3d' ? (boardVariant === 'snakes10' ? -14 : -22) : 0;
    const baseScale = viewMode === '3d' ? 0.94 : 0.9;

    const planeTransform =
        viewMode === '3d'
            ? `rotateX(${(baseRotateX + tiltOffset.rx).toFixed(2)}deg) rotateY(${tiltOffset.ry.toFixed(2)}deg) rotateZ(${baseRotateZ}deg) scale(${baseScale})`
            : `rotateX(0deg) rotateY(0deg) rotateZ(0deg) scale(${baseScale})`;

    const heightClass =
        size === 'hero' ? 'h-[430px] lg:h-[500px]' : 'h-[360px] xl:h-[430px]';

    return (
        <div
            ref={stageRef}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            className={`arena-3d-viewport relative w-full ${heightClass} flex flex-col items-center justify-center select-none`}
        >
            {/* Subtle Ambient Under-Glow anchored to theme accent */}
            <div className="arena-3d-ambient-glow" aria-hidden="true" />

            {/* Hardware-Accelerated CSS 3D Perspective Stage */}
            <div className="arena-3d-stage" data-view-mode={viewMode}>
                <div
                    className="arena-3d-board-plane"
                    data-view-mode={viewMode}
                    data-board-variant={boardVariant}
                    style={{
                        width: `${boardSquarePx}px`,
                        height: `${boardSquarePx}px`,
                        transform: planeTransform,
                    }}
                >
                    {boardVariant === 'snakes10' ? (
                        <SnakesBoard
                            squarePx={boardSquarePx}
                            players={players}
                            uiSlots={uiSlots}
                            gameState={demoState}
                            spectatorMode
                            playerCount={matchType}
                            canInteract={false}
                            theme={snakesTheme}
                            onTokenClick={NOOP_TOKEN_CLICK}
                        />
                    ) : (
                        <BoardGrid
                            squarePx={boardSquarePx}
                            pathCells={pathCells}
                            colorCorner={SHOWCASE_COLOR_CORNER}
                            localGameState={demoState}
                            players={players}
                            activeColor={demoState.currentPlayer}
                            counterRotationDeg={0}
                            boardVariant={boardVariant}
                            playerCount={matchType}
                        >
                            {ALL_COLORS.map((color) => {
                                const corner = SHOWCASE_COLOR_CORNER[color];
                                if (!profile.activeCorners.includes(corner)) return null;
                                const isActivePlayer = players.some((p) => p.color === color);
                                if (matchType === '1v1' && !isActivePlayer) return null;

                                const rawPositions = demoState.positions[color] ?? [];
                                const tokensInHome = rawPositions
                                    .map((pos, idx) => (Number(pos) === -1 ? idx : -1))
                                    .filter((idx) => idx !== -1);
                                const cornerSlot = profile.cornerSlots[corner];

                                return (
                                    <HomeBlock
                                        key={color}
                                        color={color}
                                        corner={corner}
                                        gridRow={cornerSlot.gridRow}
                                        gridCol={cornerSlot.gridCol}
                                        tokensInHome={tokensInHome}
                                        finishedTokens={[]}
                                        positions={rawPositions}
                                        colorCorner={SHOWCASE_COLOR_CORNER}
                                        viewerColor="green"
                                        onTokenClick={NOOP_TOKEN_CLICK}
                                        isDraggable={false}
                                        counterRotationDeg={0}
                                        diceValue={demoState.diceValue}
                                        gamePhase={demoState.gamePhase}
                                        currentPlayer={demoState.currentPlayer}
                                        showHotkeys={false}
                                        boardVariant={boardVariant}
                                        hasChamferedChassis
                                    />
                                );
                            })}
                            <BoardTokens
                                players={players}
                                localGameState={demoState}
                                colorCorner={SHOWCASE_COLOR_CORNER}
                                address={undefined}
                                spectatorMode
                                canInteract={false}
                                playerCount={matchType}
                                handleTokenClick={NOOP_TOKEN_CLICK}
                                counterRotationDeg={0}
                            />
                        </BoardGrid>
                    )}
                </div>
            </div>

            {/* Quiet Floating Camera + Interactive Roll Pill */}
            <div className="absolute bottom-1 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-surface-panel/85 backdrop-blur-md border border-line-soft shadow-lg">
                {(
                    [
                        { id: '3d', label: '3D Tilt' },
                        { id: 'top', label: 'Top-Down' },
                    ] as const
                ).map((mode) => (
                    <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                            setViewMode(mode.id);
                            if (mode.id === 'top') setTiltOffset({ rx: 0, ry: 0 });
                        }}
                        aria-pressed={viewMode === mode.id}
                        className={`px-2.5 py-0.5 rounded-full text-ludo-xs font-medium transition-colors cursor-pointer ${
                            viewMode === mode.id
                                ? 'bg-surface-recessed text-ink-strong'
                                : 'text-ink-faint hover:text-ink-muted'
                        }`}
                    >
                        {mode.label}
                    </button>
                ))}

                <span className="w-px h-3 bg-line-soft mx-1" aria-hidden="true" />

                <button
                    type="button"
                    onClick={handleTestRoll}
                    disabled={isRolling}
                    className="px-2.5 py-0.5 rounded-full text-ludo-xs font-medium text-accent hover:bg-surface-hover inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                    <DiceCubeIcon className="w-3.5 h-3.5" active />
                    <span className="tabular-nums">{isRolling ? 'Rolling' : `Roll · ${lastRoll}`}</span>
                </button>
            </div>
        </div>
    );
}

export default DesktopArenaShowcase;
