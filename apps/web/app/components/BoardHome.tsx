/* eslint-disable @typescript-eslint/no-unused-vars -- lint burn-down quarantine 2026-09-23 */
import React, { useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { prefersReducedMotion } from '@3077/client/motion';
import { usePreferences } from '@/hooks/usePreferences';
import { Token } from './BoardTokens';
import { Corner, ColorCorner } from '@3077/engine/boardLayout';
import { getBoardProfile } from '@3077/engine/core';
import type { BoardVariant } from '@3077/engine/types';
import { YardCircuitFrameSvg } from './board/chassis/YardCircuitFrameSvg';
import type { ChassisTheme } from './board/chassis/OctagonalChassisSvg';

export const StarMarker = ({ color }: { color?: string }) => (
    <>
        <svg className="star-svg star-standard" viewBox="0 0 24 24" fill="currentColor" style={{ color }}>
            <path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.27 5.82 22 7 14.14 2 9.27l7.1-1.01L12 2z" />
        </svg>
        <svg className="star-svg star-3077 hidden" viewBox="0 0 24 24" style={{ width: '95%', height: '95%' }}>
            <circle cx="12" cy="12" r="9" fill="none" stroke={color || '#00e5ff'} strokeWidth="1.2" strokeDasharray="3 2" opacity="0.8" />
            <circle cx="12" cy="12" r="4.5" fill={`${color || '#00e5ff'}33`} stroke={color || '#00e5ff'} strokeWidth="1.5" />
            <circle cx="12" cy="12" r="1.5" fill={color || '#00e5ff'} />
            <line x1="12" y1="1" x2="12" y2="5" stroke={color || '#00e5ff'} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="12" y1="19" x2="12" y2="23" stroke={color || '#00e5ff'} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="1" y1="12" x2="5" y2="12" stroke={color || '#00e5ff'} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="19" y1="12" x2="23" y2="12" stroke={color || '#00e5ff'} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
    </>
);

export const ColoredStarMarker = ({ zoneColor }: { zoneColor: string }) => (
    <>
        <svg className="star-svg star-standard" viewBox="0 0 24 24" fill="currentColor" style={{ color: zoneColor }}>
            <path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.27 5.82 22 7 14.14 2 9.27l7.1-1.01L12 2z" />
        </svg>
        <svg className="star-svg star-3077 hidden" viewBox="0 0 24 24" style={{ width: '95%', height: '95%' }}>
            <circle cx="12" cy="12" r="9" fill="none" stroke={zoneColor} strokeWidth="1.2" strokeDasharray="3 2" opacity="0.8" />
            <circle cx="12" cy="12" r="4.5" fill={`${zoneColor}33`} stroke={zoneColor} strokeWidth="1.5" />
            <circle cx="12" cy="12" r="1.5" fill={zoneColor} />
            <line x1="12" y1="1" x2="12" y2="5" stroke={zoneColor} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="12" y1="19" x2="12" y2="23" stroke={zoneColor} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="1" y1="12" x2="5" y2="12" stroke={zoneColor} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="19" y1="12" x2="23" y2="12" stroke={zoneColor} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
    </>
);

export const ArrowMarker = ({ dir }: { dir: 'up' | 'down' | 'left' | 'right' }) => {
    const rotation = { right: 0, down: 90, left: 180, up: 270 }[dir];
    return (
        <>
            <svg
                className="home-arrow-svg arrow-standard"
                viewBox="0 0 24 24"
                fill="currentColor"
                style={{ transform: `rotate(${rotation}deg)` }}
            >
                <path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z" />
            </svg>
            <svg
                viewBox="0 0 24 24"
                className="w-3.5 h-3.5 arrow-3077 hidden"
                style={{ transform: `rotate(${rotation}deg)`, filter: 'drop-shadow(0 0 4px var(--accent, #00e5ff))' }}
            >
                <polyline points="7 4 15 12 7 20" fill="none" stroke="var(--accent, #00e5ff)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="13 4 21 12 13 20" fill="none" stroke="var(--accent, #00e5ff)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" />
            </svg>
        </>
    );
};

const RING_HEX: Record<string, string> = {
    green: '#00ff88',
    red: '#ff3344',
    yellow: '#ffcc00',
    blue: '#00ccff',
};

const ZONE_HEX: Record<string, string> = {
    green: '#00ff88',
    red: '#ff3344',
    yellow: '#ffcc00',
    blue: '#00ccff',
};

const FACTION_HEX_3077: Record<string, string> = {
    green: '#00FF66',
    red: '#FF0055',
    yellow: '#FFD000',
    blue: '#0099FF',
};

const FACTION_HEX_RETRO: Record<string, string> = {
    green: '#34D399',
    red: '#FB7185',
    yellow: '#FBBF24',
    blue: '#38BDF8',
};

/**
 * Which color owns a GLOBAL shared-path cell index `g` (0..51).
 * The 52-cell perimeter is split into four 13-cell segments that start at
 * each corner's startIdx (8, 21, 34, 47 — exactly 13 apart). A cell belongs
 * to the color whose [startIdx, startIdx+13) range (mod 52) contains it.
 * This is board-geometry based, so it's viewer-independent and rotation-proof.
 */
function getOwnerColorForGlobal(g: number, cc: ColorCorner, boardVariant?: BoardVariant): string | null {
    const profile = getBoardProfile(boardVariant);
    const colors = Object.keys(cc) as string[];
    for (const color of colors) {
        const corner = cc[color as keyof ColorCorner] as Corner | undefined;
        if (!corner || !profile.activeCorners.includes(corner)) continue;
        const sc = profile.cornerSlots[corner].startIdx;
        const d = (g - sc + profile.pathLen) % profile.pathLen;
        if (d < profile.quadrantLen) return color;
    }
    return null;
}

/**
 * Convert a raw game-state position (global shared-path index or
 * home-lane/finish) into the token's LOCAL step count by subtracting
 * that color's startIdx.  This is what we display to the user.
 */
function globalToLocal(pos: number, tokenColor: string, colorCorner: ColorCorner | undefined, boardVariant?: BoardVariant): number {
    const profile = getBoardProfile(boardVariant);
    if (pos >= profile.homeLaneStart) return pos;      // home lane / finish — already local
    if (!colorCorner) return pos;
    const corner = colorCorner[tokenColor as keyof ColorCorner] as Corner | undefined;
    if (!corner) return pos;
    const startIdx = profile.cornerSlots[corner].startIdx;
    return (pos - startIdx + profile.pathLen) % profile.pathLen;
}

/**
 * Zone color for a token whose raw position is `pos` (global shared-path
 * index, or home-lane/finish).  Because `pos` is already a global
 * index we pass it straight to getOwnerColorForGlobal — no startIdx offset.
 */
function getZoneHex(
    pos: number,
    tokenColor: string,
    colorCorner: ColorCorner | undefined,
    is3077 = false,
    isRetro = false,
    boardVariant?: BoardVariant,
): string {
    const profile = getBoardProfile(boardVariant);
    const ringMap = is3077 ? FACTION_HEX_3077 : isRetro ? FACTION_HEX_RETRO : RING_HEX;
    const zoneMap = is3077 ? FACTION_HEX_3077 : isRetro ? FACTION_HEX_RETRO : ZONE_HEX;
    if (!colorCorner) return ringMap[tokenColor] || '#ffffff';
    if (pos >= profile.homeLaneStart) return ringMap[tokenColor] || '#ffffff';   // home lane → own color
    const owner = getOwnerColorForGlobal(pos, colorCorner, boardVariant);
    return (owner && zoneMap[owner]) || ringMap[tokenColor] || '#ffffff';
}

const HomeProgressRing = ({ pos, color, counterRotationDeg = 0, colorCorner, tokenColor, viewerColor, is3077 = false, isRetro = false, boardVariant }: { pos: number; color: string; counterRotationDeg?: number; colorCorner?: ColorCorner; tokenColor?: string; viewerColor?: string; is3077?: boolean; isRetro?: boolean; boardVariant?: BoardVariant }) => {
    const profile = getBoardProfile(boardVariant);
    const hex = (is3077 ? FACTION_HEX_3077 : isRetro ? FACTION_HEX_RETRO : RING_HEX)[color] || '#ffffff';
    const zoneHex = tokenColor && colorCorner ? getZoneHex(pos, tokenColor, colorCorner, is3077, isRetro, boardVariant) : hex;
    const r = 21;
    const C = 2 * Math.PI * r;
    const localPos = tokenColor && colorCorner ? globalToLocal(pos, tokenColor, colorCorner, boardVariant) : pos;
    const pct = Math.min(Math.max(localPos, 0), profile.finishIndex) / profile.finishIndex;
    const filled = pct * C;
    const isDone = pos === profile.finishIndex;

    const displayIndex = localPos;

    return (
        <div className="relative w-[74%] h-[74%] flex items-center justify-center" style={{ pointerEvents: 'none' }}>
            <svg width="100%" height="100%" viewBox="0 0 48 48" className="absolute inset-0">
                {isDone && (
                    <circle
                        cx="24"
                        cy="24"
                        r="16.5"
                        fill={hex}
                        fillOpacity="0.18"
                        stroke={hex}
                        strokeOpacity="0.4"
                        strokeWidth="1"
                    />
                )}
                <circle cx="24" cy="24" r={r} fill="none" stroke={hex} strokeOpacity="0.16" strokeWidth="4.2" />
                <circle
                    cx="24"
                    cy="24"
                    r={r}
                    fill="none"
                    stroke={hex}
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={`${filled} ${C - filled}`}
                    transform="rotate(-90 24 24)"
                    style={{ filter: `drop-shadow(0 0 4px ${hex}aa)`, transition: 'stroke-dasharray 0.6s ease' }}
                />
            </svg>
            {/* Text wrapper counter-rotated so it stays upright for user */}
            <div
                className="absolute inset-0 flex items-center justify-center"
                style={{ transform: `rotate(${counterRotationDeg}deg)` }}
            >
                <motion.span
                    key={isDone ? 'done' : `${displayIndex}-${zoneHex}`}
                    initial={isDone ? { scale: 0 } : undefined}
                    animate={isDone ? { scale: [0, 1.35, 1] } : { scale: 1 }}
                    transition={isDone ? { duration: 0.45, times: [0, 0.6, 1], ease: 'easeOut' } : undefined}
                    className="tabular-nums font-extrabold leading-none flex items-center justify-center"
                    style={{
                        color: zoneHex,
                        fontSize: displayIndex >= 10 ? '11.5px' : '12px',
                        textShadow: `0 0 6px ${zoneHex}`,
                        width: isDone ? '100%' : undefined,
                        height: isDone ? '100%' : undefined,
                    }}
                >
                    {isDone ? (
                        <svg viewBox="0 0 16 16" className="w-[54%] h-[54%]" fill="none" aria-hidden="true">
                            <path d="M3.2 8.4L6.5 11.6L12.8 4.8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                    ) : displayIndex === 0 ? '▶' : `${displayIndex}`}
                </motion.span>
            </div>
        </div>
    );
};

interface HomeBlockProps {
    color: 'green' | 'red' | 'yellow' | 'blue';
    corner: Corner;
    gridRow: string;
    gridCol: string;
    tokensInHome: number[];
    finishedTokens?: number[];
    positions?: number[];
    colorCorner?: ColorCorner;
    viewerColor?: string;
    onTokenClick: (tokenIndex: number) => void;
    onTokenHover?: (tokenIndex: number | null) => void;
    isDraggable?: boolean;
    counterRotationDeg?: number;
    diceValue?: number | null;
    gamePhase?: string;
    currentPlayer?: string;
    showHotkeys?: boolean;
    boardVariant?: BoardVariant;
    hasChamferedChassis?: boolean;
}

export function HomeBlock({
    color,
    corner,
    gridRow,
    gridCol,
    tokensInHome,
    finishedTokens = [],
    positions = [],
    colorCorner,
    viewerColor,
    onTokenClick,
    onTokenHover,
    isDraggable,
    counterRotationDeg = 0,
    diceValue = null,
    gamePhase = 'rolling',
    currentPlayer = '',
    showHotkeys = false,
    boardVariant,
    hasChamferedChassis = false,
}: HomeBlockProps) {
    const { preferences } = usePreferences();
    const is3077 = preferences.theme === '3077';
    const isRetro = preferences.theme === 'retro';
    const chassisTheme: ChassisTheme =
        preferences.theme === 'light' || preferences.theme === 'daybreak'
            ? 'daybreak'
            : is3077
              ? '3077'
              : 'retro';
    const profile = getBoardProfile(boardVariant);
    const tokenCount = positions.length > 0 ? positions.length : 4;
    const slotIndices = Array.from({ length: tokenCount }, (_, i) => i);
    const prevFinishedRef = useRef<number>(finishedTokens.length);
    const padRef = useRef<HTMLDivElement>(null);
    const isDeployReady = currentPlayer === color && gamePhase === 'moving' && diceValue === 6 && tokensInHome.length > 0;

    useEffect(() => {
        if (finishedTokens.length > prevFinishedRef.current) {
            const el = padRef.current;
            if (el) {
                const rect = el.getBoundingClientRect();
                const x = (rect.left + rect.width / 2) / window.innerWidth;
                const y = (rect.top + rect.height / 2) / window.innerHeight;
                const colorMap: Record<string, [number, number, number]> = is3077
                    ? {
                        green: [0, 255, 102],
                        red: [255, 0, 85],
                        yellow: [255, 208, 0],
                        blue: [0, 153, 255],
                    }
                    : isRetro
                      ? {
                          green: [52, 211, 153],
                          red: [251, 113, 133],
                          yellow: [251, 191, 36],
                          blue: [92, 225, 255],
                        }
                    : {
                        green: [16, 185, 129],
                        red: [239, 68, 68],
                        yellow: [245, 158, 11],
                        blue: [59, 130, 246],
                    };
                const rgb = colorMap[color] || [255, 255, 255];
                // CSS_LAYOUT_ANIMATION_PLAN §3.4: confetti is motion-only feedback;
                // the win state itself is announced by the overlay.
                if (prefersReducedMotion()) return;
                confetti({
                    particleCount: 60,
                    spread: 70,
                    origin: { x, y },
                    colors: [`rgb(${rgb[0]},${rgb[1]},${rgb[2]})`, is3077 ? '#00e5ff' : isRetro ? '#5CE1FF' : '#ffffff'],
                    startVelocity: 30,
                    gravity: 0.8,
                    scalar: 0.9,
                    drift: 0,
                    ticks: 80,
                });
            }
        }
        prevFinishedRef.current = finishedTokens.length;
    }, [finishedTokens, color, is3077, isRetro]);

    return (
        <div
            className={`board-home ${color} ${isDeployReady ? 'home-deploy-ready' : ''}`}
            data-corner={corner}
            data-token-count={tokenCount}
            data-board-variant={profile.variant}
            data-chamfered-yard={hasChamferedChassis ? 'true' : undefined}
            style={{ gridRow, gridColumn: gridCol }}
        >
            {hasChamferedChassis && (
                <YardCircuitFrameSvg color={color} corner={corner} theme={chassisTheme} />
            )}
            <div className="home-pad" data-token-count={tokenCount} ref={padRef}>
                {slotIndices.map((idx) => {
                    const isFinished = finishedTokens.includes(idx);
                    const isInHome = tokensInHome.includes(idx);
                    const isPlayerTurn = currentPlayer === color && gamePhase === 'moving';
                    const isValidHome = isInHome && isPlayerTurn && diceValue === 6;
                    return (
                        <div
                            key={idx}
                            className={`token-dot-wrapper ${isPlayerTurn && isInHome && !isValidHome ? 'token-home-invalid' : ''}`}
                            onMouseEnter={() => isValidHome && onTokenHover?.(idx)}
                            onMouseLeave={() => onTokenHover?.(null)}
                        >
                            {isInHome && (
                                <Token
                                    color={color}
                                    onClick={() => onTokenClick(idx)}
                                    isDraggable={isDraggable}
                                    isValidMove={isValidHome}
                                    counterRotationDeg={counterRotationDeg}
                                    pos={-1}
                                    hotkeyNumber={showHotkeys && isValidHome ? idx + 1 : undefined}
                                />
                            )}
                            {isFinished && (
                                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                    <HomeProgressRing pos={profile.finishIndex} color={color} counterRotationDeg={counterRotationDeg} colorCorner={colorCorner} tokenColor={color} is3077={is3077} isRetro={isRetro} boardVariant={profile.variant} />
                                </div>
                            )}
                            {!isInHome && !isFinished && (
                                (() => {
                                    const pos = positions[idx];
                                    const onTrack = typeof pos === 'number' && pos >= 0 && pos < profile.finishIndex;
                                    const isDone = typeof pos === 'number' && pos === profile.finishIndex;
                                    if (onTrack || isDone) {
                                        return <HomeProgressRing pos={pos} color={color} counterRotationDeg={counterRotationDeg} colorCorner={colorCorner} tokenColor={color} viewerColor={viewerColor} is3077={is3077} isRetro={isRetro} boardVariant={profile.variant} />;
                                    }
                                    return <span className="token-dot-placeholder" />;
                                })()
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
