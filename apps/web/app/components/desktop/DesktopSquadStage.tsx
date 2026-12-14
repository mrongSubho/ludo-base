'use client';

import React, { useState } from 'react';
import { Button } from '../Button';
import { PilotAvatar } from '../PilotAvatar';
import { HudCornerTicks, HudSectionLabel } from '../HudPrimitives';
import {
    CheckGlyphIcon,
    CloseReticleIcon,
    CopyClipboardIcon,
    PilotAvatarFallbackIcon,
    QuickDeployIcon,
    SimBotIcon,
    SquadRoomIcon,
} from '../icons';
import { canStartMatch } from '@3077/engine/gameLogic';
import { seatedColorsFor } from '@3077/engine/core';
import type { BotDifficulty, LobbySlot, LobbyState, PlayerColor } from '@3077/engine/types';
import { formatCompactChips } from '@3077/web3/chips';
import { useMatchQueue } from '@/hooks/MatchQueueContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '../Toast';
import { setDeployModeTheme } from '@/lib/deployTheme';

interface DesktopSquadStageProps {
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    matchType: '1v1' | '2v2' | '4P';
    wager: number;
    botDifficulty: BotDifficulty;
    onChangeBotDifficulty: (diff: BotDifficulty) => void;
    onStartPracticeBots: (diff: BotDifficulty) => void;
    onStartPassAndPlay: () => void;
    onOpenProfile?: (address: string) => void;
}

const SEAT_TONE: Record<PlayerColor, { dot: string; label: string }> = {
    green: { dot: 'bg-positive', label: 'GREEN' },
    blue: { dot: 'bg-accent', label: 'BLUE' },
    red: { dot: 'bg-negative', label: 'RED' },
    yellow: { dot: 'bg-warn', label: 'YELLOW' },
};

const BOT_TIERS: ReadonlyArray<{ id: BotDifficulty; label: string; hint: string }> = [
    { id: 'rookie', label: 'Rookie', hint: 'Relaxed pacing' },
    { id: 'pro', label: 'Pro', hint: 'Balanced tactics' },
    { id: 'master', label: 'Master', hint: 'Sharp captures' },
];

function parseRoomCodeInput(raw: string): { code: string; secret?: string } {
    const trimmed = raw.trim();
    if (!trimmed) return { code: '' };
    try {
        if (trimmed.includes('://') || trimmed.startsWith('?')) {
            const url = new URL(trimmed, 'https://ludobase.live');
            const code = (url.searchParams.get('room') || '').trim().toUpperCase();
            const secret = url.searchParams.get('s') || undefined;
            return { code, secret };
        }
    } catch {
        /* fall back to plain room code */
    }
    return { code: trimmed.replace(/^#/, '').toUpperCase() };
}

function formatDuration(sec: number): string {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function DesktopSquadStage({
    gameMode: _gameMode,
    matchType,
    wager,
    botDifficulty,
    onChangeBotDifficulty,
    onStartPracticeBots,
    onStartPassAndPlay,
    onOpenProfile,
}: DesktopSquadStageProps) {
    const queue = useMatchQueue();
    const { profile, displayName } = useCurrentUser();
    const toast = useToast();
    const [joinCodeInput, setJoinCodeInput] = useState('');

    const launch = queue?.launch;
    const lobbyState: LobbyState | null = launch?.lobbyState ?? null;
    const isHost = Boolean(launch?.isHost);
    const isQueueActive = Boolean(queue?.isQueueActive);

    const triggerCreateSquad = () => {
        setDeployModeTheme('team');
        if (!launch) return;
        launch.handleStartTeamUp();
        launch.handleHostTeamUp();
    };

    const handleJoinSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!launch) return;
        const { code, secret } = parseRoomCodeInput(joinCodeInput);
        if (code.length < 3) {
            toast('Enter a valid room code or invite link.', 'error');
            return;
        }
        setJoinCodeInput('');
        void launch.startPartyJoin(code, undefined, secret);
    };

    const copyInviteLink = (code: string) => {
        try {
            const url = new URL(window.location.href);
            url.searchParams.set('room', code);
            if (lobbyState?.roomSecret) {
                url.searchParams.set('s', lobbyState.roomSecret);
            }
            void navigator.clipboard.writeText(url.toString());
            toast(`Copied invite link for #${code}`, 'info');
        } catch {
            toast(`Room code: ${code}`, 'info');
        }
    };

    const renderSeatRow = (slot: LobbySlot) => {
        const tone = SEAT_TONE[slot.color] ?? SEAT_TONE.green;
        const occupied = slot.status === 'joined' && slot.playerId;

        return (
            <div
                key={slot.slotIndex}
                className={`p-2.5 rounded-[10px] border flex items-center justify-between gap-2 ${
                    occupied
                        ? 'bg-surface-recessed border-line-strong'
                        : 'bg-surface-page/55 border-line-soft border-dashed'
                }`}
            >
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative w-8 h-8 rounded-md bg-surface-panel border border-line-soft flex items-center justify-center overflow-hidden shrink-0">
                        {occupied ? (
                            slot.playerAvatar ? (
                                <PilotAvatar
                                    avatarUrl={slot.playerAvatar}
                                    name={slot.playerName || 'Pilot'}
                                    size="xs"
                                    className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                />
                            ) : (
                                <PilotAvatarFallbackIcon className="w-4 h-4 text-accent" active />
                            )
                        ) : (
                            <span className={`w-2.5 h-2.5 rounded-full ${tone.dot} opacity-60`} />
                        )}
                    </div>

                    <div className="flex flex-col min-w-0">
                        {occupied ? (
                            <button
                                type="button"
                                onClick={() => slot.playerId && onOpenProfile?.(slot.playerId)}
                                className="text-left text-ludo-xs font-bold text-ink-strong hover:text-accent truncate cursor-pointer"
                            >
                                {slot.playerName || `User ${slot.playerId?.slice(-4).toUpperCase()}`}
                            </button>
                        ) : (
                            <span className="text-ludo-xs font-mono text-ink-faint uppercase">
                                Open {tone.label} Seat
                            </span>
                        )}
                        <span className="text-ludo-xs font-mono text-ink-muted uppercase">
                            {slot.role === 'host' ? 'Squad Host' : slot.color}
                        </span>
                    </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                    {occupied && slot.ready && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-positive/15 text-positive text-ludo-xs font-mono font-bold">
                            <CheckGlyphIcon className="w-3 h-3" />
                            <span>READY</span>
                        </span>
                    )}
                    {isHost && occupied && slot.role !== 'host' && launch && (
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => launch.kickPlayer(slot.slotIndex)}
                            aria-label="Remove player from seat"
                            title="Remove player"
                            className="!w-7 !h-7 text-ink-faint hover:text-negative"
                        >
                            <CloseReticleIcon className="w-3.5 h-3.5" />
                        </Button>
                    )}
                </div>
            </div>
        );
    };

    const previewColors = seatedColorsFor(matchType);

    return (
        <div className="flex flex-col gap-3.5">
            {/* Active Matchmaking Radar Card (shown when searching) */}
            {isQueueActive && queue && (
                <section className="desktop-card p-4 border-accent/55 flex flex-col gap-3">
                    <HudCornerTicks />
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-accent desktop-live-dot" />
                            <span className="text-ludo-sm font-bold uppercase tracking-wider text-ink-strong">
                                {queue.mmStatus === 'matched'
                                    ? 'Match Locked — Connecting'
                                    : 'Searching Live Opponents'}
                            </span>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-accent tabular-nums">
                            {formatDuration(queue.searchTime)}
                        </span>
                    </div>

                    <div className="desktop-sweep-track" aria-hidden="true" />

                    <p className="text-ludo-xs text-ink-muted leading-relaxed">
                        Background queue active—browse <span className="text-ink-strong font-semibold">Market</span>,{' '}
                        <span className="text-ink-strong font-semibold">Clan</span>, or{' '}
                        <span className="text-ink-strong font-semibold">Rankings</span> freely while we lock seats.
                    </p>

                    {queue.nearbyPools.length > 0 && (
                        <div className="flex flex-col gap-1.5 pt-2 border-t border-line-soft">
                            <span className="text-ludo-xs font-mono uppercase text-ink-faint">
                                Active Stakes Nearby
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                {queue.nearbyPools.map((pool) => (
                                    <Button
                                        key={pool.wager}
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => void queue.switchQueueWager(pool.wager)}
                                        className="!h-7 !px-2.5 text-ludo-xs font-mono"
                                    >
                                        {pool.wager === 0 ? 'Free' : formatCompactChips(pool.wager)} ({pool.waiters} waiting)
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}

                    {queue.matchError && (
                        <div className="p-2.5 rounded-lg bg-negative/10 border border-negative/30 text-ludo-xs text-negative">
                            {queue.matchError}
                        </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                        {queue.activeWager === 0 && queue.searchTime >= 10 && queue.mmStatus !== 'matched' && (
                            <Button
                                variant="secondary"
                                size="sm"
                                loading={queue.isBackfillingBots}
                                leftIcon={<SimBotIcon className="w-4 h-4 text-accent" />}
                                onClick={() => void queue.triggerBotBackfill()}
                                className="flex-1"
                            >
                                Launch Pro AI Table
                            </Button>
                        )}
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={queue.cancelActiveQueue}
                            className="text-ink-muted hover:text-negative"
                        >
                            Cancel Search
                        </Button>
                    </div>
                </section>
            )}

            {/* Squad & Private Room Deck */}
            <section className="desktop-card p-4 flex flex-col gap-3.5">
                <HudCornerTicks />
                <div className="flex items-center justify-between gap-2 border-b border-line-soft pb-2.5">
                    <div className="flex items-center gap-2">
                        <SquadRoomIcon className="w-4 h-4 text-accent" active={Boolean(lobbyState)} />
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong">
                            {lobbyState ? `Squad Room #${lobbyState.roomCode}` : `Squad Lobby · ${matchType}`}
                        </span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-accent tabular-nums">
                        {(lobbyState ? lobbyState.entryFee : wager) > 0
                            ? `${formatCompactChips(lobbyState ? lobbyState.entryFee : wager)} CHIPS`
                            : 'FREE ROOM'}
                    </span>
                </div>

                {lobbyState ? (
                    <>
                        {lobbyState.matchType === '2v2' ? (
                            <div className="flex flex-col gap-2.5">
                                <div className="flex flex-col gap-1.5">
                                    <span className="text-ludo-xs font-mono uppercase tracking-wider text-accent">
                                        Team Alpha (Green · Blue)
                                    </span>
                                    {(lobbyState.slots || [])
                                        .filter((s) => s.color === 'green' || s.color === 'blue')
                                        .map(renderSeatRow)}
                                </div>
                                <div className="flex flex-col gap-1.5 pt-1">
                                    <span className="text-ludo-xs font-mono uppercase tracking-wider text-warn">
                                        Team Omega (Red · Yellow)
                                    </span>
                                    {(lobbyState.slots || [])
                                        .filter((s) => s.color === 'red' || s.color === 'yellow')
                                        .map(renderSeatRow)}
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-col gap-2">
                                {(lobbyState.slots || []).map(renderSeatRow)}
                            </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line-soft">
                            <Button
                                variant="secondary"
                                size="sm"
                                leftIcon={<CopyClipboardIcon className="w-3.5 h-3.5" />}
                                onClick={() => copyInviteLink(lobbyState.roomCode)}
                            >
                                Copy Invite
                            </Button>

                            {isHost &&
                                (lobbyState.slots || []).some((s) => s.status === 'empty') &&
                                launch && (
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        leftIcon={<QuickDeployIcon className="w-3.5 h-3.5 text-accent" />}
                                        onClick={launch.handleFillWithQuickMatch}
                                    >
                                        Fill Seats
                                    </Button>
                                )}

                            {isHost && launch && (
                                <Button
                                    variant="primary"
                                    size="sm"
                                    disabled={!canStartMatch(lobbyState)}
                                    onClick={launch.handleStartTeamUpMatch}
                                    className="ml-auto"
                                >
                                    Start Match
                                </Button>
                            )}

                            {launch && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={launch.handleCloseTeamUp}
                                    className="text-ink-muted hover:text-negative"
                                >
                                    Leave
                                </Button>
                            )}
                        </div>
                    </>
                ) : (
                    <>
                        {/* Pre-Room Visual Squad Formation Slots (Esports Party Preview) */}
                        <div className="grid grid-cols-2 gap-2">
                            {previewColors.map((color, idx) => {
                                const tone = SEAT_TONE[color];
                                const isSelf = idx === 0;
                                const isAlly = matchType === '2v2' && (color === 'green' || color === 'blue');
                                return isSelf ? (
                                    <div
                                        key={color}
                                        className="p-2.5 rounded-[10px] bg-surface-recessed border border-line-strong flex items-center gap-2.5 min-w-0"
                                    >
                                        <div className="w-8 h-8 rounded-md bg-surface-panel border border-accent/40 flex items-center justify-center overflow-hidden shrink-0">
                                            {profile?.avatar_url ? (
                                                <PilotAvatar
                                                    avatarUrl={profile.avatar_url}
                                                    name={displayName}
                                                    size="xs"
                                                    className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                                />
                                            ) : (
                                                <PilotAvatarFallbackIcon className="w-4 h-4 text-accent" active />
                                            )}
                                        </div>
                                        <div className="min-w-0 flex flex-col">
                                            <span className="text-ludo-xs font-bold text-ink-strong truncate">
                                                {displayName || 'Operator'}
                                            </span>
                                            <span className="text-ludo-xs font-mono text-accent uppercase">
                                                YOU · HOST
                                            </span>
                                        </div>
                                    </div>
                                ) : (
                                    <button
                                        key={color}
                                        type="button"
                                        onClick={triggerCreateSquad}
                                        className="p-2.5 rounded-[10px] bg-surface-page/55 hover:bg-surface-hover border border-dashed border-line-strong hover:border-accent/55 flex items-center gap-2.5 min-w-0 text-left transition-colors cursor-pointer"
                                    >
                                        <div className="w-8 h-8 rounded-md bg-surface-panel border border-line-soft flex items-center justify-center shrink-0">
                                            <span className={`w-2 h-2 rounded-full ${tone.dot}`} />
                                        </div>
                                        <div className="min-w-0 flex flex-col">
                                            <span className="text-ludo-xs font-bold text-ink-muted truncate">
                                                + Invite Seat
                                            </span>
                                            <span className="text-ludo-xs font-mono text-ink-faint uppercase truncate">
                                                {matchType === '2v2'
                                                    ? isAlly
                                                        ? 'ALPHA ALLY'
                                                        : 'OMEGA RIVAL'
                                                    : `${tone.label} SLOT`}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex items-center gap-2">
                            <Button
                                variant="secondary"
                                size="md"
                                leftIcon={<SquadRoomIcon className="w-4 h-4 text-accent" />}
                                onClick={triggerCreateSquad}
                                className="flex-1 justify-center border-line-strong"
                            >
                                Create Private Room
                            </Button>
                        </div>

                        <form onSubmit={handleJoinSubmit} className="flex items-center gap-2 pt-0.5">
                            <input
                                type="text"
                                value={joinCodeInput}
                                onChange={(e) => setJoinCodeInput(e.target.value)}
                                placeholder="ROOM CODE OR INVITE LINK"
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                className="flex-1 h-9 px-3 rounded-lg bg-surface-recessed border border-line-soft focus:border-accent focus:outline-none text-ludo-xs font-mono text-ink-strong placeholder:text-ink-faint"
                            />
                            <Button
                                type="submit"
                                variant="secondary"
                                size="sm"
                                disabled={!joinCodeInput.trim()}
                                className="!h-9 !px-3.5"
                            >
                                Join
                            </Button>
                        </form>

                        {launch?.joinError && (
                            <p className="text-ludo-xs text-negative">{launch.joinError}</p>
                        )}
                    </>
                )}
            </section>

            {/* Instant Practice & Local Hot-Seat Card */}
            <section className="desktop-card p-4 flex flex-col gap-3">
                <HudSectionLabel
                    right={
                        <span className="text-ludo-xs font-mono text-positive">ZERO GAS</span>
                    }
                >
                    OFFLINE &amp; AI TRAINING
                </HudSectionLabel>

                <div className="grid grid-cols-3 gap-1.5">
                    {BOT_TIERS.map((tier) => {
                        const active = botDifficulty === tier.id;
                        return (
                            <button
                                key={tier.id}
                                type="button"
                                onClick={() => {
                                    setDeployModeTheme('offline');
                                    onChangeBotDifficulty(tier.id);
                                }}
                                data-selected={active ? 'true' : 'false'}
                                className="desktop-mode-cartridge p-2.5 text-left cursor-pointer"
                            >
                                <span className="block text-ludo-xs font-bold uppercase tracking-wider text-ink-strong">
                                    {tier.label}
                                </span>
                                <span className="block text-ludo-xs text-ink-muted mt-0.5">
                                    {tier.hint}
                                </span>
                            </button>
                        );
                    })}
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <Button
                        variant="secondary"
                        size="md"
                        leftIcon={<SimBotIcon className="w-4 h-4 text-accent" />}
                        onClick={() => {
                            setDeployModeTheme('offline');
                            onStartPracticeBots(botDifficulty);
                        }}
                        className="w-full justify-center border-line-strong"
                    >
                        Play vs Bots
                    </Button>

                    <Button
                        variant="ghost"
                        size="md"
                        onClick={() => {
                            setDeployModeTheme('offline');
                            onStartPassAndPlay();
                        }}
                        className="w-full justify-center border border-line-soft"
                    >
                        Pass &amp; Play
                    </Button>
                </div>
            </section>
        </div>
    );
}

export default DesktopSquadStage;
