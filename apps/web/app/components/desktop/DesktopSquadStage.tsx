'use client';

import React, { useState } from 'react';
import { Button } from '../Button';
import { PilotAvatar } from '../PilotAvatar';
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
import type { BotDifficulty, LobbySlot, LobbyState, PlayerColor } from '@3077/engine/types';
import { formatCompactChips } from '@3077/web3/chips';
import { useMatchQueue } from '@/hooks/MatchQueueContext';
import { useToast } from '../Toast';
import { setDeployModeTheme } from '@/lib/deployTheme';

interface DesktopSquadStageProps {
    section: 'squad' | 'practice';
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    matchType: '1v1' | '2v2' | '4P';
    wager: number;
    stakeSelector?: React.ReactNode;
    botDifficulty: BotDifficulty;
    onChangeBotDifficulty: (diff: BotDifficulty) => void;
    onStartPracticeBots: (diff: BotDifficulty) => void;
    onStartPassAndPlay: () => void;
    onOpenProfile?: (address: string) => void;
}

const SEAT_TONE: Record<PlayerColor, { dotClass: string; dotStyle?: React.CSSProperties; label: string }> = {
    green: { dotClass: 'bg-positive', label: 'Green' },
    blue: { dotClass: '', dotStyle: { backgroundColor: 'var(--seat-blue, var(--ludo-blue))' }, label: 'Blue' },
    red: { dotClass: 'bg-negative', label: 'Red' },
    yellow: { dotClass: 'bg-warn', label: 'Yellow' },
};

const BOT_TIERS: ReadonlyArray<{ id: BotDifficulty; label: string; desc: string }> = [
    { id: 'rookie', label: 'Rookie', desc: 'Casual' },
    { id: 'pro', label: 'Pro', desc: 'Balanced' },
    { id: 'master', label: 'Master', desc: 'Tactical' },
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

export function DesktopSquadStage({
    section,
    gameMode: _gameMode,
    matchType: _matchType,
    wager: _wager,
    stakeSelector,
    botDifficulty,
    onChangeBotDifficulty,
    onStartPracticeBots,
    onStartPassAndPlay,
    onOpenProfile,
}: DesktopSquadStageProps) {
    const queue = useMatchQueue();
    const toast = useToast();
    const [joinCodeInput, setJoinCodeInput] = useState('');

    const launch = queue?.launch;
    const lobbyState: LobbyState | null = launch?.lobbyState ?? null;
    const isHost = Boolean(launch?.isHost);
    const isQueueActive = Boolean(queue?.isQueueActive);

    React.useEffect(() => {
        if (lobbyState?.roomCode) {
            setJoinCodeInput('');
        }
    }, [lobbyState?.roomCode]);

    const triggerCreateSquad = () => {
        if (!launch || isQueueActive) return;
        setDeployModeTheme('team', false);
        launch.handleCreateAndHostTeamUp();
    };

    const handleJoinSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!launch || isQueueActive) return;
        const { code, secret } = parseRoomCodeInput(joinCodeInput);
        if (code.length < 3) {
            toast('Enter a valid room code or invite link.', 'error');
            return;
        }
        void launch.startPartyJoin(code, undefined, secret);
    };

    const copyInviteLink = async (code: string) => {
        try {
            const url = new URL('/', window.location.origin);
            url.searchParams.set('room', code);
            if (lobbyState?.roomSecret) {
                url.searchParams.set('s', lobbyState.roomSecret);
            }
            await navigator.clipboard.writeText(url.toString());
            toast(`Copied invite link for #${code}`, 'info');
        } catch {
            toast(`Room code: ${code}`, 'info');
        }
    };

    if (section === 'practice') {
        return (
            <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                        <span className="text-ludo-xs font-medium text-ink-muted">
                            AI Difficulty
                        </span>
                        <span className="text-ludo-xs font-mono text-ink-faint">
                            Offline · Instant
                        </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                        {BOT_TIERS.map((tier) => {
                            const active = botDifficulty === tier.id;
                            return (
                                <button
                                    key={tier.id}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => {
                                        setDeployModeTheme('offline', false);
                                        onChangeBotDifficulty(tier.id);
                                    }}
                                    data-selected={active ? 'true' : 'false'}
                                    className="desktop-choice-pill py-2.5 px-3 text-center flex flex-col items-center gap-0.5 cursor-pointer"
                                >
                                    <span className="text-ludo-sm font-semibold text-ink-strong">
                                        {tier.label}
                                    </span>
                                    <span className="text-ludo-xs text-ink-faint">
                                        {tier.desc}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                    <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        disabled={isQueueActive}
                        leftIcon={<SimBotIcon className="w-4 h-4" active />}
                        onClick={() => {
                            setDeployModeTheme('offline', false);
                            onStartPracticeBots(botDifficulty);
                        }}
                    >
                        {isQueueActive ? 'Cancel Online Queue First' : 'Play vs Bots'}
                    </Button>

                    <Button
                        variant="ghost"
                        size="md"
                        fullWidth
                        disabled={isQueueActive}
                        onClick={() => {
                            setDeployModeTheme('offline', false);
                            onStartPassAndPlay();
                        }}
                        className="border border-line-soft"
                    >
                        Pass &amp; Play (Local Hot-Seat)
                    </Button>
                </div>
            </div>
        );
    }

    // ── Squad Section ──────────────────────────────────────────────────────────
    const renderSeatRow = (slot: LobbySlot) => {
        const tone = SEAT_TONE[slot.color] ?? SEAT_TONE.green;
        const occupied = slot.status === 'joined' && slot.playerId;

        return (
            <div
                key={slot.slotIndex}
                className={`px-3 py-2.5 rounded-[10px] border flex items-center justify-between gap-2 ${
                    occupied
                        ? 'bg-surface-recessed border-line-soft'
                        : 'bg-transparent border-line-soft border-dashed'
                }`}
            >
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-md bg-surface-panel border border-line-soft flex items-center justify-center overflow-hidden shrink-0">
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
                            <span
                                className={`w-2 h-2 rounded-full opacity-75 ${tone.dotClass}`}
                                style={tone.dotStyle}
                            />
                        )}
                    </div>

                    <div className="flex items-center gap-2 min-w-0">
                        {occupied ? (
                            <button
                                type="button"
                                onClick={() => slot.playerId && onOpenProfile?.(slot.playerId)}
                                className="text-left text-ludo-sm font-semibold text-ink-strong hover:text-accent truncate cursor-pointer"
                            >
                                {slot.playerName || `User ${slot.playerId?.slice(-4).toUpperCase()}`}
                            </button>
                        ) : (
                            <span className="text-ludo-xs text-ink-faint">
                                Open {tone.label} seat
                            </span>
                        )}
                        {slot.role === 'host' && (
                            <span className="text-ludo-xs font-mono text-ink-faint shrink-0">
                                · Host
                            </span>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                    {occupied && slot.ready && (
                        <span className="inline-flex items-center gap-1 text-positive text-ludo-xs font-mono font-semibold">
                            <CheckGlyphIcon className="w-3.5 h-3.5" />
                            <span>Ready</span>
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

    if (lobbyState) {
        return (
            <div className="flex flex-col gap-4 pt-1 border-t border-line-soft">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-positive desktop-live-dot shrink-0" />
                        <span className="text-ludo-sm font-bold text-ink-strong font-mono truncate">
                            Room #{lobbyState.roomCode}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono uppercase text-ink-muted shrink-0">
                            {lobbyState.matchType} · {lobbyState.gameMode}
                        </span>
                    </div>
                    <span className="text-ludo-xs font-mono text-ink-muted tabular-nums shrink-0">
                        {lobbyState.entryFee > 0
                            ? `${formatCompactChips(lobbyState.entryFee)} CHIPS`
                            : 'Free'}
                    </span>
                </div>

                {launch?.embeddedHunt && (
                    <div className="px-3 py-2 rounded-lg bg-accent-soft/50 border border-accent/40 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-2 h-2 rounded-full bg-accent desktop-live-dot shrink-0" />
                            <span className="text-ludo-xs font-mono font-bold text-accent truncate">
                                {launch.huntExpired
                                    ? 'Pool timed out — staying private'
                                    : 'Filling open seats from online pool…'}
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={launch.handleCancelQuickMatch}
                            className="shrink-0 text-ludo-xs font-bold uppercase text-ink-muted hover:text-negative transition-colors cursor-pointer"
                        >
                            Cancel
                        </button>
                    </div>
                )}

                <div className="flex flex-col gap-1.5">
                    {(lobbyState.slots || []).map(renderSeatRow)}
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <Button
                        variant="secondary"
                        size="sm"
                        fullWidth
                        leftIcon={<CopyClipboardIcon className="w-3.5 h-3.5" />}
                        onClick={() => void copyInviteLink(lobbyState.roomCode)}
                    >
                        Copy Invite
                    </Button>

                    {isHost &&
                    (lobbyState.slots || []).some((s) => s.status === 'empty') &&
                    launch ? (
                        <Button
                            variant="secondary"
                            size="sm"
                            fullWidth
                            disabled={launch.embeddedHunt}
                            leftIcon={<QuickDeployIcon className="w-3.5 h-3.5 text-accent" />}
                            onClick={launch.handleFillWithQuickMatch}
                        >
                            {launch.embeddedHunt ? 'Searching Pool…' : 'Fill Open Seats'}
                        </Button>
                    ) : (
                        <Button
                            variant="ghost"
                            size="sm"
                            fullWidth
                            onClick={() => launch?.handleCloseTeamUp()}
                            className="border border-line-soft text-ink-muted hover:text-negative"
                        >
                            Leave Room
                        </Button>
                    )}
                </div>

                <div className="flex items-center gap-2">
                    {isHost && launch ? (
                        <Button
                            variant="primary"
                            size="lg"
                            fullWidth
                            disabled={!canStartMatch(lobbyState)}
                            onClick={launch.handleStartTeamUpMatch}
                        >
                            Start Squad Match
                        </Button>
                    ) : (
                        <div className="w-full py-2.5 text-center text-ludo-xs font-mono text-ink-muted rounded-lg bg-surface-recessed">
                            Waiting for host to launch…
                        </div>
                    )}
                </div>

                {isHost && launch && !canStartMatch(lobbyState) && (
                    <p className="text-center text-ludo-xs text-ink-faint">
                        Waiting for every seat to be ready…
                    </p>
                )}

                {isHost &&
                    (lobbyState.slots || []).some((s) => s.status === 'empty') &&
                    launch && (
                        <button
                            type="button"
                            onClick={launch.handleCloseTeamUp}
                            className="self-center text-ludo-xs text-ink-faint hover:text-negative transition-colors cursor-pointer"
                        >
                            Close squad room
                        </button>
                    )}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-4">
            {stakeSelector}

            <Button
                variant="primary"
                size="lg"
                fullWidth
                loading={Boolean(launch?.isCreatingRoom)}
                disabled={isQueueActive || Boolean(launch?.isCreatingRoom)}
                leftIcon={<SquadRoomIcon className="w-4 h-4" active />}
                onClick={triggerCreateSquad}
            >
                {isQueueActive ? 'Cancel Online Queue First' : 'Create Private Room'}
            </Button>

            <div className="flex items-center gap-3">
                <span className="flex-1 h-px bg-line-soft" aria-hidden="true" />
                <span className="text-ludo-xs text-ink-faint">or join with code</span>
                <span className="flex-1 h-px bg-line-soft" aria-hidden="true" />
            </div>

            <form onSubmit={handleJoinSubmit} className="flex items-center gap-2">
                <input
                    type="text"
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value)}
                    aria-label="Room code or invite link"
                    placeholder="Enter room code or link"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="flex-1 h-10 px-3.5 rounded-[10px] bg-surface-recessed border border-line-soft focus:border-accent focus:outline-none text-ludo-sm font-mono text-ink-strong placeholder:text-ink-faint"
                />
                <Button
                    type="submit"
                    variant="secondary"
                    size="md"
                    loading={Boolean(launch?.pendingJoin)}
                    disabled={isQueueActive || Boolean(launch?.pendingJoin) || !joinCodeInput.trim()}
                >
                    Join
                </Button>
            </form>

            {launch?.joinError && (
                <p role="alert" className="text-ludo-xs text-negative">{launch.joinError}</p>
            )}
        </div>
    );
}

export default DesktopSquadStage;
