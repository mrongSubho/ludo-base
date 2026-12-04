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

export interface DiaryCornerPlateProps {
    corner: Corner;
    gridRow: string;
    gridCol: string;
    counterRotationDeg?: number;
    players?: Player[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches BoardGrid localGameState shape
    localGameState: any;
    boardVariant?: BoardVariant;
    lastFeedText?: string | null;
}

const CW_CORNERS: readonly Corner[] = ['TL', 'TR', 'BR', 'BL'];

function getVisualCorner(physical: Corner, counterRotationDeg: number): Corner {
    const boardRot = (((-counterRotationDeg) % 360) + 360) % 360;
    const idx = CW_CORNERS.indexOf(physical);
    const shift = Math.round(boardRot / 90) % 4;
    return CW_CORNERS[(idx + shift) % 4];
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
    counterRotationDeg = 0,
    players = [],
    localGameState,
    boardVariant = 'standard',
    lastFeedText = null,
}: DiaryCornerPlateProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [ribbonNudged, setRibbonNudged] = useState(false);
    const reduced = useReducedMotion();

    const visualCorner = getVisualCorner(corner, counterRotationDeg);
    const hingeSide: 'left' | 'right' =
        visualCorner === 'TL' || visualCorner === 'BL' ? 'left' : 'right';
    const role: 'ledger' | 'codex' = hingeSide === 'left' ? 'ledger' : 'codex';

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
            setRibbonNudged(true);
            const t = window.setTimeout(() => setRibbonNudged(false), 620);
            prevPulseRef.current = totalScorePulse;
            return () => window.clearTimeout(t);
        }
        prevPulseRef.current = totalScorePulse;
    }, [totalScorePulse, reduced]);

    const anyGateUnlocked = duelRows.some((r) => r.gateUnlocked);
    const totalKicks = duelRows.reduce((acc, r) => acc + r.kicks, 0);
    const ariaTitle =
        role === 'ledger'
            ? (isOpen ? 'Close Match Ledger folio' : 'Open Match Ledger folio')
            : (isOpen ? 'Close Duel Codex folio' : 'Open Duel Codex folio');

    return (
        <div
            className="diary-corner-bay"
            data-corner={corner}
            data-role={role}
            style={{ gridRow, gridColumn: gridCol }}
        >
            <div
                className="diary-upright-stage"
                style={counterRotationDeg !== 0 ? { transform: `rotate(${counterRotationDeg}deg)` } : undefined}
            >
                <button
                    type="button"
                    className={`diary-folio-btn${isOpen ? ' is-open' : ''}`}
                    data-hinge={hingeSide}
                    aria-expanded={isOpen}
                    aria-label={ariaTitle}
                    onClick={(e) => {
                        e.stopPropagation();
                        setIsOpen((prev) => !prev);
                    }}
                >
                    <span className="diary-fore-edge" aria-hidden="true" />

                    {/* Ruled inner diary page */}
                    <div className="diary-page-bed" aria-hidden={!isOpen}>
                        <span className="diary-gutter-shadow" aria-hidden="true" />
                        {role === 'ledger' ? (
                            <>
                                <div className="diary-page-head">
                                    <span className="diary-page-title">LEDGER</span>
                                    <span className="diary-page-close-hint">TAP</span>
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
                                    <span className="diary-page-title">{isQuicky ? 'QUICKY' : 'CODEX'}</span>
                                    <span className="diary-page-close-hint">TAP</span>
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

                    {/* Folding 3D Hardcover Leaf */}
                    <div className="diary-cover-leaf" aria-hidden="true">
                        <div className="diary-cover-front">
                            <span className="diary-spine-ridge">
                                <span className="diary-hinge-knuckle" />
                                <span className="diary-hinge-knuckle" />
                            </span>
                            <span className="diary-stitch-frame" />
                            <span className="diary-dog-ear" />

                            <span className="diary-cover-eyebrow">
                                {role === 'ledger' ? 'MATCH LEDGER' : 'DUEL CODEX'}
                            </span>

                            <span className="diary-cover-crest">
                                {role === 'ledger' ? (
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 3l8 9-8 9-8-9 8-9z" />
                                        <circle cx="12" cy="12" r="2.6" />
                                    </svg>
                                ) : isQuicky ? (
                                    anyGateUnlocked ? (
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                                            <rect x="5" y="11" width="14" height="9" rx="2" />
                                            <path d="M8 11V7a4 4 0 0 1 7.4-2" />
                                        </svg>
                                    ) : (
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                                            <rect x="5" y="11" width="14" height="9" rx="2" />
                                            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                                        </svg>
                                    )
                                ) : (
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
                                        <path d="M9 12l2 2 4-4" />
                                    </svg>
                                )}
                            </span>

                            <span className="diary-cover-tally">
                                {role === 'ledger' ? (
                                    duelRows.map((row, idx) => (
                                        <React.Fragment key={row.color}>
                                            {idx > 0 && <span>·</span>}
                                            <span className={`diary-dot ${row.color}`} />
                                            <span>{colorInitial(row.color)}{row.score}</span>
                                        </React.Fragment>
                                    ))
                                ) : isQuicky ? (
                                    <span>{anyGateUnlocked ? 'GATE OPEN' : '1 KICK → GATE'}</span>
                                ) : (
                                    <span>{totalKicks > 0 ? `${totalKicks} KICKS` : '1V1 DUEL'}</span>
                                )}
                            </span>
                        </div>
                        <div className="diary-cover-back" />
                    </div>

                    <span className={`diary-ribbon${ribbonNudged ? ' is-nudged' : ''}`} aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}
