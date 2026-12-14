'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { formatUnits } from 'viem';
import { Button } from '../Button';
import { HudCornerTicks, HudSectionLabel } from '../HudPrimitives';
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
    SimBotIcon,
    SnakesLadderIcon,
    VaultShieldIcon,
} from '../icons';
import {
    ENTRY_FEE_TIERS,
    formatDialTierLabel,
    getEntryFeeTierName,
} from '@3077/engine/entryFeeDial';
import { TEAM_PAIRINGS } from '@3077/engine/constants';
import { seatedColorsFor } from '@3077/engine/core';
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
        <div className="w-full h-[228px] xl:h-[248px] rounded-[12px] border border-line-soft bg-surface-page/75 flex flex-col items-center justify-center gap-2">
            <div className="w-7 h-7 rounded-full border-2 border-accent/25 border-t-accent animate-spin" />
            <span className="text-ludo-xs font-mono uppercase tracking-widest text-ink-muted">
                Calibrating 3D Tactical Arena…
            </span>
        </div>
    ),
});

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
    shortTitle: string;
    heroTitle: string;
    tag: string;
    microSpec: string;
    gridSpec: string;
    loadoutSpec: string;
    winSpec: string;
    summary: string;
    Icon: React.ComponentType<{ className?: string; active?: boolean }>;
}> = [
    {
        id: 'power',
        shortTitle: 'Power Arena',
        heroTitle: 'Power Arena',
        tag: 'CORE',
        microSpec: '6 Power Tiles',
        gridSpec: '15×15 MATRIX',
        loadoutSpec: '4 PAWNS + ARMORY',
        winSpec: 'HOME EXTRACTION',
        summary:
            'Flagship tactical combat with 6 respawning power tiles—Boost, Aegis Shield, Quantum Warp, and Blast Nuke.',
        Icon: OverdriveBoltIcon,
    },
    {
        id: 'classic',
        shortTitle: 'Classic',
        heroTitle: 'Classic Ludo',
        tag: 'PURE',
        microSpec: 'Pure 4-Pawn',
        gridSpec: '15×15 MATRIX',
        loadoutSpec: '4 PAWNS · NO ITEMS',
        winSpec: 'PURE POSITIONAL',
        summary:
            'Zero power-ups. Pure 4-token positional discipline, double-pawn blockades, star safes, and exact home rolls.',
        Icon: ClassicGridIcon,
    },
    {
        id: 'quicky',
        shortTitle: 'Quicky',
        heroTitle: 'Quicky Blitz',
        tag: 'FAST',
        microSpec: '2-Pawn Sprint',
        gridSpec: '11×11 SPRINT',
        loadoutSpec: '2 PAWNS · FAST DEPLOY',
        winSpec: '4-MIN BLITZ',
        summary:
            'High-tempo 2-token competitive sprint engineered for rapid 4-minute duels and aggressive early captures.',
        Icon: QuickDeployIcon,
    },
    {
        id: 'snakes',
        shortTitle: 'Snakes 100',
        heroTitle: 'Snakes 100',
        tag: '10×10',
        microSpec: '100-Tile Race',
        gridSpec: '10×10 SERPENTINE',
        loadoutSpec: 'SINGLE RUNNER',
        winSpec: 'EXACT TILE 100',
        summary:
            '100-tile serpentine climb with quantum warp ladders, hazard chutes, and direct rival knockbacks.',
        Icon: SnakesLadderIcon,
    },
    {
        id: 'ctf',
        shortTitle: 'Capture Flag',
        heroTitle: 'Capture The Flag',
        tag: 'CTF',
        microSpec: 'Beacon Steal',
        gridSpec: 'CONTESTED NEXUS',
        loadoutSpec: 'CARRIER + ESCORTS',
        winSpec: 'EXTRACT BEACON',
        summary:
            'Seize the center beacon, intercept enemy flag carriers via pass-over steals, and escort the objective home.',
        Icon: CtfFlagBeaconIcon,
    },
];

const FORMATIONS: ReadonlyArray<{
    id: PlayMatchShape;
    label: string;
    sub: string;
    seats: number;
    deployTone: 'arena' | 'team';
}> = [
    { id: '1v1', label: '1v1 Duel', sub: 'Winner Takes Pot', seats: 2, deployTone: 'arena' },
    { id: '2v2', label: '2v2 Squad', sub: 'Alpha GB vs Omega RY', seats: 4, deployTone: 'team' },
    { id: '4P', label: '4P Arena', sub: 'Top-2 Podium Split', seats: 4, deployTone: 'arena' },
];

const VISIBLE_STAKE_TIERS = [0, 500, 1_000, 10_000, 100_000, 500_000, 1_000_000] as const;

function FormationSchematic({
    shape,
    active,
}: {
    shape: PlayMatchShape;
    active: boolean;
}) {
    const seated = seatedColorsFor(shape);
    const dim = 'rgba(148, 163, 184, 0.28)';
    const cGreen = 'var(--positive)';
    const cBlue = 'var(--accent)';
    const cRed = 'var(--negative)';
    const cYellow = 'var(--warn)';

    const tl = shape === '2v2' ? cRed : seated.includes('blue') ? cBlue : dim;
    const tr =
        shape === '2v2'
            ? TEAM_PAIRINGS.green === 'blue'
                ? cBlue
                : cYellow
            : seated.includes('yellow')
              ? cYellow
              : dim;
    const bl = seated.includes('green') ? cGreen : dim;
    const br = shape === '2v2' ? cYellow : seated.includes('red') ? cRed : dim;

    return (
        <svg viewBox="0 0 26 26" className="w-7 h-7 shrink-0" aria-hidden="true">
            <rect
                x="2"
                y="2"
                width="22"
                height="22"
                rx="4"
                fill="var(--surface-page)"
                stroke={active ? 'var(--accent)' : 'var(--line-strong)'}
                strokeWidth="1.2"
            />
            {shape === '1v1' && (
                <line
                    x1="7.5"
                    y1="18.5"
                    x2="18.5"
                    y2="7.5"
                    stroke="var(--accent)"
                    strokeWidth="1.2"
                    strokeDasharray="2 1.5"
                />
            )}
            {shape === '2v2' && (
                <>
                    <line x1="7.5" y1="18.5" x2="18.5" y2="7.5" stroke={cBlue} strokeWidth="1.2" />
                    <line x1="7.5" y1="7.5" x2="18.5" y2="18.5" stroke={cYellow} strokeWidth="1.2" />
                </>
            )}
            {shape === '4P' && (
                <path
                    d="M13 6.5 V19.5 M6.5 13 H19.5"
                    stroke="var(--line-strong)"
                    strokeWidth="1"
                />
            )}
            <circle cx="7.5" cy="7.5" r={tl === dim ? 1.8 : 2.6} fill={tl} />
            <circle cx="18.5" cy="7.5" r={tr === dim ? 1.8 : 2.6} fill={tr} />
            <circle cx="7.5" cy="18.5" r={bl === dim ? 1.8 : 2.6} fill={bl} />
            <circle cx="18.5" cy="18.5" r={br === dim ? 1.8 : 2.6} fill={br} />
        </svg>
    );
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
    broadcastData,
}: DesktopPlayCenterProps) {
    const { profile, isConnected, isGuest } = useCurrentUser();
    const { preferences } = usePreferences();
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
        isConnected && !isGuest ? walletChips + vaultChips : profile?.coins ?? 0;

    useEffect(() => {
        let alive = true;
        fetch('/api/presence/online?limit=8', { signal: AbortSignal.timeout(6000) })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (alive && Array.isArray(data?.players)) {
                    setOnlinePlayers(data.players.slice(0, 5));
                }
            })
            .catch(() => undefined);

        fetch('/api/live-arena/directory', { signal: AbortSignal.timeout(6000) })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (!alive) return;
                const list = Array.isArray(data?.rooms)
                    ? data.rooms
                    : Array.isArray(data)
                      ? data
                      : [];
                setLiveRooms(list.slice(0, 3));
            })
            .catch(() => undefined);

        return () => {
            alive = false;
        };
    }, []);

    const stakeTiers = showAllStakes ? ENTRY_FEE_TIERS : VISIBLE_STAKE_TIERS;
    const tierCallsign = getEntryFeeTierName(wager);
    const activeMode = COMBAT_MODES.find((m) => m.id === gameMode) ?? COMBAT_MODES[0];
    const seatMultiplier = matchType === '1v1' ? 2 : 4;
    const grossPot = wager * seatMultiplier;
    // B4: guests and unconnected visitors may browse and play free modes, but a
    // staked tier is a wallet-only action (the GuestWall would intercept it
    // anyway) — lock it here so the stake bar reads honestly.
    const identityRequired = !isConnected || isGuest;
    const openFeedRooms = (broadcastData?.rooms || []).filter((r) => r.open).slice(0, 2);

    const renderTelemetryDeck = () => (
        <>
            {/* Live Arena Broadcasts (Always includes 24/7 Flagship Exhibition Stream) */}
            <section className="desktop-card p-4 flex flex-col gap-3">
                <HudCornerTicks />
                <div className="flex items-center justify-between border-b border-line-soft pb-2.5">
                    <div className="flex items-center gap-2">
                        <LiveRadarIcon className="w-4 h-4 text-accent" active />
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong">
                            Live Arena Broadcasts
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => onSelectWorkspace('arena')}
                        className="text-ludo-xs font-mono text-accent hover:underline cursor-pointer"
                    >
                        Directory →
                    </button>
                </div>

                <div className="flex flex-col gap-2">
                    {/* Flagship 24/7 Exhibition Broadcast */}
                    <div className="p-2.5 rounded-[10px] bg-surface-recessed border border-accent/35 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot shrink-0" />
                                <span className="text-ludo-xs font-mono font-bold text-ink-strong truncate">
                                    #ARENA-POWER-4P
                                </span>
                            </div>
                            <span className="block text-ludo-xs font-mono text-ink-muted mt-0.5">
                                24/7 AI Exhibition · Predictions Live
                            </span>
                        </div>
                        <Button
                            variant="secondary"
                            size="sm"
                            leftIcon={<EyeSpectateIcon className="w-3.5 h-3.5 text-accent" active />}
                            onClick={() => onWatchMatch('ARENA-POWER-4P')}
                            className="!h-7 !px-2.5 text-ludo-xs shrink-0"
                        >
                            Watch
                        </Button>
                    </div>

                    {liveRooms
                        .filter((r) => r.roomCode !== 'ARENA-POWER-4P')
                        .map((room) => (
                            <div
                                key={room.roomCode}
                                className="p-2.5 rounded-[10px] bg-surface-recessed border border-line-soft flex items-center justify-between gap-2"
                            >
                                <div className="min-w-0">
                                    <span className="block text-ludo-xs font-mono font-bold text-ink-strong truncate">
                                        #{room.roomCode} · {(room.gameMode || 'power').toUpperCase()}
                                    </span>
                                    <span className="block text-ludo-xs font-mono text-ink-muted tabular-nums">
                                        {room.entryFee && room.entryFee > 0
                                            ? `${formatCompactChips(room.entryFee)} CHIPS`
                                            : 'Live Table'}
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

                    {openFeedRooms.map((room) => (
                        <div
                            key={room.key}
                            className="p-2.5 rounded-[10px] bg-surface-recessed border border-line-soft flex items-center justify-between gap-2"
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
                </div>
            </section>

            {/* Online Operators Roster */}
            <section className="desktop-card p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between border-b border-line-soft pb-2">
                    <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-positive desktop-live-dot" />
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong">
                            Operators Online
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => onOpenDrawer('friends')}
                        className="text-ludo-xs font-mono text-accent hover:underline cursor-pointer"
                    >
                        Squad List →
                    </button>
                </div>

                {onlinePlayers.length === 0 ? (
                    <div className="p-2.5 rounded-[10px] bg-surface-recessed border border-line-soft flex items-center justify-between gap-2">
                        <span className="text-ludo-xs text-ink-muted">
                            Invite friends or challenge rival operators
                        </span>
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onOpenDrawer('friends')}
                            className="!h-7 !px-2.5 text-ludo-xs text-accent border border-line-soft shrink-0"
                        >
                            Friends
                        </Button>
                    </div>
                ) : (
                    <div className="flex flex-col gap-1.5">
                        {onlinePlayers.map((op) => {
                            const label =
                                op.username && !op.username.startsWith('0x')
                                    ? op.username
                                    : `User ${op.wallet_address.slice(-4).toUpperCase()}`;
                            return (
                                <div
                                    key={op.wallet_address}
                                    className="p-2 rounded-[10px] bg-surface-recessed border border-line-soft flex items-center justify-between gap-2"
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
                                        <span className="text-ludo-xs font-mono text-positive">READY</span>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            {/* Daily Directives Card */}
            <section className="desktop-card p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-accent-soft border border-accent/35 flex items-center justify-center text-accent shrink-0">
                        <DirectiveTargetIcon className="w-4 h-4" active />
                    </span>
                    <div className="min-w-0">
                        <span className="block text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong">
                            Season Directives
                        </span>
                        <span className="block text-ludo-xs text-ink-muted truncate">
                            Earn XP &amp; signed CHIPS reward vouchers
                        </span>
                    </div>
                </div>
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onSelectWorkspace('mission')}
                    className="!h-8 shrink-0"
                >
                    Missions
                </Button>
            </section>
        </>
    );

    return (
        <div className="desktop-play-grid">
            {/* ── COLUMN 1: Hero 3D Arena Stage + 5-Mode Deck + Formation + Stake Console ── */}
            <div className="desktop-play-col flex flex-col gap-3.5 pr-0.5">
                {/* Hero Showcase Split Card */}
                <section className="desktop-card desktop-card-hero p-4 xl:p-5 flex flex-col gap-4">
                    <HudCornerTicks />

                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
                        {/* Left 5 Cols: Active Mode Tactical Briefing & Telemetry */}
                        <div className="xl:col-span-5 flex flex-col justify-between gap-3.5">
                            <div className="flex flex-col gap-1.5">
                                <div className="inline-flex items-center gap-2 text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
                                    <span className="w-1.5 h-1.5 rounded-full bg-accent desktop-live-dot" />
                                    <span>ACTIVE PROTOCOL · {activeMode.tag}</span>
                                </div>
                                <h1 className="text-ludo-2xl font-extrabold uppercase tracking-wide text-ink-strong leading-tight">
                                    {activeMode.heroTitle}
                                </h1>
                                <p className="text-ludo-xs text-ink-muted leading-relaxed">
                                    {activeMode.summary}
                                </p>
                            </div>

                            {/* 4 Precision Spec Tiles */}
                            <div className="grid grid-cols-2 gap-1.5">
                                <div className="px-2.5 py-2 rounded-lg bg-surface-recessed border border-line-soft">
                                    <span className="block text-ludo-xs font-mono text-ink-faint">BOARD</span>
                                    <span className="block text-ludo-xs font-mono font-bold text-ink-strong truncate mt-0.5">
                                        {activeMode.gridSpec}
                                    </span>
                                </div>
                                <div className="px-2.5 py-2 rounded-lg bg-surface-recessed border border-line-soft">
                                    <span className="block text-ludo-xs font-mono text-ink-faint">LOADOUT</span>
                                    <span className="block text-ludo-xs font-mono font-bold text-ink-strong truncate mt-0.5">
                                        {activeMode.loadoutSpec}
                                    </span>
                                </div>
                                <div className="px-2.5 py-2 rounded-lg bg-surface-recessed border border-line-soft">
                                    <span className="block text-ludo-xs font-mono text-ink-faint">OBJECTIVE</span>
                                    <span className="block text-ludo-xs font-mono font-bold text-accent truncate mt-0.5">
                                        {activeMode.winSpec}
                                    </span>
                                </div>
                                <div className="px-2.5 py-2 rounded-lg bg-surface-recessed border border-line-soft">
                                    <span className="block text-ludo-xs font-mono text-ink-faint">PRIZE POOL</span>
                                    <span className="block text-ludo-xs font-mono font-bold text-positive tabular-nums truncate mt-0.5">
                                        {grossPot > 0 ? `${formatCompactChips(grossPot)} CHIPS` : 'FREE PLAY'}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Right 7 Cols: Live Interactive 3D Tactical Arena Preview */}
                        <div className="xl:col-span-7">
                            <DesktopArenaShowcase
                                gameMode={gameMode}
                                matchType={matchType}
                                theme={preferences.theme}
                                tokenStyle={preferences.tokenStyle === 'chess' ? 'chess' : 'orb'}
                            />
                        </div>
                    </div>

                    {/* 5-Cartridge Combat Mode Selector Strip — Full Untruncated Titles */}
                    <div className="flex flex-col gap-2 pt-1 border-t border-line-soft">
                        <HudSectionLabel
                            right={
                                <span className="text-ludo-xs font-mono text-ink-faint uppercase">
                                    5 AUTHORITATIVE RULESETS
                                </span>
                            }
                        >
                            COMBAT MODE
                        </HudSectionLabel>

                        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2">
                            {COMBAT_MODES.map(({ id, shortTitle, tag, microSpec, Icon }) => {
                                const selected = gameMode === id;
                                return (
                                    <button
                                        key={id}
                                        type="button"
                                        onClick={() => setGameMode(id)}
                                        aria-pressed={selected}
                                        data-selected={selected ? 'true' : 'false'}
                                        className="desktop-mode-cartridge p-3 text-left flex flex-col justify-between gap-2.5 cursor-pointer"
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <span
                                                className={`w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${
                                                    selected
                                                        ? 'bg-accent-soft border-accent/45 text-accent'
                                                        : 'bg-surface-panel border-line-soft text-ink-muted'
                                                }`}
                                            >
                                                <Icon className="w-4 h-4" active={selected} />
                                            </span>
                                            <span
                                                className={`px-1.5 py-0.5 rounded text-ludo-xs font-mono font-bold ${
                                                    selected
                                                        ? 'bg-accent text-accent-ink'
                                                        : 'bg-surface-panel text-ink-faint border border-line-soft'
                                                }`}
                                            >
                                                {tag}
                                            </span>
                                        </div>

                                        <div className="flex flex-col gap-0.5 min-w-0">
                                            <span className="text-ludo-sm font-bold uppercase tracking-wide text-ink-strong leading-snug">
                                                {shortTitle}
                                            </span>
                                            <span className="text-ludo-xs font-mono text-ink-muted">
                                                {microSpec}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Formation Selector with Live Corner Schematic SVGs */}
                    <div className="flex flex-col gap-2">
                        <HudSectionLabel>FORMATION &amp; SEATING</HudSectionLabel>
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
                                        data-selected={selected ? 'true' : 'false'}
                                        className="desktop-mode-cartridge p-3 text-left flex items-center gap-3 cursor-pointer"
                                    >
                                        <FormationSchematic shape={f.id} active={selected} />
                                        <div className="min-w-0 flex flex-col">
                                            <span className="text-ludo-sm font-bold uppercase tracking-wide text-ink-strong">
                                                {f.label}
                                            </span>
                                            <span className="text-ludo-xs font-mono text-ink-muted mt-0.5">
                                                {f.sub}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Entry Stake & Launch Action Bar */}
                    <div className="flex flex-col gap-3 pt-2 border-t border-line-soft">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <HudSectionLabel className="flex-1 min-w-[200px]">
                                ENTRY STAKE · {tierCallsign}
                            </HudSectionLabel>
                            {isConnected && !isGuest && (
                                <button
                                    type="button"
                                    onClick={() => onOpenDrawer('wallet')}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-muted hover:text-accent hover:border-accent/40 transition-colors cursor-pointer"
                                >
                                    <VaultShieldIcon className="w-3.5 h-3.5 text-accent" />
                                    <span className="tabular-nums">
                                        VAULT + WALLET: {formatCompactChips(playableChips)} CHIPS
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
                                        className={`h-8 px-3 rounded-md border text-ludo-xs font-mono font-bold tabular-nums transition-colors ${
                                            stakedLocked
                                                ? 'bg-surface-page/35 border-line-soft text-ink-faint opacity-45 cursor-not-allowed'
                                                : selected
                                                  ? 'bg-accent text-accent-ink border-accent cursor-pointer'
                                                  : unaffordable
                                                    ? 'bg-surface-page/35 border-line-soft text-ink-faint opacity-55 hover:opacity-100 cursor-pointer'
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
                                className="h-8 px-2.5 rounded-md border border-line-soft bg-surface-page/45 text-ludo-xs font-mono text-ink-muted hover:text-ink-strong cursor-pointer"
                            >
                                {showAllStakes ? 'Compact' : 'High Roller +'}
                            </button>
                        </div>

                        {/* Primary Chamfered Launch Console */}
                        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 pt-1">
                            <Button
                                variant="primary"
                                size="lg"
                                disabled={Boolean(queue?.isQueueActive)}
                                leftIcon={<ChipsHexIcon className="w-4 h-4" active />}
                                onClick={() => {
                                    setDeployModeTheme(matchType === '2v2' ? 'team' : 'arena');
                                    launch?.handleStartQuickMatch(gameMode, matchType, wager);
                                }}
                                className="desktop-cta-launch flex-1 justify-center font-extrabold tracking-widest uppercase"
                            >
                                {queue?.isQueueActive
                                    ? 'Matchmaking Active in Top Bar…'
                                    : wager > 0
                                      ? `Find Match · ${formatCompactChips(wager)} CHIPS (${matchType})`
                                      : `Find Online Match · ${activeMode.shortTitle} (${matchType})`}
                            </Button>

                            <Button
                                variant="secondary"
                                size="lg"
                                leftIcon={<SimBotIcon className="w-4 h-4 text-accent" />}
                                onClick={() => {
                                    setDeployModeTheme('offline');
                                    onStartGame(true, botDifficulty);
                                }}
                                className="shrink-0 font-bold uppercase tracking-wider border-line-strong"
                            >
                                Quick Bot Match
                            </Button>
                        </div>
                    </div>
                </section>
            </div>

            {/* ── COLUMN 2: Squad Lobby, Room Code, Instant Practice (+ Telemetry below 1640px) ── */}
            <div className="desktop-play-col flex flex-col gap-3.5 pr-0.5">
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

                {/* Rendered here below 1640px so Column 2 + Telemetry fill 100% cleanly without a 3rd empty track */}
                <div className="desktop-telemetry-stack-compact">
                    {renderTelemetryDeck()}
                </div>
            </div>

            {/* ── COLUMN 3 (>= 1640px Ultrawide Dedicated Telemetry Rail) ── */}
            <div className="desktop-telemetry-rail-wide pr-0.5">
                {renderTelemetryDeck()}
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
