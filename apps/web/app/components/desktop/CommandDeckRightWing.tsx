'use client';

import React, { useState, useEffect, useRef } from 'react';
import { CyberSticker, CyberStickerId } from '../emotes/CyberStickers';
import { ChatIcon, CloseReticleIcon, CombatLogIcon, StickerOrbIcon } from '../icons';

export interface CombatLogEvent {
    id: string;
    type: 'roll' | 'move' | 'capture' | 'power' | 'turn';
    message: string;
    time: number;
}

interface ChatMessage {
    id: string;
    text: string;
    sender: string;
    color?: string;
    audience?: 'all' | 'team';
    time: number;
}

interface CommandDeckRightWingProps {
    onSendChat?: (text: string, audience: 'all' | 'team') => void;
    onSendEmote?: (stickerId: string, glyph: string, assetUrl?: string) => void;
    playerCount?: string | number;
    isTeamMatch?: boolean;
    myColor?: string;
    combatEvents?: CombatLogEvent[];
    chatInputRef?: React.RefObject<HTMLInputElement | null>;
    focusChatNonce?: number;
    onCloseOverlay?: () => void;
    externalRightWing?: React.ReactNode;
}

const CYBER_STICKERS: ReadonlyArray<{
    id: CyberStickerId;
    label: string;
    code: string;
}> = [
    { id: 'cyber-orb-glitch', label: 'Glitch', code: 'GLITCH' },
    { id: 'cyber-orb-overheat', label: 'Overheat', code: 'HEAT' },
    { id: 'cyber-orb-laser-eyes', label: 'Laser', code: 'LASER' },
    { id: 'cyber-orb-smug', label: 'Smug', code: 'SMUG' },
    { id: 'cyber-orb-bounce', label: 'Bounce', code: 'SYNC' },
    { id: 'cyber-orb-blue-screen', label: 'Crash', code: 'BSOD' },
    { id: 'cyber-orb-diamond', label: 'Diamond', code: 'HOLD' },
    { id: 'cyber-orb-wave', label: 'Wave', code: 'WAVE' },
];

const QUICK_CALLOUTS = [
    'Good luck',
    'Defend home',
    'Focus leader',
    'Nice roll',
    'Well played',
    'Hold formation',
] as const;

export default function CommandDeckRightWing({
    onSendChat,
    onSendEmote,
    playerCount = '4P',
    isTeamMatch = false,
    myColor = 'blue',
    combatEvents: externalCombatEvents,
    chatInputRef,
    focusChatNonce = 0,
    onCloseOverlay,
    externalRightWing,
}: CommandDeckRightWingProps) {
    const [activeTab, setActiveTab] = useState<'chat' | 'log'>('chat');
    const [stickersOpen, setStickersOpen] = useState(false);
    const [chatDraft, setChatDraft] = useState('');
    const [teamOnly, setTeamOnly] = useState(false);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [localEvents, setLocalEvents] = useState<CombatLogEvent[]>([
        { id: 'init', type: 'turn', message: 'Match engine ready', time: Date.now() },
    ]);

    const messagesEndRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (focusChatNonce <= 0) return;
        setActiveTab('chat');
        const timer = window.setTimeout(() => chatInputRef?.current?.focus(), 40);
        return () => window.clearTimeout(timer);
    }, [focusChatNonce, chatInputRef]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    useEffect(() => {
        const handleChat = (ev: Event) => {
            const detail = (ev as CustomEvent).detail;
            if (!detail?.text) return;
            const evTime = typeof detail.t === 'number' ? detail.t : Date.now();
            const sender = detail.color || 'Operator';
            setMessages((prev) => {
                if (
                    prev.some(
                        (m) =>
                            m.time === evTime &&
                            m.text === detail.text &&
                            m.sender === sender,
                    )
                ) {
                    return prev;
                }
                return [
                    ...prev.slice(-40),
                    {
                        id: `${evTime}-${Math.random()}`,
                        text: detail.text,
                        sender,
                        color: detail.color,
                        audience: detail.audience || 'all',
                        time: evTime,
                    },
                ];
            });
        };

        const handleEmote = (ev: Event) => {
            const detail = (ev as CustomEvent).detail;
            if (!detail) return;
            const evTime = typeof detail.t === 'number' ? detail.t : Date.now();
            const actor = detail.color || 'Operator';
            const msg = `${actor} sent ${detail.customText || detail.emoteId || 'sticker'}`;
            setLocalEvents((prev) => {
                if (prev.some((e) => e.time === evTime && e.message === msg))
                    return prev;
                return [
                    ...prev.slice(-40),
                    {
                        id: `${evTime}-${Math.random()}`,
                        type: 'power',
                        message: msg,
                        time: evTime,
                    },
                ];
            });
        };

        window.addEventListener('ludo-chat', handleChat);
        window.addEventListener('ludo-emote', handleEmote);
        return () => {
            window.removeEventListener('ludo-chat', handleChat);
            window.removeEventListener('ludo-emote', handleEmote);
        };
    }, []);

    // Docked Spectator Broadcast & Prediction Desk
    if (externalRightWing) {
        return (
            <aside className="command-deck-wing-right">
                {onCloseOverlay && (
                    <div className="xl:hidden flex items-center justify-between px-3 py-2 border-b border-line-soft bg-surface-panel shrink-0">
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                            Broadcast Desk
                        </span>
                        <button
                            type="button"
                            onClick={onCloseOverlay}
                            aria-label="Close match comms"
                            className="h-7 px-2 rounded-lg border border-line-soft bg-surface-recessed text-ludo-xs font-mono font-bold text-ink-muted hover:text-ink-strong inline-flex items-center gap-1 cursor-pointer"
                        >
                            <CloseReticleIcon className="w-3.5 h-3.5" />
                            <span>Close</span>
                        </button>
                    </div>
                )}
                {externalRightWing}
            </aside>
        );
    }

    const combatEvents =
        externalCombatEvents && externalCombatEvents.length > 0
            ? externalCombatEvents
            : localEvents;

    const transmitChat = (text: string) => {
        const clean = text.trim();
        if (!clean) return;
        const audience = teamOnly ? 'team' : 'all';
        if (onSendChat) {
            onSendChat(clean, audience);
        } else {
            window.dispatchEvent(
                new CustomEvent('ludo-chat', {
                    detail: { text: clean, color: myColor, audience, t: Date.now() },
                }),
            );
        }
    };

    const handleSendMessage = (e?: React.FormEvent) => {
        e?.preventDefault();
        if (!chatDraft.trim()) return;
        transmitChat(chatDraft);
        setChatDraft('');
    };

    const handleTriggerSticker = (sticker: (typeof CYBER_STICKERS)[number]) => {
        const assetUrl = `/emotes/cyber-orb/${sticker.id.replace('cyber-orb-', 'orb-')}.svg`;
        if (onSendEmote) {
            onSendEmote(sticker.id, sticker.code, assetUrl);
        } else {
            window.dispatchEvent(
                new CustomEvent('ludo-emote', {
                    detail: {
                        emoteId: sticker.id,
                        assetUrl,
                        customText: sticker.label,
                        color: myColor,
                        t: Date.now(),
                    },
                }),
            );
        }
        setStickersOpen(false);
    };

    return (
        <aside className="command-deck-wing-right">
            {/* Sleek 2-Mode Header: Tactical Comms vs Combat Feed */}
            <div className="flex items-center justify-between px-3 py-2 border-b border-line-soft bg-surface-panel shrink-0">
                <div role="tablist" aria-label="Match sidebar" className="flex items-center gap-1">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'chat'}
                        onClick={() => setActiveTab('chat')}
                        className={`h-8 px-2.5 rounded-lg text-ludo-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            activeTab === 'chat'
                                ? 'bg-surface-recessed text-accent border border-line-strong'
                                : 'text-ink-muted hover:text-ink-strong border border-transparent'
                        }`}
                    >
                        <ChatIcon className="w-3.5 h-3.5" active={activeTab === 'chat'} />
                        <span>Comms</span>
                    </button>

                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'log'}
                        onClick={() => setActiveTab('log')}
                        className={`h-8 px-2.5 rounded-lg text-ludo-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                            activeTab === 'log'
                                ? 'bg-surface-recessed text-accent border border-line-strong'
                                : 'text-ink-muted hover:text-ink-strong border border-transparent'
                        }`}
                    >
                        <CombatLogIcon className="w-3.5 h-3.5" active={activeTab === 'log'} />
                        <span>Feed</span>
                        <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                            {combatEvents.length}
                        </span>
                    </button>
                </div>

                <div className="flex items-center gap-1.5">
                    <span className="hidden xl:inline-flex keycap-badge" title="Press C to focus chat">
                        C
                    </span>
                    {onCloseOverlay && (
                        <button
                            type="button"
                            onClick={onCloseOverlay}
                            aria-label="Close match comms"
                            className="xl:hidden w-7 h-7 rounded-lg border border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong inline-flex items-center justify-center cursor-pointer"
                        >
                            <CloseReticleIcon className="w-3.5 h-3.5" />
                        </button>
                    )}
                </div>
            </div>

            {activeTab === 'chat' ? (
                <div className="flex-1 min-h-0 flex flex-col justify-between overflow-hidden relative">
                    {/* Message Stream */}
                    <div className="flex-1 p-3 overflow-y-auto flex flex-col gap-2">
                        {messages.length === 0 ? (
                            <div className="h-full flex flex-col items-center justify-center text-center p-4 text-ink-faint text-ludo-xs">
                                <ChatIcon className="w-6 h-6 mb-2 text-ink-faint" />
                                <span className="font-semibold text-ink-muted">
                                    Match Channel Ready
                                </span>
                                <span className="mt-0.5">
                                    Send a tactical callout or sticker reaction.
                                </span>
                            </div>
                        ) : (
                            messages.map((m) => (
                                <div
                                    key={m.id}
                                    className="p-2.5 rounded-xl bg-surface-recessed border border-line-soft text-ludo-xs flex flex-col gap-0.5"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="font-bold uppercase tracking-wider text-accent font-mono">
                                            {m.sender}
                                        </span>
                                        {m.audience === 'team' && (
                                            <span className="px-1.5 py-0.5 rounded bg-surface-panel text-positive text-ludo-xs font-mono">
                                                ALLY
                                            </span>
                                        )}
                                    </div>
                                    <span className="text-ink-strong leading-relaxed break-words">
                                        {m.text}
                                    </span>
                                </div>
                            ))
                        )}
                        <div ref={messagesEndRef} />
                    </div>

                    {/* Inline Cyber-Orb Sticker Popover */}
                    {stickersOpen && (
                        <div className="mx-2.5 mb-1.5 p-2.5 rounded-xl bg-surface-panel border border-line-strong shadow-lg flex flex-col gap-2 z-20">
                            <div className="flex items-center justify-between">
                                <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                                    Cyber-Orb Stickers
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setStickersOpen(false)}
                                    className="text-ludo-xs font-mono text-ink-faint hover:text-ink-strong cursor-pointer"
                                >
                                    Close
                                </button>
                            </div>
                            <div className="grid grid-cols-4 gap-1.5">
                                {CYBER_STICKERS.map((s) => (
                                    <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => handleTriggerSticker(s)}
                                        className="p-1.5 rounded-lg bg-surface-recessed hover:bg-surface-hover border border-line-soft hover:border-accent flex flex-col items-center gap-1 transition-colors cursor-pointer"
                                        title={s.label}
                                    >
                                        <CyberSticker id={s.id} size={34} />
                                        <span className="text-ludo-xs font-mono text-ink-faint truncate w-full text-center">
                                            {s.label}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Quick Tactical Callouts */}
                    <div className="px-2.5 py-2 border-t border-line-soft bg-surface-panel/60 flex flex-wrap gap-1">
                        {QUICK_CALLOUTS.map((phrase) => (
                            <button
                                key={phrase}
                                type="button"
                                onClick={() => transmitChat(phrase)}
                                className="px-2 py-1 rounded-md bg-surface-recessed hover:bg-surface-hover border border-line-soft text-ludo-xs text-ink-muted hover:text-ink-strong transition-colors cursor-pointer"
                            >
                                {phrase}
                            </button>
                        ))}
                    </div>

                    {/* Composer */}
                    <form
                        onSubmit={handleSendMessage}
                        className="p-2.5 border-t border-line-soft bg-surface-panel flex flex-col gap-2"
                    >
                        {(isTeamMatch || playerCount === '2v2') && (
                            <div className="flex items-center justify-between text-ludo-xs font-mono">
                                <span className="text-ink-faint">CHANNEL</span>
                                <button
                                    type="button"
                                    onClick={() => setTeamOnly((prev) => !prev)}
                                    className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                                        teamOnly
                                            ? 'bg-positive/15 text-positive border-positive/45'
                                            : 'bg-surface-recessed text-ink-muted border-line-soft'
                                    }`}
                                >
                                    {teamOnly ? 'TEAM ONLY' : 'ALL PLAYERS'}
                                </button>
                            </div>
                        )}

                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                onClick={() => setStickersOpen((v) => !v)}
                                title="Send sticker"
                                aria-label="Send sticker"
                                aria-expanded={stickersOpen}
                                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                                    stickersOpen
                                        ? 'bg-surface-hover border-accent text-accent'
                                        : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong'
                                }`}
                            >
                                <StickerOrbIcon className="w-4 h-4" active={stickersOpen} />
                            </button>

                            <input
                                ref={chatInputRef}
                                type="text"
                                value={chatDraft}
                                onChange={(e) => setChatDraft(e.target.value)}
                                placeholder="Transmit comms…"
                                aria-label="Transmit match comms"
                                maxLength={100}
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                className="flex-1 min-w-0 h-9 bg-surface-recessed px-3 rounded-xl text-ludo-xs text-ink-strong placeholder:text-ink-faint font-mono border border-line-soft focus:outline-none focus:border-accent"
                            />

                            <button
                                type="submit"
                                disabled={!chatDraft.trim()}
                                className="h-9 px-3 rounded-xl text-ludo-xs uppercase tracking-wider font-bold bg-accent text-accent-ink hover:brightness-110 transition-opacity disabled:opacity-40 cursor-pointer shrink-0"
                            >
                                Send
                            </button>
                        </div>
                    </form>
                </div>
            ) : (
                <div className="flex-1 p-3 overflow-y-auto flex flex-col gap-1.5 font-mono text-ludo-xs">
                    {combatEvents.map((ev) => {
                        const dotTone =
                            ev.type === 'capture'
                                ? 'bg-negative'
                                : ev.type === 'power'
                                  ? 'bg-warn'
                                  : 'bg-accent';
                        return (
                            <div
                                key={ev.id}
                                className="p-2 rounded-lg bg-surface-recessed border border-line-soft flex items-start gap-2"
                            >
                                <span
                                    className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${dotTone}`}
                                    aria-hidden="true"
                                />
                                <span className="text-ink-muted leading-relaxed">
                                    {ev.message}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
        </aside>
    );
}
