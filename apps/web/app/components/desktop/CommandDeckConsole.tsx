'use client';

import React, { useState } from 'react';
import { GameState, BoardPlayer } from '@3077/engine/types';
import { ColorCorner } from '@3077/engine/boardLayout';
import { Player } from '@/hooks/useGameEngine';
import {
    PlayerColor,
    getBoardProfile,
    getTeammateColor,
    resolveBoardVariant,
} from '@3077/engine/core';
import { DiceCubeIcon, KeyboardHotkeysIcon } from '../icons';

interface CommandDeckConsoleProps {
    localGameState: GameState;
    colorCorner: ColorCorner;
    myPlayer?: Player | BoardPlayer | null;
    onRollDice: () => void;
    onSelectToken: (tokenIndex: number) => void;
    canRoll: boolean;
    legalTokenIndices: number[];
}

const HOTKEY_LEGEND = [
    { key: 'SPACE', desc: 'Roll dice on your turn' },
    { key: '1 – 4', desc: 'Move legal token' },
    { key: 'Q W E R', desc: 'Cast Power Armory card' },
    { key: 'C / ENTER', desc: 'Focus tactical chat' },
    { key: 'ESC', desc: 'Close drawer or menu' },
] as const;

export default function CommandDeckConsole({
    localGameState,
    colorCorner: _colorCorner,
    myPlayer,
    onRollDice,
    onSelectToken,
    canRoll,
    legalTokenIndices,
}: CommandDeckConsoleProps) {
    const [showHotkeys, setShowHotkeys] = useState(false);

    const ownColor = myPlayer?.color as PlayerColor | undefined;
    const turnColor = localGameState.currentPlayer as PlayerColor;
    const isMyTurn = Boolean(ownColor && turnColor === ownColor);
    const gamePhase = localGameState.gamePhase;
    const diceValue = localGameState.diceValue;

    const variant =
        localGameState.boardVariant ??
        resolveBoardVariant(localGameState.gameMode, localGameState.playerCount);
    const profile = getBoardProfile(variant);
    const teammateColor =
        localGameState.playerCount === '2v2'
            ? getTeammateColor(turnColor, '2v2')
            : null;
    const selfAllHome = (localGameState.positions?.[turnColor] || []).every(
        (p) => Number(p) === profile.finishIndex,
    );
    const activeControlColor: PlayerColor =
        selfAllHome && teammateColor ? teammateColor : turnColor;
    const pawnCount =
        (localGameState.positions?.[activeControlColor] || []).length || 4;
    const pawnSlots = Array.from({ length: pawnCount }, (_, idx) => idx);

    return (
        <div className="relative w-full max-w-xl mx-auto shrink-0">
            {showHotkeys && (
                <div
                    role="dialog"
                    aria-label="Keyboard shortcuts"
                    className="absolute bottom-full right-0 mb-2 w-72 p-3.5 rounded-xl bg-surface-panel border border-line-strong shadow-xl z-40 flex flex-col gap-2"
                >
                    <div className="flex items-center justify-between border-b border-line-soft pb-2">
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-accent">
                            Keyboard Controls
                        </span>
                        <button
                            type="button"
                            onClick={() => setShowHotkeys(false)}
                            className="text-ludo-xs font-mono text-ink-muted hover:text-ink-strong cursor-pointer"
                        >
                            ESC
                        </button>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        {HOTKEY_LEGEND.map((item) => (
                            <div
                                key={item.key}
                                className="flex items-center justify-between gap-2 text-ludo-xs"
                            >
                                <span className="text-ink-muted">{item.desc}</span>
                                <span className="keycap-badge shrink-0">{item.key}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="desktop-card px-3.5 py-2 flex items-center justify-between gap-3">
                {/* Turn Status Readout */}
                <div className="flex items-center gap-2.5 min-w-0">
                    <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                            isMyTurn ? 'bg-positive desktop-live-dot' : 'bg-ink-faint'
                        }`}
                        aria-hidden="true"
                    />
                    <div className="flex flex-col min-w-0">
                        <span className="text-ludo-xs font-bold uppercase tracking-wider text-ink-strong truncate">
                            {isMyTurn ? 'Your Turn' : `${turnColor.toUpperCase()} Turn`}
                        </span>
                        <span className="text-ludo-xs font-mono text-ink-muted truncate tabular-nums">
                            {gamePhase === 'rolling'
                                ? isMyTurn
                                    ? 'Ready to roll'
                                    : 'Waiting for roll'
                                : gamePhase === 'moving'
                                  ? isMyTurn
                                      ? `Rolled ${diceValue} · Select token`
                                      : `Rolled ${diceValue} · Moving`
                                  : 'Resolving move'}
                        </span>
                    </div>
                </div>

                {/* Action Controls + Hotkeys Trigger */}
                <div className="flex items-center gap-2 shrink-0">
                    {isMyTurn && gamePhase === 'rolling' && (
                        <button
                            type="button"
                            data-press="hero"
                            onClick={onRollDice}
                            disabled={!canRoll}
                            className="h-9 px-4 rounded-xl bg-accent text-accent-ink font-bold text-ludo-xs uppercase tracking-wider inline-flex items-center gap-2 hover:brightness-110 disabled:opacity-45 cursor-pointer transition-opacity"
                        >
                            <DiceCubeIcon className="w-4 h-4" active />
                            <span>Roll</span>
                            <span className="keycap-badge keycap-badge-active">SPACE</span>
                        </button>
                    )}

                    {isMyTurn && gamePhase === 'moving' && (
                        <div className="flex items-center gap-1.5">
                            {pawnSlots.map((tokenIdx) => {
                                const isLegal = legalTokenIndices.includes(tokenIdx);
                                return (
                                    <button
                                        key={tokenIdx}
                                        type="button"
                                        data-press={isLegal ? 'tactile' : 'none'}
                                        disabled={!isLegal}
                                        onClick={() => onSelectToken(tokenIdx)}
                                        className={`h-9 px-2.5 rounded-xl text-ludo-xs font-mono font-bold inline-flex items-center gap-1.5 transition-colors ${
                                            isLegal
                                                ? 'bg-accent text-accent-ink cursor-pointer'
                                                : 'bg-surface-recessed text-ink-faint border border-line-soft opacity-45 cursor-not-allowed'
                                        }`}
                                    >
                                        <span>P{tokenIdx + 1}</span>
                                        {isLegal && (
                                            <span className="keycap-badge keycap-badge-active">
                                                {tokenIdx + 1}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {!isMyTurn && (
                        <span className="px-3 py-1.5 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-muted">
                            STANDBY
                        </span>
                    )}

                    <button
                        type="button"
                        onClick={() => setShowHotkeys((v) => !v)}
                        title="Keyboard shortcuts"
                        aria-label="Keyboard shortcuts"
                        aria-expanded={showHotkeys}
                        className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                            showHotkeys
                                ? 'bg-surface-hover border-accent text-accent'
                                : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong'
                        }`}
                    >
                        <KeyboardHotkeysIcon className="w-4 h-4" active={showHotkeys} />
                    </button>
                </div>
            </div>
        </div>
    );
}
