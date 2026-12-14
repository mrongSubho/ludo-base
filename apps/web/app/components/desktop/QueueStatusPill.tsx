'use client';

import React from 'react';
import { useMatchQueue } from '@/hooks/MatchQueueContext';
import { Button } from '../Button';
import { CloseReticleIcon, CopyClipboardIcon, QuickDeployIcon, SimBotIcon } from '../icons';
import { formatCompactChips } from '@3077/web3/chips';
import { useToast } from '../Toast';
import type { DesktopGameMode, DesktopMatchShape } from '@/hooks/MatchQueueContext';

interface QueueStatusPillProps {
    gameMode: string;
    matchType: string;
    onJumpToPlay: () => void;
    activeWorkspace: string;
}

function formatDuration(sec: number): string {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const MODE_LABELS: Record<string, string> = {
    power: 'POWER',
    classic: 'CLASSIC',
    quicky: 'QUICKY',
    snakes: 'SNAKES',
    ctf: 'CTF',
};

export function QueueStatusPill({
    gameMode,
    matchType,
    onJumpToPlay,
    activeWorkspace,
}: QueueStatusPillProps) {
    const queue = useMatchQueue();
    const toast = useToast();

    if (!queue) return null;

    const {
        launch,
        mmStatus,
        searchTime,
        activeWager,
        isBackfillingBots,
        isQueueActive,
        isPartyForming,
        secondsToJoin,
        cancelActiveQueue,
        triggerBotBackfill,
    } = queue;

    const lobbyState = launch.lobbyState;
    const modeShort = MODE_LABELS[gameMode] ?? gameMode.toUpperCase();
    const stakeLabel = activeWager > 0 ? `${formatCompactChips(activeWager)} CHIPS` : 'FREE';

    // Case 1: Active Matchmaking / Hybrid Search
    if (isQueueActive) {
        const isMatched = mmStatus === 'matched';
        const canBackfillFreeAi = activeWager === 0 && searchTime >= 12 && !isMatched;

        return (
            <div
                className="relative overflow-hidden flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-surface-recessed border border-accent/55"
                role="status"
                aria-live="polite"
            >
                <span className="w-2 h-2 rounded-full bg-accent desktop-live-dot shrink-0" aria-hidden="true" />

                <div className="flex items-center gap-2 text-ludo-xs font-mono">
                    <span className="font-bold uppercase tracking-wider text-accent">
                        {isMatched ? 'MATCH LOCKED' : mmStatus === 'expanding' ? 'WIDENING' : 'QUEUEING'}
                    </span>
                    {isMatched && secondsToJoin !== null && (
                        <span
                            className="px-1.5 py-0.5 rounded bg-surface-panel border border-warn/45 font-bold text-warn tabular-nums"
                            title="Seconds left to enter your assigned room"
                        >
                            {secondsToJoin}s
                        </span>
                    )}
                    <span className="text-ink-faint">·</span>
                    <span className="font-semibold text-ink-strong">
                        {matchType} {modeShort}
                    </span>
                    <span className="text-ink-faint">·</span>
                    <span className="text-ink-muted tabular-nums">{stakeLabel}</span>
                    <span className="px-1.5 py-0.5 rounded bg-surface-panel border border-line-soft font-bold text-ink-strong tabular-nums">
                        {formatDuration(searchTime)}
                    </span>
                </div>

                {canBackfillFreeAi && (
                    <Button
                        variant="secondary"
                        size="sm"
                        loading={isBackfillingBots}
                        leftIcon={<SimBotIcon className="w-3.5 h-3.5 text-accent" />}
                        onClick={() => void triggerBotBackfill()}
                        className="!h-7 !px-2 text-ludo-xs"
                    >
                        Play AI Table
                    </Button>
                )}

                {activeWorkspace !== 'play' && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={onJumpToPlay}
                        className="!h-7 !px-2 text-ludo-xs text-accent"
                    >
                        View Queue
                    </Button>
                )}

                {!isMatched && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={cancelActiveQueue}
                        aria-label="Cancel matchmaking search"
                        title="Cancel matchmaking search"
                        className="!w-7 !h-7 rounded-md text-ink-muted hover:text-negative"
                    >
                        <CloseReticleIcon className="w-3.5 h-3.5" />
                    </Button>
                )}
            </div>
        );
    }

    // Case 2: Forming Private / Squad Room
    if (isPartyForming && lobbyState) {
        const joinedCount = (lobbyState.slots || []).filter((s) => s.status === 'joined').length;
        const totalSlots = (lobbyState.slots || []).length || (lobbyState.matchType === '1v1' ? 2 : 4);
        const code = lobbyState.roomCode;

        const copyInvite = () => {
            try {
                const url = new URL(window.location.href);
                url.searchParams.set('room', code);
                void navigator.clipboard.writeText(url.toString());
                toast(`Room #${code} invite link copied`, 'info');
            } catch {
                toast(`Room code: ${code}`, 'info');
            }
        };

        return (
            <div
                className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-surface-recessed border border-line-strong"
                role="status"
                aria-live="polite"
            >
                <span className="w-2 h-2 rounded-full bg-positive desktop-live-dot shrink-0" aria-hidden="true" />

                <div className="flex items-center gap-2 text-ludo-xs font-mono">
                    <span className="font-bold uppercase tracking-wider text-ink-strong">
                        SQUAD #{code}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-surface-panel border border-line-soft font-bold text-accent tabular-nums">
                        {joinedCount}/{totalSlots} SEATED
                    </span>
                </div>

                <Button
                    variant="ghost"
                    size="sm"
                    leftIcon={<CopyClipboardIcon className="w-3.5 h-3.5" />}
                    onClick={copyInvite}
                    className="!h-7 !px-2 text-ludo-xs"
                >
                    Invite
                </Button>

                {activeWorkspace !== 'play' && (
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={onJumpToPlay}
                        className="!h-7 !px-2.5 text-ludo-xs"
                    >
                        Open Squad
                    </Button>
                )}

                <Button
                    variant="ghost"
                    size="icon"
                    onClick={launch.handleCloseTeamUp}
                    aria-label="Leave squad room"
                    title="Leave squad room"
                    className="!w-7 !h-7 rounded-md text-ink-muted hover:text-negative"
                >
                    <CloseReticleIcon className="w-3.5 h-3.5" />
                </Button>
            </div>
        );
    }

    // Case 3: Idle Telemetry & Instant Background Queue Trigger (balances Top Command Bar)
    return (
        <div className="hidden xl:flex items-center gap-2.5 px-3 py-1 rounded-lg bg-surface-recessed/75 border border-line-soft text-ludo-xs font-mono">
            <span className="inline-flex items-center gap-1.5 text-positive font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-positive" aria-hidden="true" />
                <span>BASE SEPOLIA</span>
            </span>
            <span className="text-ink-faint">|</span>
            <span className="text-ink-muted">
                READY: <strong className="text-ink-strong">{modeShort}</strong> ·{' '}
                <strong className="text-ink-strong">{matchType}</strong> ·{' '}
                <span className="text-accent">{stakeLabel}</span>
            </span>

            {activeWorkspace !== 'play' && (
                <button
                    type="button"
                    onClick={() =>
                        launch.handleStartQuickMatch(
                            gameMode as DesktopGameMode,
                            matchType as DesktopMatchShape,
                            activeWager,
                        )
                    }
                    className="ml-1 px-2 py-0.5 rounded bg-accent text-accent-ink font-bold uppercase tracking-wider inline-flex items-center gap-1 hover:brightness-110 transition-opacity cursor-pointer"
                >
                    <QuickDeployIcon className="w-3 h-3" active />
                    <span>Queue Now</span>
                </button>
            )}
        </div>
    );
}

export default QueueStatusPill;
