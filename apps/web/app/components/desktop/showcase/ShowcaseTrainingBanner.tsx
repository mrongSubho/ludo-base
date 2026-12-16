'use client';

import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
    ClassicGridIcon,
    CtfFlagBeaconIcon,
    OverdriveBoltIcon,
    QuickDeployIcon,
    SnakesLadderIcon,
} from '../../icons';
import type { ShowcaseTrainingTip } from './showcaseTypes';

interface ShowcaseTrainingBannerProps {
    tip: ShowcaseTrainingTip;
    tipIndex: number;
    tipCount: number;
    autoPlay: boolean;
    onPrevTip: () => void;
    onNextTip: () => void;
}

const TONE_BORDER_CLASS: Record<ShowcaseTrainingTip['tone'], string> = {
    accent: 'border-accent/50',
    positive: 'border-positive/50',
    warn: 'border-warn/55',
    negative: 'border-negative/55',
};

const TONE_BADGE_CLASS: Record<ShowcaseTrainingTip['tone'], string> = {
    accent: 'bg-accent-soft text-accent border-accent/40',
    positive: 'bg-positive/15 text-positive border-positive/40',
    warn: 'bg-warn/15 text-warn border-warn/45',
    negative: 'bg-negative/15 text-negative border-negative/45',
};

function TipIcon({
    icon,
    tone,
}: {
    icon: ShowcaseTrainingTip['icon'];
    tone: ShowcaseTrainingTip['tone'];
}) {
    const colorClass =
        tone === 'warn'
            ? 'text-warn'
            : tone === 'positive'
              ? 'text-positive'
              : tone === 'negative'
                ? 'text-negative'
                : 'text-accent';

    switch (icon) {
        case 'power':
            return <OverdriveBoltIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active />;
        case 'ctf':
            return <CtfFlagBeaconIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active />;
        case 'snakes':
            return <SnakesLadderIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active />;
        case 'quicky':
            return <QuickDeployIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active />;
        default:
            return <ClassicGridIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active />;
    }
}

export function ShowcaseTrainingBanner({
    tip,
    tipIndex,
    tipCount,
    autoPlay,
    onPrevTip,
    onNextTip,
}: ShowcaseTrainingBannerProps) {
    return (
        <div
            className="pointer-events-auto relative flex items-center justify-center max-w-[96%]"
            role="status"
            aria-live="polite"
            aria-atomic="true"
        >
            <AnimatePresence mode="wait">
                <motion.div
                    key={tip.id}
                    initial={{ opacity: 0, y: -6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 5, scale: 0.96 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className={`px-2.5 py-1.5 rounded-full bg-surface-panel/94 backdrop-blur-xl border shadow-lg flex items-center gap-2 max-w-full ${TONE_BORDER_CLASS[tip.tone]}`}
                >
                    <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            autoPlay ? 'bg-positive desktop-live-dot' : 'bg-ink-faint'
                        }`}
                        aria-hidden="true"
                    />
                    <TipIcon icon={tip.icon} tone={tip.tone} />
                    <span
                        className={`px-2 py-0.5 rounded-full border text-ludo-xs font-mono font-extrabold uppercase tracking-wider whitespace-nowrap shrink-0 ${TONE_BADGE_CLASS[tip.tone]}`}
                    >
                        {tip.badge}
                    </span>
                    <span className="text-ludo-xs font-medium text-ink-strong truncate min-w-0">
                        {tip.detail}
                    </span>

                    {tipCount > 1 && (
                        <div className="flex items-center gap-0.5 pl-1 border-l border-line-soft shrink-0">
                            <button
                                type="button"
                                onClick={onPrevTip}
                                aria-label="Previous training tip"
                                title="Previous training tip"
                                className="w-5 h-5 rounded-full text-ludo-xs font-mono font-bold text-ink-faint hover:text-ink-strong hover:bg-surface-recessed flex items-center justify-center cursor-pointer transition-colors"
                            >
                                ‹
                            </button>
                            <span className="text-ludo-xs font-mono text-ink-faint tabular-nums px-0.5">
                                {tipIndex + 1}/{tipCount}
                            </span>
                            <button
                                type="button"
                                onClick={onNextTip}
                                aria-label="Next training tip"
                                title="Next training tip"
                                className="w-5 h-5 rounded-full text-ludo-xs font-mono font-bold text-ink-faint hover:text-ink-strong hover:bg-surface-recessed flex items-center justify-center cursor-pointer transition-colors"
                            >
                                ›
                            </button>
                        </div>
                    )}
                </motion.div>
            </AnimatePresence>
        </div>
    );
}

export default ShowcaseTrainingBanner;
