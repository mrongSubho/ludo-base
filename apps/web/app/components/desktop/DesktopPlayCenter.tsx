'use client';

import React, { useEffect, useState } from 'react';
import { formatUnits } from 'viem';
import { Button } from '../Button';
import { Chip } from '../Chip';
import { HudSectionLabel } from '../HudPrimitives';
import { PilotAvatar } from '../PilotAvatar';
import ComplianceGateModal from '../ComplianceGateModal';
import { DesktopSquadStage } from './DesktopSquadStage';
import {
    ChipsHexIcon,
    ClassicGridIcon,
    CtfFlagBeaconIcon,
    DirectiveTargetIcon,
    EyeSpectateIcon,
    LiveRadarIcon,
    OverdriveBoltIcon,
    PilotAvatarFallbackIcon,
    QuickDeployIcon,
    SnakesLadderIcon,
    VaultShieldIcon,
} from '../icons';
import {
    ENTRY_FEE_TIERS,
    formatDialTierLabel,
    getEntryFeeTierName,
} from '@3077/engine/entryFeeDial';
import { formatCompactChips } from '@3077/web3/chips';
import { useChipsBalance } from '@/hooks/useChipsBalance';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useMatchQueue } from '@/hooks/MatchQueueContext';
import { setDeployModeTheme } from '@/lib/deployTheme';
import type { BotDifficulty } from '@3077/engine/types';
import type { BroadcastData } from '../activity/activityTypes';
import type { DesktopDrawerId, DesktopWorkspaceId } from './DesktopNavRail';

export type PlayGameMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
export type PlayMatchShape = '1v1' | '2v2' | '4P';

interface OnlineOperatorRow {
    wallet_address: string;
    username?: string | null;
    avatar_url?: string | null;
    status?: string;
}

interface LiveDirectoryPreviewRoom {
    roomCode: string;
    gameMode?: string;
    matchShape?: string;
    entryFee?: number;
    spectatorCount?: number;
    status?: string;
}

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
    title: string;
    tag: string;
    summary: string;
    Icon: React.ComponentType<{ className?: string; active?: boolean }>;
}> = [
    {
        id: 'power',
        title: 'Power Arena',
        tag: 'FLAGSHIP',
        summary: '6 live power tiles — Boost, Aegis Shield, Quantum Warp, and Blast Nuke.',
        Icon: OverdriveBoltIcon,
    },
    {
        id: 'classic',
        title: 'Classic Ludo',
        tag: 'PURE',
        summary: 'Zero items. Pure 4-token positional discipline, blockades, and star safes.',
        Icon: ClassicGridIcon,
    },
    {
        id: 'quicky',
        title: 'Quicky Blitz',
        tag: 'FAST',
        summary: '2-token accelerated sprint built for rapid 4-minute competitive duels.',
        Icon: QuickDeployIcon,
    },
    {
        id: 'snakes',
        title: 'Snakes 100',
        tag: '10x10',
        summary: 'Serpentine 100-tile race with tactical token kicks, ladders, and hazards.',
        Icon: SnakesLadderIcon,
    },
    {
        id: 'ctf',
        title: 'Capture Flag',
        tag: 'OBJECTIVE',
        summary: 'Seize the center beacon, intercept enemy carriers on pass-over, extract home.',
        Icon: CtfFlagBeaconIcon,
    },
];

const FORMATIONS: ReadonlyArray<{
    id: PlayMatchShape;
    label: string;
    sub: string;
    deployTone: 'arena' | 'team';
}> = [
    { id: '1v1', label: '1v1 Duel', sub: '2 Seats · Winner Takes Pot', deployTone: 'arena' },
    { id: '2v2', label: '2v2 Squad', sub: 'Alpha (GB) vs Omega (RY)', deployTone: 'team' },
    { id: '4P', label: '4P Arena', sub: '4 Seats · Top-2 Podium', deployTone: 'arena' },
];

const VISIBLE_STAKE_TIERS = [0, 500, 1_000, 10_000, 100_000, 500_000, 1_000_000] as const;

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
    broadcastData,
}: DesktopPlayCenterProps) {
    const { profile, isConnected, isGuest } = useCurrentUser();
    const chipsBal = useChipsBalance();
    const queue = useMatchQueue();
    const launch = queue?.launch;

    const [onlinePlayers, setOnlinePlayers] = useState<OnlineOperatorRow[]>([]);
    const [liveRooms, setLiveRooms] = useState<LiveDirectoryPreviewRoom[]>([]);
    const [showAllStakes, setShowAllStakes] = useState(false);

    const walletChips =
        chipsBal.balance !== undefined ? Math.floor(Number(formatUnits(chipsBal.balance, 18))) : 0;
    const vaultChips = launch?.vault.availableChips ?? 0;
    const playableChips =
        isConnected && !isGuest
            ? walletChips + vaultChips
            : profile?.coins ?? 0;

    useEffect(() => {
        let alive = true;
        fetch('/api/presence/online?limit=8', { signal: AbortSignal.timeout(6000) })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (alive && Array.isArray(data?.players)) {
                    setOnlinePlayers(data.players.slice(0, 6));
                }
            })
            .catch(() => undefined);

        fetch('/api/live-arena/directory', { signal: AbortSignal.timeout(6000) })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (!alive) return;
                const list = Array.isArray(data?.rooms) ? data.rooms : Array.isArray(data) ? data : [];
                setLiveRooms(list.slice(0, 4));
            })
            .catch(() => undefined);

        return () => {
            alive = false;
        };
    }, []);

    const stakeTiers = showAllStakes ? ENTRY_FEE_TIERS : VISIBLE_STAKE_TIERS;
    const tierCallsign = getEntryFeeTierName(wager);
    const activeModeMeta = COMBAT_MODES.find((m) => m.id === gameMode) ?? COMBAT_MODES[0];
    // B4: guests and unconnected visitors may browse and play free modes, but a
    // staked tier is a wallet-only action (the GuestWall would intercept it
    // anyway) — lock it here so the stake bar reads honestly.
    const identityRequired = !isConnected || isGuest;

    const openFeedRooms = (broadcastData?.rooms || []).filter((r) => r.open).slice(0, 3);

    return (
        <div className="desktop-play-grid">
            {/* ── ZONE 1: Mode, Formation & Stake Launch Matrix ── */}
            <div className="flex flex-col gap-3.5 min-h-0 overflow-y-auto pr-0.5">
                <section className="desktop-card p-5 flex flex-col gap-4">
                    {/* Header Row */}
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <p className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent">
                                // DEPLOYMENT CONFIGURATION
                            </p>
                            <h1 className="text-ludo-xl font-extrabold uppercase tracking-wide text-ink-strong mt-0.5">
                                {activeModeMeta.title}
                            </h1>
                        </div>

                        <Chip type="info" size="md">
                            {matchType} · {wager === 0 ? 'FREE' : `${formatCompactChips(wager)} CHIPS`}
                        </Chip>
                    </div>

                    {/* 5 Combat Modes Grid */}
                    <div className="flex flex-col gap-2">
                        <HudSectionLabel>COMBAT MODE</HudSectionLabel>
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                            {COMBAT_MODES.map(({ id, title, tag, summary, Icon }) => {
                                const selected = gameMode === id;
                                return (
                                    <button
                                        key={id}
                                        type="button"
                                        onClick={() => setGameMode(id)}
                                        aria-pressed={selected}
                                        className={`p-3 rounded-xl border text-left flex flex-col justify-between gap-2 transition-colors cursor-pointer ${
                                            selected
                                                ? 'bg-surface-recessed border-accent'
                                                : 'bg-surface-page/45 border-line-soft hover:border-line-strong'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <span
                                                    className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                                                        selected
                                                            ? 'bg-accent-soft border-accent/40 text-accent'
                                                            : 'bg-surface-panel border-line-soft text-ink-muted'
                                                    }`}
                                                >
                                                    <Icon className="w-4 h-4" active={selected} />
                                                </span>
                                                <span className="text-ludo-sm font-bold text-ink-strong truncate">
                                                    {title}
                                                </span>
                                            </div>
                                            <span
                                                className={`px-1.5 py-0.5 rounded text-ludo-xs font-mono font-semibold ${
                                                    selected
                                                        ? 'bg-accent text-accent-ink'
                                                        : 'bg-surface-panel text-ink-faint border border-line-soft'
                                                }`}
                                            >
                                                {tag}
                                            </span>
                                        </div>

                                        <p className="text-ludo-xs text-ink-muted leading-snug line-clamp-2">
                                            {summary}
                                        </p>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Formation Selector */}
                    <div className="flex flex-col gap-2">
                        <HudSectionLabel>FORMATION</HudSectionLabel>
                        <div className="grid grid-cols-3 gap-2">
                            {FORMATIONS.map((f) => {
                                const selected = matchType === f.id;
                                return (
                                    <button
                                        key={f.id}
                                        type="button"
                                        onClick={() => {
                                            setDeployModeTheme(f.deployTone);
                                            setMatchType(f.id);
                                        }}
                                        aria-pressed={selected}
                                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                                            selected
                                                ? 'bg-surface-recessed border-accent'
                                                : 'bg-surface-page/45 border-line-soft hover:border-line-strong'
                                        }`}
                                    >
                                        <span className="block text-ludo-sm font-bold text-ink-strong">
                                            {f.label}
                                        </span>
                                        <span className="block text-ludo-xs font-mono text-ink-muted mt-0.5 truncate">
                                            {f.sub}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Entry Stake Selector */}
                    <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                            <HudSectionLabel>ENTRY STAKE · {tierCallsign}</HudSectionLabel>
                            {isConnected && !isGuest && (
                                <button
                                    type="button"
                                    onClick={() => onOpenDrawer('wallet')}
                                    className="inline-flex items-center gap-1.5 text-ludo-xs font-mono text-ink-muted hover:text-accent cursor-pointer"
                                >
                                    <VaultShieldIcon className="w-3.5 h-3.5 text-accent" />
                                    <span className="tabular-nums">
                                        PLAYABLE: {formatCompactChips(playableChips)} CHIPS
                                    </span>
                                </button>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                            {stakeTiers.map((tier) => {
                                const selected = wager === tier;
                                const stakedLocked = tier > 0 && identityRequired;
                                const unaffordable =
                                    tier > 0 && isConnected && !isGuest && playableChips < tier;
                                return (
                                    <button
                                        key={tier}
                                        type="button"
                                        onClick={() => setWager(tier)}
                                        disabled={stakedLocked}
                                        title={stakedLocked ? 'Connect a wallet to play staked matches' : undefined}
                                        className={`h-9 px-3 rounded-lg border text-ludo-xs font-mono font-bold tabular-nums transition-colors ${
                                            stakedLocked
                                                ? 'bg-surface-page/35 border-line-soft text-ink-faint opacity-45 cursor-not-allowed'
                                                : selected
                                                  ? 'bg-accent text-accent-ink border-accent cursor-pointer'
                                                  : unaffordable
                                                    ? 'bg-surface-page/35 border-line-soft text-ink-faint opacity-60 hover:opacity-100 cursor-pointer'
                                                    : 'bg-surface-recessed border-line-soft text-ink-strong hover:border-line-strong cursor-pointer'
                                        }`}
                                    >
                                        {formatDialTierLabel(tier)}
                                    </button>
                                );
                            })}

                            <button
                                type="button"
                                onClick={() => setShowAllStakes((v) => !v)}
                                className="h-9 px-2.5 rounded-lg border border-line-soft bg-surface-page/45 text-ludo-xs font-mono text-ink-muted hover:text-ink-strong cursor-pointer"
                            >
                                {showAllStakes ? 'Compact' : 'High Roller +'}
                            </button>
                        </div>
                    </div>

                    {/* Primary Launch CTA */}
                    <div className="pt-2 border-t border-line-soft flex items-center gap-3">
                        <Button
                            variant="primary"
                            size="lg"
                            disabled={Boolean(queue?.isQueueActive)}
                            leftIcon={<ChipsHexIcon className="w-4 h-4" active />}
                            onClick={() => {
                                setDeployModeTheme(matchType === '2v2' ? 'team' : 'arena');
                                launch?.handleStartQuickMatch(gameMode, matchType, wager);
                            }}
                            className="flex-1 justify-center font-bold tracking-wider uppercase"
                        >
                            {queue?.isQueueActive
                                ? 'Matchmaking Active…'
                                : wager > 0
                                  ? `Find Match · ${formatCompactChips(wager)} CHIPS`
                                  : `Find Online Match (${matchType})`}
                        </Button>
                    </div>
                </section>
            </div>

            {/* ── ZONE 2: Squad Room, Invite Code & Instant Practice ── */}
            <DesktopSquadStage
                gameMode={gameMode}
                matchType={matchType}
                wager={wager}
                botDifficulty={botDifficulty}
                onChangeBotDifficulty={onChangeBotDifficulty}
                onStartPracticeBots={(diff) => onStartGame(true, diff)}
                onStartPassAndPlay={onStartPassAndPlay}
                onOpenProfile={onOpenProfile}
            />

            {/* ── ZONE 3: Live Arena, Online Friends & Directives Rail ── */}
            <div className="hidden 2xl:flex flex-col gap-3 min-h-0 overflow-y-auto pr-0.5">
                {/* Live Arena Feed */}
                <section className="desktop-card p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between border-b border-line-soft pb-2.5">
                        <div className="flex items-center gap-2">
                            <LiveRadarIcon className="w-4 h-4 text-accent" active />
                            <span className="text-ludo-xs font-bold uppercase tracking-wider text-ink-strong">
                                Live Arena Tables
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => onSelectWorkspace('arena')}
                            className="text-ludo-xs font-mono text-accent hover:underline cursor-pointer"
                        >
                            View All
                        </button>
                    </div>

                    <div className="flex flex-col gap-2">
                        {liveRooms.length === 0 && openFeedRooms.length === 0 ? (
                            <div className="p-3 rounded-xl bg-surface-recessed border border-line-soft flex items-center justify-between gap-2">
                                <span className="text-ludo-xs text-ink-muted">
                                    Watch exhibition tables &amp; live CHIPS predictions
                                </span>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => onSelectWorkspace('arena')}
                                    className="!h-7 !px-2.5 text-ludo-xs shrink-0"
                                >
                                    Open Arena
                                </Button>
                            </div>
                        ) : (
                            <>
                                {liveRooms.map((room) => (
                                    <div
                                        key={room.roomCode}
                                        className="p-2.5 rounded-xl bg-surface-recessed border border-line-soft flex items-center justify-between gap-2"
                                    >
                                        <div className="min-w-0">
                                            <span className="block text-ludo-xs font-mono font-bold text-ink-strong truncate">
                                                #{room.roomCode} · {(room.gameMode || 'power').toUpperCase()}
                                            </span>
                                            <span className="block text-ludo-xs font-mono text-ink-muted tabular-nums">
                                                {room.entryFee && room.entryFee > 0
                                                    ? `${formatCompactChips(room.entryFee)} CHIPS`
                                                    : 'Exhibition'}
                                            </span>
                                        </div>
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            leftIcon={<EyeSpectateIcon className="w-3.5 h-3.5 text-accent" />}
                                            onClick={() => onWatchMatch(room.roomCode)}
                                            className="!h-7 !px-2.5 text-ludo-xs shrink-0"
                                        >
                                            Watch
                                        </Button>
                                    </div>
                                ))}

                                {liveRooms.length === 0 &&
                                    openFeedRooms.map((room) => (
                                        <div
                                            key={room.key}
                                            className="p-2.5 rounded-xl bg-surface-recessed border border-line-soft flex items-center justify-between gap-2"
                                        >
                                            <div className="min-w-0">
                                                <span className="block text-ludo-xs font-bold text-ink-strong truncate">
                                                    {room.hostName}
                                                </span>
                                                <span className="block text-ludo-xs font-mono text-ink-muted">
                                                    Open Squad #{room.roomCode}
                                                </span>
                                            </div>
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                onClick={() => void launch?.startPartyJoin(room.roomCode)}
                                                className="!h-7 !px-2.5 text-ludo-xs shrink-0"
                                            >
                                                Join
                                            </Button>
                                        </div>
                                    ))}
                            </>
                        )}
                    </div>
                </section>

                {/* Online Operators */}
                <section className="desktop-card p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between border-b border-line-soft pb-2.5">
                        <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-positive desktop-live-dot" />
                            <span className="text-ludo-xs font-bold uppercase tracking-wider text-ink-strong">
                                Operators Online
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => onOpenDrawer('friends')}
                            className="text-ludo-xs font-mono text-accent hover:underline cursor-pointer"
                        >
                            Friends
                        </button>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        {onlinePlayers.length === 0 ? (
                            <p className="py-2 text-ludo-xs text-ink-muted">
                                Presence synced — open Friends to manage your squad roster.
                            </p>
                        ) : (
                            onlinePlayers.map((op) => {
                                const label =
                                    op.username && !op.username.startsWith('0x')
                                        ? op.username
                                        : `User ${op.wallet_address.slice(-4).toUpperCase()}`;
                                return (
                                    <div
                                        key={op.wallet_address}
                                        className="p-2 rounded-xl bg-surface-recessed border border-line-soft flex items-center justify-between gap-2"
                                    >
                                        <button
                                            type="button"
                                            onClick={() => onOpenProfile(op.wallet_address)}
                                            className="flex items-center gap-2 min-w-0 cursor-pointer text-left"
                                        >
                                            <div className="w-6 h-6 rounded-md overflow-hidden bg-surface-panel border border-line-soft flex items-center justify-center shrink-0">
                                                {op.avatar_url ? (
                                                    <PilotAvatar
                                                        avatarUrl={op.avatar_url}
                                                        name={label}
                                                        size="xs"
                                                        className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                                    />
                                                ) : (
                                                    <PilotAvatarFallbackIcon className="w-3.5 h-3.5 text-accent" />
                                                )}
                                            </div>
                                            <span className="text-ludo-xs font-semibold text-ink-strong hover:text-accent truncate">
                                                {label}
                                            </span>
                                        </button>

                                        {launch?.lobbyState && launch.isHost ? (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => launch.sendInvite(op.wallet_address, label)}
                                                className="!h-6 !px-2 text-ludo-xs text-accent"
                                            >
                                                Invite
                                            </Button>
                                        ) : (
                                            <span className="text-ludo-xs font-mono text-positive">ONLINE</span>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </section>

                {/* Directives Shortcut */}
                <section className="desktop-card p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-accent-soft border border-accent/35 flex items-center justify-center text-accent shrink-0">
                            <DirectiveTargetIcon className="w-4 h-4" active />
                        </span>
                        <div className="min-w-0">
                            <span className="block text-ludo-xs font-bold uppercase tracking-wider text-ink-strong">
                                Daily Directives
                            </span>
                            <span className="block text-ludo-xs text-ink-muted truncate">
                                Complete matches &amp; claim CHIPS vouchers
                            </span>
                        </div>
                    </div>
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onSelectWorkspace('mission')}
                    >
                        Open
                    </Button>
                </section>
            </div>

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
