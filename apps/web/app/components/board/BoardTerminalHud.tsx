"use client";

import React from 'react';
import { AnimatePresence, motion, useTransform, type MotionValue } from 'framer-motion';
import { SimBotIcon } from '../icons';
import { TerminalTypeText } from '../TerminalTypeText';
import type { CombatFeedLine, PrimaryTurnLine } from '@3077/engine/matchFeed';

export function BoardTerminalHud({
    line1,
    line2,
}: {
    line1: PrimaryTurnLine | null;
    line2: CombatFeedLine | null;
}) {
    const hasLine1 = Boolean(line1 && line1.text.trim().length > 0);
    if (!hasLine1 && !line2) return null;

    const isYours = Boolean(line1 && (line1.tone === 'yours' || line1.tone === 'target'));
    return (
        <div
            className={`board-terminal-hud ${!hasLine1 ? 'is-line2-promoted' : ''}`}
            aria-live="polite"
        >
            {hasLine1 && line1 && (
                <div
                    className={`board-turn-status board-terminal-line1 ${isYours ? 'is-yours' : ''} tone-${line1.tone}`}
                    data-seat-color={line1.color}
                >
                    <span className="board-turn-status-dot shrink-0" />
                    {!isYours && <SimBotIcon className="w-3 h-3 shrink-0 opacity-75" />}
                    <TerminalTypeText
                        key={line1.text}
                        text={line1.text}
                        charMs={16}
                        trailingEllipsis
                    />
                </div>
            )}

            <div className="board-terminal-line2-slot">
                <AnimatePresence mode="wait">
                    {line2 && (
                        <motion.div
                            key={line2.id}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.16, ease: 'easeOut' }}
                            className={`board-terminal-line2 tone-${line2.tone}`}
                        >
                            <span className="board-terminal-line2-prefix" aria-hidden="true">&gt;</span>
                            <TerminalTypeText
                                key={`${line2.id}-${line2.text}`}
                                text={line2.text}
                                charMs={14}
                                trailingEllipsis
                            />
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}

export function useBoardLayoutRotation(smoothProgress: MotionValue<number>) {
    return useTransform(smoothProgress, [0, 1], [270, -90]);
}
