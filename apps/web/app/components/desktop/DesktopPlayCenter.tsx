'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { formatUnits } from 'viem';
import { Button } from '../Button';
import ComplianceGateModal from '../ComplianceGateModal';
import { DesktopSquadStage } from './DesktopSquadStage';
import {
    ChipsHexIcon,
    ClassicGridIcon,
    CtfFlagBeaconIcon,
    EyeSpectateIcon,
    OverdriveBoltIcon,
    QuickDeployIcon,
    SimBotIcon,
    SnakesLadderIcon,
} from '../icons';
import { ENTRY_FEE_TIERS, formatDialTierLabel } from '@3077/engine/entryFeeDial';
import { formatCompactChips } from '@3077/web3/chips';
import { useChipsBalance } from '@/hooks/useChipsBalance';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { usePreferences } from '@/hooks/usePreferences';
import { useMatchQueue } from '@/hooks/MatchQueueContext';
import { setDeployModeTheme } from '@/lib/deployTheme';
import type { BotDifficulty } from '@3077/engine/types';
import type { BroadcastData } from '../activity/activityTypes';
import type { DesktopDrawerId, DesktopWorkspaceId } from './DesktopNavRail';

const DesktopArenaShowcase = dynamic(() => import('./DesktopArenaShowcase'), {
    ssr: false,
    loading: () => (
        <div className="w-full h-[320px] xl:h-[390px] flex items-center justify-center">
            <div className="w-7 h-7 rounded-full border-2 border-accent/25 border-t-accent animate-spin" />
        </div>
    ),
});

export type PlayGameMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
export type PlayMatchShape = '1v1' | '2v2' | '4P';
type PlayDockTab = 'online' | 'squad' | 'practice';

interface DesktopPlayCenterProps {
    gameMode: PlayGameMode;
    setGameMode: (mode: PlayGameMode) => void;
    matchType: PlayMatchShape;
    setMatchType: (shape: PlayMatchShape) => void;
    wager: number;
    setWager: (wager: number) => void;
    botDifficulty: BotDifficulty;
    onChangeBotDifficulty: (diff: BotDifficulty) => void;
    onStartGame: (isBot?: boolean, diff?: BotDifficulty) => void;
    onStartPassAndPlay: () => void;
    onWatchMatch: (roomCode: string) => void;
    onOpenProfile: (address: string) => void;
    onSelectWorkspace: (workspace: DesktopWorkspaceId) => void;
    onOpenDrawer: (drawer: Exclude<DesktopDrawerId, null>) => void;
    broadcastData?: BroadcastData;
}

const COMBAT_MODES: ReadonlyArray<{
    id: PlayGameMode;
    label: string;
    heroTitle: string;
    eyebrow: string;
    summary: string;
    Icon: React.ComponentType<{ className?: string; active?: boolean }>;
}> = [
    {
        id: 'power',
        label: 'Power',
        heroTitle: 'Power Arena',
        eyebrow: '15×15 · 6 Power Tiles',
        summary:
            'Six tactical power tiles spawn across the track. Chain Boosts, Shields, Teleports, and Nukes to extract all four tokens home.',
        Icon: OverdriveBoltIcon,
    },
    {
        id: 'classic',
        label: 'Classic',
        heroTitle: 'Classic Ludo',
        eyebrow: '15×15 · Pure Positional',
        summary:
            'Zero items or modifiers. Pure four-token positional discipline, double-token blockades, star safes, and exact home rolls.',
        Icon: ClassicGridIcon,
    },
    {
        id: 'quicky',
        label: 'Quicky',
        heroTitle: 'Quicky Blitz',
        eyebrow: '11×11 · 2-Token Sprint',
        summary:
            'Accelerated two-token sprint on a compact court built for rapid four-minute duels and immediate captures.',
        Icon: QuickDeployIcon,
    },
    {
        id: 'snakes',
        label: 'Snakes',
        heroTitle: 'Snakes 100',
        eyebrow: '10×10 · 100-Tile Climb',
        summary:
            'Serpentine 100-tile race with warp ladders, hazard chutes, and direct token knockbacks.',
        Icon: SnakesLadderIcon,
    },
    {
        id: 'ctf',
        label: 'CTF',
        heroTitle: 'Capture Flag',
        eyebrow: 'Objective · Beacon Extraction',
        summary:
            'Claim the center beacon, intercept rival carriers via pass-over steals, and escort the flag safely home.',
        Icon: CtfFlagBeaconIcon,
    },
];

const FORMATIONS: ReadonlyArray<{
    id: PlayMatchShape;
    label: string;
    deployTone: 'arena' | 'team';
}> = [
    { id: '1v1', label: '1v1 Duel', deployTone: 'arena' },
    { id: '2v2', label: '2v2 Squad', deployTone: 'team' },
    { id: '4P', label: '4P Arena', deployTone: 'arena' },
];

const VISIBLE_STAKE_TIERS = [0, 500, 1_000, 10_000, 100_000, 500_000, 1_000_000] as const;

function formatDuration(sec: number): string {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function DesktopPlayCenter({
    gameMode,
    setGameMode,
    matchType,
    setMatchType,
    wager,
    setWager,
    botDifficulty,
    onChangeBotDifficulty,
    onStartGame,
    onStartPassAndPlay,
    onWatchMatch,
    onOpenProfile,
    onSelectWorkspace,
    onOpenDrawer,
    broadcastData: _broadcastData,
}: DesktopPlayCenterProps) {
    const { profile, isConnected, isGuest } = useCurrentUser();
    const { preferences } = usePreferences();
    const chipsBal = useChipsBalance();
    const queue = useMatchQueue();
    const launch = queue?.launch;
    const hasSquadRoom = Boolean(launch?.lobbyState);

    const [dockTab, setDockTab] = useState<PlayDockTab>(() => (hasSquadRoom ? 'squad' : 'online'));
    const [showAllStakes, setShowAllStakes] = useState(false);
    const prevSquadRef = useRef(hasSquadRoom);

    // Automatically focus the Squad tab whenever a private room is created or joined
    useEffect(() => {
        if (hasSquadRoom && !prevSquadRef.current) {
            setDockTab('squad');
        }
        prevSquadRef.current = hasSquadRoom;
    }, [hasSquadRoom]);

    const walletChips =
        chipsBal.balance !== undefined ? Math.floor(Number(formatUnits(chipsBal.balance, 18))) : 0;
    const vaultChips = launch?.vault.availableChips ?? 0;
    const playableChips =
        isConnected && !isGuest ? walletChips + vaultChips : profile?.coins ?? 0;

    const baseStakeTiers = showAllStakes ? [...ENTRY_FEE_TIERS] : [...VISIBLE_STAKE_TIERS];
    const stakeTiers =
        !showAllStakes && wager > 0 && !baseStakeTiers.some((tier) => tier === wager)
            ? [...baseStakeTiers, wager].sort((a, b) => a - b)
            : baseStakeTiers;
    const activeMode = COMBAT_MODES.find((m) => m.id === gameMode) ?? COMBAT_MODES[0];
    const isQueueActive = Boolean(queue?.isQueueActive);
    const configLocked = isQueueActive || hasSquadRoom;
    // B4: guests and unconnected visitors may browse and play free modes, but a
    // staked tier is a wallet-only action (the GuestWall would intercept it
    // anyway) — lock it here so the stake bar reads honestly.
    const identityRequired = !isConnected || isGuest;

    useEffect(() => {
        if (identityRequired && wager > 0 && !isQueueActive && !hasSquadRoom) {
            setWager(0);
        }
    }, [identityRequired, wager, isQueueActive, hasSquadRoom, setWager]);

    useEffect(() => {
        const nextMode =
            dockTab === 'practice'
                ? 'offline'
                : dockTab === 'squad' || matchType === '2v2'
                  ? 'team'
                  : 'arena';
        setDeployModeTheme(nextMode, false);
    }, [dockTab, matchType]);

    useEffect(() => {
        return () => {
            setDeployModeTheme('arena', false);
        };
    }, []);

    const stakeSelectorNode = (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
                <span className="text-ludo-xs font-medium text-ink-muted">Entry Stake</span>
                {isConnected && !isGuest && (
                    <button
                        type="button"
                        onClick={() => onOpenDrawer('wallet')}
                        className="text-ludo-xs font-mono text-ink-faint hover:text-accent transition-colors tabular-nums cursor-pointer"
                    >
                        {formatCompactChips(playableChips)} CHIPS available
                    </button>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
                {stakeTiers.map((tier) => {
                    const selected = wager === tier;
                    const stakedLocked = tier > 0 && identityRequired;
                    const disabled = stakedLocked || configLocked;
                    const unaffordable =
                        tier > 0 && isConnected && !isGuest && playableChips < tier;
                    return (
                        <button
                            key={tier}
                            type="button"
                            onClick={() => setWager(tier)}
                            disabled={disabled}
                            aria-pressed={selected}
                            title={
                                configLocked
                                    ? 'Cancel search or leave squad room to change stake'
                                    : stakedLocked
                                      ? 'Connect a wallet to play staked matches'
                                      : undefined
                            }
                            data-selected={selected ? 'true' : 'false'}
                            className={`desktop-choice-pill h-8 px-2.5 text-ludo-xs font-mono font-semibold tabular-nums ${
                                disabled
                                    ? 'opacity-45 cursor-not-allowed'
                                    : unaffordable && !selected
                                      ? 'opacity-45 hover:opacity-90 cursor-pointer'
                                      : 'cursor-pointer'
                            }`}
                        >
                            {formatDialTierLabel(tier)}
                        </button>
                    );
                })}

                <button
                    type="button"
                    onClick={() => setShowAllStakes((v) => !v)}
                    disabled={configLocked}
                    aria-expanded={showAllStakes}
                    className={`desktop-choice-pill h-8 px-2.5 text-ludo-xs font-mono font-semibold text-ink-muted hover:text-ink-strong ${
                        configLocked ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
                    }`}
                >
                    {showAllStakes ? 'Less' : 'More'}
                </button>
            </div>
        </div>
    );

    return (
        <div className="desktop-play-grid">
            {/* ── LEFT STAGE: Calm, Breathable Frameless 3D Showcase ── */}
            <div className="flex flex-col justify-between gap-6 min-w-0 py-2">
                {/* Quiet Typography Header */}
                <div className="flex flex-col gap-2 max-w-lg">
                    <span className="text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
                        {activeMode.eyebrow}
                    </span>
                    <h1 className="text-ludo-3xl font-extrabold tracking-tight text-ink-strong">
                        {activeMode.heroTitle}
                    </h1>
                    <p className="text-ludo-sm text-ink-muted leading-relaxed">
                        {activeMode.summary}
                    </p>
                </div>

                {/* Frameless Floating Interactive 3D Board */}
                <DesktopArenaShowcase
                    gameMode={gameMode}
                    matchType={matchType}
                    theme={preferences.theme}
                    tokenStyle={preferences.tokenStyle === 'chess' ? 'chess' : 'orb'}
                />

                {/* Quiet Bottom Links — Zero Borders, High Breathing Room */}
                <div className="flex flex-wrap items-center gap-6 text-ludo-xs text-ink-muted">
                    <button
                        type="button"
                        onClick={() => onWatchMatch('ARENA-POWER-4P')}
                        className="inline-flex items-center gap-2 hover:text-ink-strong transition-colors cursor-pointer"
                    >
                        <span className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot" />
                        <EyeSpectateIcon className="w-3.5 h-3.5 text-accent" />
                        <span>Watch 24/7 Live Arena</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => onSelectWorkspace('overview')}
                        className="hover:text-ink-strong transition-colors cursor-pointer"
                    >
                        Rules &amp; Engine Sandbox →
                    </button>
                </div>
            </div>

            {/* ── RIGHT DOCK: Single Clean Obsidian Glass Play Card (420px) ── */}
            <section className="desktop-card p-6 flex flex-col gap-5 desktop-play-dock">
                {/* 1. Clean Underline Play Mode Tabs: Online | Squad | Practice */}
                <div
                    role="tablist"
                    aria-label="Play mode"
                    className="grid grid-cols-3 border-b border-line-soft"
                >
                    {(
                        [
                            { id: 'online', label: 'Online' },
                            { id: 'squad', label: 'Squad', dot: hasSquadRoom },
                            { id: 'practice', label: 'Practice' },
                        ] as const
                    ).map((tab) => {
                        const active = dockTab === tab.id;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setDockTab(tab.id)}
                                className={`h-10 -mb-px text-ludo-sm font-semibold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                                    active
                                        ? 'border-accent text-ink-strong'
                                        : 'border-transparent text-ink-muted hover:text-ink-strong'
                                }`}
                            >
                                <span>{tab.label}</span>
                                {'dot' in tab && tab.dot && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot" />
                                )}
                            </button>
                        );
                    })}
                </div>

                {/* 2. Clean Ruleset Selector (Icon + Name Only) */}
                <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                        <span className="text-ludo-xs font-medium text-ink-muted">Ruleset</span>
                        {configLocked && (
                            <span className="text-ludo-xs font-mono text-ink-faint">Locked</span>
                        )}
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                        {COMBAT_MODES.map(({ id, label, Icon }) => {
                            const selected = gameMode === id;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    disabled={configLocked}
                                    onClick={() => setGameMode(id)}
                                    aria-pressed={selected}
                                    data-selected={selected ? 'true' : 'false'}
                                    title={configLocked ? 'Cancel search or leave squad room to switch ruleset' : undefined}
                                    className={`desktop-choice-pill py-2.5 px-1.5 flex flex-col items-center justify-center gap-1.5 ${
                                        configLocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'
                                    }`}
                                >
                                    <Icon
                                        className={`w-4 h-4 ${selected ? 'text-accent' : 'text-ink-muted'}`}
                                        active={selected}
                                    />
                                    <span className="text-ludo-xs font-semibold tracking-wide">
                                        {label}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* 3. Clean Formation Selector */}
                <div className="flex flex-col gap-2">
                    <span className="text-ludo-xs font-medium text-ink-muted">Formation</span>
                    <div className="grid grid-cols-3 gap-2">
                        {FORMATIONS.map((f) => {
                            const selected = matchType === f.id;
                            return (
                                <button
                                    key={f.id}
                                    type="button"
                                    disabled={configLocked}
                                    onClick={() => setMatchType(f.id)}
                                    aria-pressed={selected}
                                    data-selected={selected ? 'true' : 'false'}
                                    title={configLocked ? 'Cancel search or leave squad room to switch formation' : undefined}
                                    className={`desktop-choice-pill h-9 px-3 text-ludo-xs font-semibold flex items-center justify-center ${
                                        configLocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'
                                    }`}
                                >
                                    {f.label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* 4. Focused Tab Content (Only ONE Workflow Rendered at a Time).
                    The body owns the scroll so the dock keeps one fixed frame
                    across Online | Squad | Practice and the shared Ruleset /
                    Formation controls never scroll away. */}
                <div className="desktop-play-dock-body">
                {dockTab === 'online' && (
                    <div className="flex flex-col gap-5">
                        {stakeSelectorNode}

                        {isQueueActive && queue ? (
                            <div className="p-4 rounded-[12px] bg-surface-recessed border border-accent/45 flex flex-col gap-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className="w-2 h-2 rounded-full bg-accent desktop-live-dot shrink-0" />
                                        <span className="text-ludo-sm font-semibold text-ink-strong truncate">
                                            {queue.mmStatus === 'matched'
                                                ? queue.secondsToJoin !== null
                                                    ? `Match found — entering (${queue.secondsToJoin}s)`
                                                    : 'Match found — connecting'
                                                : queue.mmStatus === 'expanding'
                                                  ? 'Widening match pool…'
                                                  : 'Searching for players'}
                                        </span>
                                    </div>
                                    <span className="text-ludo-xs font-mono font-bold text-accent tabular-nums shrink-0">
                                        {formatDuration(queue.searchTime)}
                                    </span>
                                </div>

                                <div className="desktop-sweep-track" aria-hidden="true" />

                                {queue.matchError && (
                                    <p className="text-ludo-xs text-negative">{queue.matchError}</p>
                                )}

                                <div className="flex items-center gap-2 pt-0.5">
                                    {queue.activeWager === 0 &&
                                        queue.searchTime >= 10 &&
                                        queue.mmStatus !== 'matched' && (
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                loading={queue.isBackfillingBots}
                                                leftIcon={<SimBotIcon className="w-4 h-4 text-accent" />}
                                                onClick={() => void queue.triggerBotBackfill()}
                                                className="flex-1"
                                            >
                                                Play Pro AI
                                            </Button>
                                        )}
                                    {queue.mmStatus !== 'matched' && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={queue.cancelActiveQueue}
                                            className="ml-auto text-ink-muted hover:text-negative"
                                        >
                                            Cancel
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <Button
                                variant="primary"
                                size="lg"
                                fullWidth
                                disabled={hasSquadRoom}
                                leftIcon={<ChipsHexIcon className="w-4 h-4" active />}
                                onClick={() => {
                                    launch?.handleStartQuickMatch(gameMode, matchType, wager);
                                }}
                            >
                                {hasSquadRoom
                                    ? 'Leave Squad Room to Queue'
                                    : wager > 0
                                      ? `Find Match · ${formatCompactChips(wager)} CHIPS`
                                      : 'Find Match'}
                            </Button>
                        )}
                    </div>
                )}

                {dockTab === 'squad' && (
                    <DesktopSquadStage
                        section="squad"
                        gameMode={gameMode}
                        matchType={matchType}
                        wager={wager}
                        stakeSelector={stakeSelectorNode}
                        botDifficulty={botDifficulty}
                        onChangeBotDifficulty={onChangeBotDifficulty}
                        onStartPracticeBots={(diff) => {
                            if (isQueueActive) return;
                            onStartGame(true, diff);
                        }}
                        onStartPassAndPlay={() => {
                            if (isQueueActive) return;
                            onStartPassAndPlay();
                        }}
                        onOpenProfile={onOpenProfile}
                    />
                )}

                {dockTab === 'practice' && (
                    <DesktopSquadStage
                        section="practice"
                        gameMode={gameMode}
                        matchType={matchType}
                        wager={wager}
                        botDifficulty={botDifficulty}
                        onChangeBotDifficulty={onChangeBotDifficulty}
                        onStartPracticeBots={(diff) => {
                            if (isQueueActive) return;
                            onStartGame(true, diff);
                        }}
                        onStartPassAndPlay={() => {
                            if (isQueueActive) return;
                            onStartPassAndPlay();
                        }}
                        onOpenProfile={onOpenProfile}
                    />
                )}
                </div>
            </section>

            {/* Paid Match Compliance Gate */}
            {launch?.compliance.modalOpen && (
                <ComplianceGateModal
                    open={launch.compliance.modalOpen}
                    status={launch.compliance.status}
                    isSubmitting={launch.compliance.isSubmitting}
                    error={launch.compliance.error}
                    onSubmit={launch.compliance.submitConsent}
                    onClose={launch.compliance.closeModal}
                />
            )}
        </div>
    );
}

export default DesktopPlayCenter;
