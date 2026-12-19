'use client';

import React, { useRef, useState } from 'react';
import { Ludo3077Emblem } from '../Ludo3077Logo';
import { Button } from '../Button';
import { ConnectionBadge } from '../ConnectionBadge';
import { PilotAvatar } from '../PilotAvatar';
import { RankTierIcon } from '../RankTierIcon';
import { QueueStatusPill } from './QueueStatusPill';
import { DesktopAccountMenu, type AccountProfileTab } from './DesktopAccountMenu';
import type { DesktopDrawerId, DesktopWorkspaceId } from './DesktopNavRail';
import {
    AudioSpeakerIcon,
    ChatIcon,
    ChipsHexIcon,
    ExitDoorIcon,
    EyeSpectateIcon,
    PilotAvatarFallbackIcon,
    Theme3077Icon,
    ThemeDaybreakIcon,
    ThemeRetroIcon,
} from '../icons';
import { usePreferences } from '@/hooks/usePreferences';
import { useTotalChips } from '@/hooks/useTotalChips';
import { formatCompactChips } from '@3077/web3/chips';
import { useDeployTheme } from '@/lib/deployTheme';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import type { MatchConnectionStatus } from '@3077/protocol/matchProtocol';

interface DesktopTopBarProps {
    appState: 'dashboard' | 'game' | 'spectating';
    activeWorkspace: DesktopWorkspaceId;
    activeDrawer: DesktopDrawerId;
    onSelectWorkspace: (workspace: DesktopWorkspaceId) => void;
    onToggleDrawer: (drawer: Exclude<DesktopDrawerId, null>) => void;
    onOpenProfileWorkspace?: (tab?: AccountProfileTab) => void;
    onOpenSignIn: () => void;
    onReturnToLanding?: () => void;
    isConnected: boolean;
    isGuest: boolean;
    finalAvatar: string | null;
    finalName: string;
    level: number;
    tier: string;
    coins: number;
    unreadCount: number;
    hasNotifications: boolean;
    // Match / Spectating context
    gameMode: string;
    matchType: string;
    wager: number;
    roomCode?: string | null;
    spectators?: number;
    matchConnectionStatus?: string;
    /** 2v2 home counts for the Top Bar aggregate (Decision 1.3). */
    teamAggregate?: { alpha: number; omega: number } | null;
    streamNode?: React.ReactNode;
    onExitMatch?: () => void;
}

const WORKSPACE_TITLES: Record<DesktopWorkspaceId, string> = {
    play: 'Command Center',
    arena: 'Live Arena',
    clan: 'Clan Syndicate',
    leaderboard: 'Global Rankings',
    mission: 'Directives',
    marketplace: 'Armory Market',
    overview: 'Arena Overview',
    friends: 'Friends & Squads',
    settings: 'Settings',
    profile: 'Pilot Dossier',
};

const MODE_LABELS: Record<string, string> = {
    power: 'POWER ARENA',
    classic: 'CLASSIC',
    quicky: 'QUICKY',
    snakes: 'SNAKES 100',
    ctf: 'CAPTURE FLAG',
};

export function DesktopTopBar({
    appState,
    activeWorkspace,
    activeDrawer,
    onSelectWorkspace,
    onToggleDrawer,
    onOpenProfileWorkspace,
    onOpenSignIn,
    onReturnToLanding: _onReturnToLanding,
    isConnected,
    isGuest,
    finalAvatar,
    finalName,
    level,
    tier,
    coins,
    unreadCount,
    hasNotifications,
    gameMode,
    matchType,
    wager,
    roomCode,
    spectators = 0,
    matchConnectionStatus,
    teamAggregate,
    streamNode,
    onExitMatch,
}: DesktopTopBarProps) {
    const { preferences, updatePreference } = usePreferences();
    const chips = useTotalChips();
    const [accountMenuOpen, setAccountMenuOpen] = useState(false);
    const accountTriggerRef = useRef<HTMLButtonElement | null>(null);
    useDeployTheme();

    const hasWalletIdentity = isConnected && !isGuest;
    const showChips = Boolean(chips.configured && chips.address && hasWalletIdentity);
    const balanceDisplay = showChips
        ? chips.walletReady || chips.totalChips > 0
            ? chips.totalFormatted
            : '0'
        : formatCompactChips(coins);

    const cycleTheme = () => {
        const nextTheme =
            preferences.theme === '3077'
                ? 'light'
                : preferences.theme === 'light'
                  ? 'retro'
                  : '3077';
        updatePreference('ludo-theme', nextTheme);
    };

    const audioMuted = !preferences.sfx && !preferences.music;
    const toggleAllAudio = () => {
        const nextVal = audioMuted ? 'on' : 'off';
        updatePreference('ludo-sfx', nextVal);
        updatePreference('ludo-music', nextVal);
    };

    const themeLabel =
        preferences.theme === 'retro'
            ? 'Retro'
            : preferences.theme === 'light'
              ? 'Daybreak'
              : '3077';

    const ThemeIcon =
        preferences.theme === 'retro'
            ? ThemeRetroIcon
            : preferences.theme === 'light'
              ? ThemeDaybreakIcon
              : Theme3077Icon;

    const inMatch = appState === 'game';
    const inSpectate = appState === 'spectating';
    const shapeLabel =
        matchType === '2v2' ? '2v2' : matchType === '1v1' ? '1v1' : '4P';
    const modeLabel = MODE_LABELS[gameMode] ?? gameMode.toUpperCase();
    const totalPot =
        wager > 0 ? wager * (matchType === '1v1' ? 2 : 4) : 0;

    const connStatus: MatchConnectionStatus =
        matchConnectionStatus === 'connected' ||
        matchConnectionStatus === 'reconnecting' ||
        matchConnectionStatus === 'syncing' ||
        matchConnectionStatus === 'ended'
            ? matchConnectionStatus
            : 'offline';

    return (
        <header className="desktop-topbar">
            {/* Left Zone: Brand Emblem + Active Route / Match Context */}
            <div className="flex items-center gap-3 min-w-0">
                <button
                    type="button"
                    onClick={() => {
                        if (inMatch || inSpectate) return;
                        onSelectWorkspace('play');
                    }}
                    aria-label={
                        !inMatch && !inSpectate
                            ? 'Ludo 3077 — Go to Play Command Center'
                            : 'Ludo 3077'
                    }
                    title={!inMatch && !inSpectate ? 'Go to Play Command Center' : undefined}
                    className={`flex items-center gap-2.5 shrink-0 ${
                        !inMatch && !inSpectate ? 'cursor-pointer hover:opacity-90' : 'cursor-default'
                    }`}
                >
                    <Ludo3077Emblem size="xs" showReticle={false} animatePips={false} />
                    <span className="text-ludo-md font-extrabold uppercase tracking-widest text-ink-strong">
                        LUDO <span className="text-accent">3077</span>
                    </span>
                </button>

                <span className="desktop-topbar-divider h-4 w-px bg-line-soft shrink-0" aria-hidden="true" />

                {inMatch || inSpectate ? (
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded-md bg-surface-recessed border border-accent/35 text-ludo-xs font-mono font-bold text-accent truncate">
                            {roomCode ? `#${roomCode}` : 'LOCAL TABLE'}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-semibold text-ink-muted whitespace-nowrap">
                            {inSpectate ? `WATCHING · ${modeLabel}` : `${shapeLabel} · ${modeLabel}`}
                        </span>
                    </div>
                ) : (
                    <span className="desktop-topbar-workspace-label text-ludo-xs font-mono font-bold uppercase tracking-[0.16em] text-ink-muted truncate">
                        {WORKSPACE_TITLES[activeWorkspace]}
                    </span>
                )}
            </div>

            {/* Center Zone: Persistent Queue Pill (Hub) OR Match Telemetry Ribbon (In-Match / Spectating) */}
            <div className="flex items-center justify-center min-w-0">
                {inMatch || inSpectate ? (
                    <div className="flex items-center gap-2.5 text-ludo-xs font-mono">
                        {inMatch && teamAggregate && (
                            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft tabular-nums">
                                <span className="text-ink-faint uppercase">2v2</span>
                                <span className="font-bold text-positive">
                                    ALPHA {teamAggregate.alpha}/8
                                </span>
                                <span className="text-ink-faint">·</span>
                                <span className="font-bold text-warn">
                                    OMEGA {teamAggregate.omega}/8
                                </span>
                            </div>
                        )}
                        {inMatch && (
                            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft">
                                <span className="text-ink-faint uppercase">POT</span>
                                <span className="font-bold text-positive tabular-nums">
                                    {totalPot > 0 ? `${formatCompactChips(totalPot)} CHIPS` : 'FREE'}
                                </span>
                            </div>
                        )}

                        <ConnectionBadge status={connStatus} compact />

                        {spectators > 0 && (
                            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft text-ink-muted tabular-nums">
                                <EyeSpectateIcon className="w-3.5 h-3.5 text-accent" active />
                                <span>{spectators}</span>
                            </div>
                        )}

                        {streamNode}
                    </div>
                ) : (
                    <QueueStatusPill
                        gameMode={gameMode}
                        matchType={matchType}
                        activeWorkspace={activeWorkspace}
                        onJumpToPlay={() => onSelectWorkspace('play')}
                    />
                )}
            </div>

            {/* Right Zone: Economy, Quick Preferences, Comms, Identity & Exit */}
            <div className="flex items-center justify-end gap-2 min-w-0">
                {/* CHIPS / Wallet Trigger */}
                {hasWalletIdentity && (
                    <button
                        type="button"
                        onClick={() => onToggleDrawer('wallet')}
                        title="Open Wallet & Match Vault"
                        aria-label="Open Wallet and Match Vault"
                        className={`h-9 px-3 rounded-lg border flex items-center gap-2 transition-colors cursor-pointer ${
                            activeDrawer === 'wallet'
                                ? 'bg-surface-hover border-accent text-ink-strong'
                                : 'bg-surface-recessed border-line-soft hover:border-line-strong text-ink-strong'
                        }`}
                    >
                        <ChipsHexIcon className="w-4 h-4 text-accent shrink-0" active />
                        <span className="text-ludo-xs font-mono font-bold tabular-nums">
                            {balanceDisplay}
                        </span>
                    </button>
                )}

                {/* Quick Theme & Audio Controls */}
                <div className="flex items-center h-9 px-1 rounded-lg bg-surface-recessed border border-line-soft">
                    <button
                        type="button"
                        onClick={cycleTheme}
                        title={`Theme: ${themeLabel} (click to switch)`}
                        aria-label={`Switch theme (current: ${themeLabel})`}
                        className="h-7 px-2 rounded-md flex items-center gap-1.5 text-ludo-xs font-mono text-ink-muted hover:text-ink-strong hover:bg-surface-hover transition-colors cursor-pointer"
                    >
                        <ThemeIcon className="w-3.5 h-3.5 text-accent" />
                        <span className="hidden xl:inline uppercase font-semibold">{themeLabel}</span>
                    </button>

                    <span className="w-px h-4 bg-line-soft mx-0.5" aria-hidden="true" />

                    <button
                        type="button"
                        onClick={toggleAllAudio}
                        title={audioMuted ? 'Unmute audio' : 'Mute audio'}
                        aria-label={audioMuted ? 'Unmute audio' : 'Mute audio'}
                        className="w-7 h-7 rounded-md flex items-center justify-center text-ink-muted hover:text-ink-strong hover:bg-surface-hover transition-colors cursor-pointer"
                    >
                        <AudioSpeakerIcon
                            className={`w-4 h-4 ${audioMuted ? 'text-ink-faint' : 'text-ink-strong'}`}
                            muted={audioMuted}
                        />
                    </button>
                </div>

                {/* Direct Messages Trigger */}
                <button
                    type="button"
                    onClick={() => onToggleDrawer('messages')}
                    title={unreadCount > 0 ? `Messages (${unreadCount} unread)` : 'Messages'}
                    aria-label={unreadCount > 0 ? `Messages (${unreadCount} unread)` : 'Messages'}
                    className={`relative w-9 h-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                        activeDrawer === 'messages'
                            ? 'bg-surface-hover border-accent text-accent'
                            : 'bg-surface-recessed border-line-soft hover:border-line-strong text-ink-muted hover:text-ink-strong'
                    }`}
                >
                    <ChatIcon className="w-4 h-4" active={unreadCount > 0 || activeDrawer === 'messages'} />
                    {hasNotifications && (
                        <span className="absolute top-1.5 left-1.5 w-1.5 h-1.5 rounded-full bg-warn" />
                    )}
                    {unreadCount > 0 && (
                        <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-accent text-accent-ink text-ludo-xs font-mono font-bold flex items-center justify-center tabular-nums">
                            {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                    )}
                </button>

                {/* Identity Account Menu OR Connect Wallet CTA */}
                {hasWalletIdentity ? (
                    <div className="relative">
                        <button
                            ref={accountTriggerRef}
                            type="button"
                            onClick={() => {
                                getSoundEngine().play('ui_click');
                                setAccountMenuOpen((prev) => !prev);
                            }}
                            title="Account menu"
                            aria-label="Open account menu"
                            aria-haspopup="menu"
                            aria-expanded={accountMenuOpen}
                            className={`h-9 pl-1.5 pr-2 rounded-lg border flex items-center gap-2 transition-colors cursor-pointer max-w-[216px] ${
                                accountMenuOpen || activeWorkspace === 'profile' || activeDrawer === 'profile'
                                    ? 'bg-surface-hover border-accent'
                                    : 'bg-surface-recessed border-line-soft hover:border-line-strong'
                            }`}
                        >
                            <div className="w-6 h-6 rounded-md overflow-hidden bg-surface-panel border border-line-soft flex items-center justify-center shrink-0">
                                {finalAvatar ? (
                                    <PilotAvatar
                                        avatarUrl={finalAvatar}
                                        name={finalName}
                                        size="xs"
                                        className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                    />
                                ) : (
                                    <PilotAvatarFallbackIcon className="w-3.5 h-3.5 text-accent" active />
                                )}
                            </div>
                            <div className="flex flex-col items-start min-w-0 leading-none">
                                <span className="text-ludo-xs font-bold text-ink-strong truncate max-w-[120px]">
                                    {finalName}
                                </span>
                                <span className="flex items-center gap-1 mt-0.5 text-ludo-xs font-mono text-ink-muted">
                                    <RankTierIcon tier={tier} size={10} className="shrink-0" />
                                    <span className="tabular-nums">LV.{level}</span>
                                </span>
                            </div>
                            <svg
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className={`w-3 h-3 shrink-0 transition-transform ${
                                    accountMenuOpen ? 'rotate-180 text-accent' : 'text-ink-faint'
                                }`}
                                aria-hidden="true"
                            >
                                <path d="M6 9l6 6 6-6" />
                            </svg>
                        </button>

                        <DesktopAccountMenu
                            open={accountMenuOpen}
                            onClose={() => setAccountMenuOpen(false)}
                            anchorRef={accountTriggerRef}
                            finalAvatar={finalAvatar}
                            finalName={finalName}
                            level={level}
                            tier={tier}
                            balanceDisplay={balanceDisplay}
                            inMatchOrSpectating={inMatch || inSpectate}
                            onOpenProfile={(tab) => {
                                if (onOpenProfileWorkspace) {
                                    onOpenProfileWorkspace(tab);
                                } else {
                                    onToggleDrawer('profile');
                                }
                            }}
                            onOpenWallet={() => onToggleDrawer('wallet')}
                            onOpenFriends={() =>
                                inMatch || inSpectate
                                    ? onToggleDrawer('friends')
                                    : onSelectWorkspace('friends')
                            }
                            onOpenSettings={() =>
                                inMatch || inSpectate
                                    ? onToggleDrawer('settings')
                                    : onSelectWorkspace('settings')
                            }
                            onOpenOverview={() => onSelectWorkspace('overview')}
                        />
                    </div>
                ) : (
                    <div className="flex items-center gap-2">
                        {isGuest && (
                            <span className="hidden 2xl:inline-flex px-2 py-1 rounded-md bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-muted">
                                GUEST PASS
                            </span>
                        )}
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={onOpenSignIn}
                            className="!h-9"
                        >
                            Connect Wallet
                        </Button>
                    </div>
                )}

                {/* Leave Match / Exit Spectate CTA */}
                {(inMatch || inSpectate) && onExitMatch && (
                    <Button
                        variant="danger"
                        size="sm"
                        leftIcon={<ExitDoorIcon className="w-3.5 h-3.5" />}
                        onClick={onExitMatch}
                        className="!h-9"
                    >
                        {inSpectate ? 'Exit Watch' : 'Leave'}
                    </Button>
                )}
            </div>
        </header>
    );
}

export default DesktopTopBar;
