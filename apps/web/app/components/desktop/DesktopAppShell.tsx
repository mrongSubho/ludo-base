'use client';

import React, { useEffect, useState } from 'react';
import { DesktopTopBar } from './DesktopTopBar';
import { DesktopNavRail, type DesktopDrawerId, type DesktopWorkspaceId } from './DesktopNavRail';
import { setDeployModeTheme } from '@/lib/deployTheme';

const RAIL_COLLAPSED_STORAGE_KEY = 'ludo-desktop-rail-collapsed';

interface DesktopAppShellProps {
    appState: 'dashboard' | 'game' | 'spectating';
    activeWorkspace: DesktopWorkspaceId;
    activeDrawer: DesktopDrawerId;
    onSelectWorkspace: (workspace: DesktopWorkspaceId) => void;
    onToggleDrawer: (drawer: Exclude<DesktopDrawerId, null>) => void;
    onOpenProfileWorkspace?: (tab?: 'overview' | 'performance' | 'history') => void;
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
    liveArenaCount?: number;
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
    topNotices?: React.ReactNode;
    drawerContent?: React.ReactNode;
    children: React.ReactNode;
}

export function DesktopAppShell({
    appState,
    activeWorkspace,
    activeDrawer,
    onSelectWorkspace,
    onToggleDrawer,
    onOpenProfileWorkspace,
    onOpenSignIn,
    onReturnToLanding,
    isConnected,
    isGuest,
    finalAvatar,
    finalName,
    level,
    tier,
    coins,
    unreadCount,
    hasNotifications,
    liveArenaCount = 0,
    gameMode,
    matchType,
    wager,
    roomCode,
    spectators,
    matchConnectionStatus,
    teamAggregate,
    streamNode,
    onExitMatch,
    topNotices,
    drawerContent,
    children,
}: DesktopAppShellProps) {
    const [railCollapsed, setRailCollapsed] = useState(false);

    useEffect(() => {
        try {
            if (localStorage.getItem(RAIL_COLLAPSED_STORAGE_KEY) === '1') {
                setRailCollapsed(true);
            }
        } catch {
            /* ignore storage restrictions */
        }
    }, []);

    // Keep hub workspaces on signature 3077 cyan rather than leaking offline-practice green
    useEffect(() => {
        if (appState === 'dashboard' && activeWorkspace !== 'play') {
            setDeployModeTheme('arena');
        }
    }, [appState, activeWorkspace]);

    const toggleRailCollapsed = () => {
        setRailCollapsed((prev) => {
            const next = !prev;
            try {
                localStorage.setItem(RAIL_COLLAPSED_STORAGE_KEY, next ? '1' : '0');
            } catch {
                /* ignore */
            }
            return next;
        });
    };

    const inMatchOrSpectating = appState === 'game' || appState === 'spectating';

    return (
        <div className="desktop-app-shell">
            <DesktopTopBar
                appState={appState}
                activeWorkspace={activeWorkspace}
                activeDrawer={activeDrawer}
                onSelectWorkspace={onSelectWorkspace}
                onToggleDrawer={onToggleDrawer}
                onOpenProfileWorkspace={onOpenProfileWorkspace}
                onOpenSignIn={onOpenSignIn}
                onReturnToLanding={onReturnToLanding}
                isConnected={isConnected}
                isGuest={isGuest}
                finalAvatar={finalAvatar}
                finalName={finalName}
                level={level}
                tier={tier}
                coins={coins}
                unreadCount={unreadCount}
                hasNotifications={hasNotifications}
                gameMode={gameMode}
                matchType={matchType}
                wager={wager}
                roomCode={roomCode}
                spectators={spectators}
                matchConnectionStatus={matchConnectionStatus}
                teamAggregate={teamAggregate}
                streamNode={streamNode}
                onExitMatch={onExitMatch}
            />

            <div className="desktop-body-frame">
                <DesktopNavRail
                    activeWorkspace={activeWorkspace}
                    activeDrawer={activeDrawer}
                    inMatchOrSpectating={inMatchOrSpectating}
                    collapsed={railCollapsed}
                    onToggleCollapse={toggleRailCollapsed}
                    onSelectWorkspace={onSelectWorkspace}
                    onToggleDrawer={onToggleDrawer}
                    onReturnToLanding={onReturnToLanding}
                    liveArenaCount={liveArenaCount}
                />

                <main className="desktop-stage">
                    {topNotices && !inMatchOrSpectating && (
                        <div className="w-full max-w-[1480px] mx-auto px-6 pt-3 shrink-0 empty:hidden">
                            {topNotices}
                        </div>
                    )}
                    {children}
                </main>

                {drawerContent}
            </div>
        </div>
    );
}

export default DesktopAppShell;
