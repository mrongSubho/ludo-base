'use client';

import React from 'react';
import { useMatchQueue } from '@/hooks/MatchQueueContext';
import { Button } from '../Button';
import { CloseReticleIcon, CopyClipboardIcon, SimBotIcon } from '../icons';
import { formatCompactChips } from '@3077/web3/chips';
import { useToast } from '../Toast';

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
    const activeMatchType = launch.hybridParams?.matchType ?? matchType;
    const modeShort = MODE_LABELS[gameMode] ?? gameMode.toUpperCase();
    const stakeLabel = activeWager > 0 ? `${formatCompactChips(activeWager)} CHIPS` : 'FREE';

    // Case 1: Active Matchmaking Search — persistent compact pill across all workspaces
    if (isQueueActive) {
        const isMatched = mmStatus === 'matched';
        const canBackfillFreeAi = activeWager === 0 && searchTime >= 10 && !isMatched;
        const statusHeading = isMatched
            ? 'MATCH LOCKED'
            : mmStatus === 'expanding'
              ? 'WIDENING'
              : 'QUEUEING';

        return (
            <div
                className="flex items-center gap-2 px-3 py-1 rounded-full bg-surface-recessed border border-accent/45 min-w-0 max-w-full overflow-hidden"
                role="status"
            >
                <span className="sr-only" aria-live="polite" aria-atomic="true">
                    {isMatched
                        ? `Match found for ${activeMatchType} ${modeShort}`
                        : mmStatus === 'expanding'
                          ? `Expanding search for ${activeMatchType} ${modeShort}`
                          : `Searching for ${activeMatchType} ${modeShort}`}
                </span>
                <span className="w-2 h-2 rounded-full bg-accent desktop-live-dot shrink-0" aria-hidden="true" />

                <div className="flex items-center gap-1.5 text-ludo-xs font-mono min-w-0 truncate">
                    <span className="font-bold uppercase tracking-wider text-accent shrink-0">
                        {statusHeading}
                    </span>
                    {isMatched && secondsToJoin !== null && (
                        <span
                            className="px-1.5 py-0.5 rounded bg-surface-panel border border-warn/45 font-bold text-warn tabular-nums shrink-0"
                            title="Seconds left to enter your assigned room"
                        >
                            {secondsToJoin}s
                        </span>
                    )}
                    <span className="text-ink-faint shrink-0">·</span>
                    <span className="font-semibold text-ink-strong truncate">
                        {activeMatchType} {modeShort}
                    </span>
                    <span className="hidden xl:inline text-ink-faint shrink-0">·</span>
                    <span className="hidden xl:inline text-ink-muted tabular-nums shrink-0">{stakeLabel}</span>
                    <span className="text-ink-faint shrink-0">·</span>
                    <span className="font-bold text-ink-strong tabular-nums shrink-0">
                        {formatDuration(searchTime)}
                    </span>
                </div>

                {canBackfillFreeAi && activeWorkspace !== 'play' && (
                    <Button
                        variant="secondary"
                        size="sm"
                        loading={isBackfillingBots}
                        leftIcon={<SimBotIcon className="w-3.5 h-3.5 text-accent" />}
                        onClick={() => void triggerBotBackfill()}
                        className="!h-7 !px-2 text-ludo-xs shrink-0"
                    >
                        Play AI
                    </Button>
                )}

                {activeWorkspace !== 'play' && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={onJumpToPlay}
                        className="!h-7 !px-2 text-ludo-xs text-accent shrink-0"
                    >
                        Open
                    </Button>
                )}

                {!isMatched && (
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={cancelActiveQueue}
                        aria-label="Cancel matchmaking search"
                        title="Cancel matchmaking search"
                        className="!w-6 !h-6 rounded-full text-ink-muted hover:text-negative shrink-0"
                    >
                        <CloseReticleIcon className="w-3.5 h-3.5" />
                    </Button>
                )}
            </div>
        );
    }

    // Case 2: Forming Squad Room — only shown in Top Bar when browsing AWAY from Play (zero duplicate UI)
    if (isPartyForming && lobbyState && activeWorkspace !== 'play') {
        const joinedCount = (lobbyState.slots || []).filter((s) => s.status === 'joined').length;
        const totalSlots = (lobbyState.slots || []).length || (lobbyState.matchType === '1v1' ? 2 : 4);
        const code = lobbyState.roomCode;

        const copyInvite = async () => {
            try {
                const url = new URL('/', window.location.origin);
                url.searchParams.set('room', code);
                if (lobbyState.roomSecret) {
                    url.searchParams.set('s', lobbyState.roomSecret);
                }
                await navigator.clipboard.writeText(url.toString());
                toast(`Room #${code} invite link copied`, 'info');
            } catch {
                toast(`Room code: ${code}`, 'info');
            }
        };

        return (
            <div
                className="flex items-center gap-2 px-3 py-1 rounded-lg bg-surface-recessed border border-line-strong min-w-0 max-w-full overflow-hidden"
                role="status"
            >
                <span className="w-2 h-2 rounded-full bg-positive desktop-live-dot shrink-0" aria-hidden="true" />

                <div className="flex items-center gap-1.5 text-ludo-xs font-mono min-w-0 truncate">
                    <span className="font-bold uppercase tracking-wider text-ink-strong truncate">
                        SQUAD #{code}
                    </span>
                    <span className="text-accent font-bold tabular-nums shrink-0">
                        {joinedCount}/{totalSlots}
                    </span>
                </div>

                <Button
                    variant="ghost"
                    size="sm"
                    leftIcon={<CopyClipboardIcon className="w-3.5 h-3.5" />}
                    onClick={() => void copyInvite()}
                    className="!h-7 !px-2 text-ludo-xs shrink-0"
                >
                    Invite
                </Button>

                <Button
                    variant="secondary"
                    size="sm"
                    onClick={onJumpToPlay}
                    className="!h-7 !px-2.5 text-ludo-xs shrink-0"
                >
                    Return
                </Button>

                <Button
                    variant="ghost"
                    size="icon"
                    onClick={launch.handleCloseTeamUp}
                    aria-label="Leave squad room"
                    title="Leave squad room"
                    className="!w-7 !h-7 rounded-md text-ink-muted hover:text-negative shrink-0"
                >
                    <CloseReticleIcon className="w-3.5 h-3.5" />
                </Button>
            </div>
        );
    }

    return null;
}

export default QueueStatusPill;
