'use client';

import { useState, useEffect } from 'react';
import { getRankProgress } from '@3077/engine/progression';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useGameData, type LeaderboardEntry } from '@/hooks/GameDataContext';
import { ThinkingOrb } from './ThinkingOrb';
import { useAppSession } from '@/hooks/useAppSession';
import { supabase } from '@3077/client/supabase';
import { LuTrophy, LuTrendingUp, LuUsers, LuSearch, LuChevronRight, LuX, LuCrown, LuShield } from 'react-icons/lu';
import { PanelTabs } from './PanelTabs';
import { GamePanelShell } from './GamePanelShell';
import { HudSectionLabel } from './HudPrimitives';
import { PilotAvatar } from './PilotAvatar';
import { ApexRankIcon } from './icons';
import RankTierIcon from './RankTierIcon';
import { Button } from './Button';
import { useIsDesktop } from '@/hooks/useIsDesktop';

interface RankingsPanelProps {
    isOpen: boolean;
    onClose: () => void;
    onOpenProfile: (address: string) => void;
}

const TIER_BEAM: Record<string, string> = {
    'Arena Master': 'bg-warn',
    Diamond: 'bg-accent',
    Platinum: 'bg-accent/70',
    Gold: 'bg-warn/85',
    Silver: 'bg-ink-muted',
    Bronze: 'bg-warn/55',
};

const TIER_TEXT_TONE: Record<string, string> = {
    'Arena Master': 'text-warn',
    Diamond: 'text-accent',
    Platinum: 'text-accent',
    Gold: 'text-warn',
    Silver: 'text-ink-muted',
    Bronze: 'text-ink-faint',
};

const TIER_LADDER = [
    { tier: 'Arena Master', minRxp: 5001, tone: 'text-warn' },
    { tier: 'Diamond', minRxp: 3001, tone: 'text-accent' },
    { tier: 'Platinum', minRxp: 1801, tone: 'text-accent' },
    { tier: 'Gold', minRxp: 901, tone: 'text-warn' },
    { tier: 'Silver', minRxp: 301, tone: 'text-ink-muted' },
    { tier: 'Bronze', minRxp: 0, tone: 'text-ink-faint' },
] as const;

const MEDAL = [
    'var(--warn)',
    'var(--ink-muted)',
    'color-mix(in srgb, var(--warn) 70%, var(--ink-muted))',
] as const;

type FriendRowInput = string | { address?: string; wallet_address?: string };

function tierOf(p: LeaderboardEntry): string {
    return p.tierName || p.rank_tier || 'Bronze';
}

function rxpOf(p: LeaderboardEntry): number {
    return p.rxp ?? 1200;
}

function formatPilotName(p: LeaderboardEntry): string {
    if (p.username && !p.username.startsWith('0x')) return p.username;
    return `${p.wallet_address.slice(0, 6)}…${p.wallet_address.slice(-4)}`;
}

function formatShortAddress(wallet: string): string {
    if (!wallet || wallet.length < 10) return wallet;
    return `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
}

function computeTierPromotion(rxp: number) {
    const progress = getRankProgress(rxp);
    if (progress.target === null) {
        return { nextTier: 'Apex Division', pct: 100, remaining: 0, targetRxp: TIER_LADDER[0].minRxp };
    }
    return {
        nextTier: progress.nextLabel,
        pct: Math.min(100, Math.max(4, Math.round(progress.pct))),
        remaining: Math.max(0, progress.target - rxp),
        targetRxp: progress.target,
    };
}

export default function RankingsPanel({ isOpen, onClose, onOpenProfile }: RankingsPanelProps) {
    const isDesktop = useIsDesktop();
    const { peekAppSession } = useAppSession();
    const { address, isGuest } = useCurrentUser();
    const activeAddress = !isGuest && address ? address : undefined;
    const { leaderboard: players, isBooting } = useGameData();
    const [activeFilter, setActiveFilter] = useState<'global' | 'friends'>('global');
    const [tierFilter, setTierFilter] = useState<string>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [friendWallets, setFriendWallets] = useState<string[]>([]);
    const [friendsLoading, setFriendsLoading] = useState(false);
    const [prizepool, setPrizepool] = useState<number | null>(null);
    const [selectedWallet, setSelectedWallet] = useState<string | null>(null);
    const [compactSpotlightOpen, setCompactSpotlightOpen] = useState(false);
    const [isXlDesktop, setIsXlDesktop] = useState(true);

    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return;
        const mq = window.matchMedia('(min-width: 1280px)');
        const sync = () => {
            setIsXlDesktop(mq.matches);
            if (mq.matches) setCompactSpotlightOpen(false);
        };
        sync();
        mq.addEventListener('change', sync);
        return () => mq.removeEventListener('change', sync);
    }, []);

    useEffect(() => {
        if (!compactSpotlightOpen || isXlDesktop) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setCompactSpotlightOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [compactSpotlightOpen, isXlDesktop]);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        (async () => {
            try {
                const { data } = await supabase
                    .from('tournaments')
                    .select('prize_pool')
                    .eq('status', 'upcoming');
                const sum = (data || []).reduce(
                    (s: number, t: { prize_pool?: number | null }) => s + (Number(t.prize_pool) || 0),
                    0,
                );
                if (!cancelled) setPrizepool(sum > 0 ? sum : null);
            } catch {
                if (!cancelled) setPrizepool(null);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [isOpen]);

    useEffect(() => {
        if (!activeAddress) {
            setFriendWallets([]);
            setFriendsLoading(false);
            return;
        }
        if (!isOpen || activeFilter !== 'friends') return;
        let cancelled = false;
        setFriendsLoading(true);
        (async () => {
            try {
                const sid = peekAppSession();
                const res = await fetch(
                    `/api/friends?wallet=${encodeURIComponent(activeAddress)}&walletAddress=${encodeURIComponent(activeAddress)}`,
                    sid
                        ? {
                              headers: {
                                  Authorization: `Bearer ${sid}`,
                                  'x-session-id': sid,
                              },
                          }
                        : undefined,
                );
                if (!res.ok) throw new Error('friends fetch failed');
                const data = await res.json();
                const follows = ((data.onchainFriends as FriendRowInput[] | undefined) || [])
                    .map((f) => (typeof f === 'string' ? f : f.address || f.wallet_address || '').toLowerCase())
                    .filter(Boolean);
                const accepted = ((data.acceptedFriends as FriendRowInput[] | undefined) || [])
                    .map((a) => (typeof a === 'string' ? a : a.wallet_address || a.address || '').toLowerCase())
                    .filter(Boolean);
                if (!cancelled) setFriendWallets([...new Set([activeAddress.toLowerCase(), ...follows, ...accepted])]);
            } catch {
                if (!cancelled) setFriendWallets([activeAddress.toLowerCase()]);
            } finally {
                if (!cancelled) setFriendsLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [isOpen, activeAddress, activeFilter, peekAppSession]);

    if (!isOpen) return null;

    const basePlayers =
        activeFilter === 'friends'
            ? activeAddress
                ? players.filter((p) => friendWallets.includes(p.wallet_address.toLowerCase()))
                : []
            : players;

    const tierFilteredPlayers =
        isDesktop && tierFilter !== 'all'
            ? basePlayers.filter((p) => tierOf(p) === tierFilter)
            : basePlayers;

    const q = searchQuery.trim().toLowerCase();
    const filteredPlayers = q
        ? tierFilteredPlayers.filter(
              (p) =>
                  p.username?.toLowerCase().includes(q) || p.wallet_address.toLowerCase().includes(q),
          )
        : tierFilteredPlayers;

    const rankOf = (wallet: string) =>
        basePlayers.findIndex((p) => p.wallet_address.toLowerCase() === wallet.toLowerCase()) + 1;

    const showPodium = !q && activeFilter === 'global' && (!isDesktop || tierFilter === 'all') && basePlayers.length >= 3;
    const podium = basePlayers.slice(0, 3);
    const tablePlayers = showPodium ? filteredPlayers.slice(3) : filteredPlayers;
    const myRank = activeAddress ? rankOf(activeAddress) || null : null;
    const myEntry = activeAddress
        ? basePlayers.find((p) => p.wallet_address.toLowerCase() === activeAddress.toLowerCase())
        : undefined;

    const spotlightEntry =
        (selectedWallet
            ? basePlayers.find((p) => p.wallet_address.toLowerCase() === selectedWallet.toLowerCase())
            : undefined) ??
        myEntry ??
        basePlayers[0];
    const spotlightRank = spotlightEntry ? rankOf(spotlightEntry.wallet_address) : null;

    const now = new Date();
    const quarter = Math.floor(now.getMonth() / 3);
    const quarterEnd = new Date(now.getFullYear(), quarter * 3 + 3, 0);
    const daysLeft = Math.max(0, Math.ceil((quarterEnd.getTime() - now.getTime()) / 86400000));
    const seasonLabel = `Season ${now.getFullYear()} · Q${quarter + 1}`;
    const seasonShort = `Q${quarter + 1} ${now.getFullYear()}`;

    const formatPos = (rank: number) => String(rank).padStart(2, '0');

    const handleRowActivate = (wallet: string) => {
        if (isDesktop) {
            setSelectedWallet(wallet);
            if (!isXlDesktop) setCompactSpotlightOpen(true);
        } else {
            onOpenProfile(wallet);
        }
    };

    const renderMobileStandingsRow = (p: LeaderboardEntry, rank: number) => {
        const isMe = p.wallet_address.toLowerCase() === activeAddress?.toLowerCase();
        const tier = tierOf(p);
        const beam = TIER_BEAM[tier] ?? TIER_BEAM.Bronze;
        const tierColor = TIER_TEXT_TONE[tier] ?? 'text-ink-faint';
        const displayName =
            p.username && !p.username.startsWith('0x')
                ? p.username
                : `${p.wallet_address.slice(0, 6)}…${p.wallet_address.slice(-3)}`;

        return (
            <button
                key={p.wallet_address}
                type="button"
                onClick={() => handleRowActivate(p.wallet_address)}
                onDoubleClick={() => onOpenProfile(p.wallet_address)}
                className={`group relative w-full grid grid-cols-[30px_minmax(0,1fr)_36px_62px] items-center gap-2 px-3 py-2 text-left transition-colors cursor-pointer ${
                    isMe
                        ? 'bg-accent-soft hover:bg-accent-soft/80'
                        : 'odd:bg-transparent even:bg-surface-panel/40 hover:bg-surface-hover'
                }`}
            >
                <span
                    className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full ${beam}`}
                    aria-hidden="true"
                />

                <span
                    className={`font-mono text-ludo-sm font-bold tabular-nums pl-0.5 ${
                        isMe ? 'text-accent' : 'text-ink-faint'
                    }`}
                >
                    {formatPos(rank)}
                </span>

                <div className="flex items-center gap-2 min-w-0">
                    <PilotAvatar
                        avatarUrl={p.avatar_url}
                        name={displayName}
                        size="xs"
                        tier={tier}
                    />
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-ludo-md font-bold text-ink-strong truncate leading-tight">
                                {displayName}
                            </span>
                            {isMe && (
                                <span className="shrink-0 bg-accent text-accent-ink text-ludo-xs font-extrabold px-1.5 py-0.5 rounded-sm uppercase tracking-wider leading-none">
                                    You
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1 mt-0.5 leading-none">
                            <RankTierIcon tier={tier} className="w-3 h-3 shrink-0" />
                            <span className={`text-ludo-xs font-bold uppercase tracking-wider truncate ${tierColor}`}>
                                {tier} {p.subRank}
                            </span>
                            <span className="text-ludo-xs font-mono text-ink-faint shrink-0">
                                · Lv.{p.level || 1}
                            </span>
                        </div>
                    </div>
                </div>

                <span className="text-right font-mono text-ludo-xs font-bold text-ink-muted tabular-nums">
                    {p.total_wins ?? 0}
                </span>

                <div className="flex items-center justify-end gap-1">
                    <span
                        className={`font-mono text-ludo-md font-extrabold tabular-nums leading-none ${
                            isMe ? 'text-accent' : 'text-ink-strong'
                        }`}
                    >
                        {(rxpOf(p)).toLocaleString()}
                    </span>
                    <LuChevronRight className="w-3.5 h-3.5 shrink-0 text-ink-faint group-hover:text-accent group-hover:translate-x-0.5 transition-all" />
                </div>
            </button>
        );
    };

    const renderDesktopStandingsRow = (p: LeaderboardEntry, rank: number) => {
        const isMe = p.wallet_address.toLowerCase() === activeAddress?.toLowerCase();
        const isSelected = spotlightEntry?.wallet_address.toLowerCase() === p.wallet_address.toLowerCase();
        const tier = tierOf(p);
        const beam = TIER_BEAM[tier] ?? TIER_BEAM.Bronze;
        const tierColor = TIER_TEXT_TONE[tier] ?? 'text-ink-faint';
        const displayName = formatPilotName(p);
        const showAddrSubtitle = Boolean(p.username && !p.username.startsWith('0x'));

        return (
            <button
                key={p.wallet_address}
                type="button"
                onClick={() => handleRowActivate(p.wallet_address)}
                onDoubleClick={() => onOpenProfile(p.wallet_address)}
                className={`group relative w-full grid grid-cols-[56px_minmax(0,1.6fr)_minmax(124px,0.9fr)_64px_76px_112px] items-center gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                        ? 'bg-accent-soft/60'
                        : isMe
                          ? 'bg-accent-soft/35 hover:bg-accent-soft/55'
                          : 'odd:bg-transparent even:bg-surface-recessed/35 hover:bg-surface-hover'
                }`}
            >
                <span
                    className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full ${beam}`}
                    aria-hidden="true"
                />

                <span
                    className={`font-mono text-ludo-sm font-extrabold tabular-nums pl-1 ${
                        isSelected || isMe ? 'text-accent' : 'text-ink-muted'
                    }`}
                >
                    #{formatPos(rank)}
                </span>

                <div className="flex items-center gap-2.5 min-w-0">
                    <PilotAvatar
                        avatarUrl={p.avatar_url}
                        name={displayName}
                        size="sm"
                        tier={tier}
                    />
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-ludo-sm font-bold text-ink-strong truncate">
                                {displayName}
                            </span>
                            {isMe && (
                                <span className="shrink-0 bg-accent text-accent-ink text-ludo-xs font-extrabold px-1.5 py-0.5 rounded uppercase tracking-wider leading-none">
                                    You
                                </span>
                            )}
                        </div>
                        {showAddrSubtitle && (
                            <span className="block text-ludo-xs font-mono text-ink-faint truncate mt-0.5">
                                {formatShortAddress(p.wallet_address)}
                            </span>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-1.5 min-w-0">
                    <RankTierIcon tier={tier} className="w-3.5 h-3.5 shrink-0" />
                    <span className={`text-ludo-xs font-bold uppercase tracking-wider truncate ${tierColor}`}>
                        {tier} {p.subRank || ''}
                    </span>
                </div>

                <span className="text-right font-mono text-ludo-xs font-bold text-ink-muted tabular-nums">
                    Lv.{p.level || 1}
                </span>

                <span className="text-right font-mono text-ludo-sm font-bold text-ink-strong tabular-nums">
                    {p.total_wins ?? 0}
                </span>

                <div className="flex items-center justify-end gap-1.5">
                    <span
                        className={`font-mono text-ludo-md font-extrabold tabular-nums ${
                            isSelected || isMe ? 'text-accent' : 'text-ink-strong'
                        }`}
                    >
                        {rxpOf(p).toLocaleString()}
                    </span>
                    <LuChevronRight className="w-3.5 h-3.5 shrink-0 text-ink-faint group-hover:text-accent group-hover:translate-x-0.5 transition-transform" />
                </div>
            </button>
        );
    };

    const renderSpotlightDossier = (entry: LeaderboardEntry, rank: number | null) => {
        const tier = tierOf(entry);
        const rxp = rxpOf(entry);
        const promo = computeTierPromotion(rxp);
        const displayName = formatPilotName(entry);

        return (
            <div className="flex flex-col gap-4 p-5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-line-soft">
                    <span className="text-ludo-xs font-mono font-bold uppercase tracking-[0.16em] text-ink-muted">
                        Pilot Spotlight
                    </span>
                    <div className="flex items-center gap-2">
                        {rank ? (
                            <span className="px-2 py-0.5 rounded-md bg-accent-soft border border-accent/35 text-ludo-xs font-mono font-extrabold text-accent tabular-nums">
                                #{formatPos(rank)} RANK
                            </span>
                        ) : null}
                        <button
                            type="button"
                            onClick={() => setCompactSpotlightOpen(false)}
                            aria-label="Close spotlight"
                            className="xl:hidden w-7 h-7 rounded-lg border border-line-soft bg-surface-recessed flex items-center justify-center text-ink-muted hover:text-ink-strong cursor-pointer"
                        >
                            <LuX className="w-3.5 h-3.5" />
                        </button>
                    </div>
                </div>

                {/* Hero Bust Card */}
                <div className="relative rounded-2xl border border-line-soft bg-surface-recessed/70 p-4 flex flex-col items-center text-center overflow-hidden">
                    <div
                        className="absolute inset-x-0 top-0 h-20 pointer-events-none opacity-60"
                        style={{
                            background: 'radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--accent) 20%, transparent), transparent 72%)',
                        }}
                    />
                    <div className="relative z-10">
                        <PilotAvatar
                            avatarUrl={entry.avatar_url}
                            name={displayName}
                            size="xl"
                            tier={tier}
                        />
                    </div>
                    <h3 className="relative z-10 mt-3 text-ludo-lg font-extrabold text-ink-strong truncate max-w-full">
                        {displayName}
                    </h3>
                    <span className="relative z-10 text-ludo-xs font-mono text-ink-faint mt-0.5">
                        {formatShortAddress(entry.wallet_address)}
                    </span>
                    <div className="relative z-10 mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-panel border border-line-soft">
                        <RankTierIcon tier={tier} className="w-3.5 h-3.5 shrink-0" />
                        <span className={`text-ludo-xs font-mono font-bold uppercase tracking-wider ${TIER_TEXT_TONE[tier] ?? 'text-accent'}`}>
                            {tier} {entry.subRank || ''}
                        </span>
                    </div>
                </div>

                {/* Division Promotion Meter */}
                <div className="rounded-xl border border-line-soft bg-surface-recessed/60 p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-ludo-xs font-mono">
                        <span className="text-ink-muted uppercase tracking-wider font-bold">
                            {promo.remaining > 0 ? `Next: ${promo.nextTier}` : 'Apex Division'}
                        </span>
                        <span className="text-accent font-bold tabular-nums">
                            {promo.remaining > 0 ? `${promo.remaining.toLocaleString()} RXP to go` : 'Max Tier'}
                        </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-surface-panel overflow-hidden border border-line-soft">
                        <div
                            className="h-full w-full bg-accent origin-left transition-transform duration-300"
                            style={{ transform: `scaleX(${promo.pct / 100})` }}
                        />
                    </div>
                </div>

                {/* 2x2 Stat Grid */}
                <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl bg-surface-recessed/70 border border-line-soft">
                        <span className="block text-ludo-xs font-mono uppercase tracking-wider text-ink-faint">
                            Rating (RXP)
                        </span>
                        <span className="block text-ludo-lg font-mono font-extrabold text-ink-strong tabular-nums mt-0.5">
                            {rxp.toLocaleString()}
                        </span>
                    </div>
                    <div className="p-3 rounded-xl bg-surface-recessed/70 border border-line-soft">
                        <span className="block text-ludo-xs font-mono uppercase tracking-wider text-ink-faint">
                            Season Wins
                        </span>
                        <span className="block text-ludo-lg font-mono font-extrabold text-positive tabular-nums mt-0.5">
                            {entry.total_wins ?? 0}
                        </span>
                    </div>
                    <div className="p-3 rounded-xl bg-surface-recessed/70 border border-line-soft">
                        <span className="block text-ludo-xs font-mono uppercase tracking-wider text-ink-faint">
                            Pilot Level
                        </span>
                        <span className="block text-ludo-lg font-mono font-extrabold text-accent tabular-nums mt-0.5">
                            Lv.{entry.level || 1}
                        </span>
                    </div>
                    <div className="p-3 rounded-xl bg-surface-recessed/70 border border-line-soft">
                        <span className="block text-ludo-xs font-mono uppercase tracking-wider text-ink-faint">
                            Season
                        </span>
                        <span className="block text-ludo-sm font-mono font-extrabold text-ink-strong tabular-nums mt-1.5">
                            {seasonShort}
                        </span>
                    </div>
                </div>

                <Button
                    variant="primary"
                    size="md"
                    fullWidth
                    onClick={() => onOpenProfile(entry.wallet_address)}
                >
                    Inspect Full Dossier
                </Button>

                {/* Season Tier Ladder Reference */}
                <div className="rounded-xl border border-line-soft bg-surface-recessed/50 p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-muted">
                            Season Tier Ladder
                        </span>
                        <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                            {daysLeft}d left
                        </span>
                    </div>
                    <div className="space-y-1">
                        {TIER_LADDER.map((row) => {
                            const active = row.tier === tier;
                            return (
                                <div
                                    key={row.tier}
                                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-ludo-xs font-mono ${
                                        active
                                            ? 'bg-accent-soft border border-accent/35 text-ink-strong font-bold'
                                            : 'text-ink-muted'
                                    }`}
                                >
                                    <span className="inline-flex items-center gap-1.5 min-w-0">
                                        <RankTierIcon tier={row.tier} className="w-3.5 h-3.5 shrink-0" />
                                        <span className={`truncate ${active ? 'text-ink-strong' : row.tone}`}>
                                            {row.tier}
                                        </span>
                                    </span>
                                    <span className="tabular-nums text-ink-faint shrink-0">
                                        {row.minRxp > 0 ? `${row.minRxp.toLocaleString()}+` : 'Base'}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        );
    };

    return (
        <GamePanelShell
            scopeClass="ludo-rankings-scope"
            kicker="// SEASON STANDINGS"
            hideOrbs
            hideWorkspaceHeader={isDesktop}
            bodyScroll={!isDesktop}
            onClose={onClose}
            title={
                <span className="flex items-center gap-2">
                    <span className="hud-chamfer-sm w-7 h-7 rounded-xl bg-accent-soft border border-accent/40 flex items-center justify-center text-accent shrink-0">
                        <ApexRankIcon className="w-4 h-4" active />
                    </span>
                    <span>Ranking</span>
                </span>
            }
            subtitle={
                <span className="flex items-center gap-2 px-0.5 text-ludo-xs font-mono uppercase tracking-[0.14em]">
                    <span className="inline-flex items-center gap-1 text-accent font-bold">
                        <LuTrendingUp className="w-3 h-3" />
                        <span>
                            {seasonLabel} · {daysLeft}d left
                        </span>
                    </span>
                    {prizepool !== null && (
                        <>
                            <span className="text-ink-faint" aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-recessed border border-line-soft text-ink-strong font-bold tabular-nums">
                                <span className="w-1.5 h-1.5 rounded-full bg-warn" />
                                ${prizepool.toLocaleString()}
                            </span>
                        </>
                    )}
                </span>
            }
        >
            {isDesktop ? (
                <div className="flex-1 min-h-0 flex flex-row overflow-hidden relative max-w-[1480px] mx-auto w-full">
                    {/* Left Widescreen Standings Column */}
                    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                        {/* Single 52px Underline Toolbar */}
                        <div className="h-[52px] shrink-0 px-6 border-b border-line-soft bg-surface-panel/45 flex items-center justify-between gap-4">
                            <div role="tablist" aria-label="Standings scope" className="flex items-center gap-5 h-full min-w-0">
                                {([
                                    { value: 'global', label: 'Global Standings' },
                                    { value: 'friends', label: 'Friends' },
                                ] as const).map((tab) => {
                                    const active = activeFilter === tab.value;
                                    return (
                                        <button
                                            key={tab.value}
                                            type="button"
                                            role="tab"
                                            aria-selected={active}
                                            onClick={() => setActiveFilter(tab.value)}
                                            className={`relative h-full inline-flex items-center gap-1.5 text-ludo-xs font-extrabold uppercase tracking-[0.12em] transition-colors cursor-pointer shrink-0 ${
                                                active ? 'text-ink-strong' : 'text-ink-muted hover:text-ink-strong'
                                            }`}
                                        >
                                            <span>{tab.label}</span>
                                            {active && (
                                                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-accent rounded-full" />
                                            )}
                                        </button>
                                    );
                                })}

                                <div className="h-4 w-px bg-line-soft shrink-0" />

                                <select
                                    value={tierFilter}
                                    onChange={(e) => setTierFilter(e.target.value)}
                                    aria-label="Filter by division"
                                    className="h-8 rounded-lg bg-surface-recessed border border-line-soft px-2.5 text-ludo-xs font-bold text-ink-strong focus:outline-none focus:border-accent cursor-pointer"
                                >
                                    <option value="all" className="bg-surface-panel text-ink-strong">
                                        All Divisions
                                    </option>
                                    {TIER_LADDER.map((t) => (
                                        <option key={t.tier} value={t.tier} className="bg-surface-panel text-ink-strong">
                                            {t.tier}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                                <div className="search-shell w-[160px] 2xl:w-[210px] flex items-center gap-2 bg-surface-recessed border border-line-soft rounded-lg px-2.5 h-8 focus-within:border-accent transition-colors overflow-hidden">
                                    <LuSearch className="w-3.5 h-3.5 shrink-0 text-ink-faint" />
                                    <input
                                        type="text"
                                        placeholder="Search pilot or 0x…"
                                        aria-label="Search pilot or wallet address"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        autoComplete="off"
                                        autoCorrect="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        className="flex-1 min-w-0 bg-transparent border-0 p-0 text-ludo-xs font-bold text-ink-strong placeholder:text-ink-faint focus:outline-none"
                                    />
                                    {searchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => setSearchQuery('')}
                                            aria-label="Clear search"
                                            className="shrink-0 w-4 h-4 flex items-center justify-center rounded-full bg-surface-hover text-ink-muted hover:text-ink-strong"
                                        >
                                            <LuX className="w-2.5 h-2.5" />
                                        </button>
                                    )}
                                </div>

                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-accent tabular-nums">
                                    <LuTrendingUp className="w-3 h-3 shrink-0" />
                                    <span className="2xl:hidden">{seasonShort} · {daysLeft}d</span>
                                    <span className="hidden 2xl:inline">{seasonLabel} · {daysLeft}d</span>
                                </span>

                                {prizepool !== null && (
                                    <span className="hidden 2xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-warn/10 border border-warn/35 text-ludo-xs font-mono font-bold text-warn tabular-nums">
                                        <LuTrophy className="w-3 h-3 shrink-0" />
                                        <span>${prizepool.toLocaleString()}</span>
                                    </span>
                                )}

                                {spotlightEntry && !isXlDesktop && (
                                    <button
                                        type="button"
                                        onClick={() => setCompactSpotlightOpen((v) => !v)}
                                        className="xl:hidden inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-line-soft bg-surface-recessed text-ludo-xs font-bold text-ink-strong hover:border-accent/50 cursor-pointer"
                                    >
                                        <LuShield className="w-3.5 h-3.5 text-accent" />
                                        <span>Spotlight</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Scrollable Podium + 6-Column Table */}
                        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-6 py-5 space-y-5">
                            {showPodium && (
                                <div className="grid grid-cols-3 gap-4 items-end">
                                    {[podium[1], podium[0], podium[2]].map((p, si) => {
                                        if (!p) return <div key={si} />;
                                        const rank = si === 1 ? 1 : si === 0 ? 2 : 3;
                                        const lead = rank === 1;
                                        const isMe = p.wallet_address.toLowerCase() === activeAddress?.toLowerCase();
                                        const isSelected = spotlightEntry?.wallet_address.toLowerCase() === p.wallet_address.toLowerCase();
                                        const displayName = formatPilotName(p);
                                        const tier = tierOf(p);

                                        return (
                                            <button
                                                key={p.wallet_address}
                                                type="button"
                                                onClick={() => handleRowActivate(p.wallet_address)}
                                                onDoubleClick={() => onOpenProfile(p.wallet_address)}
                                                className={`relative rounded-2xl border bg-surface-panel/75 hover:bg-surface-hover transition-colors flex flex-col items-center overflow-hidden px-4 cursor-pointer text-center ${
                                                    lead
                                                        ? 'pt-5 pb-4 border-warn/45 shadow-lg'
                                                        : 'pt-4 pb-3.5 border-line-soft'
                                                } ${isSelected ? 'ring-1 ring-accent' : isMe ? 'ring-1 ring-accent/60' : ''}`}
                                            >
                                                <div
                                                    className={`absolute top-0 inset-x-0 h-[3px] ${
                                                        rank === 1 ? 'bg-warn' : rank === 2 ? 'bg-ink-muted' : 'bg-warn/55'
                                                    }`}
                                                />
                                                <div className="flex items-center gap-1.5 mb-2.5">
                                                    {lead && <LuCrown className="w-3.5 h-3.5 text-warn" />}
                                                    <span
                                                        className={`font-mono text-ludo-xs font-extrabold uppercase tracking-[0.14em] tabular-nums ${
                                                            rank === 1 ? 'text-warn' : rank === 2 ? 'text-ink-strong' : 'text-ink-muted'
                                                        }`}
                                                    >
                                                        Rank #{formatPos(rank)}
                                                    </span>
                                                </div>
                                                <PilotAvatar
                                                    avatarUrl={p.avatar_url}
                                                    name={displayName}
                                                    size={lead ? 'lg' : 'md'}
                                                    tier={tier}
                                                />
                                                <span className="mt-2.5 text-ludo-md font-extrabold text-ink-strong truncate max-w-full">
                                                    {displayName}
                                                </span>
                                                <div className="mt-1 inline-flex items-center gap-1 text-ludo-xs font-mono">
                                                    <RankTierIcon tier={tier} className="w-3 h-3 shrink-0" />
                                                    <span className={`font-bold uppercase ${TIER_TEXT_TONE[tier] ?? 'text-ink-muted'}`}>
                                                        {tier} {p.subRank || ''}
                                                    </span>
                                                </div>
                                                <div className="mt-3 pt-2.5 border-t border-line-soft w-full flex items-center justify-between text-ludo-xs font-mono tabular-nums">
                                                    <span className="text-ink-muted">
                                                        {p.total_wins ?? 0}W · Lv.{p.level || 1}
                                                    </span>
                                                    <span className="text-ludo-sm font-extrabold text-accent">
                                                        {rxpOf(p).toLocaleString()} RXP
                                                    </span>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {/* 6-Column Standings Table */}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between px-1">
                                    <h2 className="text-ludo-xs font-mono font-bold uppercase tracking-[0.16em] text-ink-muted">
                                        {showPodium ? 'League Standings' : 'Classification'}
                                    </h2>
                                    <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                                        {filteredPlayers.length} Pilots Ranked
                                    </span>
                                </div>

                                {isBooting || (activeFilter === 'friends' && friendsLoading) ? (
                                    <div className="flex flex-col items-center justify-center gap-3 py-14 rounded-2xl border border-line-soft bg-surface-panel/50">
                                        <ThinkingOrb state="working" size={32} />
                                        <span className="text-ludo-xs font-mono font-bold text-ink-faint uppercase tracking-[0.2em]">
                                            Syncing Season Standings…
                                        </span>
                                    </div>
                                ) : activeFilter === 'friends' && !activeAddress ? (
                                    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center rounded-2xl border border-line-soft bg-surface-panel/50">
                                        <LuUsers className="w-7 h-7 text-ink-faint" />
                                        <span className="text-ludo-sm font-bold text-ink-muted uppercase tracking-widest">
                                            Sign in to view friend standings
                                        </span>
                                        <span className="text-ludo-xs text-ink-faint">
                                            Connect your wallet to compare season standings with friends
                                        </span>
                                    </div>
                                ) : filteredPlayers.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center rounded-2xl border border-line-soft bg-surface-panel/50">
                                        <LuUsers className="w-7 h-7 text-ink-faint" />
                                        <span className="text-ludo-sm font-bold text-ink-muted uppercase tracking-widest">
                                            {activeFilter === 'friends' ? 'No friends ranked yet' : 'No pilots match those filters'}
                                        </span>
                                        <span className="text-ludo-xs text-ink-faint">
                                            {activeFilter === 'friends'
                                                ? 'Add friends to compare season standings'
                                                : 'Clear your division or search filter'}
                                        </span>
                                    </div>
                                ) : tablePlayers.length > 0 ? (
                                    <div className="rounded-2xl border border-line-soft bg-surface-panel/55 overflow-hidden divide-y divide-line-soft">
                                        <div className="grid grid-cols-[56px_minmax(0,1.6fr)_minmax(124px,0.9fr)_64px_76px_112px] items-center gap-3 px-4 py-2.5 bg-surface-recessed/75 text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                                            <span>Rank</span>
                                            <span>Pilot</span>
                                            <span>Division</span>
                                            <span className="text-right">Lvl</span>
                                            <span className="text-right">Wins</span>
                                            <span className="text-right pr-5">RXP</span>
                                        </div>

                                        {tablePlayers.map((p) => renderDesktopStandingsRow(p, rankOf(p.wallet_address)))}
                                    </div>
                                ) : null}
                            </div>
                        </div>

                        {/* Sticky Your Standing Footer */}
                        {myEntry && myRank !== null && (
                            <div className="shrink-0 px-6 py-3 border-t border-line-soft bg-surface-panel/75">
                                <button
                                    type="button"
                                    onClick={() => activeAddress && onOpenProfile(activeAddress)}
                                    className="w-full rounded-xl border border-accent/40 bg-accent-soft px-4 py-2.5 grid grid-cols-[56px_minmax(0,1.6fr)_minmax(124px,0.9fr)_64px_76px_112px] items-center gap-3 text-left hover:brightness-110 transition-all cursor-pointer"
                                >
                                    <span className="font-mono text-ludo-sm font-extrabold text-accent tabular-nums">
                                        #{formatPos(myRank)}
                                    </span>
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <PilotAvatar
                                            avatarUrl={myEntry.avatar_url}
                                            name={myEntry.username || 'You'}
                                            size="sm"
                                            tier={tierOf(myEntry)}
                                        />
                                        <div className="min-w-0">
                                            <div className="text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-accent leading-none">
                                                Your Standing
                                            </div>
                                            <div className="text-ludo-sm font-bold text-ink-strong truncate mt-0.5 leading-none">
                                                {formatPilotName(myEntry)}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <RankTierIcon tier={tierOf(myEntry)} className="w-3.5 h-3.5 shrink-0" />
                                        <span className="text-ludo-xs font-bold uppercase text-ink-strong truncate">
                                            {tierOf(myEntry)} {myEntry.subRank || ''}
                                        </span>
                                    </div>
                                    <span className="text-right font-mono text-ludo-xs font-bold text-ink-muted tabular-nums">
                                        Lv.{myEntry.level || 1}
                                    </span>
                                    <span className="text-right font-mono text-ludo-sm font-bold text-ink-strong tabular-nums">
                                        {myEntry.total_wins ?? 0}
                                    </span>
                                    <div className="flex items-center justify-end gap-1.5">
                                        <span className="font-mono text-ludo-md font-extrabold text-accent tabular-nums">
                                            {rxpOf(myEntry).toLocaleString()}
                                        </span>
                                        <LuChevronRight className="w-3.5 h-3.5 text-accent shrink-0" />
                                    </div>
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Right Docked Pilot Spotlight Dossier (>= 1280px) */}
                    {spotlightEntry && isXlDesktop && (
                        <aside className="hidden xl:flex w-[348px] shrink-0 min-h-0 flex-col border-l border-line-soft bg-surface-panel/50 overflow-y-auto no-scrollbar">
                            {renderSpotlightDossier(spotlightEntry, spotlightRank)}
                        </aside>
                    )}

                    {/* Collapsible Spotlight Drawer (1024px - 1279px) */}
                    {spotlightEntry && !isXlDesktop && compactSpotlightOpen && (
                        <>
                            <div
                                className="xl:hidden absolute inset-0 z-20 bg-surface-page/55 backdrop-blur-[2px]"
                                onClick={() => setCompactSpotlightOpen(false)}
                                aria-hidden="true"
                            />
                            <div
                                role="dialog"
                                aria-modal="true"
                                aria-label="Pilot spotlight"
                                className="xl:hidden absolute inset-y-0 right-0 z-30 w-[348px] max-w-full border-l border-line-strong bg-surface-panel shadow-2xl overflow-y-auto no-scrollbar"
                            >
                                {renderSpotlightDossier(spotlightEntry, spotlightRank)}
                            </div>
                        </>
                    )}
                </div>
            ) : (
                <div className="flex flex-col gap-4">
                    <div className="flex-1 min-w-0 w-full flex flex-col gap-3">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <div className="sm:w-64 shrink-0">
                                <PanelTabs
                                    value={activeFilter}
                                    onPick={setActiveFilter}
                                    options={[
                                        { value: 'global', label: 'Global', icon: <LuUsers className="w-3.5 h-3.5" /> },
                                        { value: 'friends', label: 'Friends', icon: <LuTrophy className="w-3.5 h-3.5" /> },
                                    ]}
                                />
                            </div>

                            <div className="search-shell flex-1 flex items-center gap-2 bg-surface-recessed border border-line-soft rounded-xl px-2.5 h-9 focus-within:border-accent transition-colors overflow-hidden">
                                <LuSearch className="w-3.5 h-3.5 shrink-0 text-ink-faint" />
                                <input
                                    type="text"
                                    placeholder="Filter callsign or 0x address…"
                                    aria-label="Search pilot or wallet address"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    className="flex-1 min-w-0 bg-transparent border-0 p-0 text-ludo-sm font-bold text-ink-strong placeholder:text-ink-faint focus:outline-none"
                                />
                                {searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchQuery('')}
                                        aria-label="Clear search"
                                        className="shrink-0 w-5 h-5 flex items-center justify-center rounded-full bg-surface-hover text-ink-muted hover:text-ink-strong"
                                    >
                                        <LuX className="w-2.5 h-2.5" />
                                    </button>
                                )}
                            </div>
                        </div>

                        {showPodium && (
                            <div className="grid grid-cols-3 gap-2 items-end">
                                {[podium[1], podium[0], podium[2]].map((p, si) => {
                                    if (!p) return <div key={si} />;
                                    const rank = si === 1 ? 1 : si === 0 ? 2 : 3;
                                    const isMe = p.wallet_address.toLowerCase() === activeAddress?.toLowerCase();
                                    const lead = rank === 1;
                                    const displayName =
                                        p.username && !p.username.startsWith('0x')
                                            ? p.username
                                            : `${p.wallet_address.slice(0, 6)}…`;
                                    return (
                                        <button
                                            key={p.wallet_address}
                                            type="button"
                                            onClick={() => handleRowActivate(p.wallet_address)}
                                            className={`relative rounded-xl border bg-surface-recessed hover:bg-surface-hover transition-colors flex flex-col items-center overflow-hidden px-2 ${
                                                lead ? 'pt-3 pb-2.5 border-line-strong' : 'pt-2.5 pb-2 border-line-soft'
                                            } ${isMe ? 'ring-1 ring-accent' : ''}`}
                                        >
                                            <div
                                                className="absolute top-0 inset-x-3 h-[2px] rounded-b-full"
                                                style={{ background: MEDAL[rank - 1] }}
                                            />
                                            <div className="flex items-center gap-1 mb-1">
                                                {lead && <LuTrophy className="w-3 h-3" style={{ color: MEDAL[0] }} />}
                                                <span
                                                    className="font-mono text-ludo-xs font-extrabold tabular-nums"
                                                    style={{ color: MEDAL[rank - 1] }}
                                                >
                                                    #{formatPos(rank)}
                                                </span>
                                            </div>
                                            <PilotAvatar
                                                avatarUrl={p.avatar_url}
                                                name={displayName}
                                                size={lead ? 'sm' : 'xs'}
                                                tier={tierOf(p)}
                                            />
                                            <span className="mt-1 text-ludo-xs font-bold text-ink-strong truncate w-full text-center leading-tight">
                                                {displayName}
                                            </span>
                                            <span className="text-ludo-xs font-mono font-bold text-ink-muted tabular-nums leading-tight">
                                                {rxpOf(p).toLocaleString()} pts
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        <div className="flex flex-col gap-1.5">
                            <HudSectionLabel
                                right={
                                    <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                                        {filteredPlayers.length} Pilots
                                    </span>
                                }
                            >
                                {showPodium ? 'League Standings' : 'Classification'}
                            </HudSectionLabel>

                            {isBooting || (activeFilter === 'friends' && friendsLoading) ? (
                                <div className="flex flex-col items-center justify-center gap-3 py-12 rounded-2xl border border-line-soft bg-surface-recessed">
                                    <ThinkingOrb state="working" size={32} />
                                    <span className="text-ludo-xs font-mono font-bold text-ink-faint uppercase tracking-[0.24em]">
                                        Syncing Standings…
                                    </span>
                                </div>
                            ) : activeFilter === 'friends' && !activeAddress ? (
                                <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center rounded-2xl border border-line-soft bg-surface-recessed">
                                    <LuUsers className="w-7 h-7 text-ink-faint" />
                                    <span className="text-ludo-sm font-bold text-ink-muted uppercase tracking-widest">
                                        Sign in to view friends
                                    </span>
                                    <span className="text-ludo-xs text-ink-faint">
                                        Connect your wallet to compare season standings
                                    </span>
                                </div>
                            ) : filteredPlayers.length === 0 ? (
                                <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center rounded-2xl border border-line-soft bg-surface-recessed">
                                    <LuUsers className="w-7 h-7 text-ink-faint" />
                                    <span className="text-ludo-sm font-bold text-ink-muted uppercase tracking-widest">
                                        {activeFilter === 'friends' ? 'No friends ranked yet' : 'No pilots found'}
                                    </span>
                                    <span className="text-ludo-xs text-ink-faint">
                                        {activeFilter === 'friends'
                                            ? 'Add friends to compare season standings'
                                            : 'Try a different search filter'}
                                    </span>
                                </div>
                            ) : tablePlayers.length > 0 ? (
                                <div className="rounded-2xl border border-line-soft bg-surface-recessed overflow-hidden divide-y divide-line-soft">
                                    <div className="grid grid-cols-[30px_minmax(0,1fr)_36px_62px] items-center gap-2 px-3 py-1.5 bg-surface-panel/90 text-ludo-xs font-mono font-bold uppercase tracking-[0.16em] text-ink-faint">
                                        <span>Pos</span>
                                        <span>Pilot</span>
                                        <span className="text-right">W</span>
                                        <span className="text-right pr-4">Pts</span>
                                    </div>

                                    {tablePlayers.map((p) => renderMobileStandingsRow(p, rankOf(p.wallet_address)))}
                                </div>
                            ) : null}
                        </div>

                        {myEntry && myRank !== null && (
                            <button
                                type="button"
                                onClick={() => activeAddress && onOpenProfile(activeAddress)}
                                className="w-full rounded-xl border border-accent/40 bg-accent-soft px-3 py-2 grid grid-cols-[30px_minmax(0,1fr)_36px_62px] items-center gap-2 text-left hover:brightness-110 active:scale-[0.99] transition-all cursor-pointer"
                            >
                                <span className="font-mono text-ludo-sm font-extrabold text-accent tabular-nums">
                                    #{formatPos(myRank)}
                                </span>
                                <div className="flex items-center gap-2 min-w-0">
                                    <PilotAvatar
                                        avatarUrl={myEntry.avatar_url}
                                        name={myEntry.username || 'You'}
                                        size="xs"
                                        tier={tierOf(myEntry)}
                                    />
                                    <div className="min-w-0">
                                        <div className="text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-accent leading-none">
                                            Your Standing
                                        </div>
                                        <div className="text-ludo-xs font-bold text-ink-strong truncate mt-0.5 leading-none">
                                            {tierOf(myEntry)} {myEntry.subRank || ''}
                                        </div>
                                    </div>
                                </div>
                                <span className="text-right font-mono text-ludo-xs font-bold text-ink-muted tabular-nums">
                                    {myEntry.total_wins ?? 0}
                                </span>
                                <div className="flex items-center justify-end gap-1">
                                    <span className="font-mono text-ludo-md font-extrabold text-ink-strong tabular-nums">
                                        {rxpOf(myEntry).toLocaleString()}
                                    </span>
                                    <LuChevronRight className="w-3.5 h-3.5 text-accent shrink-0" />
                                </div>
                            </button>
                        )}
                    </div>
                </div>
            )}
        </GamePanelShell>
    );
}
