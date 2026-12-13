"use client";

import React from 'react';
import type { MatchConnectionStatus } from '@3077/protocol/matchProtocol';

const LABEL: Record<MatchConnectionStatus, string> = {
    offline: 'LOCAL',
    connected: 'LIVE',
    reconnecting: 'DEGRADED',
    syncing: 'RESYNC',
    ended: 'ENDED',
};

const TITLE: Record<MatchConnectionStatus, string> = {
    offline: 'Not in a networked match — local/bot only',
    connected: 'Live — authoritative snapshots current',
    reconnecting: 'Degraded — local timers paused until resync',
    syncing: 'Resyncing — fetching authoritative match state',
    ended: 'Match finished',
};

/**
 * N5 — in-match connection badge. Never a silent freeze: status is always visible.
 * `compact` matches BoardHeaderCompact density.
 */
export function ConnectionBadge({
    status,
    compact = false,
}: {
    status: MatchConnectionStatus;
    compact?: boolean;
}) {
    const label = LABEL[status] ?? status;
    const title = TITLE[status] ?? status;
    const tone =
        status === 'connected' ? 'ok' :
        status === 'ended' ? 'end' :
        status === 'offline' ? 'off' : 'warn';

    if (compact) {
        const connectionClass = {
            off: 'text-ink-faint border-line-soft bg-surface-recessed',
            ok: 'text-positive border-positive/30 bg-positive/10',
            warn: 'text-warn border-warn/35 bg-warn/10 animate-pulse',
            end: 'text-ink-muted border-line-soft bg-surface-panel',
        }[tone];
        return (
            <span
                className={`rounded-full border px-1.5 py-0.5 text-ludo-xs font-bold label-chrome tracking-[0.16em] whitespace-nowrap ${connectionClass}`}
                role="status"
                aria-live="polite"
                aria-label={`Match connection: ${label}`}
                title={title}
                data-conn={status}
            >
                {label}
            </span>
        );
    }

    return (
        <div
            className={`conn-badge conn-badge-${tone}`}
            role="status"
            aria-live="polite"
            title={title}
            data-conn={status}
        >
            <span className="conn-badge-dot" aria-hidden />
            <span className="conn-badge-label">{label}</span>
        </div>
    );
}

export default ConnectionBadge;
