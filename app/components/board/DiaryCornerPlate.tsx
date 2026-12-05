'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    computeQuickyScore,
    getBoardProfile,
    isHomeGateLocked,
    QUICKY_WIN_TARGET,
} from '@/lib/engine/core';
import type { BoardVariant, Corner, PlayerColor } from '@/lib/types';
import type { Player } from '@/hooks/useGameEngine';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export type OrigamiFoldStyle = 'reverse' | 'forward';
export type OrigamiCornerRole = 'ledger' | 'codex';

export interface DiaryCornerPlateProps {
    corner: Corner;
    gridRow: string;
    gridCol: string;
    foldStyle: OrigamiFoldStyle;
    role: OrigamiCornerRole;
    isOpen: boolean;
    onToggle: () => void;
    counterRotationDeg?: number;
    players?: Player[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches BoardGrid localGameState shape
    localGameState: any;
    boardVariant?: BoardVariant;
    lastFeedText?: string | null;
}

function shortLabel(player: Player | undefined, color: PlayerColor): string {
    const raw = (player?.name || color).trim();
    return raw.length > 7 ? raw.slice(0, 7) : raw;
}

function colorInitial(color: PlayerColor): string {
    return color[0].toUpperCase();
}

export function DiaryCornerPlate({
    corner,
    gridRow,
    gridCol,
    foldStyle,
    role,
    isOpen,
    onToggle,
    counterRotationDeg = 0,
    players = [],
    localGameState,
    boardVariant = 'standard',
    lastFeedText = null,
}: DiaryCornerPlateProps) {
    const [nudgePulse, setNudgePulse] = useState(false);
    const reduced = useReducedMotion();

    const profile = getBoardProfile(boardVariant);
    const gameMode: 'classic' | 'power' | 'quicky' = localGameState?.gameMode ?? 'classic';
    const isQuicky = gameMode === 'quicky';
    const currentPlayer: PlayerColor | undefined = localGameState?.currentPlayer;

    const duelRows = useMemo(() => {
        const seatedColors: PlayerColor[] =
            players.length > 0
                ? players.map((p) => p.color).slice(0, 2)
                : (['green', 'yellow'] as PlayerColor[]);
        const positions = localGameState?.positions || {};
        const matchStats = localGameState?.matchStats;

        return seatedColors.map((color) => {
            const player = players.find((p) => p.color === color);
            const arr: number[] = positions[color] || [];
            const home = arr.filter((p) => Number(p) === profile.finishIndex).length;
            const kicks = matchStats?.[color]?.kicks ?? 0;
            const gotKicked = matchStats?.[color]?.gotKicked ?? 0;
            const quicky = computeQuickyScore(positions, matchStats, color, profile.variant);
            const gateLocked = Boolean(localGameState && isHomeGateLocked(localGameState, color));
            const gateUnlocked = kicks >= 1;
            return {
                color,
                name: shortLabel(player, color),
                home,
                kicks,
                gotKicked,
                score: isQuicky ? Math.min(QUICKY_WIN_TARGET, quicky.total) : home,
                target: isQuicky ? QUICKY_WIN_TARGET : Math.max(1, arr.length || 4),
                gateLocked,
                gateUnlocked,
                isTurn: currentPlayer === color,
            };
        });
    }, [players, localGameState, profile.finishIndex, profile.variant, isQuicky, currentPlayer]);

    const totalScorePulse = duelRows.reduce((acc, r) => acc + r.home + r.kicks, 0);
    const prevPulseRef = useRef(totalScorePulse);

    useEffect(() => {
        if (totalScorePulse > prevPulseRef.current && !reduced) {
            setNudgePulse(true);
            const t = window.setTimeout(() => setNudgePulse(false), 680);
            prevPulseRef.current = totalScorePulse;
            return () => window.clearTimeout(t);
        }
        prevPulseRef.current = totalScorePulse;
    }, [totalScorePulse, reduced]);

    const anyGateUnlocked = duelRows.some((r) => r.gateUnlocked);
    const totalKicks = duelRows.reduce((acc, r) => acc + r.kicks, 0);
    const ariaTitle =
        role === 'ledger'
            ? (isOpen ? 'Fold Match Ledger corner' : 'Unfold Match Ledger corner')
            : (isOpen ? 'Fold Duel Codex corner' : 'Unfold Duel Codex corner');

    const uprightStyle =
        counterRotationDeg !== 0
            ? { transform: `rotate(${counterRotationDeg}deg)` }
            : undefined;

    return (
        <div
            className={`origami-corner-bay${isOpen ? ' is-open' : ''}${nudgePulse ? ' is-nudged' : ''}`}
            data-corner={corner}
            data-fold-style={foldStyle}
            data-role={role}
            style={{ gridRow, gridColumn: gridCol }}
        >
            {/* ── Reverse Dog-Ear: Tucked Sliver & Protruding Index Pull-Tab ── */}
            {foldStyle === 'reverse' && (
                <div className="origami-tucked-accent" aria-hidden="true">
                    <span className="origami-tucked-sliver" />
                    <button
                        type="button"
                        tabIndex={-1}
                        className={`origami-pull-tab${nudgePulse ? ' is-nudged' : ''}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onToggle();
                        }}
                    >
                        <span className="origami-pull-tab-grip" />
                    </button>
                </div>
            )}

            {/* ── Layer 1: Inner Fixed Triangle (always flush with the board) ── */}
            <div className="origami-inner-tri" aria-hidden="true">
                <span className="origami-crease-bevel" />
                {foldStyle === 'forward' && <span className="origami-cast-shadow" />}

                {/* Diagonal-aligned Match Ledger plaque on Reverse Dog-Ear inner triangle */}
                {foldStyle === 'reverse' && (
                    <div className="origami-plaque-anchor">
                        <div className="origami-plaque-upright" style={uprightStyle}>
                            <div className="origami-ledger-plaque">
                                <span className="origami-plaque-tag">MATCH LEDGER</span>
                                <span className="origami-plaque-tally">
                                    {duelRows.map((row, idx) => (
                                        <React.Fragment key={row.color}>
                                            {idx > 0 && <span className="origami-sep">·</span>}
                                            <span className={`diary-dot ${row.color}${row.isTurn ? ' is-turn' : ''}`} />
                                            <span>{colorInitial(row.color)}{row.score}</span>
                                        </React.Fragment>
                                    ))}
                                </span>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* ── Layer 2: 3D Animated Outer Triangle Leaf (pivots along exact 45° diagonal) ── */}
            <div className="origami-3d-stage" aria-hidden="true">
                <div className={`origami-leaf-pivot${nudgePulse && foldStyle === 'forward' ? ' is-gate-pulse' : ''}`}>
                    {/* Front face: visible when unfolded flat (0deg), restoring full square corner */}
                    <div className="origami-leaf-front">
                        <span className="origami-front-rule-grid" />
                    </div>

                    {/* Back face: embossed underside visible when Forward Dog-Ear folds inward (~174deg) */}
                    <div className="origami-leaf-back">
                        <span className="origami-underside-pattern" />
                        <span className="origami-underside-ridge" />
                        {foldStyle === 'forward' && (
                            <div className="origami-seal-anchor">
                                <div className="origami-seal-upright" style={uprightStyle}>
                                    <div className={`origami-gate-seal${isQuicky && anyGateUnlocked ? ' is-unlocked' : ''}`}>
                                        <span className="origami-seal-icon">
                                            {isQuicky ? (
                                                anyGateUnlocked ? (
                                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                                        <rect x="5" y="11" width="14" height="9" rx="2" />
                                                        <path d="M8 11V7a4 4 0 0 1 7.4-2" />
                                                    </svg>
                                                ) : (
                                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                                        <rect x="5" y="11" width="14" height="9" rx="2" />
                                                        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                                                    </svg>
                                                )
                                            ) : (
                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                                    <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
                                                    <path d="M9 12l2 2 4-4" />
                                                </svg>
                                            )}
                                        </span>
                                        <span className="origami-seal-label">
                                            {isQuicky
                                                ? (anyGateUnlocked ? 'GATE OPEN' : '1 KICK → GATE')
                                                : (totalKicks > 0 ? `${totalKicks} KICKS` : 'DUEL CODEX')}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* ── Layer 3: Unified Full-Square Unfolded Page Overlay (with 45° crease memory) ── */}
            <div className="origami-page-sheet" aria-hidden={!isOpen}>
                <span className="origami-crease-memory" aria-hidden="true" />
                <div className="origami-page-upright" style={uprightStyle}>
                    {role === 'ledger' ? (
                        <>
                            <div className="diary-page-head">
                                <span className="diary-page-title">MATCH LEDGER</span>
                                <span className="diary-page-close-hint">FOLD</span>
                            </div>
                            <div className="diary-ledger-rows">
                                {duelRows.map((row) => (
                                    <div
                                        key={row.color}
                                        className={`diary-ledger-row${row.isTurn ? ' is-active' : ''}`}
                                    >
                                        <span className="diary-ledger-name">
                                            <span className={`diary-dot ${row.color}`} />
                                            <span>{row.name}</span>
                                        </span>
                                        <span className="diary-pips" aria-label={`${row.score} of ${row.target}`}>
                                            {Array.from({ length: row.target }).map((_, i) => (
                                                <span
                                                    key={i}
                                                    className={`diary-pip${i < row.score ? ' is-filled' : ''}`}
                                                />
                                            ))}
                                        </span>
                                    </div>
                                ))}
                            </div>
                            <div className="diary-page-meta">
                                {lastFeedText || (currentPlayer ? `${currentPlayer.toUpperCase()} TURN` : 'LIVE DUEL')}
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="diary-page-head">
                                <span className="diary-page-title">{isQuicky ? 'QUICKY CODEX' : 'DUEL CODEX'}</span>
                                <span className="diary-page-close-hint">FOLD</span>
                            </div>
                            <div className="diary-rules-list">
                                {isQuicky ? (
                                    <>
                                        <span className="diary-rule-line">WIN: 3 PTS</span>
                                        <span className="diary-rule-line">HOME +1 · KICK +1</span>
                                        <span className="diary-rule-line">2ND HOME: 1 KICK</span>
                                    </>
                                ) : (
                                    <>
                                        <span className="diary-rule-line">WIN: 4 HOME</span>
                                        <span className="diary-rule-line">6 = DEPLOY + ROLL</span>
                                        <span className="diary-rule-line">KICK / HOME +ROLL</span>
                                    </>
                                )}
                            </div>
                            <div className="diary-gate-strip">
                                {duelRows.map((row) => (
                                    <span
                                        key={row.color}
                                        className={`diary-gate-chip${isQuicky && row.gateUnlocked ? ' is-open' : ''}`}
                                    >
                                        <span className={`diary-dot ${row.color}`} />
                                        <span>
                                            {isQuicky
                                                ? (row.gateUnlocked ? 'OPEN' : 'LOCK')
                                                : `K${row.kicks}`}
                                        </span>
                                    </span>
                                ))}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* ── Layer 4: Clipped Interactive Button (outer void stays pointer-events: none while folded) ── */}
            <button
                type="button"
                className={`origami-hit-btn${isOpen ? ' is-open' : ''}`}
                aria-expanded={isOpen}
                aria-label={ariaTitle}
                onClick={(e) => {
                    e.stopPropagation();
                    onToggle();
                }}
            />
        </div>
    );
}
