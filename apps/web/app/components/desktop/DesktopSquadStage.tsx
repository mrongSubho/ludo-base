'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '../Button';
import {
    CheckGlyphIcon,
    CopyClipboardIcon,
    EyeSpectateIcon,
    LiveRadarIcon,
    QuickDeployIcon,
    SimBotIcon,
    SquadLinkIcon,
    SquadRoomIcon,
    WarningHexIcon,
} from '../icons';
import { canStartMatch } from '@3077/engine/gameLogic';
import type {
    BotDifficulty,
    FreeTurnTimerSecs,
    LobbySlot,
    LobbyState,
} from '@3077/engine/types';
import { formatCompactChips } from '@3077/web3/chips';
import { useMatchQueue } from '@/hooks/MatchQueueContext';
import { useTeamUpContext } from '@/hooks/TeamUpContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '../Toast';
import { setDeployModeTheme } from '@/lib/deployTheme';

interface RoomAnnounceController {
    announced: boolean;
    announceCd: number;
    isBroadcasting: boolean;
    canAnnounceRoom: boolean;
    isPublicRoom: boolean;
    announceRoom: (opts?: { makePublicIfPrivate?: boolean }) => Promise<boolean>;
    markBroadcastClosed: (label: 'Started' | 'Closed') => void;
}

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
    onOpenInviteSlot?: (slot: LobbySlot) => void;
    onLaunchAction?: () => void;
    roomAnnounce?: RoomAnnounceController;
    /** When true, pre-room Squad renders only the compact join-by-code band while parent owns Tier 3 Create CTA. */
    externalPrimaryCta?: boolean;
}

const BOT_TIERS: ReadonlyArray<{ id: BotDifficulty; label: string; desc: string }> = [
    { id: 'rookie', label: 'Rookie', desc: 'Casual' },
    { id: 'pro', label: 'Pro', desc: 'Balanced' },
    { id: 'master', label: 'Master', desc: 'Tactical' },
];

const FREE_TURN_TIMERS: readonly FreeTurnTimerSecs[] = [10, 15, 20];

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
    onOpenInviteSlot,
    onLaunchAction,
    roomAnnounce,
    externalPrimaryCta = false,
}: DesktopSquadStageProps) {
    const queue = useMatchQueue();
    const {
        updateLobbyPrivacy,
        updateFreeRoomSettings,
        fillEmptySeatsWithBots,
        toggleLobbyReady,
    } = useTeamUpContext();
    const { address } = useCurrentUser();
    const toast = useToast();

    const [joinCodeInput, setJoinCodeInput] = useState('');
    const [privacyBusy, setPrivacyBusy] = useState<'public' | 'inspect' | 'betting' | null>(null);
    const [freeSettingBusy, setFreeSettingBusy] = useState(false);
    const [botFillBusy, setBotFillBusy] = useState(false);

    const launch = queue?.launch;
    const lobbyState: LobbyState | null = launch?.lobbyState ?? null;
    const isHost = Boolean(launch?.isHost);
    const isQueueActive = Boolean(queue?.isQueueActive);

    useEffect(() => {
        if (lobbyState?.roomCode) {
            setJoinCodeInput('');
        }
    }, [lobbyState?.roomCode]);

    const triggerCreateSquad = () => {
        if (!launch || isQueueActive) return;
        onLaunchAction?.();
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
        onLaunchAction?.();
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
            <div className="flex flex-col gap-3">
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
                                    className="desktop-choice-pill py-2 px-3 text-center flex flex-col items-center gap-0.5 cursor-pointer"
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

                {!externalPrimaryCta && (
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
                )}
            </div>
        );
    }

    // ── Active Squad Room: Scrollable Host Console + Pinned Tier 3 Launch Footer ───
    if (lobbyState) {
        const slots = lobbyState.slots || [];
        const joinedCount = slots.filter((s) => s.status === 'joined').length;
        const totalSeats = slots.length;
        const hasEmptySeats = slots.some((s) => s.status === 'empty');
        const firstEmptySlot = slots.find((s) => s.status === 'empty') ?? null;
        const hasBotSeats = slots.some(
            (s) => s.status === 'joined' && (s.isBot || s.playerId?.startsWith('bot:')),
        );
        const isFreeRoom = lobbyState.entryFee === 0;
        const isPublicRoom = lobbyState.joinPolicy === 'open';
        const allowInspect = lobbyState.allowInspect !== false;
        const allowBetting = lobbyState.allowBetting !== false;
        const activeTurnTimer: FreeTurnTimerSecs = lobbyState.turnTimerSecs ?? 15;
        const activeBotDiff: BotDifficulty = lobbyState.botDifficulty ?? botDifficulty ?? 'pro';
        const meLower = address?.toLowerCase();
        const mySlot = meLower
            ? slots.find((s) => s.status === 'joined' && s.playerId?.toLowerCase() === meLower)
            : null;
        const lowBalanceCount =
            lobbyState.entryFee > 0
                ? slots.filter(
                      (s) =>
                          s.status === 'joined' &&
                          !s.isBot &&
                          typeof s.playerCoins === 'number' &&
                          s.playerCoins < lobbyState.entryFee,
                  ).length
                : 0;

        const handleTogglePrivacy = async (key: 'public' | 'inspect' | 'betting') => {
            if (!isHost || privacyBusy) return;
            setPrivacyBusy(key);
            try {
                const ok = await updateLobbyPrivacy(
                    key === 'public'
                        ? { joinPolicy: isPublicRoom ? 'invite' : 'open' }
                        : key === 'inspect'
                          ? { allowInspect: !allowInspect }
                          : { allowBetting: !allowBetting },
                );
                if (!ok) {
                    toast('Could not update room setting right now.', 'error');
                }
            } finally {
                setPrivacyBusy(null);
            }
        };

        const handlePickTurnTimer = async (secs: FreeTurnTimerSecs) => {
            if (!isHost || !isFreeRoom || freeSettingBusy || secs === activeTurnTimer) return;
            setFreeSettingBusy(true);
            try {
                const ok = await updateFreeRoomSettings({ turnTimerSecs: secs });
                if (!ok) {
                    toast('Turn timer can only be changed on free entry rooms.', 'error');
                }
            } finally {
                setFreeSettingBusy(false);
            }
        };

        const handlePickBotDiff = async (diff: BotDifficulty) => {
            if (!isHost || !isFreeRoom || freeSettingBusy) return;
            onChangeBotDifficulty(diff);
            setFreeSettingBusy(true);
            try {
                await updateFreeRoomSettings({ botDifficulty: diff });
            } finally {
                setFreeSettingBusy(false);
            }
        };

        const handleFillAllBots = async () => {
            if (!isHost || !isFreeRoom || botFillBusy) return;
            setBotFillBusy(true);
            try {
                const res = await fillEmptySeatsWithBots({ botDifficulty: activeBotDiff });
                if (!res.ok) {
                    toast(res.error || 'Could not fill open seats with bots.', 'error');
                }
            } finally {
                setBotFillBusy(false);
            }
        };

        const handleClearBots = async () => {
            if (!isHost || !isFreeRoom || botFillBusy) return;
            setBotFillBusy(true);
            try {
                const res = await fillEmptySeatsWithBots({ clearBots: true });
                if (!res.ok) {
                    toast(res.error || 'Could not clear AI bots.', 'error');
                }
            } finally {
                setBotFillBusy(false);
            }
        };

        const handleStartMatch = () => {
            if (!isHost || !launch) return;
            roomAnnounce?.markBroadcastClosed('Started');
            launch.handleStartTeamUpMatch();
        };

        const handleLeaveOrClose = () => {
            if (isHost) {
                roomAnnounce?.markBroadcastClosed('Closed');
            }
            launch?.handleCloseTeamUp();
        };

        return (
            <div className="flex flex-col flex-1 min-h-0">
                <div className="desktop-play-dock-body">
                    <div className="desktop-play-tier-setup gap-3">
                        {/* Room Identity & Copy Link */}
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-2 h-2 rounded-full bg-positive desktop-live-dot shrink-0" />
                                <span className="text-ludo-sm font-bold text-ink-strong font-mono truncate">
                                    Room #{lobbyState.roomCode}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-surface-panel border border-line-soft text-ludo-xs font-mono uppercase text-ink-muted shrink-0">
                                    {lobbyState.matchType} · {lobbyState.gameMode}
                                </span>
                            </div>

                            <button
                                type="button"
                                onClick={() => void copyInviteLink(lobbyState.roomCode)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-panel border border-line-soft hover:border-accent text-ludo-xs font-semibold text-ink-muted hover:text-accent transition-colors cursor-pointer shrink-0"
                            >
                                <CopyClipboardIcon className="w-3 h-3" />
                                <span>Copy Link</span>
                            </button>
                        </div>

                        {/* Live Board Seating Summary Banner + Lower Stake Chip */}
                        <div className="px-3 py-2 rounded-[10px] bg-surface-panel border border-line-soft flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <SquadLinkIcon className="w-3.5 h-3.5 text-accent shrink-0" active />
                                <span className="text-ludo-xs font-semibold text-ink-strong truncate">
                                    {joinedCount}/{totalSeats} Seated on Live Board
                                </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-ludo-xs font-mono font-bold text-ink-muted tabular-nums">
                                    {lobbyState.entryFee > 0
                                        ? `${formatCompactChips(lobbyState.entryFee)} CHIPS`
                                        : 'Free'}
                                </span>
                                {isHost && lobbyState.entryFee > 0 && launch && (
                                    <button
                                        type="button"
                                        onClick={launch.handleLowerTeamUpFee}
                                        title="Step entry fee down one preset"
                                        className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft hover:border-warn text-ludo-xs font-mono font-semibold text-warn cursor-pointer transition-colors"
                                    >
                                        Lower
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Embedded Pool Autofill Banner */}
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

                        {/* Host Room Controls (or Read-Only Summary for Guests) */}
                        <div className="flex flex-col gap-2">
                            <div className="flex items-center justify-between">
                                <span className="text-ludo-xs font-mono uppercase tracking-wider text-ink-muted">
                                    {isHost ? 'Host Settings' : 'Room Settings'}
                                </span>
                                <span className="text-ludo-xs font-mono text-ink-faint">
                                    {isPublicRoom ? 'Live Arena' : 'Invite-Only'}
                                </span>
                            </div>

                            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Room visibility and spectator settings">
                                {(
                                    [
                                        {
                                            key: 'public' as const,
                                            label: 'Public',
                                            active: isPublicRoom,
                                            dotClass: isPublicRoom ? 'bg-accent' : 'bg-ink-faint/50',
                                            activeClass: 'bg-accent-soft border-accent/45 text-accent',
                                        },
                                        {
                                            key: 'inspect' as const,
                                            label: 'Inspect',
                                            active: allowInspect,
                                            dotClass: allowInspect ? 'bg-positive' : 'bg-ink-faint/50',
                                            activeClass: 'bg-positive/12 border-positive/40 text-positive',
                                        },
                                        {
                                            key: 'betting' as const,
                                            label: 'Betting',
                                            active: allowBetting,
                                            dotClass: allowBetting ? 'bg-warn' : 'bg-ink-faint/50',
                                            activeClass: 'bg-warn/12 border-warn/40 text-warn',
                                        },
                                    ]
                                ).map((item) => (
                                    <button
                                        key={item.key}
                                        type="button"
                                        disabled={!isHost || privacyBusy !== null || Boolean(launch?.embeddedHunt)}
                                        aria-pressed={item.active}
                                        onClick={() => void handleTogglePrivacy(item.key)}
                                        className={`h-8 px-2 rounded-lg border text-ludo-xs font-mono font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors ${
                                            item.active
                                                ? item.activeClass
                                                : 'bg-surface-panel border-line-soft text-ink-faint'
                                        } ${
                                            isHost && !launch?.embeddedHunt
                                                ? 'cursor-pointer hover:border-line-strong'
                                                : 'cursor-default opacity-80'
                                        }`}
                                    >
                                        <span className={`w-1.5 h-1.5 rounded-full ${item.dotClass}`} />
                                        <span>{item.label}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Tier 2 Elevated Host Utilities */}
                    <div className="desktop-play-tier-economy">
                        {/* Free-Entry-Only Host Controls: Turn Timer (10s/15s/20s) + AI Bot Fill */}
                        {isFreeRoom && (
                            <div className="flex flex-col gap-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-ludo-xs font-mono uppercase tracking-wider text-ink-muted">
                                        Turn Timer
                                    </span>
                                    <div className="desktop-seg-track w-44" role="group" aria-label="Turn timer speed">
                                        {FREE_TURN_TIMERS.map((secs) => {
                                            const selected = activeTurnTimer === secs;
                                            return (
                                                <button
                                                    key={secs}
                                                    type="button"
                                                    disabled={!isHost || freeSettingBusy}
                                                    aria-pressed={selected}
                                                    data-selected={selected ? 'true' : 'false'}
                                                    onClick={() => void handlePickTurnTimer(secs)}
                                                    className={`desktop-seg-btn !h-7 text-ludo-xs font-mono font-bold tabular-nums ${
                                                        isHost ? 'cursor-pointer' : 'cursor-default opacity-80'
                                                    }`}
                                                >
                                                    {secs}s
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {isHost && (
                                    <div className="flex flex-col gap-2 pt-2 border-t border-line-soft">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-ludo-xs font-mono uppercase tracking-wider text-ink-muted">
                                                AI Bot Fill
                                            </span>
                                            <div className="inline-flex items-center gap-1">
                                                {BOT_TIERS.map((t) => (
                                                    <button
                                                        key={t.id}
                                                        type="button"
                                                        disabled={freeSettingBusy}
                                                        onClick={() => void handlePickBotDiff(t.id)}
                                                        className={`px-1.5 py-0.5 rounded text-ludo-xs font-mono font-semibold transition-colors cursor-pointer ${
                                                            activeBotDiff === t.id
                                                                ? 'bg-accent-soft text-accent border border-accent/40'
                                                                : 'text-ink-faint hover:text-ink-strong'
                                                        }`}
                                                    >
                                                        {t.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                            {hasEmptySeats && (
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    fullWidth
                                                    loading={botFillBusy}
                                                    disabled={Boolean(launch?.embeddedHunt)}
                                                    leftIcon={<SimBotIcon className="w-3.5 h-3.5 text-accent" />}
                                                    onClick={() => void handleFillAllBots()}
                                                >
                                                    Fill Open Seats with Bots
                                                </Button>
                                            )}
                                            {hasBotSeats && (
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={botFillBusy}
                                                    onClick={() => void handleClearBots()}
                                                    className="border border-line-soft text-ink-muted hover:text-negative shrink-0"
                                                >
                                                    Clear Bots
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Broadcast to Live Arena + Autofill Pool (Host Only when Seats Open) */}
                        {isHost && hasEmptySeats && launch && (
                            <div className="grid grid-cols-2 gap-2">
                                {roomAnnounce && (
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        fullWidth
                                        loading={roomAnnounce.isBroadcasting}
                                        disabled={roomAnnounce.announced || Boolean(launch.embeddedHunt)}
                                        leftIcon={
                                            roomAnnounce.announced ? (
                                                <CheckGlyphIcon className="w-3.5 h-3.5 text-positive" />
                                            ) : (
                                                <LiveRadarIcon className="w-3.5 h-3.5 text-warn" active />
                                            )
                                        }
                                        title={
                                            roomAnnounce.canAnnounceRoom
                                                ? 'Announce this room in Live Arena broadcast feed'
                                                : 'Switches room to Public and broadcasts in Live Arena'
                                        }
                                        onClick={() =>
                                            void roomAnnounce.announceRoom({ makePublicIfPrivate: true })
                                        }
                                    >
                                        {roomAnnounce.announced
                                            ? `Live (${roomAnnounce.announceCd}s)`
                                            : roomAnnounce.canAnnounceRoom
                                              ? 'Broadcast Arena'
                                              : 'Public & Broadcast'}
                                    </Button>
                                )}

                                <Button
                                    variant="secondary"
                                    size="sm"
                                    fullWidth
                                    disabled={launch.embeddedHunt}
                                    leftIcon={<QuickDeployIcon className="w-3.5 h-3.5 text-accent" />}
                                    onClick={launch.handleFillWithQuickMatch}
                                >
                                    {launch.embeddedHunt ? 'Searching Pool…' : 'Autofill Pool'}
                                </Button>
                            </div>
                        )}

                        {/* Quick Invite Friend Trigger for First Open Seat */}
                        {hasEmptySeats && firstEmptySlot && onOpenInviteSlot && (
                            <Button
                                variant="ghost"
                                size="sm"
                                fullWidth
                                leftIcon={<EyeSpectateIcon className="w-3.5 h-3.5 text-accent" />}
                                onClick={() => onOpenInviteSlot(firstEmptySlot)}
                                className="border border-line-soft text-ink-muted hover:text-ink-strong"
                            >
                                Invite Online Friends
                            </Button>
                        )}

                        {isHost && lowBalanceCount > 0 && (
                            <div className="px-2.5 py-1.5 rounded-lg bg-warn/12 border border-warn/35 flex items-center gap-2 text-ludo-xs text-warn">
                                <WarningHexIcon className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                    {lowBalanceCount === 1 ? '1 player is' : `${lowBalanceCount} players are`} short on CHIPS. Lower the stake or wait.
                                </span>
                            </div>
                        )}
                    </div>
                </div>

                {/* Tier 3 Pinned Squad Launch Footer — Never Scrolls Out of View */}
                <div className="desktop-play-tier-footer">
                    <div className="flex items-center gap-2">
                        {isHost && launch ? (
                            <Button
                                variant="primary"
                                size="lg"
                                fullWidth
                                disabled={!canStartMatch(lobbyState)}
                                onClick={handleStartMatch}
                            >
                                Start Squad Match
                            </Button>
                        ) : (
                            <Button
                                variant={mySlot?.ready ? 'secondary' : 'primary'}
                                size="lg"
                                fullWidth
                                leftIcon={mySlot?.ready ? <CheckGlyphIcon className="w-4 h-4 text-positive" /> : undefined}
                                onClick={() => void toggleLobbyReady(!mySlot?.ready)}
                            >
                                {mySlot?.ready ? 'Ready — Waiting for Host' : 'Ready Up'}
                            </Button>
                        )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-ludo-xs">
                        <span className="text-ink-faint truncate">
                            {isHost && !canStartMatch(lobbyState)
                                ? 'Invite friends or fill open seats to launch.'
                                : `Room #${lobbyState.roomCode} · ${joinedCount}/${totalSeats} ready`}
                        </span>
                        <button
                            type="button"
                            onClick={handleLeaveOrClose}
                            className="shrink-0 font-medium text-ink-muted hover:text-negative transition-colors cursor-pointer"
                        >
                            {isHost ? 'Close room' : 'Leave room'}
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    // ── Pre-Creation Squad Dock (Join by Code Row + optional Create CTA) ──────
    return (
        <div className="flex flex-col gap-2.5">
            {stakeSelector}

            {!externalPrimaryCta && (
                <>
                    <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        loading={Boolean(launch?.isCreatingRoom)}
                        disabled={isQueueActive || Boolean(launch?.isCreatingRoom)}
                        leftIcon={<SquadRoomIcon className="w-4 h-4" active />}
                        onClick={triggerCreateSquad}
                    >
                        {isQueueActive ? 'Cancel Online Queue First' : 'Create Squad Room'}
                    </Button>

                    <div className="flex items-center gap-3">
                        <span className="flex-1 h-px bg-line-soft" aria-hidden="true" />
                        <span className="text-ludo-xs text-ink-faint">or join with code</span>
                        <span className="flex-1 h-px bg-line-soft" aria-hidden="true" />
                    </div>
                </>
            )}

            <form onSubmit={handleJoinSubmit} className="flex items-center gap-2">
                <input
                    type="text"
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value)}
                    aria-label="Room code or invite link"
                    placeholder="Join with room code or invite link"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="flex-1 h-9 px-3 rounded-[10px] bg-surface-recessed border border-line-soft focus:border-accent focus:outline-none text-ludo-xs font-mono text-ink-strong placeholder:text-ink-faint"
                />
                <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    loading={Boolean(launch?.pendingJoin)}
                    disabled={isQueueActive || Boolean(launch?.pendingJoin) || !joinCodeInput.trim()}
                    className="!h-9 px-3.5"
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
