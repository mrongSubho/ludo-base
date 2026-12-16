'use client';

import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
    ChipsHexIcon,
    EyeSpectateIcon,
    LiveRadarIcon,
    QuickDeployIcon,
    SimBotIcon,
    SquadLinkIcon,
} from '../../icons';
import type { TableSettingNotice } from './showcaseTypes';

interface TableSettingOverlayProps {
    notice: TableSettingNotice | null;
}

const TONE_WRAP_CLASS: Record<TableSettingNotice['tone'], string> = {
    accent: 'border-accent/55',
    positive: 'border-positive/55',
    warn: 'border-warn/55',
    muted: 'border-line-strong',
};

const TONE_BADGE_CLASS: Record<TableSettingNotice['tone'], string> = {
    accent: 'bg-accent-soft text-accent border-accent/40',
    positive: 'bg-positive/15 text-positive border-positive/40',
    warn: 'bg-warn/15 text-warn border-warn/40',
    muted: 'bg-surface-recessed text-ink-muted border-line-soft',
};

function NoticeIcon({ icon, tone }: { icon: TableSettingNotice['icon']; tone: TableSettingNotice['tone'] }) {
    const colorClass =
        tone === 'positive'
            ? 'text-positive'
            : tone === 'warn'
              ? 'text-warn'
              : tone === 'accent'
                ? 'text-accent'
                : 'text-ink-muted';

    switch (icon) {
        case 'public':
        case 'broadcast':
            return <LiveRadarIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active={tone !== 'muted'} />;
        case 'inspect':
            return <EyeSpectateIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active={tone !== 'muted'} />;
        case 'betting':
        case 'stake':
            return <ChipsHexIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active={tone !== 'muted'} />;
        case 'timer':
            return <QuickDeployIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active={tone !== 'muted'} />;
        case 'bots':
            return <SimBotIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} active={tone !== 'muted'} />;
        default:
            return <SquadLinkIcon className={`w-3.5 h-3.5 shrink-0 ${colorClass}`} />;
    }
}

export function TableSettingOverlay({ notice }: TableSettingOverlayProps) {
    return (
        <div
            className="pointer-events-none relative flex items-center justify-center max-w-[94%]"
            role="status"
            aria-live="polite"
            aria-atomic="true"
        >
            <AnimatePresence mode="wait">
                {notice && (
                    <motion.div
                        key={notice.id}
                        initial={{ opacity: 0, y: -8, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.96 }}
                        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                        className={`px-3 py-1.5 rounded-full bg-surface-panel/96 backdrop-blur-xl border shadow-xl flex items-center gap-2 max-w-full ${TONE_WRAP_CLASS[notice.tone]}`}
                    >
                        <NoticeIcon icon={notice.icon} tone={notice.tone} />
                        <span
                            className={`px-2 py-0.5 rounded-full border text-ludo-xs font-mono font-extrabold uppercase tracking-wider whitespace-nowrap shrink-0 ${TONE_BADGE_CLASS[notice.tone]}`}
                        >
                            {notice.badge}
                        </span>
                        <span className="text-ludo-xs font-semibold text-ink-strong truncate min-w-0">
                            {notice.detail}
                        </span>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
