/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- legacy types; tracked burn-down */
 
import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { getGridCellInfo, getBoardCoordinate, PathCell, ColorCorner, Corner } from '@3077/engine/boardLayout';
import { getBoardProfile, isHomeGateLocked, seatedColorsFor } from '@3077/engine/core';
import { getTeam } from '@3077/engine/gameLogic';
import { PlayerColor, BoardVariant } from '@3077/engine/types';
import { Player } from '@/hooks/useGameEngine';
import { usePreferences } from '@/hooks/usePreferences';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { CtfFlagBeaconIcon, ProximityMineIcon } from './icons';
import { HudCornerTicks } from './HudPrimitives';
import { PowerVfxOverlay } from './PowerVfxOverlay';
import { OctagonalChassisSvg, type ChassisTheme } from './board/chassis/OctagonalChassisSvg';
import { ChamferedLedgerCorner } from './board/chassis/ChamferedLedgerCorner';
import { CurledPeelCorner } from './board/chassis/CurledPeelCorner';
import type { PowerVfxEvent } from '@3077/engine/powerVfx';
import type { MovePreviewTarget } from '@3077/engine/movePreview';

interface BoardGridProps {
    pathCells: PathCell[];
    colorCorner: ColorCorner;
    localGameState: any;
    players?: Player[];
    activeColor?: string;
    children?: React.ReactNode;
    sweepProgress?: any; // MotionValue<number> (0 to 1)
    pointRotation?: any; // MotionValue<number>
    counterRotationDeg?: number;
    // Measured square size (px) from the board-area box. When absent (first
    // paint), falls back to viewport-relative sizing.
    squarePx?: number;
    powerVfxEvents?: PowerVfxEvent[];
    movePreview?: MovePreviewTarget | null;
    boardVariant?: BoardVariant;
    playerCount?: '1v1' | '4P' | '2v2';
}

const ZONE_HEX: Record<string, string> = {
    green: '#00ff88',
    red: '#ff3344',
    yellow: '#ffcc00',
    blue: '#00ccff',
};

const ZONE_HEX_3077: Record<string, string> = {
    green: '#00FF66',
    red: '#FF0055',
    yellow: '#FFD000',
    blue: '#0099FF',
};

const StarMarker = ({ color = "#eab308", counterRotationDeg = 0, forceReticle = false }: { color?: string; counterRotationDeg?: number; forceReticle?: boolean }) => (
    forceReticle ? (
        <svg className="star-svg star-reticle-chassis" viewBox="0 0 24 24" style={{ width: '82%', height: '82%', transform: `rotate(${counterRotationDeg}deg)` }}>
            <circle cx="12" cy="12" r="8.5" fill="none" stroke={color} strokeWidth="1.1" opacity="0.85" />
            <circle cx="12" cy="12" r="3.8" fill="none" stroke={color} strokeWidth="1.1" opacity="0.9" />
            <circle cx="12" cy="12" r="1.2" fill={color} />
            <line x1="12" y1="1.5" x2="12" y2="5.5" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
            <line x1="12" y1="18.5" x2="12" y2="22.5" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
            <line x1="1.5" y1="12" x2="5.5" y2="12" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
            <line x1="18.5" y1="12" x2="22.5" y2="12" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
        </svg>
    ) : (
        <>
            {/* Classic / Daybreak 5-Point Star */}
            <svg className="star-standard" viewBox="0 0 24 24" style={{ width: '96%', height: '96%', transform: `rotate(${counterRotationDeg}deg)` }}>
                <path fill={color} d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.27 5.82 22 7 14.14 2 9.27l7.1-1.01L12 2z" />
            </svg>
            {/* 3077 Cyber-Tactical Reticle Shield */}
            <svg className="star-svg star-3077 hidden" viewBox="0 0 24 24" style={{ width: '95%', height: '95%', transform: `rotate(${counterRotationDeg}deg)` }}>
                <circle cx="12" cy="12" r="9" fill="none" stroke={color} strokeWidth="1.2" strokeDasharray="3 2" opacity="0.8" />
                <circle cx="12" cy="12" r="4.5" fill={`${color}33`} stroke={color} strokeWidth="1.5" />
                <circle cx="12" cy="12" r="1.5" fill={color} />
                <line x1="12" y1="1" x2="12" y2="5" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
                <line x1="12" y1="19" x2="12" y2="23" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
                <line x1="1" y1="12" x2="5" y2="12" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
                <line x1="19" y1="12" x2="23" y2="12" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
            </svg>
        </>
    )
);

function getZoneColorForSafeCell(r: number, c: number, cc: ColorCorner, is3077 = false, boardVariant?: BoardVariant): string {
    const profile = getBoardProfile(boardVariant);
    const globalIdx = profile.sharedPath.findIndex(p => p.r === r && p.c === c);
    if (globalIdx === -1) return is3077 ? '#FFD000' : '#eab308';
    const colors = Object.keys(cc) as string[];
    const palette = is3077 ? ZONE_HEX_3077 : ZONE_HEX;
    for (const color of colors) {
        const corner = cc[color as keyof ColorCorner] as Corner | undefined;
        if (!corner || !profile.activeCorners.includes(corner)) continue;
        const sc = profile.cornerSlots[corner].startIdx;
        const d = (globalIdx - sc + profile.pathLen) % profile.pathLen;
        if (d < profile.quadrantLen) return palette[color] || (is3077 ? '#FFD000' : '#eab308');
    }
    return is3077 ? '#FFD000' : '#eab308';
}

const ArrowMarker = ({ dir, color = "#ffffff", locked = false, lockReason }: { dir: 'up' | 'down' | 'left' | 'right'; color?: string; locked?: boolean; lockReason?: string }) => {
    const rotation = { right: 0, down: 90, left: 180, up: 270 }[dir];
    return (
        <motion.div style={{ rotate: rotation }} className={locked ? 'home-arrow-locked' : undefined} title={locked ? (lockReason ?? 'Score 1 kick to unlock Home Lane for your final token') : undefined}>
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 arrow-standard" style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.6))' }}>
                <path fill={color} d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z" />
            </svg>
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 arrow-3077 hidden" style={{ filter: 'drop-shadow(0 0 4px var(--accent, #00e5ff))' }}>
                <polyline points="7 4 15 12 7 20" fill="none" stroke="var(--accent, #00e5ff)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="13 4 21 12 13 20" fill="none" stroke="var(--accent, #00e5ff)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" />
            </svg>
        </motion.div>
    );
};

const CW_CORNERS: readonly Corner[] = ['TL', 'TR', 'BR', 'BL'];

function getVisualCorner(physical: Corner, counterRotationDeg: number): Corner {
    const boardRot = (((-counterRotationDeg) % 360) + 360) % 360;
    const idx = CW_CORNERS.indexOf(physical);
    const shift = Math.round(boardRot / 90) % 4;
    return CW_CORNERS[(idx + shift) % 4];
}

export function BoardGrid({
    pathCells,
    colorCorner,
    localGameState,
    players,
    children,
    activeColor: propActiveColor,
    sweepProgress,
    pointRotation,
    counterRotationDeg,
    squarePx,
    powerVfxEvents = [],
    movePreview = null,
    boardVariant,
    playerCount,
}: BoardGridProps) {
    const { preferences } = usePreferences();
    const is3077 = preferences.theme === '3077';
    const chassisTheme: ChassisTheme =
        preferences.theme === 'light' || preferences.theme === 'daybreak'
            ? 'daybreak'
            : is3077
              ? '3077'
              : 'retro';
    const reduced = useReducedMotion();
    const activeColor = localGameState?.currentPlayer || propActiveColor;
    const hasActiveNukeVfx = powerVfxEvents.some((ev) => ev.kind === 'nuke');
    const resolvedVariant: BoardVariant = boardVariant ?? localGameState?.boardVariant ?? 'standard';
    const profile = getBoardProfile(resolvedVariant);

    const effectivePlayerCount = playerCount ?? localGameState?.playerCount;
    const inactiveCorners = useMemo<Corner[]>(() => {
        if (profile.variant === 'mini11_1v1') return ['TL', 'BR'];
        if (effectivePlayerCount === '1v1') {
            const seated = players?.length ? players.map((p) => p.color) : seatedColorsFor('1v1');
            const activeSet = new Set(seated.map((c) => colorCorner[c]).filter(Boolean));
            return (['TL', 'TR', 'BL', 'BR'] as const).filter((c) => !activeSet.has(c));
        }
        return [];
    }, [profile.variant, effectivePlayerCount, players, colorCorner]);

    // Unified Precision-Machined Octagonal Vector Chassis active across 1v1, 2v2, and 4P
    const hasFoldedChassis = true;
    const inactiveSet = useMemo(() => new Set<Corner>(inactiveCorners), [inactiveCorners]);
    const teamCornerAccents = useMemo<Partial<Record<Corner, 'teamA' | 'teamB'>> | undefined>(() => {
        if (effectivePlayerCount !== '2v2') return undefined;
        const map: Partial<Record<Corner, 'teamA' | 'teamB'>> = {};
        for (const color of ['green', 'red', 'yellow', 'blue'] as const) {
            const corner = colorCorner[color];
            if (!corner) continue;
            const team = getTeam(color, '2v2');
            if (team === 1) map[corner] = 'teamA';
            else if (team === 2) map[corner] = 'teamB';
        }
        return map;
    }, [effectivePlayerCount, colorCorner]);
    
    // Fallback Hex Colors (aligned to theme faction matrix)
    const COLOR_MAP: Record<string, string> = is3077
        ? {
            green: '#00FF66',
            red: '#FF0055',
            blue: '#0099FF',
            yellow: '#FFD000',
        }
        : {
            green: '#22c55e',
            red: '#ef4444',
            blue: '#3b82f6',
            yellow: '#eab308',
        };

    // Calculate occupied cells to hide star markers
    const occupiedCells = new Set<string>();
    const ALL_COLORS: PlayerColor[] = ['green', 'red', 'yellow', 'blue'];
    if (localGameState?.positions) {
        ALL_COLORS.forEach(color => {
            const positions = localGameState.positions[color] || [];
            positions.forEach((pos: number) => {
                const numericPos = Number(pos);
                if (numericPos >= 0 && numericPos < profile.finishIndex) {
                    const pt = getBoardCoordinate(numericPos, color, colorCorner, profile.variant);
                    if (pt) occupiedCells.add(`${pt.r}-${pt.c}`);
                }
            });
        });
    }

    return (
        <div
            className="board-grid"
            data-board-variant={profile.variant}
            data-has-folded-corners={hasFoldedChassis ? 'true' : undefined}
            data-folded-tl={inactiveSet.has('TL') ? 'true' : undefined}
            data-folded-tr={inactiveSet.has('TR') ? 'true' : undefined}
            data-folded-bl={inactiveSet.has('BL') ? 'true' : undefined}
            data-folded-br={inactiveSet.has('BR') ? 'true' : undefined}
            style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${profile.gridSize}, 1fr)`,
            gridTemplateRows: `repeat(${profile.gridSize}, 1fr)`,
            // Measured size wins (exact container fit); viewport-relative
            // sizing is the first-paint fallback.
            width: squarePx ? `${squarePx}px` : 'clamp(280px, min(100%, calc(100dvh - 330px), calc(100vw - 16px)), 640px)',
            margin: '0 auto',
            aspectRatio: '1 / 1',
            gap: '1px',
            background: hasFoldedChassis ? 'transparent' : 'var(--ludo-bg, #000000)',
            padding: '1px',
            position: 'relative'
        }}>
            {hasFoldedChassis && (
                <OctagonalChassisSvg
                    gridSize={profile.gridSize}
                    inactiveCorners={inactiveCorners}
                    theme={chassisTheme}
                    teamCornerAccents={teamCornerAccents}
                />
            )}
            <HudCornerTicks className="board-chassis-ticks" />
            {/* ── Precision Vector Inactive Corners: Visual Left = Ledger Pocket, Visual Right = Bézier Curled Peel ── */}
            {inactiveCorners.map((c) => {
                const visual = getVisualCorner(c, counterRotationDeg ?? 0);
                const isLeftVisual = visual === 'TL' || visual === 'BL';
                const slot = profile.cornerSlots[c];
                return isLeftVisual ? (
                    <ChamferedLedgerCorner
                        key={`ledger-${c}`}
                        corner={c}
                        gridRow={slot.gridRow}
                        gridCol={slot.gridCol}
                        counterRotationDeg={counterRotationDeg}
                        players={players}
                        localGameState={localGameState}
                        boardVariant={profile.variant}
                        theme={chassisTheme}
                    />
                ) : (
                    <CurledPeelCorner
                        key={`peel-${c}`}
                        corner={c}
                        gridRow={slot.gridRow}
                        gridCol={slot.gridCol}
                        counterRotationDeg={counterRotationDeg}
                        players={players}
                        localGameState={localGameState}
                        boardVariant={profile.variant}
                        theme={chassisTheme}
                    />
                );
            })}
            {profile.variant === 'mini11_1v1' && (
                [2, 3, 4, 8, 9, 10].map((c) => (
                    <div
                        key={`mini11-mid-${c}`}
                        className="board-cell mini11-muted-lane"
                        style={{ gridRow: 6, gridColumn: c }}
                        aria-hidden="true"
                    />
                ))
            )}
            {/* ── Path Squares ── */}
            {(pathCells || []).map(({ row, col, cls }: PathCell) => {
                const cellInfo = getGridCellInfo(row, col, colorCorner, profile.variant);
                const trap = localGameState?.activeTraps?.find((t: any) => t.r === row && t.c === col);
                const mysteryPower = !trap && (localGameState?.powerTiles || []).some((pt: any) => pt.r === row && pt.c === col);
                const nukeHit = (localGameState?.nukeFlash || []).some((f: any) => f.r === row && f.c === col);
                const isCtf = localGameState?.gameMode === 'ctf';
                const ctfState = localGameState?.ctfState;
                const groundFlagPt = isCtf && ctfState?.status === 'ground' && typeof ctfState?.tileIndex === 'number'
                    ? profile.sharedPath[ctfState.tileIndex]
                    : null;
                const hasGroundFlag = Boolean(groundFlagPt && groundFlagPt.r === row && groundFlagPt.c === col);
                const isCtfExtractLane = Boolean(
                    isCtf &&
                    cellInfo.type === 'home-lane' &&
                    cellInfo.color &&
                    ctfState?.status === 'carried' &&
                    ctfState?.carrier === cellInfo.color,
                );
                
                let bg = 'var(--ludo-path-bg)';
                if (cellInfo.type === 'home-lane' && cellInfo.color) {
                    const fallbackHex = COLOR_MAP[cellInfo.color as string] || '#000000';
                    bg = `var(--ludo-base-${cellInfo.color}, ${fallbackHex})`;
                }

                const isSafe = cellInfo.type === 'safe';
                const safeZoneColor = isSafe ? getZoneColorForSafeCell(row, col, colorCorner, is3077, profile.variant) : null;
                if (isSafe && safeZoneColor) {
                    bg = `${safeZoneColor}33`;
                }

                const isMoveDest = Boolean(movePreview && movePreview.kind !== 'finish' && movePreview.r === row && movePreview.c === col);

                return (
                    <div
                        key={`${row}-${col}`}
                        className={`${cls}${isCtfExtractLane ? ' ctf-extract-lane' : ''}${mysteryPower ? ' board-cell-power' : ''}`}
                        style={{
                            gridRow: row,
                            gridColumn: col,
                            backgroundColor: bg,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            position: 'relative'
                        }}
                    >
                        {nukeHit && !hasActiveNukeVfx && <span className="nuke-flash" aria-hidden />}
                        {isMoveDest && movePreview && (
                            <span
                                className={`move-dest-reticle kind-${movePreview.kind}`}
                                data-seat-color={movePreview.color}
                                aria-hidden="true"
                            />
                        )}
                        {isSafe && !occupiedCells.has(`${row}-${col}`) && !mysteryPower && <StarMarker color={hasFoldedChassis && chassisTheme !== 'daybreak' ? '#cbd5e1' : (safeZoneColor || '#eab308')} counterRotationDeg={counterRotationDeg} forceReticle={hasFoldedChassis && chassisTheme !== 'daybreak'} />}
                        {hasGroundFlag && (
                            <span
                                className="ctf-flag-beacon"
                                style={{ transform: `rotate(${counterRotationDeg || 0}deg)` }}
                                aria-label="Neutral Flag — pass through or land to capture"
                            >
                                <span className="ctf-flag-radar-ring" aria-hidden="true" />
                                <CtfFlagBeaconIcon className="w-4 h-4 ctf-flag-beacon-svg" active />
                            </span>
                        )}
                        {mysteryPower && (
                            <span
                                className="mystery-upright"
                                style={{ transform: `rotate(${counterRotationDeg || 0}deg)` }}
                                aria-label="Power Cache Tile"
                            >
                                <span className="mystery-power-pulse" aria-hidden="true" />
                                <span className="mystery-power">
                                    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
                                        <defs>
                                            <linearGradient id={`pwr-bezel-${row}-${col}`} x1="3" y1="3" x2="29" y2="29" gradientUnits="userSpaceOnUse">
                                                <stop offset="0%" stopColor="#FEF08A" />
                                                <stop offset="48%" stopColor="#F59E0B" />
                                                <stop offset="100%" stopColor="#22D3EE" />
                                            </linearGradient>
                                            <linearGradient id={`pwr-bolt-${row}-${col}`} x1="16" y1="5" x2="16" y2="27" gradientUnits="userSpaceOnUse">
                                                <stop offset="0%" stopColor="#FFFFFF" />
                                                <stop offset="45%" stopColor="#FEF08A" />
                                                <stop offset="100%" stopColor="#F59E0B" />
                                            </linearGradient>
                                        </defs>
                                        {/* Outer faceted octagonal energy bezel */}
                                        <polygon
                                            points="11,2.5 21,2.5 29.5,11 29.5,21 21,29.5 11,29.5 2.5,21 2.5,11"
                                            fill="rgba(12, 18, 32, 0.72)"
                                            stroke={`url(#pwr-bezel-${row}-${col})`}
                                            strokeWidth="2.1"
                                            strokeLinejoin="round"
                                        />
                                        {/* Inner plasma diamond halo */}
                                        <polygon
                                            points="16,5.5 26.5,16 16,26.5 5.5,16"
                                            fill="rgba(251, 191, 36, 0.16)"
                                            stroke="#67E8F9"
                                            strokeWidth="1.15"
                                            opacity="0.92"
                                        />
                                        {/* High-contrast Radiant Overdrive Bolt core */}
                                        <path
                                            d="M17.8 6.4 L10.2 17.2 H15.6 L13.8 25.6 L22.2 14.4 H16.7 L17.8 6.4 Z"
                                            fill={`url(#pwr-bolt-${row}-${col})`}
                                            stroke="#78350F"
                                            strokeWidth="0.65"
                                            strokeLinejoin="round"
                                        />
                                    </svg>
                                </span>
                            </span>
                        )}
                        {trap && (
                            <span
                                className="trap-icon trap-mine-3077 inline-flex items-center justify-center text-negative"
                                style={{ transform: `rotate(${counterRotationDeg || 0}deg)` }}
                                aria-label="Proximity mine"
                            >
                                <ProximityMineIcon className="w-4 h-4" />
                            </span>
                        )}
                        {(Object.entries(colorCorner) as [PlayerColor, Corner][]).map(([color, corner]) => {
                            if (!profile.activeCorners.includes(corner)) return null;
                            const slot = profile.cornerSlots[corner];
                            if (slot.arrowCell.r === row && slot.arrowCell.c === col) {
                                const locked = Boolean(localGameState && isHomeGateLocked(localGameState, color));
                                return (
                                    <ArrowMarker
                                        key={corner}
                                        dir={slot.arrowDir}
                                        locked={locked}
                                        lockReason={isCtf ? 'Capture the Flag to unlock your Extraction Lane' : undefined}
                                    />
                                );
                            }
                            return null;
                        })}
                    </div>
                );
            })}

            {/* ── Home Bases & Tokens (Children) ── */}
            {children}

            {/* ── Power VFX Overlay (Nuke warhead + 6-block blood-bath, Shield, Boost, Teleport) ── */}
            <PowerVfxOverlay events={powerVfxEvents} gridSize={profile.gridSize} />

            {/* ── Multi-Layered Finish Junction ── */}
            <div 
                className="finish-center"
                style={{
                    gridRow: profile.centerRange.row,
                    gridColumn: profile.centerRange.col,
                    zIndex: 10,
                    position: 'relative',
                    background: 'transparent',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'none', // Ensure no clicks are blocked
                    transform: `rotate(${counterRotationDeg || 0}deg)`
                }}
            >
                {/* 1. Ambient Backdrop Pulse (Layer 1) */}
                <motion.div 
                    animate={{ 
                        opacity: !activeColor ? 0 : reduced ? 0.55 : [0.4, 0.8, 0.4]
                    }}
                    transition={reduced ? { duration: 0.01 } : { repeat: Infinity, duration: 3 }}
                    style={{
                        position: 'absolute',
                        width: '140%',
                        height: '140%',
                        background: `radial-gradient(circle, ${COLOR_MAP[activeColor as string] || '#ffffff'}33 0%, transparent 70%)`,
                        borderRadius: '50%',
                        zIndex: 0
                    }}
                />

                {/* 2. Outer Ceramic Bezel (Layer 2) */}
                <div className="finish-outer-bezel" style={{
                    position: 'absolute',
                    inset: '-5%',
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, #1A1A2E 0%, #0F0F23 100%)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.8), inset 0 2px 5px rgba(255,255,255,0.05)',
                    zIndex: 1
                }} />

                {/* 3. The "Trench" - Glassmorphic Inset (Layer 3) */}
                <div className="finish-trench" style={{
                    position: 'absolute',
                    inset: '5%',
                    borderRadius: '50%',
                    background: 'rgba(255, 255, 255, 0.05)',
                    backdropFilter: 'blur(8px)',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                    boxShadow: 'inset 0 0 15px rgba(0,0,0,0.5)',
                    zIndex: 2,
                    overflow: 'hidden'
                }}>
                    {/* 4. Rotating Neon Energy Arc (Layer 4) */}
                    {activeColor && !reduced && (
                        <motion.div
                            animate={{ rotate: 360 }}
                            transition={{ repeat: Infinity, duration: 4, ease: 'linear' }}
                            style={{
                                position: 'absolute',
                                inset: '-50%',
                                background: `conic-gradient(from 0deg, transparent 0%, ${COLOR_MAP[activeColor as string]} 10%, transparent 40%)`,
                                opacity: 0.6,
                                mixBlendMode: 'screen',
                                zIndex: 1
                            }}
                        />
                    )}
                </div>

                {/* 4.5. Timer Ring - Sweep Progress (Layer 4.5) */}
                {movePreview?.kind === 'finish' && (
                    <span
                        className="move-dest-finish-ring"
                        data-seat-color={movePreview.color}
                        aria-hidden="true"
                    />
                )}
                {sweepProgress && (
                    <div style={{
                        position: 'absolute',
                        inset: '2%',
                        zIndex: 3,
                        transform: 'rotate(-90deg)'
                    }}>
                        <svg width="100%" height="100%" viewBox="0 0 100 100">
                             <motion.circle
                                 cx="50"
                                 cy="50"
                                 r="44"
                                 fill="transparent"
                                 stroke={COLOR_MAP[activeColor as string] || '#ffffff'}
                                 strokeWidth="3"
                                 strokeDasharray="276.46" // 2 * pi * 44
                                 style={{ pathLength: sweepProgress }}
                                 opacity={0.8}
                             />
                        </svg>
                    </div>
                )}

                {/* 5. Vacuum Core - The deepest void (Layer 5) */}
                <div className="finish-core" style={{
                    position: 'absolute',
                    inset: '22%',
                    borderRadius: '50%',
                    background: '#000000',
                    boxShadow: `0 0 20px ${COLOR_MAP[activeColor as string] || '#ffffff'}33, inset 0 0 10px rgba(0,0,0,0.9)`,
                    border: `1px solid ${COLOR_MAP[activeColor as string] || 'rgba(255,255,255,0.1)'}33`,
                    zIndex: 4,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                }}>
                    {/* 6. The Heart - Star or Dice Value (Layer 6) */}
                    <motion.div
                        key={localGameState?.diceValue || 'star'}
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                    >
                        {localGameState?.diceValue ? (
                             <motion.span 
                                animate={{ scale: [1, 1.2, 1] }}
                                transition={{ repeat: Infinity, duration: 1.5 }}
                                style={{
                                    fontSize: 48,
                                    // Self-hosted via next/font — reference the CSS
                                    // variable, not the old Google family name.
                                    fontFamily: "var(--font-russo), sans-serif",
                                    color: COLOR_MAP[activeColor as string] || '#ffffff',
                                    textShadow: `0 0 10px ${COLOR_MAP[activeColor as string]}aa, 0 0 20px ${COLOR_MAP[activeColor as string]}66`,
                                    display: 'inline-block'
                                }}
                             >
                                 {localGameState.diceValue}
                             </motion.span>
                          ) : (
                             <motion.div
                                 animate={{ scale: [1, 1.1, 1] }}
                                 transition={{ repeat: Infinity, duration: 2 }}
                                 style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                             >
                                 <svg className="star-standard" viewBox="0 0 24 24" style={{ width: '55%', height: '55%' }}>
                                     <path fill={COLOR_MAP[activeColor as string] || '#eab308'} d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.27 5.82 22 7 14.14 2 9.27l7.1-1.01L12 2z" />
                                 </svg>
                                 <svg className="star-3077" viewBox="0 0 24 24" style={{ width: '68%', height: '68%', display: 'none' }}>
                                     <circle cx="12" cy="12" r="9" fill="none" stroke={COLOR_MAP[activeColor as string] || '#00e5ff'} strokeWidth="1.2" strokeDasharray="3 2" />
                                     <circle cx="12" cy="12" r="5" fill={COLOR_MAP[activeColor as string] || '#00e5ff'} fillOpacity="0.25" stroke={COLOR_MAP[activeColor as string] || '#00e5ff'} strokeWidth="1.5" />
                                     <circle cx="12" cy="12" r="2" fill={COLOR_MAP[activeColor as string] || '#00e5ff'} />
                                     <path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke={COLOR_MAP[activeColor as string] || '#00e5ff'} strokeWidth="1.5" strokeLinecap="round" />
                                 </svg>
                             </motion.div>
                         )}
                    </motion.div>
                </div>
            </div>
        </div>
    );
}
