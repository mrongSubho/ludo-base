'use client';

import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import type { ActiveMatchSummary } from '@/app/api/matches/active/route';
import { AFK_MAX_TRIGGERS, getKickReasonMessage } from '@3077/engine/afkPolicy';
import { prefersReducedMotion } from '@3077/client/motion';
import Button from './Button';
import { HudCornerTicks } from './HudPrimitives';
import { OverdriveBoltIcon, WarningHexIcon } from './icons';

interface RejoinMatchModalProps {
    activeMatch: ActiveMatchSummary;
    onRejoin: (match: ActiveMatchSummary) => void;
    onExitMatch: (match: ActiveMatchSummary) => Promise<void>;
    onDismissKicked: (match: ActiveMatchSummary) => void;
}

function formatRemaining(ms: number): string {
    const totalSecs = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    if (secs === 0 && mins > 0) return `${mins} min left`;
    return `${mins}:${secs.toString().padStart(2, '0')} left`;
}

export function RejoinMatchModal({
    activeMatch,
    onRejoin,
    onExitMatch,
    onDismissKicked,
}: RejoinMatchModalProps) {
    const [skewMs] = useState(() => activeMatch.serverNow - Date.now());
    const [nowMs, setNowMs] = useState(() => Date.now() + skewMs);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (activeMatch.seatStatus !== 'tier1_afk') return;
        const iv = window.setInterval(() => {
            setNowMs(Date.now() + skewMs);
        }, 250);
        return () => window.clearInterval(iv);
    }, [activeMatch.seatStatus, skewMs]);

    const isKicked = activeMatch.seatStatus === 'kicked';
    const isTier1 = activeMatch.seatStatus === 'tier1_afk';
    const deadlineAt = activeMatch.afkDeadlineAt;
    const windowMs = Math.max(1000, activeMatch.afkWindowMs ?? 300_000);
    const remainingMs = deadlineAt != null ? Math.max(0, deadlineAt - nowMs) : 0;
    const expiredLocally = isTier1 && deadlineAt != null && remainingMs <= 0;
    const progress = deadlineAt != null ? Math.min(1, Math.max(0, remainingMs / windowMs)) : 1;
    const reduced = prefersReducedMotion();

    return (
        <div
            data-testid="rejoin-match-modal"
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
        >
            <motion.div
                initial={reduced ? false : { scale: 0.94, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: reduced ? 0.01 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                className={`panel-shell-3077 relative overflow-hidden w-full max-w-sm rounded-2xl border bg-surface-panel/95 p-6 text-center flex flex-col items-center gap-4 ${
                    isKicked || expiredLocally
                        ? 'border-red-500/60 shadow-[0_0_40px_rgba(239,68,68,0.28)]'
                        : isTier1
                          ? 'border-amber-400/60 shadow-[0_0_36px_rgba(251,191,36,0.22)]'
                          : 'border-accent/60 shadow-[0_0_36px_color-mix(in_srgb,var(--accent)_25%,transparent)]'
                }`}
            >
                <HudCornerTicks />

                {isKicked || expiredLocally ? (
                    <>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-500/20 border border-red-400/50 text-ludo-xs font-mono font-black uppercase tracking-[0.18em] text-red-300">
                            <WarningHexIcon className="w-3.5 h-3.5" />
                            Removed for AFK
                        </span>
                        <div className="space-y-1.5">
                            <h2 className="text-lg font-extrabold text-white tracking-tight">
                                Permanent Bot Takeover
                            </h2>
                            <p className="text-sm text-red-200 font-medium">
                                {getKickReasonMessage(activeMatch.kickReason ?? 'afk_timeout')}
                            </p>
                            <p className="text-ludo-xs font-mono uppercase tracking-wider text-ink-muted">
                                {activeMatch.gameMode} · {activeMatch.playerCount} · AFK {Math.max(1, activeMatch.afkTriggers)}/{AFK_MAX_TRIGGERS}
                            </p>
                        </div>
                        <Button
                            variant="primary"
                            size="lg"
                            fullWidth
                            onClick={() => onDismissKicked(activeMatch)}
                            className="uppercase tracking-[0.14em] bg-red-600 hover:bg-red-500 text-white"
                        >
                            Close
                        </Button>
                    </>
                ) : (
                    <>
                        <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-ludo-xs font-mono font-black uppercase tracking-[0.18em] ${
                                isTier1
                                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                    : 'bg-accent/15 border-accent/45 text-accent'
                            }`}
                        >
                            {isTier1 ? <WarningHexIcon className="w-3.5 h-3.5" /> : <OverdriveBoltIcon className="w-3.5 h-3.5" active />}
                            {isTier1 ? `AFK ${Math.max(1, activeMatch.afkTriggers)}/${AFK_MAX_TRIGGERS}` : 'Match Active'}
                        </span>

                        <div className="space-y-1.5 w-full">
                            <h2 className="text-lg font-extrabold text-white tracking-tight">
                                Live Match Found
                            </h2>
                            <p className="text-sm font-mono font-bold text-ink-strong uppercase tracking-wider">
                                {activeMatch.gameMode} · {activeMatch.playerCount}
                                {isTier1 && deadlineAt != null ? ` · ${formatRemaining(remainingMs)}` : ''}
                            </p>
                            {isTier1 && deadlineAt != null && (
                                <div className="mt-2 h-1.5 w-full rounded-full bg-black/45 overflow-hidden">
                                    <div
                                        className="h-full origin-left bg-amber-400"
                                        style={{ transform: `scaleX(${progress})` }}
                                    />
                                </div>
                            )}
                        </div>

                        <div className="w-full flex flex-col gap-2 pt-1">
                            <Button
                                variant="primary"
                                size="lg"
                                fullWidth
                                disabled={busy}
                                onClick={() => onRejoin(activeMatch)}
                                className="uppercase tracking-[0.14em]"
                            >
                                Rejoin Match
                            </Button>
                            <Button
                                variant="secondary"
                                size="lg"
                                fullWidth
                                disabled={busy}
                                onClick={async () => {
                                    setBusy(true);
                                    try {
                                        await onExitMatch(activeMatch);
                                    } finally {
                                        setBusy(false);
                                    }
                                }}
                                className="uppercase tracking-[0.14em] border-red-400/40 text-red-200 hover:bg-red-500/15"
                            >
                                {busy ? 'Exiting…' : 'Exit Match'}
                            </Button>
                        </div>
                    </>
                )}
            </motion.div>
        </div>
    );
}
