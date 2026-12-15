"use client";

import React, { useEffect, useState, useRef, useMemo } from 'react';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppSession } from '@/hooks/useAppSession';
import { describeSendFailure } from '@3077/web3/sendErrors';
import { useGuestWall } from '@/hooks/GuestWallContext';
import { TacticalChatComposer, TacticalMessageBubble } from '../TacticalChat';
import { PilotAvatar } from '../PilotAvatar';
import { encodeChatDraft, type ChatDraftEmote } from '@3077/tokens/emotes';
import { CloseReticleIcon, WarningHexIcon } from '../icons';
import {
    ModeGlyph,
    formatActivityText,
    type BroadcastData,
    type ChatMsg,
    type FeedItem,
    type LiveSearch,
} from './activityTypes';

export const UnifiedBroadcastFeed = ({ onOpenProfile, onJoin, data }: { onOpenProfile?: (address: string) => void; onJoin?: () => void; data: BroadcastData }) => {
    const { address: identityAddress, isGuest } = useCurrentUser();
    const { guard } = useGuestWall();
    const { peekAppSession, ensureAppSession } = useAppSession();
    const me = !isGuest && identityAddress ? identityAddress.toLowerCase() : '';
    const { chats, rooms, searches, activities, country } = data;

    const [matchesOnly, setMatchesOnly] = useState(false);
    const [localOnly, setLocalOnly] = useState(false);
    const [input, setInput] = useState('');
    const [emojiOpen, setEmojiOpen] = useState(false);
    const [inputEmotes, setInputEmotes] = useState<ChatDraftEmote[]>([]);
    const [cooldown, setCooldown] = useState(0);
    const [sendError, setSendError] = useState<string | null>(null);
    const [blockedWallets, setBlockedWallets] = useState<Set<string>>(() => new Set());
    const feedScrollRef = useRef<HTMLDivElement>(null);
    const shouldStickToBottomRef = useRef(true);

    useEffect(() => {
        const onOpenMatches = () => setMatchesOnly(true);
        window.addEventListener('open_live_matches', onOpenMatches);
        return () => window.removeEventListener('open_live_matches', onOpenMatches);
    }, []);

    useEffect(() => {
        if (!me) {
            setBlockedWallets(new Set());
            return;
        }
        const sid = peekAppSession();
        if (!sid) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(`/api/moderation/block?wallet=${encodeURIComponent(me)}`, {
                    headers: {
                        Authorization: `Bearer ${sid}`,
                        'x-session-id': sid,
                    },
                });
                if (!res.ok) return;
                const payload = await res.json();
                const list: string[] = Array.isArray(payload?.blocked)
                    ? payload.blocked
                    : Array.isArray(payload?.blockedWallets)
                      ? payload.blockedWallets
                      : Array.isArray(payload)
                        ? payload
                        : [];
                const normalized = list
                    .map((entry: unknown) => {
                        if (typeof entry === 'string') return entry.toLowerCase();
                        if (entry && typeof entry === 'object') {
                            const row = entry as { blocked_wallet?: string; wallet_address?: string; address?: string };
                            return (row.blocked_wallet || row.wallet_address || row.address || '').toLowerCase();
                        }
                        return '';
                    })
                    .filter(Boolean);
                if (!cancelled) setBlockedWallets(new Set(normalized));
            } catch {
                /* moderation list optional */
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [me, peekAppSession]);

    useEffect(() => {
        if (cooldown > 0) {
            const t = setTimeout(() => setCooldown(c => c - 1), 1000);
            return () => clearTimeout(t);
        }
    }, [cooldown]);

    const sendChat = async () => {
        const prevInput = input;
        const prevEmotes = inputEmotes;
        const text = encodeChatDraft(prevInput.trim(), prevEmotes).slice(0, 140);
        if (!text || cooldown > 0) return;
        if (!guard('dm')) return;
        const wallet = me;
        if (!wallet) return;
        const optimisticId = `opt-chat-${Date.now()}`;
        const optimisticMsg: ChatMsg = {
            id: optimisticId,
            sender_id: wallet,
            username: `User ${wallet.slice(0, 6).toUpperCase()}`,
            avatar_url: null,
            content: text,
            country,
            created_at: new Date().toISOString(),
        };
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('ludo-live-chat-optimistic', { detail: optimisticMsg }));
        }
        setInput('');
        setInputEmotes([]);
        setCooldown(10);
        try {
            const sid = peekAppSession() ?? (await ensureAppSession());
            const res = await fetch('/api/live-chat', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(sid ? { Authorization: `Bearer ${sid}`, 'x-session-id': sid } : {}),
                },
                body: JSON.stringify({ wallet, content: text, sessionId: sid ?? undefined }),
            });
            if (!res.ok) {
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('ludo-live-chat-optimistic-rollback', { detail: { id: optimisticId } }));
                }
                const err = await res.clone().json().catch(() => ({}));
                if (res.status === 429 && err.waitLeft) {
                    setCooldown(err.waitLeft);
                } else {
                    setCooldown(0);
                    setInput(prevInput);
                    setInputEmotes(prevEmotes);
                }
                const { message } = await describeSendFailure(res);
                setSendError(message);
            } else {
                const confirmed = (await res.json().catch(() => null)) as ChatMsg | null;
                if (confirmed?.id && typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('ludo-live-chat-optimistic-rollback', { detail: { id: optimisticId } }));
                    window.dispatchEvent(new CustomEvent('ludo-live-chat-optimistic', { detail: confirmed }));
                }
                setSendError(null);
            }
        } catch {
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('ludo-live-chat-optimistic-rollback', { detail: { id: optimisticId } }));
            }
            setCooldown(0);
            setInput(prevInput);
            setInputEmotes(prevEmotes);
            setSendError("Can't reach the game server. Check your connection and try again.");
        }
    };

    const joinRoom = (roomCode: string) => {
        window.dispatchEvent(new CustomEvent('join_party', {
            detail: { roomCode },
        }));
        onJoin?.();
    };

    const joinSearch = (s: LiveSearch) => {
        if (s.roomCode) {
            joinRoom(s.roomCode);
            return;
        }
        window.dispatchEvent(new CustomEvent('join_pool', {
            detail: { entryFee: s.wager, mode: s.gameMode, matchType: s.matchType },
        }));
        onJoin?.();
    };

    const items = useMemo(() => {
        const out: FeedItem[] = [];
        const meLower = me;
        for (const m of chats) {
            if ((m as ChatMsg).room_code) continue;
            const senderLower = (m.sender_id || '').toLowerCase();
            if (senderLower && blockedWallets.has(senderLower)) continue;
            const mineMsg = senderLower === meLower;
            if (matchesOnly) continue;
            if (localOnly && !mineMsg && (m.country || 'XX') !== country) continue;
            out.push({ key: `c-${m.id}`, ts: m.created_at ? new Date(m.created_at).getTime() : 0, kind: 'chat', msg: m });
        }
        for (const r of rooms) {
            if (r.senderId && r.senderId === meLower) continue;
            if (r.senderId && blockedWallets.has(r.senderId)) continue;
            if (localOnly && (r.country || 'XX') !== country) continue;
            out.push({ key: `r-${r.key}`, ts: r.createdAt, kind: 'room', room: r });
        }
        for (const s of searches) {
            if (s.playerId && blockedWallets.has(s.playerId.toLowerCase())) continue;
            out.push({ key: `s-${s.key}`, ts: s.createdAt, kind: 'search', search: s });
        }
        if (matchesOnly) {
            for (const a of activities) {
                out.push({ key: `a-${a.id}`, ts: a.created_at ? new Date(a.created_at).getTime() : 0, kind: 'activity', activity: a });
            }
        }
        out.sort((x, y) => x.ts - y.ts);
        return out;
    }, [chats, rooms, searches, activities, matchesOnly, localOnly, country, me, blockedWallets]);

    const lastItemKey = items[items.length - 1]?.key ?? '';

    useEffect(() => {
        const el = feedScrollRef.current;
        if (el && shouldStickToBottomRef.current) {
            el.scrollTop = el.scrollHeight;
        }
    }, [items.length, lastItemKey]);

    const handleFeedScroll = () => {
        const el = feedScrollRef.current;
        if (!el) return;
        shouldStickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
    };

    const emptyHint = matchesOnly
        ? (localOnly ? 'No live matches nearby right now.' : 'Quiet airwaves — rooms and searches land here live.')
        : (localOnly ? `No shouts from ${country} yet — be the first.` : 'No shouts yet — be the first.');

    return (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-5 pt-3 flex items-center justify-end gap-1.5">
                <button
                    type="button"
                    onClick={() => setLocalOnly(v => !v)}
                    aria-pressed={localOnly}
                    title={localOnly ? 'Show global feed' : 'Show only nearby'}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-ludo-xs font-extrabold uppercase tracking-widest transition-all border cursor-pointer ${localOnly ? 'bg-positive/20 text-positive border-positive/40' : 'bg-surface-panel text-ink-muted border-line-soft hover:text-ink-strong'}`}
                >
                    <span className={`w-1.5 h-1.5 rounded-full ${localOnly ? 'bg-positive hud-status-breath' : 'bg-line-strong'}`} />
                    Local{country !== 'XX' ? ` · ${country}` : ''}
                </button>
                <button
                    type="button"
                    onClick={() => setMatchesOnly(v => !v)}
                    aria-pressed={matchesOnly}
                    title={matchesOnly ? 'Show everything' : 'Show only matches'}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-ludo-xs font-extrabold uppercase tracking-widest transition-all border cursor-pointer ${matchesOnly ? 'bg-accent-soft text-accent border-accent/45' : 'bg-surface-panel text-ink-muted border-line-soft hover:text-ink-strong'}`}
                >
                    <span className={`w-1.5 h-1.5 rounded-full ${matchesOnly ? 'bg-accent hud-status-breath' : 'bg-line-strong'}`} />
                    Matches
                </button>
            </div>

            <div
                ref={feedScrollRef}
                onScroll={handleFeedScroll}
                className="flex-1 min-h-0 overflow-y-auto no-scrollbar pt-2 px-5 mb-2"
            >
                {items.length === 0 ? (
                    <div className="flex flex-col items-center justify-center text-center py-16 px-6">
                        <div className="w-16 h-16 rounded-3xl bg-surface-panel border border-line-soft flex items-center justify-center mb-4 text-ink-faint">
                            <ModeGlyph mode="classic" />
                        </div>
                        <h3 className="text-ink-strong font-extrabold text-ludo-md mb-1">Quiet airwaves</h3>
                        <p className="text-ink-muted text-ludo-xs max-w-[220px]">{emptyHint}</p>
                    </div>
                ) : (
                    <div className="flex flex-col gap-2 pb-2">
                        {items.map((it) => {
                            if (it.kind === 'room' && it.room) {
                                const r = it.room;
                                if (!r.open) {
                                    return (
                                        <div
                                            key={it.key}
                                            className="flex items-center gap-3 p-3 rounded-2xl border border-line-soft bg-surface-recessed backdrop-blur-md opacity-60"
                                        >
                                            <div className="w-10 h-10 rounded-full overflow-hidden bg-surface-panel border border-line-soft shrink-0 flex items-center justify-center">
                                                <PilotAvatar
                                                    avatarUrl={r.avatar}
                                                    name={r.hostName}
                                                    size="sm"
                                                    className="!w-full !h-full !border-0 !rounded-none !ring-0"
                                                />
                                            </div>
                                            <div className="flex-1 min-w-0 flex flex-col">
                                                <span className="text-ludo-md font-extrabold text-ink-strong truncate">{r.hostName}</span>
                                                <span className="text-ludo-xs font-bold text-ink-muted tabular-nums mt-0.5 truncate">
                                                    {r.content}
                                                </span>
                                            </div>
                                            <span className="shrink-0 px-2.5 py-1.5 rounded-xl bg-surface-panel border border-line-soft text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-ink-faint pointer-events-none">
                                                Over
                                            </span>
                                        </div>
                                    );
                                }
                                return (
                                    <button
                                        key={it.key}
                                        type="button"
                                        data-press="none"
                                        onClick={() => joinRoom(r.roomCode)}
                                        title={`Join ${r.hostName}'s room`}
                                        className="room-join-row flex items-center gap-3 p-3 rounded-2xl border border-accent/40 bg-accent-soft/50 backdrop-blur-md transition-all text-left w-full hover:bg-accent-soft hover:border-accent/65 cursor-pointer"
                                    >
                                        <div className="w-10 h-10 rounded-full overflow-hidden bg-surface-recessed border border-line-soft shrink-0 flex items-center justify-center">
                                            <PilotAvatar
                                                avatarUrl={r.avatar}
                                                name={r.hostName}
                                                size="sm"
                                                className="!w-full !h-full !border-0 !rounded-none !ring-0"
                                            />
                                        </div>
                                        <div className="flex-1 min-w-0 flex flex-col">
                                            <span className="text-ludo-md font-extrabold text-ink-strong truncate">{r.hostName}</span>
                                            <span className="text-ludo-xs font-bold text-ink-muted tabular-nums mt-0.5 truncate">
                                                {r.content}
                                            </span>
                                        </div>
                                        <span className="shrink-0 px-2.5 py-1.5 rounded-xl bg-accent text-accent-ink text-ludo-xs font-extrabold uppercase tracking-[0.15em] pointer-events-none">
                                            Join
                                        </span>
                                    </button>
                                );
                            }
                            if (it.kind === 'search' && it.search) {
                                const s = it.search;
                                if (s.roomCode && !s.started) {
                                    return (
                                        <button
                                            key={it.key}
                                            type="button"
                                            data-press="none"
                                            onClick={() => joinSearch(s)}
                                            title={`Join ${s.hostName}'s party`}
                                            className="room-join-row flex items-center gap-3 p-3 rounded-2xl border border-accent/40 bg-accent-soft/50 backdrop-blur-md transition-all text-left w-full hover:bg-accent-soft hover:border-accent/65 cursor-pointer"
                                        >
                                            <div className="w-10 h-10 rounded-full overflow-hidden bg-surface-recessed border border-line-soft shrink-0 flex items-center justify-center">
                                                <PilotAvatar
                                                    avatarUrl={s.avatar}
                                                    name={s.hostName}
                                                    size="sm"
                                                    className="!w-full !h-full !border-0 !rounded-none !ring-0"
                                                />
                                            </div>
                                            <div className="flex-1 min-w-0 flex flex-col">
                                                <span className="text-ludo-md font-extrabold text-ink-strong truncate">
                                                    {s.hostName}
                                                    <span className="ml-1.5 px-1.5 py-0.5 rounded-md bg-warn/15 border border-warn/40 text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-warn align-middle">
                                                        Party
                                                    </span>
                                                </span>
                                                <span className="text-ludo-xs font-bold text-ink-muted tabular-nums mt-0.5 truncate">
                                                    {s.matchType} · {s.gameMode} · {s.wager === 0 ? 'Free' : `${s.wager.toLocaleString()}`} · join
                                                </span>
                                            </div>
                                            <span className="shrink-0 px-2.5 py-1.5 rounded-xl bg-accent text-accent-ink text-ludo-xs font-extrabold uppercase tracking-[0.15em] pointer-events-none">
                                                Join
                                            </span>
                                        </button>
                                    );
                                }
                                return (
                                    <div
                                        key={it.key}
                                        className={`flex items-center gap-3 p-3 rounded-2xl border backdrop-blur-md transition-colors ${s.started ? 'bg-surface-recessed border-line-soft opacity-70' : 'bg-surface-panel border-line-soft hover:border-accent/40'}`}
                                    >
                                        <div className="w-10 h-10 rounded-full overflow-hidden bg-surface-recessed border border-line-soft shrink-0 flex items-center justify-center">
                                            <PilotAvatar
                                                avatarUrl={s.avatar}
                                                name={s.hostName}
                                                size="sm"
                                                className="!w-full !h-full !border-0 !rounded-none !ring-0"
                                            />
                                        </div>
                                        <div className="flex-1 min-w-0 flex flex-col">
                                            <span className="text-ludo-md font-extrabold text-ink-strong truncate">{s.hostName}</span>
                                            <span className="text-ludo-xs font-bold text-ink-muted tabular-nums mt-0.5 truncate">
                                                {s.matchType} · {s.gameMode} · {s.wager === 0 ? 'Free' : `${s.wager.toLocaleString()}`}
                                            </span>
                                        </div>
                                        {s.started ? (
                                            <span className="shrink-0 px-2.5 py-1.5 rounded-xl bg-surface-recessed border border-line-soft text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-ink-faint">
                                                Started
                                            </span>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => joinSearch(s)}
                                                className="shrink-0 px-4 py-2 rounded-xl bg-accent-soft border border-accent/40 text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-accent hover:bg-accent hover:text-accent-ink active:scale-95 transition-all cursor-pointer"
                                            >
                                                {s.roomCode ? 'Join Party' : 'Join'}
                                            </button>
                                        )}
                                    </div>
                                );
                            }
                            if (it.kind === 'activity' && it.activity) {
                                const activity = it.activity;
                                return (
                                    <div
                                        key={it.key}
                                        className="flex items-center gap-3 p-3 bg-surface-panel border border-line-soft rounded-2xl backdrop-blur-md"
                                    >
                                        <div className="w-8 h-8 rounded-full border border-line-soft overflow-hidden bg-surface-recessed shrink-0">
                                            <PilotAvatar
                                                avatarUrl={activity.actor?.avatar_url}
                                                name={activity.actor?.username || activity.actor_id.slice(0, 6)}
                                                size="xs"
                                                className="!w-full !h-full !border-0 !rounded-none !ring-0"
                                            />
                                        </div>
                                        <div className="flex flex-col min-w-0">
                                            <span className="text-ludo-md text-ink-strong truncate font-semibold">
                                                <span className="text-accent font-extrabold">
                                                    {activity.actor?.username || activity.actor_id.slice(0, 6)}
                                                </span>
                                                {' '}{formatActivityText(activity)}
                                            </span>
                                            <span className="text-ludo-xs text-ink-faint font-bold uppercase tracking-widest mt-0.5">
                                                {new Date(activity.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                            </span>
                                        </div>
                                    </div>
                                );
                            }
                            const m = it.msg!;
                            const mine = m.sender_id.toLowerCase() === me;
                            const mIsRoom = !!m.room_code;
                            const mRoomOpen = m.room_open !== false;
                            const joinable = mIsRoom && mRoomOpen && !mine;
                            return (
                                <TacticalMessageBubble
                                    key={it.key}
                                    isMine={mine}
                                    sender={mine ? 'You' : m.username || 'User'}
                                    meta={new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    content={m.content || '…'}
                                    dimmed={mIsRoom && !mRoomOpen}
                                    avatar={
                                        <button
                                            type="button"
                                            onClick={() => !mine && onOpenProfile?.(m.sender_id)}
                                            aria-label={mine ? 'Your avatar' : `Open ${m.username || 'user'} profile`}
                                            disabled={mine}
                                            className="w-8 h-8 rounded-full overflow-hidden bg-accent-soft border border-line-soft shrink-0 flex items-center justify-center disabled:cursor-default enabled:hover:scale-105 enabled:hover:ring-2 enabled:hover:ring-accent/60 transition-all"
                                        >
                                            <PilotAvatar
                                                avatarUrl={m.avatar_url}
                                                name={m.username || 'User'}
                                                size="xs"
                                                className="!w-full !h-full !border-0 !rounded-none !ring-0"
                                            />
                                        </button>
                                    }
                                    joinAction={joinable ? {
                                        title: m.room_code ? `Join room ${m.room_code}` : undefined,
                                        onClick: () => m.room_code && joinRoom(m.room_code),
                                    } : undefined}
                                    belowBubble={mIsRoom && !mRoomOpen ? (
                                        <span className="ml-2 px-1.5 py-0.5 rounded-md bg-surface-recessed text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-ink-muted align-middle">
                                            Over
                                        </span>
                                    ) : undefined}
                                />
                            );
                        })}
                    </div>
                )}
            </div>

            {sendError && (
                <div
                    role="alert"
                    className="mx-5 mb-1 flex items-start gap-2 rounded-lg border border-negative/40 bg-negative/10 px-3 py-2 text-ludo-sm leading-snug text-negative"
                >
                    <WarningHexIcon className="icon-sm shrink-0 mt-0.5" />
                    <span className="flex-1">{sendError}</span>
                    <button
                        type="button"
                        onClick={() => setSendError(null)}
                        aria-label="Dismiss"
                        className="shrink-0 text-negative hover:opacity-80"
                    >
                        <CloseReticleIcon className="icon-sm" />
                    </button>
                </div>
            )}

            <div className="px-4 pt-2.5 pb-3 border-t border-line-soft shrink-0 bg-surface-panel/50">
                <TacticalChatComposer
                    compact
                    value={input}
                    emotes={inputEmotes}
                    emojiOpen={emojiOpen}
                    onValueChange={setInput}
                    onEmotesChange={setInputEmotes}
                    onEmojiToggle={() => setEmojiOpen((value) => !value)}
                    onEmojiClose={() => setEmojiOpen(false)}
                    onSend={sendChat}
                    placeholder="Transmit broadcast message..."
                    ariaLabel="Message"
                    maxLength={140}
                    maxEncodedLength={140}
                    cooldown={cooldown}
                    showCounter
                />
            </div>
        </div>
    );
};
