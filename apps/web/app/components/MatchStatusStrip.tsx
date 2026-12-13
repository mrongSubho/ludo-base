'use client';

import React, { useEffect, useState } from 'react';
import type { MatchConnectionStatus } from '@3077/protocol/matchProtocol';

export const MatchStatusStrip = ({
    modeLabel,
    spectators = 0,
    watching = false,
    matchConnectionStatus,
    streamNode,
    revealToken = 0,
}: {
    modeLabel: string;
    spectators?: number;
    watching?: boolean;
    matchConnectionStatus?: MatchConnectionStatus;
    streamNode?: React.ReactNode;
    revealToken?: number;
}) => {
    const [visible, setVisible] = useState(true);
    const [mode, format = '1v1', wager = 'Free'] = modeLabel.split(' · ');
    const connectionLabel = matchConnectionStatus === 'connected'
        ? 'NET'
        : matchConnectionStatus === 'reconnecting'
            ? 'DEGRADED'
            : matchConnectionStatus === 'syncing'
                ? 'RESYNC'
                : 'LOCAL';
    const qualityLevel = matchConnectionStatus === 'connected'
        ? 4
        : matchConnectionStatus === 'reconnecting'
            ? 2
            : matchConnectionStatus === 'syncing'
                ? 1
                : 3;

    useEffect(() => {
        setVisible(true);
        const timer = window.setTimeout(() => setVisible(false), 3000);
        return () => window.clearTimeout(timer);
    }, [modeLabel, revealToken]);

    return (
        <div className={`match-status-strip ${visible ? 'is-visible' : 'is-hidden'}`} aria-label="Match status">
            <button
                type="button"
                className="match-status-panel"
                onClick={() => setVisible(false)}
                aria-label="Hide match status"
            >
                <span className="match-status-side match-status-left">
                    <span className="match-status-pill match-status-connection-pill">{connectionLabel}</span>
                    <span className={`match-status-quality quality-${qualityLevel}`} aria-label={`${connectionLabel} connection quality`}>
                        <i /><i /><i /><i />
                    </span>
                </span>
                <span className="match-status-center">
                    <span className="match-status-mode">{mode}</span>
                    <span className="match-status-separator">·</span>
                    <span>{format}</span>
                    <span className="match-status-separator">·</span>
                    <span>{wager}</span>
                </span>
                <span className="match-status-side match-status-right">
                    <span className={`match-status-pill match-status-live-pill ${watching ? 'watching' : ''}`}>
                        <span className="match-status-live-dot" />
                        {watching ? 'Inspecting' : 'Live'}
                    </span>
                    {spectators > 0 && <span className="match-status-spectator-count">◉ {spectators}</span>}
                </span>
            </button>
            {streamNode && visible && (
                <span className="match-status-stream">{streamNode}</span>
            )}
        </div>
    );
};
