'use client';

import React from 'react';
import {
    ApexRankIcon,
    ArmoryCrateIcon,
    DirectiveTargetIcon,
    LiveRadarIcon,
    OverviewCompassIcon,
    PlayArenaIcon,
    RailCollapseIcon,
    SlidersIcon,
    SquadLinkIcon,
    SyndicateShieldIcon,
} from '../icons';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { useMatchQueue } from '@/hooks/MatchQueueContext';

export type DesktopWorkspaceId =
    | 'play'
    | 'arena'
    | 'clan'
    | 'leaderboard'
    | 'mission'
    | 'marketplace'
    | 'overview';

export type DesktopDrawerId =
    | 'wallet'
    | 'friends'
    | 'messages'
    | 'profile'
    | 'settings'
    | null;

interface DesktopNavRailProps {
    activeWorkspace: DesktopWorkspaceId;
    activeDrawer: DesktopDrawerId;
    inMatchOrSpectating: boolean;
    collapsed: boolean;
    onToggleCollapse: () => void;
    onSelectWorkspace: (workspace: DesktopWorkspaceId) => void;
    onToggleDrawer: (drawer: Exclude<DesktopDrawerId, null>) => void;
    liveArenaCount?: number;
}

const PRIMARY_ITEMS: ReadonlyArray<{
    id: DesktopWorkspaceId;
    label: string;
    Icon: React.ComponentType<{ className?: string; active?: boolean }>;
}> = [
    { id: 'play', label: 'Play', Icon: PlayArenaIcon },
    { id: 'arena', label: 'Live Arena', Icon: LiveRadarIcon },
    { id: 'clan', label: 'Clan', Icon: SyndicateShieldIcon },
    { id: 'leaderboard', label: 'Rankings', Icon: ApexRankIcon },
    { id: 'mission', label: 'Missions', Icon: DirectiveTargetIcon },
    { id: 'marketplace', label: 'Market', Icon: ArmoryCrateIcon },
];

export function DesktopNavRail({
    activeWorkspace,
    activeDrawer,
    inMatchOrSpectating,
    collapsed,
    onToggleCollapse,
    onSelectWorkspace,
    onToggleDrawer,
    liveArenaCount = 0,
}: DesktopNavRailProps) {
    const queue = useMatchQueue();
    const effectiveCollapsed = inMatchOrSpectating || collapsed;
    const queuePulse = Boolean(queue?.isQueueActive || queue?.isPartyForming);

    const handleNavClick = (id: DesktopWorkspaceId) => {
        getSoundEngine().play('ui_select');
        onSelectWorkspace(id);
    };

    const handleDrawerClick = (drawer: Exclude<DesktopDrawerId, null>) => {
        getSoundEngine().play('ui_click');
        onToggleDrawer(drawer);
    };

    return (
        <aside
            className="desktop-nav-rail"
            data-collapsed={effectiveCollapsed ? 'true' : 'false'}
            aria-label="Primary navigation"
        >
            {/* Upper Workspace Destinations */}
            <div className="flex flex-col gap-1">
                {!effectiveCollapsed && (
                    <span className="px-2.5 pb-1 text-ludo-xs font-mono uppercase tracking-[0.18em] text-ink-faint">
                        // ARENA
                    </span>
                )}

                {PRIMARY_ITEMS.map(({ id, label, Icon }) => {
                    const isActive = !inMatchOrSpectating && activeWorkspace === id;
                    const showLiveCount = id === 'arena' && liveArenaCount > 0;
                    const showPlayQueueDot = id === 'play' && queuePulse;
                    return (
                        <button
                            key={id}
                            type="button"
                            onClick={() => handleNavClick(id)}
                            data-active={isActive ? 'true' : 'false'}
                            title={effectiveCollapsed ? label : undefined}
                            aria-current={isActive ? 'page' : undefined}
                            className="desktop-nav-item"
                        >
                            <span className="relative flex items-center justify-center shrink-0">
                                <Icon
                                    className={`w-5 h-5 ${isActive ? 'text-accent' : ''}`}
                                    active={isActive}
                                />
                                {effectiveCollapsed && (showLiveCount || showPlayQueueDot) && (
                                    <span
                                        className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full border border-surface-panel ${
                                            showPlayQueueDot ? 'bg-accent desktop-live-dot' : 'bg-positive'
                                        }`}
                                        aria-hidden="true"
                                    />
                                )}
                            </span>

                            {!effectiveCollapsed && (
                                <>
                                    <span className="flex-1 text-left text-ludo-sm font-semibold tracking-wide truncate">
                                        {label}
                                    </span>
                                    {showPlayQueueDot && (
                                        <span className="px-1.5 py-0.5 rounded bg-accent/15 border border-accent/40 text-ludo-xs font-mono font-bold text-accent">
                                            LIVE
                                        </span>
                                    )}
                                    {showLiveCount && (
                                        <span className="px-1.5 py-0.5 rounded bg-surface-page border border-line-soft text-ludo-xs font-mono font-bold text-accent tabular-nums">
                                            {liveArenaCount}
                                        </span>
                                    )}
                                </>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* Lower Utility Anchors & Collapse Control */}
            <div className="flex flex-col gap-1 pt-3 border-t border-line-soft">
                {!effectiveCollapsed && (
                    <span className="px-2.5 pb-1 text-ludo-xs font-mono uppercase tracking-[0.18em] text-ink-faint">
                        // SYSTEM
                    </span>
                )}

                <button
                    type="button"
                    onClick={() => handleNavClick('overview')}
                    data-active={!inMatchOrSpectating && activeWorkspace === 'overview' ? 'true' : 'false'}
                    title={effectiveCollapsed ? 'Overview & Rules' : undefined}
                    className="desktop-nav-item"
                >
                    <OverviewCompassIcon
                        className={`w-5 h-5 shrink-0 ${!inMatchOrSpectating && activeWorkspace === 'overview' ? 'text-accent' : ''}`}
                        active={!inMatchOrSpectating && activeWorkspace === 'overview'}
                    />
                    {!effectiveCollapsed && (
                        <span className="flex-1 text-left text-ludo-sm font-semibold tracking-wide truncate">
                            Overview
                        </span>
                    )}
                </button>

                <button
                    type="button"
                    onClick={() => handleDrawerClick('friends')}
                    data-active={activeDrawer === 'friends' ? 'true' : 'false'}
                    title={effectiveCollapsed ? 'Friends & Squads' : undefined}
                    className="desktop-nav-item"
                >
                    <SquadLinkIcon
                        className={`w-5 h-5 shrink-0 ${activeDrawer === 'friends' ? 'text-accent' : ''}`}
                        active={activeDrawer === 'friends'}
                    />
                    {!effectiveCollapsed && (
                        <span className="flex-1 text-left text-ludo-sm font-semibold tracking-wide truncate">
                            Friends
                        </span>
                    )}
                </button>

                <button
                    type="button"
                    onClick={() => handleDrawerClick('settings')}
                    data-active={activeDrawer === 'settings' ? 'true' : 'false'}
                    title={effectiveCollapsed ? 'Settings' : undefined}
                    className="desktop-nav-item"
                >
                    <SlidersIcon
                        className={`w-5 h-5 shrink-0 ${activeDrawer === 'settings' ? 'text-accent' : ''}`}
                        active={activeDrawer === 'settings'}
                    />
                    {!effectiveCollapsed && (
                        <span className="flex-1 text-left text-ludo-sm font-semibold tracking-wide truncate">
                            Settings
                        </span>
                    )}
                </button>

                {!inMatchOrSpectating && (
                    <button
                        type="button"
                        onClick={onToggleCollapse}
                        title={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        aria-label={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        className="desktop-nav-item mt-1 opacity-75 hover:opacity-100"
                    >
                        <RailCollapseIcon className="w-4 h-4 shrink-0" collapsed={effectiveCollapsed} />
                        {!effectiveCollapsed && (
                            <span className="flex-1 text-left text-ludo-xs font-mono uppercase tracking-wider text-ink-faint">
                                Collapse
                            </span>
                        )}
                    </button>
                )}
            </div>
        </aside>
    );
}

export default DesktopNavRail;
