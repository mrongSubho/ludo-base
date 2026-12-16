'use client';

import React, { useMemo } from 'react';
import { getBoardProfile } from '@3077/engine/core';
import type { BoardVariant, GameState, PlayerColor } from '@3077/engine/types';
import { OverdriveBoltIcon, CtfFlagBeaconIcon, SnakesLadderIcon, ClassicGridIcon } from '../../icons';
import type { ShowcasePowerKind, ShowcaseTrajectoryArc } from './showcaseTypes';

export interface InspectableTile {
    id: string;
    r: number;
    c: number;
    kind: 'power' | 'safe' | 'ctf' | 'ladder' | 'snake';
    title: string;
    detail: string;
    powerKind?: ShowcasePowerKind;
}

interface Showcase3DInspectorLayerProps {
    viewMode: 'top' | '3d';
    boardVariant: BoardVariant;
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    gameState: GameState;
    inspectEnabled: boolean;
    hoveredTileId: string | null;
    highlightedTileId?: string | null;
    onHoverTile: (id: string | null) => void;
    onSelectTile?: (tile: InspectableTile) => void;
    trajectory: ShowcaseTrajectoryArc | null;
    isDraggingOrbit: boolean;
    orbitZDeg: number;
}

const POWER_SPECS: ReadonlyArray<{ title: string; detail: string; powerKind: ShowcasePowerKind }> = [
    { title: 'BOOST TILE', detail: '+6 Chain Roll & Overdrive Sprint', powerKind: 'boost' },
    { title: 'SHIELD TILE', detail: 'Blocks Next Rival Capture', powerKind: 'shield' },
    { title: 'TELEPORT TILE', detail: 'Warp Straight to Safe Lane', powerKind: 'teleport' },
    { title: 'NUKE TILE', detail: '3-Tile Blast Knockback', powerKind: 'nuke' },
    { title: 'BOOST TILE', detail: '+6 Chain Roll & Overdrive Sprint', powerKind: 'boost' },
    { title: 'SHIELD TILE', detail: 'Blocks Next Rival Capture', powerKind: 'shield' },
];

const COLOR_STROKE: Record<PlayerColor, string> = {
    green: 'var(--ludo-green, #22c55e)',
    blue: 'var(--seat-blue, var(--ludo-blue, #3b82f6))',
    red: 'var(--ludo-red, #ef4444)',
    yellow: 'var(--ludo-yellow, #eab308)',
};

function snakesTileToRC(tileNum: number): { r: number; c: number } {
    const clamped = Math.max(1, Math.min(100, tileNum));
    const zero = clamped - 1;
    const rowFromBottom = Math.floor(zero / 10);
    const colInRow = zero % 10;
    const r = 9 - rowFromBottom;
    const c = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
    return { r, c };
}

export function Showcase3DInspectorLayer({
    viewMode,
    boardVariant,
    gameMode,
    gameState,
    inspectEnabled,
    hoveredTileId,
    highlightedTileId,
    onHoverTile,
    onSelectTile,
    trajectory,
    isDraggingOrbit,
    orbitZDeg,
}: Showcase3DInspectorLayerProps) {
    const profile = useMemo(() => getBoardProfile(boardVariant), [boardVariant]);
    const gridN = boardVariant === 'snakes10' ? 10 : profile.gridSize;
    const is3D = viewMode === '3d';

    const inspectTiles = useMemo<InspectableTile[]>(() => {
        const list: InspectableTile[] = [];
        if (boardVariant === 'snakes10') {
            const highlights: Array<{ tile: number; kind: 'ladder' | 'snake'; title: string; detail: string }> = [
                { tile: 4, kind: 'ladder', title: 'WARP LADDER', detail: 'Ascend directly to Tile 25' },
                { tile: 33, kind: 'ladder', title: 'HYPER LADDER', detail: 'Ascend directly to Tile 49' },
                { tile: 43, kind: 'snake', title: 'HAZARD CHUTE', detail: 'Drop back down to Tile 18' },
                { tile: 66, kind: 'snake', title: 'VIPER CHUTE', detail: 'Drop back down to Tile 45' },
            ];
            for (const h of highlights) {
                const rc = snakesTileToRC(h.tile);
                list.push({
                    id: `snakes-${h.tile}`,
                    r: rc.r,
                    c: rc.c,
                    kind: h.kind,
                    title: h.title,
                    detail: h.detail,
                });
            }
            return list;
        }

        if (gameMode === 'power' && Array.isArray(gameState.powerTiles)) {
            gameState.powerTiles.forEach((pt, idx) => {
                const spec = POWER_SPECS[idx % POWER_SPECS.length];
                list.push({
                    id: `pwr-${pt.r}-${pt.c}`,
                    r: pt.r,
                    c: pt.c,
                    kind: 'power',
                    title: spec.title,
                    detail: spec.detail,
                    powerKind: spec.powerKind,
                });
            });
        }

        if (gameMode === 'ctf' && gameState.ctfState) {
            const pt = profile.sharedPath[gameState.ctfState.tileIndex];
            if (pt) {
                list.push({
                    id: `ctf-${pt.r}-${pt.c}`,
                    r: pt.r,
                    c: pt.c,
                    kind: 'ctf',
                    title: 'FLAG BEACON',
                    detail: 'Claim & Escort Home · Pass-Over Steals',
                });
            }
        }

        // Include primary star safe tiles for tactical inspection
        for (const pt of profile.safePositions.slice(0, 4)) {
            if (list.some((t) => t.r === pt.r && t.c === pt.c)) continue;
            list.push({
                id: `safe-${pt.r}-${pt.c}`,
                r: pt.r,
                c: pt.c,
                kind: 'safe',
                title: 'STAR SAFE ZONE',
                detail: 'Immune to Rival Captures',
            });
        }
        return list;
    }, [boardVariant, gameMode, gameState.powerTiles, gameState.ctfState, profile]);

    const activeTile = useMemo(() => {
        if (hoveredTileId) {
            return inspectTiles.find((t) => t.id === hoveredTileId) ?? null;
        }
        if (highlightedTileId) {
            return inspectTiles.find((t) => t.id === highlightedTileId) ?? null;
        }
        if (inspectEnabled && inspectTiles.length > 0) {
            return inspectTiles[0];
        }
        return null;
    }, [hoveredTileId, highlightedTileId, inspectEnabled, inspectTiles]);

    const cellPct = 100 / gridN;

    const arcPath = useMemo(() => {
        if (!trajectory) return null;
        const x1 = ((trajectory.fromC + 0.5) / gridN) * 100;
        const y1 = ((trajectory.fromR + 0.5) / gridN) * 100;
        const x2 = ((trajectory.toC + 0.5) / gridN) * 100;
        const y2 = ((trajectory.toR + 0.5) / gridN) * 100;
        const mx = (x1 + x2) / 2;
        const dist = Math.hypot(x2 - x1, y2 - y1);
        const lift = Math.min(24, Math.max(10, dist * 0.45));
        const my = (y1 + y2) / 2 - lift;
        const stroke =
            trajectory.powerKind === 'boost'
                ? 'var(--warn, #f59e0b)'
                : trajectory.powerKind === 'nuke'
                  ? 'var(--negative, #ef4444)'
                  : trajectory.powerKind === 'teleport'
                    ? 'var(--positive, #10b981)'
                    : COLOR_STROKE[trajectory.color] ?? 'var(--accent)';
        return {
            d: `M ${x1.toFixed(2)} ${y1.toFixed(2)} Q ${mx.toFixed(2)} ${my.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}`,
            x1,
            y1,
            x2,
            y2,
            stroke,
        };
    }, [trajectory, gridN]);

    return (
        <div
            className="pointer-events-none absolute inset-0 z-20"
            style={is3D ? { transformStyle: 'preserve-3d' } : undefined}
        >
            {/* Subtle 360-degree orbit dial guide ticks in 3D mode */}
            {is3D && (
                <svg
                    viewBox="0 0 120 120"
                    className={`arena-3d-orbit-ring absolute -inset-[8%] w-[116%] h-[116%] transition-opacity duration-200 ${
                        isDraggingOrbit ? 'opacity-85' : 'opacity-25'
                    }`}
                    aria-hidden="true"
                >
                    <circle
                        cx="60"
                        cy="60"
                        r="56"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="0.45"
                        strokeDasharray="2 3"
                        className="text-accent/60"
                    />
                    <circle
                        cx="60"
                        cy="60"
                        r="58.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="0.3"
                        strokeDasharray="1 7"
                        className="text-ink-faint/55"
                    />
                    <g transform={`rotate(${Math.round(orbitZDeg)} 60 60)`}>
                        <polygon points="60,1.5 61.8,4.8 58.2,4.8" className="fill-accent" />
                    </g>
                </svg>
            )}

            {/* Luminous Parabolic Jump-Arc Trajectory Preview (3D & Top-Down Training) */}
            {arcPath && trajectory && (
                <svg
                    viewBox="0 0 100 100"
                    className="absolute inset-0 w-full h-full overflow-visible"
                    style={is3D ? { transform: 'translateZ(16px)' } : undefined}
                    aria-hidden="true"
                >
                    <defs>
                        <filter id="showcase-arc-glow" x="-30%" y="-30%" width="160%" height="160%">
                            <feGaussianBlur stdDeviation="0.9" result="blur" />
                            <feMerge>
                                <feMergeNode in="blur" />
                                <feMergeNode in="SourceGraphic" />
                            </feMerge>
                        </filter>
                    </defs>
                    <line
                        x1={arcPath.x1}
                        y1={arcPath.y1}
                        x2={arcPath.x2}
                        y2={arcPath.y2}
                        stroke="currentColor"
                        strokeWidth="0.9"
                        strokeDasharray="1.8 1.8"
                        className="text-ink-strong/20"
                    />
                    <path
                        d={arcPath.d}
                        fill="none"
                        stroke={arcPath.stroke}
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeDasharray="2.2 1.8"
                        filter="url(#showcase-arc-glow)"
                        className="arena-3d-arc-dash"
                    />
                    <circle
                        cx={arcPath.x2}
                        cy={arcPath.y2}
                        r={trajectory.captured || trajectory.powerKind ? '3.6' : '2.9'}
                        fill="none"
                        stroke={arcPath.stroke}
                        strokeWidth="1.15"
                        opacity="0.92"
                    />
                    <circle cx={arcPath.x2} cy={arcPath.y2} r="1.25" fill={arcPath.stroke} />
                </svg>
            )}

            {/* Interactive Tile Hotspots & Holographic Spec Plaques (Clickable in 3D & Top-Down) */}
            {inspectTiles.map((tile) => {
                const isSelected = activeTile?.id === tile.id;
                const leftPct = tile.c * cellPct;
                const topPct = tile.r * cellPct;
                const toneClass =
                    tile.kind === 'power'
                        ? 'text-warn border-warn/75 bg-warn/20'
                        : tile.kind === 'ctf'
                          ? 'text-warn border-warn/65 bg-warn/20'
                          : tile.kind === 'snake'
                            ? 'text-negative border-negative/65 bg-negative/20'
                            : 'text-positive border-positive/65 bg-positive/20';

                return (
                    <button
                        key={tile.id}
                        type="button"
                        onMouseEnter={() => onHoverTile(tile.id)}
                        onMouseLeave={() => onHoverTile(null)}
                        onFocus={() => onHoverTile(tile.id)}
                        onBlur={() => onHoverTile(null)}
                        onClick={(e) => {
                            e.stopPropagation();
                            onHoverTile(isSelected && hoveredTileId === tile.id ? null : tile.id);
                            onSelectTile?.(tile);
                        }}
                        aria-label={`${tile.title}: ${tile.detail}`}
                        className="pointer-events-auto absolute cursor-pointer focus:outline-none"
                        style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${cellPct}%`,
                            height: `${cellPct}%`,
                            ...(is3D ? { transformStyle: 'preserve-3d' as const } : {}),
                        }}
                    >
                        {(inspectEnabled || isSelected) && (
                            <span
                                className={`block w-full h-full rounded-sm border transition-opacity ${toneClass} ${
                                    isSelected ? 'opacity-95' : 'opacity-50 hover:opacity-85'
                                }`}
                            />
                        )}

                        {isSelected && (
                            <span
                                className="arena-3d-holo-pillar pointer-events-none absolute left-1/2 top-1/2"
                                style={{
                                    transform: is3D
                                        ? 'translate(-50%, -50%) translateZ(26px) rotateX(-46deg)'
                                        : 'translate(-50%, calc(-100% - 10px))',
                                }}
                            >
                                {is3D && (
                                    <span
                                        className={`block w-5 h-14 -mb-1 mx-auto rounded-t-full opacity-60 ${
                                            tile.kind === 'power'
                                                ? 'bg-gradient-to-t from-warn/80 via-accent/30 to-transparent'
                                                : tile.kind === 'ctf'
                                                  ? 'bg-gradient-to-t from-warn/70 via-warn/25 to-transparent'
                                                  : tile.kind === 'snake'
                                                    ? 'bg-gradient-to-t from-negative/70 via-negative/25 to-transparent'
                                                    : 'bg-gradient-to-t from-positive/70 via-positive/25 to-transparent'
                                        }`}
                                    />
                                )}
                                <span className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-surface-panel/96 border border-line-strong shadow-xl backdrop-blur-md whitespace-nowrap">
                                    <span
                                        className={`w-5 h-5 rounded-md bg-surface-recessed border border-line-soft flex items-center justify-center shrink-0 ${
                                            tile.kind === 'power'
                                                ? 'text-warn'
                                                : tile.kind === 'snake'
                                                  ? 'text-negative'
                                                  : 'text-accent'
                                        }`}
                                    >
                                        {tile.kind === 'power' ? (
                                            <OverdriveBoltIcon className="w-3.5 h-3.5" active />
                                        ) : tile.kind === 'ctf' ? (
                                            <CtfFlagBeaconIcon className="w-3.5 h-3.5" active />
                                        ) : tile.kind === 'ladder' || tile.kind === 'snake' ? (
                                            <SnakesLadderIcon className="w-3.5 h-3.5" active />
                                        ) : (
                                            <ClassicGridIcon className="w-3.5 h-3.5" active />
                                        )}
                                    </span>
                                    <span className="flex flex-col text-left leading-tight">
                                        <span className="text-ludo-xs font-mono font-extrabold uppercase tracking-wider text-ink-strong">
                                            {tile.title}
                                        </span>
                                        <span className="text-ludo-xs font-medium text-ink-muted">
                                            {tile.detail}
                                        </span>
                                    </span>
                                </span>
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}
