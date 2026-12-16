'use client';

import React, { useEffect, useState } from 'react';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { GamePanelShell } from '../GamePanelShell';
import FriendsPanel from '../FriendsPanel';
import MessagesPanel from '../MessagesPanel';
import { TabCount } from '../PanelTabs';
import { SquadLinkIcon } from '../icons';

export type SocialHubTab = 'friends' | 'messages' | 'requests';

interface DesktopSocialHubProps {
    initialTab: SocialHubTab;
    selectedChatId: string | null;
    onSelectChat: (chatId: string | null) => void;
    onClose: () => void;
    onSpectate?: (roomCode: string) => void;
    onOpenProfile?: (address: string) => void;
    unreadCount?: number;
    notifCount?: number;
}

export function DesktopSocialHub({
    initialTab,
    selectedChatId,
    onSelectChat,
    onClose,
    onSpectate,
    onOpenProfile,
    unreadCount = 0,
    notifCount = 0,
}: DesktopSocialHubProps) {
    const [leftTab, setLeftTab] = useState<SocialHubTab>(initialTab);

    useEffect(() => {
        setLeftTab(initialTab);
    }, [initialTab]);

    const tabs: ReadonlyArray<{ id: SocialHubTab; label: string; badge?: number }> = [
        { id: 'friends', label: 'Friends' },
        { id: 'messages', label: 'Messages', badge: unreadCount > 0 ? unreadCount : undefined },
        { id: 'requests', label: 'Requests', badge: notifCount > 0 ? notifCount : undefined },
    ];

    return (
        <GamePanelShell
            scopeClass="ludo-social-hub-scope"
            desktopMode="drawer"
            drawerWidthPx={780}
            kicker="// SOCIAL & COMMS"
            hideOrbs
            bodyScroll={false}
            onClose={onClose}
            title={
                <span className="inline-flex items-center gap-2">
                    <span className="w-7 h-7 rounded-xl bg-accent-soft border border-accent/40 flex items-center justify-center text-accent shrink-0">
                        <SquadLinkIcon className="w-4 h-4" active />
                    </span>
                    <span>Social Hub</span>
                </span>
            }
            subtitle={
                <span className="inline-flex items-center gap-2 font-mono uppercase tracking-[0.14em]">
                    <span>Squads · Live E2E Comms</span>
                    {unreadCount > 0 && (
                        <>
                            <span className="text-ink-faint" aria-hidden="true">·</span>
                            <span className="text-accent font-bold tabular-nums">{unreadCount} unread</span>
                        </>
                    )}
                </span>
            }
        >
            <div className="desktop-social-split">
                {/* Left Directory & Conversation List Pane */}
                <div className="desktop-social-left">
                    <div
                        role="tablist"
                        aria-label="Social hub sections"
                        className="px-3 pt-2 border-b border-line-soft flex items-center gap-1 shrink-0"
                    >
                        {tabs.map((tab) => {
                            const active = leftTab === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    onClick={() => {
                                        getSoundEngine().play('ui_select');
                                        setLeftTab(tab.id);
                                    }}
                                    className={`relative px-2.5 py-2 text-ludo-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                        active
                                            ? 'text-ink-strong'
                                            : 'text-ink-muted hover:text-ink-strong'
                                    }`}
                                >
                                    <span>{tab.label}</span>
                                    {tab.badge !== undefined && (
                                        <TabCount active={active}>{tab.badge}</TabCount>
                                    )}
                                    {active && (
                                        <span className="absolute left-1.5 right-1.5 bottom-0 h-0.5 rounded-full bg-accent" />
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {leftTab === 'messages' ? (
                        <MessagesPanel
                            desktopEmbedded="list"
                            externalChatId={selectedChatId}
                            onSelectChat={onSelectChat}
                            onOpenProfile={onOpenProfile}
                            onClose={onClose}
                        />
                    ) : (
                        <FriendsPanel
                            desktopEmbedded
                            initialMainTab={leftTab === 'requests' ? 'requests' : 'social'}
                            activeChatId={selectedChatId}
                            onDM={(friendId) => {
                                onSelectChat(friendId);
                            }}
                            onSpectate={onSpectate}
                            onOpenProfile={onOpenProfile}
                            onClose={onClose}
                        />
                    )}
                </div>

                {/* Right Live Encrypted DM Thread Pane */}
                <div className="desktop-social-right">
                    <MessagesPanel
                        desktopEmbedded="thread"
                        externalChatId={selectedChatId}
                        onSelectChat={onSelectChat}
                        onOpenProfile={onOpenProfile}
                        onClose={onClose}
                    />
                </div>
            </div>
        </GamePanelShell>
    );
}

export default DesktopSocialHub;
