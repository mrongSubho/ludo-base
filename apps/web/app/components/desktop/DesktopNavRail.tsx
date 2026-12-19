'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../Button';
import {
    ApexRankIcon,
    ArmoryCrateIcon,
    DirectiveTargetIcon,
    HomeBaseIcon,
    LiveRadarIcon,
    OverviewCompassIcon,
    PlayArenaIcon,
    RailCollapseIcon,
    SlidersIcon,
    SquadLinkIcon,
    SyndicateShieldIcon,
    WarningHexIcon,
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
    | 'overview'
    | 'friends'
    | 'settings'
    | 'profile';

export type DesktopDrawerId =
    | 'wallet'
    | 'friends'
    | 'messages'
    | 'profile'
    | 'settings'
    | 'burn'
    | null;

interface DesktopNavRailProps {
    activeWorkspace: DesktopWorkspaceId;
    activeDrawer: DesktopDrawerId;
    inMatchOrSpectating: boolean;
    collapsed: boolean;
    onToggleCollapse: () => void;
    onSelectWorkspace: (workspace: DesktopWorkspaceId) => void;
    onToggleDrawer: (drawer: Exclude<DesktopDrawerId, null>) => void;
    onReturnToLanding?: () => void;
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
    onReturnToLanding,
    liveArenaCount = 0,
}: DesktopNavRailProps) {
    const queue = useMatchQueue();
    const [isCompactWidth, setIsCompactWidth] = useState(false);
    const [forceExpanded, setForceExpanded] = useState(false);
    const [homeConfirmOpen, setHomeConfirmOpen] = useState(false);
    const [portalMounted, setPortalMounted] = useState(false);
    const confirmDialogRef = useRef<HTMLDivElement | null>(null);
    const confirmTitleId = useId();

    useEffect(() => {
        setPortalMounted(true);
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia('(max-width: 1439px)');
        const sync = () => {
            setIsCompactWidth(mq.matches);
            if (!mq.matches) setForceExpanded(false);
        };
        sync();
        mq.addEventListener('change', sync);
        return () => mq.removeEventListener('change', sync);
    }, []);

    const isOverlayExpanded = !inMatchOrSpectating && isCompactWidth && forceExpanded;
    const effectiveCollapsed = inMatchOrSpectating
        ? true
        : isCompactWidth
          ? !forceExpanded
          : collapsed;

    const isQueueActive = Boolean(queue?.isQueueActive);
    const hasSquadRoom = Boolean(queue?.launch?.lobbyState);
    const isSquadHost = Boolean(queue?.launch?.isHost);
    const isPartyForming = Boolean(queue?.isPartyForming || hasSquadRoom);
    const queuePulse = Boolean(isQueueActive || isPartyForming);

    // Close compact overlay rail on Escape (when no higher modal is open)
    useEffect(() => {
        if (!isOverlayExpanded) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (homeConfirmOpen) return;
            setForceExpanded(false);
            e.stopImmediatePropagation();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOverlayExpanded, homeConfirmOpen]);

    // Escape & focus handling for the Leave Queue / Squad confirmation dialog
    useEffect(() => {
        if (!homeConfirmOpen) return;
        const prev = document.activeElement as HTMLElement | null;
        confirmDialogRef.current?.focus();

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                getSoundEngine().play('ui_sheet_close');
                setHomeConfirmOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            if (prev && prev.isConnected) prev.focus?.();
        };
    }, [homeConfirmOpen]);

    // Auto-dismiss confirmation if queue/squad clears on its own
    useEffect(() => {
        if (homeConfirmOpen && !isQueueActive && !isPartyForming) {
            setHomeConfirmOpen(false);
        }
    }, [homeConfirmOpen, isQueueActive, isPartyForming]);

    const handleToggleRail = () => {
        if (isCompactWidth) {
            setForceExpanded((prev) => !prev);
        } else {
            onToggleCollapse();
        }
    };

    const handleNavClick = (id: DesktopWorkspaceId) => {
        getSoundEngine().play('ui_select');
        if (isOverlayExpanded) setForceExpanded(false);
        onSelectWorkspace(id);
    };

    const handleDrawerClick = (drawer: Exclude<DesktopDrawerId, null>) => {
        getSoundEngine().play('ui_click');
        if (isOverlayExpanded) setForceExpanded(false);
        onToggleDrawer(drawer);
    };

    const handleHomeClick = () => {
        if (!onReturnToLanding) return;
        getSoundEngine().play('ui_select');
        if (isOverlayExpanded) setForceExpanded(false);

        // Live match / spectating is guarded by page.tsx (QuitMatchDialog / leave spectate)
        if (inMatchOrSpectating) {
            onReturnToLanding();
            return;
        }

        // Decision 2: prompt to cancel active matchmaking or leave/close Squad room first
        if (isQueueActive || isPartyForming) {
            setHomeConfirmOpen(true);
            return;
        }

        onReturnToLanding();
    };

    const handleConfirmLeaveAndGoHome = () => {
        getSoundEngine().play('ui_click');
        if (isQueueActive) {
            queue?.cancelActiveQueue();
        }
        if (hasSquadRoom) {
            queue?.launch?.handleCloseTeamUp();
        }
        setHomeConfirmOpen(false);
        onReturnToLanding?.();
    };

    const isOverviewActive = !inMatchOrSpectating && activeWorkspace === 'overview';
    const isFriendsOpen =
        (!inMatchOrSpectating && activeWorkspace === 'friends') || activeDrawer === 'friends';
    const isSettingsOpen =
        (!inMatchOrSpectating && activeWorkspace === 'settings') || activeDrawer === 'settings';

    const confirmTitle =
        isQueueActive && hasSquadRoom
            ? 'Cancel Search & Leave Squad?'
            : isQueueActive
              ? 'Cancel Matchmaking Search?'
              : isSquadHost
                ? 'Close Squad Room?'
                : 'Leave Squad Room?';

    const confirmDescription =
        isQueueActive && hasSquadRoom
            ? 'Returning to the Landing Page will cancel your active pool search and close your current squad room.'
            : isQueueActive
              ? 'Returning to the Landing Page will cancel your active matchmaking search and release your queue ticket.'
              : isSquadHost
                ? 'Returning to the Landing Page will close your squad room for all seated players.'
                : 'Returning to the Landing Page will remove you from your current squad room.';

    const confirmActionLabel = isQueueActive
        ? 'Cancel & Go Home'
        : isSquadHost
          ? 'Close Room & Go Home'
          : 'Leave & Go Home';

    return (
        <>
            {isOverlayExpanded && (
                <div
                    className="desktop-rail-overlay-backdrop"
                    onClick={() => setForceExpanded(false)}
                    aria-hidden="true"
                />
            )}

            <aside
                className="desktop-nav-rail"
                data-collapsed={effectiveCollapsed ? 'true' : 'false'}
                data-force-expanded={isOverlayExpanded ? 'true' : undefined}
                aria-label="Sidebar"
            >
                <nav aria-label="Primary navigation" className="flex flex-col flex-1 justify-between min-h-0">
                    {/* Upper Destinations: Dedicated Home (above Play) + Workspace Items */}
                    <div className="flex flex-col gap-1">
                        {onReturnToLanding && (
                            <div className="pb-1.5 mb-0.5 border-b border-line-soft">
                                <button
                                    type="button"
                                    onClick={handleHomeClick}
                                    aria-label="Home — Return to Landing Page"
                                    title={effectiveCollapsed ? 'Home (Landing Page)' : 'Return to Landing Page'}
                                    data-tooltip={effectiveCollapsed ? 'Home' : undefined}
                                    className="desktop-nav-item"
                                >
                                    <span className="relative flex items-center justify-center shrink-0">
                                        <HomeBaseIcon className="w-5 h-5" />
                                    </span>
                                    {!effectiveCollapsed && (
                                        <span className="flex-1 text-left text-ludo-sm font-medium tracking-wide truncate">
                                            Home
                                        </span>
                                    )}
                                </button>
                            </div>
                        )}

                        {PRIMARY_ITEMS.map(({ id, label, Icon }) => {
                            const isActive = !inMatchOrSpectating && activeWorkspace === id;
                            const showLiveCount = id === 'arena' && liveArenaCount > 0;
                            const showPlayQueueDot = id === 'play' && queuePulse;
                            const accessibleLabel = showLiveCount
                                ? `${label} (${liveArenaCount} live)`
                                : showPlayQueueDot
                                  ? `${label} (matchmaking active)`
                                  : label;

                            return (
                                <button
                                    key={id}
                                    type="button"
                                    onClick={() => handleNavClick(id)}
                                    data-active={isActive ? 'true' : 'false'}
                                    aria-label={accessibleLabel}
                                    title={effectiveCollapsed ? accessibleLabel : undefined}
                                    data-tooltip={effectiveCollapsed ? accessibleLabel : undefined}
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
                                            <span className="flex-1 text-left text-ludo-sm font-medium tracking-wide truncate">
                                                {label}
                                            </span>
                                            {showPlayQueueDot && (
                                                <span
                                                    className="w-2 h-2 rounded-full bg-accent desktop-live-dot shrink-0"
                                                    aria-hidden="true"
                                                />
                                            )}
                                            {showLiveCount && (
                                                <span className="text-ludo-xs font-mono text-ink-muted tabular-nums">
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
                        <button
                            type="button"
                            onClick={() => handleNavClick('overview')}
                            data-active={isOverviewActive ? 'true' : 'false'}
                            aria-label="Overview and Rules"
                            aria-current={isOverviewActive ? 'page' : undefined}
                            title={effectiveCollapsed ? 'Overview & Rules' : undefined}
                            data-tooltip={effectiveCollapsed ? 'Overview & Rules' : undefined}
                            className="desktop-nav-item"
                        >
                            <OverviewCompassIcon
                                className={`w-5 h-5 shrink-0 ${isOverviewActive ? 'text-accent' : ''}`}
                                active={isOverviewActive}
                            />
                            {!effectiveCollapsed && (
                                <span className="flex-1 text-left text-ludo-sm font-medium tracking-wide truncate">
                                    Overview
                                </span>
                            )}
                        </button>

                        <button
                            type="button"
                            onClick={() =>
                                inMatchOrSpectating
                                    ? handleDrawerClick('friends')
                                    : handleNavClick('friends')
                            }
                            data-active={isFriendsOpen ? 'true' : 'false'}
                            aria-label="Friends and Squads"
                            aria-current={!inMatchOrSpectating && isFriendsOpen ? 'page' : undefined}
                            aria-haspopup={inMatchOrSpectating ? 'dialog' : undefined}
                            aria-expanded={inMatchOrSpectating ? isFriendsOpen : undefined}
                            title={effectiveCollapsed ? 'Friends & Squads' : undefined}
                            data-tooltip={effectiveCollapsed ? 'Friends & Squads' : undefined}
                            className="desktop-nav-item"
                        >
                            <SquadLinkIcon
                                className={`w-5 h-5 shrink-0 ${isFriendsOpen ? 'text-accent' : ''}`}
                                active={isFriendsOpen}
                            />
                            {!effectiveCollapsed && (
                                <span className="flex-1 text-left text-ludo-sm font-medium tracking-wide truncate">
                                    Friends
                                </span>
                            )}
                        </button>

                        <button
                            type="button"
                            onClick={() =>
                                inMatchOrSpectating
                                    ? handleDrawerClick('settings')
                                    : handleNavClick('settings')
                            }
                            data-active={isSettingsOpen ? 'true' : 'false'}
                            aria-label="Settings"
                            aria-current={!inMatchOrSpectating && isSettingsOpen ? 'page' : undefined}
                            aria-haspopup={inMatchOrSpectating ? 'dialog' : undefined}
                            aria-expanded={inMatchOrSpectating ? isSettingsOpen : undefined}
                            title={effectiveCollapsed ? 'Settings' : undefined}
                            data-tooltip={effectiveCollapsed ? 'Settings' : undefined}
                            className="desktop-nav-item"
                        >
                            <SlidersIcon
                                className={`w-5 h-5 shrink-0 ${isSettingsOpen ? 'text-accent' : ''}`}
                                active={isSettingsOpen}
                            />
                            {!effectiveCollapsed && (
                                <span className="flex-1 text-left text-ludo-sm font-medium tracking-wide truncate">
                                    Settings
                                </span>
                            )}
                        </button>

                        {!inMatchOrSpectating && (
                            <button
                                type="button"
                                onClick={handleToggleRail}
                                title={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                                aria-label={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                                aria-expanded={!effectiveCollapsed}
                                data-tooltip={effectiveCollapsed ? 'Expand sidebar' : undefined}
                                className="desktop-nav-item mt-1 opacity-70 hover:opacity-100"
                            >
                                <RailCollapseIcon className="w-4 h-4 shrink-0" collapsed={effectiveCollapsed} />
                                {!effectiveCollapsed && (
                                    <span className="flex-1 text-left text-ludo-xs text-ink-faint">
                                        Collapse
                                    </span>
                                )}
                            </button>
                        )}
                    </div>
                </nav>
            </aside>

            {/* Decision 2: Active Queue / Squad Room Return-to-Home Confirmation Dialog */}
            {portalMounted &&
                homeConfirmOpen &&
                createPortal(
                    <div
                        data-testid="home-leave-queue-dialog"
                        className="fixed inset-0 z-[1150] flex items-center justify-center bg-surface-page/80 backdrop-blur-md p-4"
                        onClick={() => setHomeConfirmOpen(false)}
                    >
                        <div
                            ref={confirmDialogRef}
                            tabIndex={-1}
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby={confirmTitleId}
                            onClick={(e) => e.stopPropagation()}
                            className="desktop-card w-full max-w-sm p-6 flex flex-col gap-4 border border-warn/50 focus:outline-none"
                        >
                            <div className="flex items-start gap-3">
                                <span className="w-9 h-9 rounded-lg bg-warn/15 border border-warn/40 text-warn flex items-center justify-center shrink-0">
                                    <WarningHexIcon className="w-5 h-5" />
                                </span>
                                <div className="flex flex-col gap-1 min-w-0">
                                    <h2 id={confirmTitleId} className="text-ludo-lg font-bold text-ink-strong">
                                        {confirmTitle}
                                    </h2>
                                    <p className="text-ludo-sm text-ink-muted leading-relaxed">
                                        {confirmDescription}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 pt-1">
                                <Button
                                    variant="secondary"
                                    size="md"
                                    fullWidth
                                    onClick={() => setHomeConfirmOpen(false)}
                                >
                                    Stay in Arena
                                </Button>
                                <Button
                                    variant="danger"
                                    size="md"
                                    fullWidth
                                    onClick={handleConfirmLeaveAndGoHome}
                                >
                                    {confirmActionLabel}
                                </Button>
                            </div>
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    );
}

export default DesktopNavRail;
