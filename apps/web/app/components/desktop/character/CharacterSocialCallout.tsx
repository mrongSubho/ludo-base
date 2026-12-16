'use client';

import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { PlayerColor } from '@3077/engine/types';
import { emoteById, isSafeEmoteAssetUrl, type EmoteEvent } from '@3077/tokens/emotes';
import type { ChatEvent } from '@3077/client/chat';
import { CyberSticker } from '../../emotes/CyberStickers';
import { ChatContent } from '../../EmojiPicker';
import { getEmoteGlyph } from '../../EmoteTray';

export interface CharacterSocialCalloutProps {
    playerName: string;
    color: PlayerColor;
    side: 'left' | 'right';
    size: 'flank' | 'commander';
    latestChat?: ChatEvent | null;
    latestEmote?: EmoteEvent | null;
}

const PURE_EMOJI_RE = /^[\p{Extended_Pictographic}\uFE0F\u200D\s]{1,10}$/u;

const EMOTE_BADGE_TONE: Record<string, string> = {
    oops: 'bg-negative/20 border-negative/60 text-negative',
    wow: 'bg-warn/20 border-warn/60 text-warn',
    thanks: 'bg-positive/20 border-positive/60 text-positive',
};

export function CharacterSocialCallout({
    playerName,
    color: _color,
    side,
    size,
    latestChat,
    latestEmote,
}: CharacterSocialCalloutProps) {
    const isLeft = side === 'left';
    const stickerPx = size === 'commander' ? 78 : 68;

    const hasAssetSticker = Boolean(
        latestEmote?.assetUrl && isSafeEmoteAssetUrl(latestEmote.assetUrl),
    );
    const isCyberOrbSticker = Boolean(latestEmote?.emoteId?.startsWith('cyber-orb-'));
    const rawCustom = latestEmote?.customText?.trim() ?? '';
    const isPureEmoji = Boolean(!hasAssetSticker && !isCyberOrbSticker && rawCustom && PURE_EMOJI_RE.test(rawCustom));
    const resolvedPhrase = latestEmote
        ? rawCustom || emoteById(latestEmote.emoteId)?.text || ''
        : '';

    return (
        <>
            {/* Expressive Full-Text Multi-Line Speech Bubble (zero ellipsis truncation) */}
            <AnimatePresence mode="wait">
                {latestChat && (
                    <motion.div
                        key={`chat-${latestChat.t}`}
                        initial={{ opacity: 0, scale: 0.88, y: 6, x: isLeft ? -10 : 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0, x: 0 }}
                        exit={{ opacity: 0, scale: 0.92, y: -4 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                        className={`character-speech-bubble ${
                            isLeft ? 'is-bubble-right' : 'is-bubble-left'
                        } ${size === 'commander' ? 'is-commander-bubble' : ''}`}
                        role="status"
                        aria-live="polite"
                    >
                        <span className="character-speech-accent" aria-hidden="true" />
                        <div className="character-speech-body">
                            <div className="character-speech-meta">
                                <span className="character-speech-sender">{playerName}</span>
                                {latestChat.audience === 'team' && (
                                    <span className="character-speech-team-pill">Team</span>
                                )}
                            </div>
                            <div className="character-speech-text">
                                <ChatContent value={latestChat.text} />
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Hero-Sized Emote / Sticker / Reaction Burst Beside Avatar */}
            <AnimatePresence mode="wait">
                {latestEmote && (hasAssetSticker || isCyberOrbSticker || isPureEmoji || resolvedPhrase) && (
                    <motion.div
                        key={`emote-${latestEmote.t}`}
                        initial={{ opacity: 0, scale: 0.65, y: 12 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.82, y: -10 }}
                        transition={{ type: 'spring', stiffness: 420, damping: 22 }}
                        className={`character-emote-float ${
                            isLeft ? 'is-emote-right' : 'is-emote-left'
                        } ${size === 'commander' ? 'is-commander-emote' : ''}`}
                        role="status"
                        aria-live="polite"
                    >
                        {hasAssetSticker && latestEmote.assetUrl ? (
                            <div className="character-emote-medallion">
                                <img
                                    src={latestEmote.assetUrl}
                                    alt={resolvedPhrase || 'Sticker emote'}
                                    width={stickerPx}
                                    height={stickerPx}
                                    className="character-emote-sticker-img"
                                    style={{ width: `${stickerPx}px`, height: `${stickerPx}px` }}
                                />
                            </div>
                        ) : isCyberOrbSticker ? (
                            <div className="character-emote-medallion">
                                <CyberSticker
                                    id={latestEmote.emoteId as Parameters<typeof CyberSticker>[0]['id']}
                                    size={stickerPx}
                                />
                            </div>
                        ) : isPureEmoji ? (
                            <div className="character-emote-medallion character-emote-emoji-burst">
                                <span
                                    className={`leading-none select-none ${
                                        size === 'commander' ? 'text-5xl' : 'text-4xl'
                                    }`}
                                >
                                    {rawCustom}
                                </span>
                            </div>
                        ) : (
                            <div className="character-emote-phrase">
                                <span
                                    className={`character-emote-glyph-orb ${
                                        EMOTE_BADGE_TONE[latestEmote.emoteId] ??
                                        'bg-accent-soft border-accent/55 text-accent'
                                    }`}
                                    aria-hidden="true"
                                >
                                    {getEmoteGlyph(latestEmote.emoteId)}
                                </span>
                                <span className="text-ludo-sm font-extrabold text-ink-strong leading-snug">
                                    {resolvedPhrase}
                                </span>
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </>
    );
}

export default CharacterSocialCallout;
