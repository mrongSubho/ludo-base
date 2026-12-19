'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
    const [mounted, setMounted] = useState(false);
    const [skewMs] = useState(() => activeMatch.serverNow - Date.now());
    const [nowMs, setNowMs] = useState(() => Date.now() + skewMs);
    const [busy, setBusy] = useState(false);
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const titleId = useId();

    useEffect(() => {
        setMounted(true);
    }, []);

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

    useEffect(() => {
        if (!mounted) return;
        const prev = document.activeElement as HTMLElement | null;
        dialogRef.current?.focus();

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && (isKicked || expiredLocally)) {
                e.preventDefault();
                e.stopImmediatePropagation();
                onDismissKicked(activeMatch);
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            if (prev && prev.isConnected) prev.focus?.();
        };
    }, [mounted, isKicked, expiredLocally, onDismissKicked, activeMatch]);

    if (!mounted) return null;

    return createPortal(
        <div
            data-testid="rejoin-match-modal"
            className="fixed inset-0 z-[1150] flex items-center justify-center bg-surface-page/80 backdrop-blur-md p-4"
        >
            <motion.div
                ref={dialogRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                initial={reduced ? false : { scale: 0.94, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: reduced ? 0.01 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                className={`panel-shell-3077 relative overflow-hidden w-full max-w-sm rounded-2xl border bg-surface-panel p-6 text-center flex flex-col items-center gap-4 shadow-2xl focus:outline-none ${
                    isKicked || expiredLocally
                        ? 'border-negative/60'
                        : isTier1
                          ? 'border-warn/60'
                          : 'border-accent/60'
                }`}
            >
                <HudCornerTicks />

                {isKicked || expiredLocally ? (
                    <>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-negative/15 border border-negative/45 text-ludo-xs font-mono font-bold label-chrome uppercase tracking-[0.18em] text-negative">
                            <WarningHexIcon className="w-3.5 h-3.5" />
                            Removed for AFK
                        </span>
                        <div className="space-y-1.5">
                            <h2 id={titleId} className="text-ludo-lg font-extrabold text-ink-strong tracking-tight">
                                Permanent Bot Takeover
                            </h2>
                            <p className="text-ludo-sm text-negative font-medium">
                                {getKickReasonMessage(activeMatch.kickReason ?? 'afk_timeout')}
                            </p>
                            <p className="text-ludo-xs font-mono uppercase tracking-wider text-ink-muted">
                                {activeMatch.gameMode} · {activeMatch.playerCount} · AFK {Math.max(1, activeMatch.afkTriggers)}/{AFK_MAX_TRIGGERS}
                            </p>
                        </div>
                        <Button
                            variant="danger"
                            size="lg"
                            fullWidth
                            onClick={() => onDismissKicked(activeMatch)}
                            className="uppercase tracking-[0.14em]"
                        >
                            Close
                        </Button>
                    </>
                ) : (
                    <>
                        <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-ludo-xs font-mono font-bold label-chrome uppercase tracking-[0.18em] ${
                                isTier1
                                    ? 'bg-warn/15 border-warn/45 text-warn'
                                    : 'bg-accent/15 border-accent/45 text-accent'
                            }`}
                        >
                            {isTier1 ? <WarningHexIcon className="w-3.5 h-3.5" /> : <OverdriveBoltIcon className="w-3.5 h-3.5" active />}
                            {isTier1 ? `AFK ${Math.max(1, activeMatch.afkTriggers)}/${AFK_MAX_TRIGGERS}` : 'Match Active'}
                        </span>

                        <div className="space-y-1.5 w-full">
                            <h2 id={titleId} className="text-ludo-lg font-extrabold text-ink-strong tracking-tight">
                                Live Match Found
                            </h2>
                            <p className="text-ludo-sm font-mono font-bold text-ink-strong uppercase tracking-wider tabular-nums">
                                {activeMatch.gameMode} · {activeMatch.playerCount}
                                {isTier1 && deadlineAt != null ? ` · ${formatRemaining(remainingMs)}` : ''}
                            </p>
                            {isTier1 && deadlineAt != null && (
                                <div className="mt-2 h-1.5 w-full rounded-full bg-surface-recessed border border-line-soft overflow-hidden">
                                    <div
                                        className="h-full origin-left bg-warn"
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
                                variant="danger"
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
                                className="uppercase tracking-[0.14em]"
                            >
                                {busy ? 'Exiting…' : 'Exit Match'}
                            </Button>
                        </div>
                    </>
                )}
            </motion.div>
        </div>,
        document.body,
    );
}
