"use client";

import React, { useEffect, useState, useRef } from 'react';
import { supabase } from '@3077/client/supabase';
import { useAccount } from 'wagmi';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppSession } from '@/hooks/useAppSession';
import { describeSendFailure } from '@3077/web3/sendErrors';
import { useGuestWall } from '@/hooks/GuestWallContext';
import { PanelChildTabs } from '../PanelTabs';
import { TacticalChatComposer, TacticalMessageBubble } from '../TacticalChat';
import { encodeChatDraft, type ChatDraftEmote } from '@3077/tokens/emotes';
import { resolveAvatarImageUrl } from '@3077/protocol/avatars';
import { CloseReticleIcon, WarningHexIcon } from '../icons';
import type { CScope, ChatMsg } from './activityTypes';

export const LiveChatPanel = ({ onOpenProfile, onJoin }: { onOpenProfile?: (address: string) => void; onJoin?: () => void }) => {
    const { address } = useAccount();
    const { address: identityAddress } = useCurrentUser();
    const { guard } = useGuestWall();
    const { peekAppSession, ensureAppSession } = useAppSession();
    const me = (address || '').toLowerCase();

    const [cscope, setCscope] = useState<CScope>('global');

    const [msgs, setMsgs] = useState<{ global: ChatMsg[]; local: ChatMsg[] }>({ global: [], local: [] });
    const visibleMsgs = msgs[cscope];
    const [input, setInput] = useState('');
    const [emojiOpen, setEmojiOpen] = useState(false);
    const [inputEmotes, setInputEmotes] = useState<ChatDraftEmote[]>([]);
    const [cooldown, setCooldown] = useState(0);
    const [sendError, setSendError] = useState<string | null>(null);
    const [country, setCountry] = useState('XX');
    const chatScrollRef = useRef<HTMLDivElement>(null);
    const blockedWalletsRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch('/api/geo');
                if (res.ok) {
                    const data = await res.json();
                    if (data.country) setCountry(data.country);
                }
            } catch {
                /* unknown — global only */
            }
        })();
    }, []);

    // T4-14-M2: Keep viewer's blocked wallet set synced so realtime inserts from blocked users are filtered out.
    useEffect(() => {
        const sid = peekAppSession();
        if (!sid) {
            blockedWalletsRef.current = new Set();
            return;
        }
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch('/api/social/moderation', {
                    headers: { Authorization: `Bearer ${sid}` },
                    cache: 'no-store',
                });
                if (!res.ok || cancelled) return;
                const data = (await res.json()) as { blocked?: Array<{ blocked_wallet?: string; wallet_address?: string } | string> };
                const next = new Set<string>();
                for (const item of data.blocked ?? []) {
                    const w = typeof item === 'string' ? item : item.blocked_wallet ?? item.wallet_address ?? '';
                    if (w) next.add(w.toLowerCase());
                }
                blockedWalletsRef.current = next;
                if (next.size > 0) {
                    setMsgs((prev) => ({
                        global: prev.global.filter((m) => !next.has(m.sender_id.toLowerCase())),
                        local: prev.local.filter((m) => !next.has(m.sender_id.toLowerCase())),
                    }));
                }
            } catch {
                /* best-effort block list sync */
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [me, peekAppSession]);

    useEffect(() => {
        const upsertMsg = (list: ChatMsg[], incoming: ChatMsg): ChatMsg[] => {
            const incomingSender = incoming.sender_id?.toLowerCase();
            const filtered = list.filter((x) => {
                if (x.id === incoming.id) return false;
                if (
                    incoming.room_code &&
                    x.room_code === incoming.room_code &&
                    x.sender_id?.toLowerCase() === incomingSender
                ) {
                    return false;
                }
                if (
                    String(x.id).startsWith('opt-') &&
                    x.sender_id?.toLowerCase() === incomingSender &&
                    x.content === incoming.content
                ) {
                    return false;
                }
                return true;
            });
            return [...filtered, incoming].slice(-20);
        };

        const onOptimistic = (ev: Event) => {
            const detail = (ev as CustomEvent<ChatMsg>).detail;
            if (!detail || !detail.content) return;
            setMsgs((prev) => ({
                global: upsertMsg(prev.global, detail),
                local: detail.country === country ? upsertMsg(prev.local, detail) : prev.local,
            }));
        };
        const onRollback = (ev: Event) => {
            const id = (ev as CustomEvent<{ id?: string }>).detail?.id;
            if (!id) return;
            setMsgs((prev) => ({
                global: prev.global.filter((x) => x.id !== id),
                local: prev.local.filter((x) => x.id !== id),
            }));
        };

        window.addEventListener('ludo-live-chat-optimistic', onOptimistic);
        window.addEventListener('ludo-live-chat-optimistic-rollback', onRollback);

        const channel = supabase
            .channel('live-broadcast-chat')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat' }, (payload) => {
                const m = payload.new as ChatMsg;
                if (m.sender_id && blockedWalletsRef.current.has(m.sender_id.toLowerCase())) return;
                setMsgs(prev => {
                    const next = { ...prev, global: upsertMsg(prev.global, m) };
                    if (m.country === country) {
                        next.local = upsertMsg(prev.local, m);
                    }
                    return next;
                });
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_chat' }, (payload) => {
                const m = payload.new as ChatMsg;
                if (m.sender_id && blockedWalletsRef.current.has(m.sender_id.toLowerCase())) return;
                setMsgs(prev => ({
                    global: upsertMsg(prev.global, m),
                    local: m.country === country ? upsertMsg(prev.local, m) : prev.local,
                }));
            })
            .subscribe();
        return () => {
            window.removeEventListener('ludo-live-chat-optimistic', onOptimistic);
            window.removeEventListener('ludo-live-chat-optimistic-rollback', onRollback);
            void supabase.removeChannel(channel);
        };
    }, [country]);

    useEffect(() => {
        if (cooldown > 0) {
            const t = setTimeout(() => setCooldown(c => c - 1), 1000);
            return () => clearTimeout(t);
        }
    }, [cooldown]);

    useEffect(() => {
        if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
        }
    }, [msgs]);

    const sendChat = async () => {
        const text = encodeChatDraft(input.trim(), inputEmotes).slice(0, 140);
        if (!text || cooldown > 0) return;
        if (!guard('dm')) return;
        const wallet = (identityAddress || '').toLowerCase();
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
        setMsgs((prev) => ({
            global: [...prev.global, optimisticMsg].slice(-20),
            local: [...prev.local, optimisticMsg].slice(-20),
        }));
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
                setMsgs((prev) => ({
                    global: prev.global.filter((x) => x.id !== optimisticId),
                    local: prev.local.filter((x) => x.id !== optimisticId),
                }));
                const err = await res.json().catch(() => ({}));
                if (res.status === 429 && err.waitLeft) setCooldown(err.waitLeft);
                const { message } = await describeSendFailure(res);
                setSendError(message);
            } else {
                const confirmed = (await res.json().catch(() => null)) as ChatMsg | null;
                if (confirmed?.id) {
                    setMsgs((prev) => ({
                        global: [...prev.global.filter((x) => x.id !== optimisticId && x.id !== confirmed.id), confirmed].slice(-20),
                        local: confirmed.country === country
                            ? [...prev.local.filter((x) => x.id !== optimisticId && x.id !== confirmed.id), confirmed].slice(-20)
                            : prev.local.filter((x) => x.id !== optimisticId),
                    }));
                }
                setSendError(null);
            }
        } catch {
            setMsgs((prev) => ({
                global: prev.global.filter((x) => x.id !== optimisticId),
                local: prev.local.filter((x) => x.id !== optimisticId),
            }));
            setSendError("Can't reach the game server. Check your connection and try again.");
        }
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-5 pt-2">
                <PanelChildTabs
                    ariaLabel="Chat scope"
                    value={cscope}
                    onPick={setCscope}
                    options={[
                        { value: 'global', label: 'global' },
                        {
                            value: 'local', label: 'local',
                            pill: (
                                <span className={`px-1.5 py-0.5 rounded-md text-ludo-xs font-mono ${cscope === 'local' ? 'bg-accent-soft text-accent' : 'bg-surface-recessed text-ink-faint'}`}>
                                    {country}
                                </span>
                            ),
                        },
                    ]}
                />
            </div>

            <div className="flex-1 min-h-0 mx-5 mb-3 mt-2 flex flex-col justify-between rounded-2xl bg-surface-recessed border border-line-soft p-3.5">
                <div ref={chatScrollRef} className="flex-1 min-h-0 overflow-y-auto no-scrollbar pr-1">
                    {visibleMsgs.length === 0 ? (
                        <div className="flex flex-col items-center justify-center text-center py-16 px-6">
                            <h3 className="text-ink-strong font-extrabold text-sm mb-1">Dead air</h3>
                            <p className="text-ink-muted text-xs max-w-[220px]">
                                {cscope === 'local' ? `No shouts from ${country} yet — be the first.` : 'No shouts yet — be the first.'}
                            </p>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2.5 pb-1">
                            {visibleMsgs.map((m) => {
                                const mine = m.sender_id.toLowerCase() === me;
                                const isRoom = !!m.room_code;
                                const roomOpen = m.room_open !== false;
                                const joinable = isRoom && roomOpen && !mine;
                                const joinRoom = () => {
                                    if (!m.room_code) return;
                                    window.dispatchEvent(new CustomEvent('join_party', {
                                        detail: { roomCode: m.room_code },
                                    }));
                                    onJoin?.();
                                };
                                return (
                                    <TacticalMessageBubble
                                        key={m.id}
                                        isMine={mine}
                                        sender={mine ? 'You' : m.username || 'User'}
                                        meta={new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                        content={m.content || '…'}
                                        dimmed={isRoom && !roomOpen}
                                        avatar={
                                            <button
                                                type="button"
                                                onClick={() => !mine && onOpenProfile?.(m.sender_id)}
                                                aria-label={mine ? 'Your avatar' : `Open ${m.username || 'user'} profile`}
                                                disabled={mine}
                                                className="w-8 h-8 rounded-full overflow-hidden bg-accent-soft border border-line-soft shrink-0 flex items-center justify-center disabled:cursor-default enabled:hover:scale-105 enabled:hover:ring-2 enabled:hover:ring-accent/60 transition-all"
                                            >
                                                {resolveAvatarImageUrl(m.avatar_url) ? (
                                                    <img loading="lazy" decoding="async" src={resolveAvatarImageUrl(m.avatar_url)!} alt="" aria-hidden className="w-full h-full object-cover pointer-events-none" width={96} height={96} />
                                                ) : (
                                                    <span className="text-ink-muted font-extrabold text-xs pointer-events-none">{(m.username?.[0] || 'U').toUpperCase()}</span>
                                                )}
                                            </button>
                                        }
                                        joinAction={joinable ? {
                                            title: `Join room ${m.room_code}`,
                                            onClick: joinRoom,
                                        } : undefined}
                                        belowBubble={isRoom && !roomOpen ? (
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
                        className="mt-2 flex items-start gap-2 rounded-lg border border-negative/40 bg-negative/10 px-3 py-2 text-ludo-sm leading-snug text-negative"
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

                <TacticalChatComposer
                    className="mt-3"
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
