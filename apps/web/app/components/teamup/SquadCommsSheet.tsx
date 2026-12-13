'use client';

import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { LuSend } from 'react-icons/lu';
import type { ChatEvent } from '@3077/client/chat';
import type { PlayerColor } from '@3077/engine/types';
import { insertDraftEmote, retainChatDraftEmotes, type ChatDraftEmote } from '@3077/tokens/emotes';
import { EmojiPickerPopover, ChatContent } from '../EmojiPicker';
import { RichChatField } from '../RichChatField';
import { COLOR_DOT } from './teamupHelpers';

interface SquadCommsSheetProps {
    open: boolean;
    matchType: '1v1' | '2v2' | '4P';
    teamChatOnly: boolean;
    lobbyChats: Array<ChatEvent & { senderName?: string }>;
    chatDraft: string;
    chatDraftEmotes: ChatDraftEmote[];
    chatEmojiOpen: boolean;
    commsFeedRef: React.RefObject<HTMLDivElement | null>;
    resolveSenderName: (color: PlayerColor, actor?: string, senderName?: string) => string;
    onToggleTeamChat: () => void;
    onClose: () => void;
    onChatDraftChange: (v: string) => void;
    onChatDraftEmotesChange: (fn: (prev: ChatDraftEmote[]) => ChatDraftEmote[]) => void;
    onToggleEmoji: () => void;
    onCloseEmoji: () => void;
    onSendChat: () => void;
}

export function SquadCommsSheet({
    open,
    matchType,
    teamChatOnly,
    lobbyChats,
    chatDraft,
    chatDraftEmotes,
    chatEmojiOpen,
    commsFeedRef,
    resolveSenderName,
    onToggleTeamChat,
    onClose,
    onChatDraftChange,
    onChatDraftEmotesChange,
    onToggleEmoji,
    onCloseEmoji,
    onSendChat,
}: SquadCommsSheetProps) {
    return (
        <AnimatePresence>
            {open && (
                <motion.div
                    key="squad-comms-sheet"
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    role="dialog"
                    aria-label="Squad Comms"
                    className="squad-comms-sheet absolute bottom-0 inset-x-0 z-50 rounded-t-2xl border-t border-accent/35 bg-surface-panel/98 backdrop-blur-xl px-4 pt-3 pb-3.5 shadow-[0_-14px_34px_rgba(0,0,0,0.45)] flex flex-col gap-2"
                >
                    <div className="chat-sheet-head">
                        <span className="chat-sheet-dot" />
                        <span className="chat-sheet-title">Squad Comms</span>
                        {matchType === '2v2' && (
                            <button
                                type="button"
                                onClick={onToggleTeamChat}
                                className={`shrink-0 px-2 py-0.5 rounded-full border text-ludo-xs font-extrabold uppercase tracking-wider transition-colors ${
                                    teamChatOnly
                                        ? 'bg-accent/15 border-accent/45 text-accent'
                                        : 'bg-surface-recessed border-line-soft text-ink-muted'
                                }`}
                            >
                                {teamChatOnly ? 'Team' : 'All'}
                            </button>
                        )}
                        <button
                            type="button"
                            className="chat-sheet-x flex items-center justify-center shrink-0"
                            onClick={onClose}
                            aria-label="Close squad comms"
                        >
                            ×
                        </button>
                    </div>

                    <div
                        ref={commsFeedRef}
                        className="squad-comms-feed min-h-[56px] max-h-[136px] overflow-y-auto no-scrollbar flex flex-col gap-1.5 pr-1"
                    >
                        {lobbyChats.length === 0 ? (
                            <div className="py-3 flex items-center justify-center text-center text-ludo-xs text-ink-faint font-mono uppercase tracking-wider">
                                Squad comms ready · say hi to your squad
                            </div>
                        ) : (
                            lobbyChats.map((msg, idx) => (
                                <div key={`${msg.color}-${msg.t}-${idx}`} className="flex items-start gap-1.5 text-ludo-xs leading-snug min-w-0">
                                    <span
                                        className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
                                        style={{ background: COLOR_DOT[msg.color] || '#94a3b8' }}
                                    />
                                    <span className="font-extrabold text-ink-strong uppercase tracking-wide shrink-0">
                                        {resolveSenderName(msg.color, msg.actor, msg.senderName)}:
                                    </span>
                                    {msg.audience === 'team' && (
                                        <span className="px-1 py-px rounded bg-accent/15 text-accent font-extrabold uppercase shrink-0">
                                            Team
                                        </span>
                                    )}
                                    <span className="text-ink-muted min-w-0 break-words">
                                        <ChatContent value={msg.text} />
                                    </span>
                                </div>
                            ))
                        )}
                    </div>

                    <div className="flex items-center gap-1.5 pt-1.5 border-t border-line-soft/60 relative">
                        <RichChatField
                            value={chatDraft}
                            emotes={chatDraftEmotes}
                            onChange={(next) => {
                                onChatDraftChange(next);
                                onChatDraftEmotesChange((items) => retainChatDraftEmotes(next, items));
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    onSendChat();
                                } else if (e.key === 'Escape') {
                                    onClose();
                                }
                            }}
                            placeholder={teamChatOnly && matchType === '2v2' ? 'Message partner…' : 'Say hi to squad…'}
                            maxLength={80}
                            autoFocus
                            ariaLabel="Squad lobby chat"
                        />
                        <EmojiPickerPopover
                            open={chatEmojiOpen}
                            onToggle={onToggleEmoji}
                            onSelect={(emote) => {
                                onChatDraftChange(
                                    (() => {
                                        const next = insertDraftEmote(emote, chatDraft, chatDraftEmotes, 80, 120, 1);
                                        onChatDraftEmotesChange(() => next.emotes);
                                        return next.value;
                                    })(),
                                );
                                onCloseEmoji();
                            }}
                            label="Add emoji"
                        />
                        <button
                            type="button"
                            className="chat-composer-send shrink-0"
                            onClick={onSendChat}
                            disabled={!chatDraft.trim()}
                            aria-label="Send chat message"
                        >
                            <LuSend className="w-3.5 h-3.5" />
                        </button>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
