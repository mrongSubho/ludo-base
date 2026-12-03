'use client';

import React from 'react';
import { Button } from '../Button';
import { PanelTabs } from '../PanelTabs';
import { PilotAvatar } from '../PilotAvatar';
import { ThinkingOrb } from '../ThinkingOrb';
import { CheckGlyphIcon, CloseReticleIcon } from '../icons';
import { LinkIcon, type OnlinePlayer } from './teamupHelpers';

interface InvitePopupSheetProps {
    invitePopup: { role: 'teammate' | 'opponent'; seat: number } | null;
    roomCodeValue: string;
    copiedKey: string | null;
    ftab: 'social' | 'global';
    friendsList: OnlinePlayer[];
    isLoadingFriends: boolean;
    globalOnline: OnlinePlayer[];
    loadingOnline: boolean;
    onlineHasMore: boolean;
    onlinePage: number;
    inviteLinkFor: (seat?: number) => string;
    rankOf: (f: OnlinePlayer) => number;
    inviteStateFor: (wallet?: string) => { label: string; disabled: boolean };
    onClose: () => void;
    onCopyText: (text: string, key: string) => void;
    onPickTab: (tab: 'social' | 'global') => void;
    onInvite: (f: OnlinePlayer) => void;
    onLoadMoreOnline: (page: number) => void;
}

export function InvitePopupSheet({
    invitePopup,
    roomCodeValue,
    copiedKey,
    ftab,
    friendsList,
    isLoadingFriends,
    globalOnline,
    loadingOnline,
    onlineHasMore,
    onlinePage,
    inviteLinkFor,
    rankOf,
    inviteStateFor,
    onClose,
    onCopyText,
    onPickTab,
    onInvite,
    onLoadMoreOnline,
}: InvitePopupSheetProps) {
    if (!invitePopup) return null;

    const pool = (ftab === 'social' ? friendsList : globalOnline) as OnlinePlayer[];
    const visible = pool.filter((f) => rankOf(f) < 2).sort((a, b) => rankOf(a) - rankOf(b));
    const isLoading = ftab === 'global' ? loadingOnline && globalOnline.length === 0 : isLoadingFriends;

    return (
        <div className="absolute inset-0 z-30 flex flex-col justify-end">
            <div
                className="absolute inset-0 bg-surface-page/75 backdrop-blur-[2px]"
                onClick={onClose}
                aria-hidden
            />
            <div className="relative mx-3 mb-3 rounded-3xl border border-line-strong bg-surface-panel backdrop-blur-xl p-4 flex flex-col gap-2.5 max-h-[78%] shadow-2xl animate-in slide-in-from-bottom-4 duration-200">
                <div className="flex items-center justify-between">
                    <span className="text-ludo-sm font-extrabold uppercase tracking-[0.2em] text-ink-strong">
                        Invite {invitePopup.role === 'teammate' ? 'Partner' : 'Rival'}
                        <span className="ml-2 px-1.5 py-0.5 rounded-md bg-surface-recessed border border-line-soft text-ludo-xs text-ink-muted">
                            Seat {invitePopup.seat + 1}
                        </span>
                    </span>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={onClose}
                        aria-label="Close invite sheet"
                        className="h-8 w-8 rounded-full p-0 justify-center"
                        leftIcon={<CloseReticleIcon className="icon-sm" />}
                    />
                </div>
                {roomCodeValue && (
                    <button
                        onClick={() => onCopyText(inviteLinkFor(invitePopup.seat), 'popup-link')}
                        className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-accent-soft border border-accent/30 hover:bg-accent/20 transition-all"
                    >
                        <span className="text-ludo-xs font-extrabold text-accent uppercase tracking-widest truncate">
                            {inviteLinkFor(invitePopup.seat)}
                        </span>
                        {copiedKey === 'popup-link' ? (
                            <CheckGlyphIcon className="w-4 h-4 text-positive shrink-0 ml-2" />
                        ) : (
                            <LinkIcon className="w-4 h-4 text-accent shrink-0 ml-2" />
                        )}
                    </button>
                )}
                {roomCodeValue && (
                    <button
                        onClick={() => onCopyText(inviteLinkFor(), 'popup-room-link')}
                        className="-mt-1 text-ludo-xs font-bold text-ink-faint hover:text-accent tracking-wide transition-colors"
                    >
                        {copiedKey === 'popup-room-link' ? 'Room link copied!' : 'Copy room link instead — fills any open seat'}
                    </button>
                )}
                <PanelTabs
                    value={ftab}
                    onPick={onPickTab}
                    options={[
                        { value: 'social', label: `Social (${friendsList.filter((f) => rankOf(f) < 2).length})` },
                        { value: 'global', label: `Global (${globalOnline.length}${onlineHasMore ? '+' : ''})` },
                    ]}
                />
                <div className="flex-1 min-h-[140px] overflow-y-auto overscroll-contain no-scrollbar flex flex-col gap-2 pb-1">
                    {isLoading ? (
                        <div className="py-8 flex items-center justify-center">
                            <ThinkingOrb state="searching" size={32} tone="accent" label="Loading players" />
                        </div>
                    ) : visible.length > 0 ? (
                        visible.map((f, i) => {
                            const inv = inviteStateFor(f.wallet_address);
                            const displayName = (f.username && !f.username.startsWith('0x'))
                                ? f.username
                                : `User ${f.wallet_address.slice(-4).toUpperCase()}`;
                            return (
                                <div key={f.wallet_address || i} className="flex items-center justify-between p-3 rounded-2xl bg-surface-recessed border border-line-soft hover:border-accent/40 transition-colors group">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <PilotAvatar
                                            avatarUrl={f.avatar_url}
                                            name={displayName}
                                            size="sm"
                                            className="!rounded-xl border border-line-soft shrink-0"
                                        />
                                        <div className="flex flex-col min-w-0">
                                            <span className="text-xs font-bold text-ink-strong uppercase tracking-tight truncate">
                                                {displayName}
                                            </span>
                                            <span className={`text-ludo-xs font-extrabold uppercase tracking-widest ${rankOf(f) === 0 ? 'text-positive' : 'text-warn'}`}>
                                                {rankOf(f) === 0 ? 'ONLINE · FREE TO PLAY' : 'IN MATCH'}
                                            </span>
                                        </div>
                                    </div>
                                    <button
                                        disabled={inv.disabled}
                                        onClick={() => onInvite(f)}
                                        className={`shrink-0 ml-2 min-w-[72px] px-3 py-2 rounded-xl text-ludo-xs font-extrabold uppercase transition-all tabular-nums ${inv.disabled
                                            ? inv.label === 'Max invites'
                                                ? 'bg-negative/15 border border-negative/40 text-negative cursor-default'
                                                : 'bg-warn/15 border border-warn/40 text-warn cursor-default'
                                            : 'bg-surface-panel border border-line-soft text-ink-strong hover:bg-accent hover:text-accent-ink'}`}
                                    >
                                        {inv.label}
                                    </button>
                                </div>
                            );
                        })
                    ) : (
                        <div className="py-6 flex flex-col items-center justify-center gap-1.5 text-center">
                            <span className="text-ludo-xs font-extrabold uppercase tracking-widest text-ink-muted">
                                {ftab === 'global' ? 'No players online' : 'No friends online'}
                            </span>
                            <span className="text-ludo-xs font-bold text-ink-faint max-w-[240px]">
                                Only live players list here — free first, in-match second. Share the seat link above instead.
                            </span>
                        </div>
                    )}
                    {ftab === 'global' && loadingOnline && globalOnline.length > 0 && (
                        <div className="py-3 flex items-center justify-center">
                            <ThinkingOrb state="searching" size={20} label="Loading more players" />
                        </div>
                    )}
                    {ftab === 'global' && onlineHasMore && !loadingOnline && (
                        <Button
                            variant="secondary"
                            fullWidth
                            onClick={() => onLoadMoreOnline(onlinePage + 1)}
                            className="mt-1 tracking-[0.18em] uppercase"
                        >
                            Show more online players
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
}
