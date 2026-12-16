'use client';

import React, { useState } from 'react';
import type { PlayerColor } from '@3077/engine/types';
import {
    CYBER_ORB_PACK,
    createEmoteEvent,
    type EmoteEvent,
    type ProjectileId,
} from '@3077/tokens/emotes';
import { EmoteTray } from '../../EmoteTray';
import { Button } from '../../Button';
import { ChatIcon, QuickDeployIcon, StickerOrbIcon } from '../../icons';
import type { ShowcaseSocialFeed } from './showcaseTypes';

interface LiveTableCommsBarProps {
    mode: 'online-matched' | 'squad';
    matchType: '1v1' | '2v2' | '4P';
    social: ShowcaseSocialFeed;
    opponents: { color: PlayerColor; name: string }[];
    lockInSecondsLeft?: number | null;
    onEnterNow?: () => void;
}

const QUICK_STICKER_IDS = ['cyber-orb-wave', 'cyber-orb-smug', 'cyber-orb-glitch'] as const;

export function LiveTableCommsBar({
    mode,
    matchType,
    social,
    opponents,
    lockInSecondsLeft,
    onEnterNow,
}: LiveTableCommsBarProps) {
    const [inlineDraft, setInlineDraft] = useState('');

    const quickStickers = CYBER_ORB_PACK.items.filter((item) =>
        (QUICK_STICKER_IDS as readonly string[]).includes(item.id),
    );

    const fireQuickGlhf = () => {
        const ev = createEmoteEvent('gl', social.myColor);
        social.onSendEmote(ev);
    };

    const fireQuickSticker = (assetUrl: string, label: string) => {
        const ev: EmoteEvent = {
            emoteId: 'custom',
            color: social.myColor,
            customText: label,
            assetUrl,
            t: Date.now(),
        };
        social.onSendEmote(ev);
    };

    const handleInlineSend = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = inlineDraft.trim();
        if (!trimmed) return;
        social.onSendQuickChat(trimmed);
        setInlineDraft('');
    };

    if (mode === 'online-matched') {
        return (
            <div className="flex flex-wrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-panel/92 border border-line-strong backdrop-blur-md shadow-lg">
                <button
                    type="button"
                    onClick={fireQuickGlhf}
                    className="h-7 px-2.5 rounded-full bg-accent-soft border border-accent/40 text-accent hover:bg-accent hover:text-accent-ink text-ludo-xs font-mono font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
                >
                    GLHF
                </button>

                {quickStickers.map((st) =>
                    st.assetUrl ? (
                        <button
                            key={st.id}
                            type="button"
                            onClick={() => fireQuickSticker(st.assetUrl!, st.label)}
                            title={`Send ${st.label} sticker`}
                            aria-label={`Send ${st.label} sticker`}
                            className="w-7 h-7 rounded-full bg-surface-recessed border border-line-soft hover:border-accent/55 flex items-center justify-center transition-transform hover:scale-110 cursor-pointer"
                        >
                            <img src={st.assetUrl} alt={st.label} width={20} height={20} className="w-5 h-5 object-contain" />
                        </button>
                    ) : null,
                )}

                <EmoteTray
                    myColor={social.myColor}
                    onEmote={social.onSendEmote}
                    opponents={opponents}
                    onThrowProjectile={(projId: ProjectileId, toColor: PlayerColor) =>
                        social.onThrowProjectile(projId, toColor)
                    }
                    triggerIcon={<StickerOrbIcon className="w-3.5 h-3.5" />}
                    triggerClassName="!h-7 !px-2.5 !rounded-full !text-ludo-xs"
                />

                {onEnterNow && (
                    <>
                        <span className="w-px h-4 bg-line-soft mx-0.5" aria-hidden="true" />
                        <Button
                            variant="primary"
                            size="sm"
                            leftIcon={<QuickDeployIcon className="w-3.5 h-3.5" active />}
                            onClick={onEnterNow}
                            className="!h-7 !px-3 !rounded-full text-ludo-xs font-mono font-bold tabular-nums"
                        >
                            {lockInSecondsLeft !== null && lockInSecondsLeft !== undefined
                                ? `Enter Now (${lockInSecondsLeft}s)`
                                : 'Enter Now'}
                        </Button>
                    </>
                )}
            </div>
        );
    }

    // ── Live Squad Comms & Reactions Dock ────────────────────────────────────
    return (
        <div className="w-full max-w-[520px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-surface-panel/92 border border-line-strong backdrop-blur-md shadow-lg">
            {matchType === '2v2' && (
                <button
                    type="button"
                    onClick={social.onToggleTeamChat}
                    title={social.teamChatOnly ? 'Switch to All Squad chat' : 'Switch to Team-Only chat'}
                    className={`h-8 px-2 rounded-xl border text-ludo-xs font-mono font-bold uppercase tracking-wider shrink-0 transition-colors cursor-pointer ${
                        social.teamChatOnly
                            ? 'bg-accent-soft border-accent/45 text-accent'
                            : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong'
                    }`}
                >
                    {social.teamChatOnly ? 'Team' : 'All'}
                </button>
            )}

            <form onSubmit={handleInlineSend} className="flex-1 flex items-center gap-1.5 min-w-0">
                <input
                    type="text"
                    value={inlineDraft}
                    onChange={(e) => setInlineDraft(e.target.value)}
                    maxLength={80}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={
                        matchType === '2v2' && social.teamChatOnly
                            ? 'Message teammate…'
                            : 'Message squad…'
                    }
                    aria-label="Squad room chat message"
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-surface-recessed border border-line-soft focus:border-accent focus:outline-none text-ludo-xs text-ink-strong placeholder:text-ink-faint"
                />
                <button
                    type="submit"
                    disabled={!inlineDraft.trim()}
                    className="h-8 px-2.5 rounded-xl bg-accent text-accent-ink text-ludo-xs font-semibold shrink-0 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed transition-opacity"
                >
                    Send
                </button>
            </form>

            <span className="w-px h-4 bg-line-soft shrink-0" aria-hidden="true" />

            <EmoteTray
                myColor={social.myColor}
                onEmote={social.onSendEmote}
                opponents={opponents}
                onThrowProjectile={(projId: ProjectileId, toColor: PlayerColor) =>
                    social.onThrowProjectile(projId, toColor)
                }
                triggerIcon={<StickerOrbIcon className="w-3.5 h-3.5" />}
                triggerClassName="!h-8 !px-2.5 !rounded-xl !text-ludo-xs"
            />

            <button
                type="button"
                onClick={social.onToggleComms}
                aria-expanded={social.commsOpen}
                aria-label="Toggle full squad chat history"
                className={`relative h-8 px-2.5 rounded-xl border inline-flex items-center gap-1 text-ludo-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                    social.commsOpen
                        ? 'bg-accent-soft border-accent/45 text-accent'
                        : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong'
                }`}
            >
                <ChatIcon className="w-3.5 h-3.5" active={social.commsOpen} />
                <span>Log</span>
                {social.unreadChat && !social.commsOpen && (
                    <span className="w-1.5 h-1.5 rounded-full bg-accent desktop-live-dot" />
                )}
            </button>
        </div>
    );
}
