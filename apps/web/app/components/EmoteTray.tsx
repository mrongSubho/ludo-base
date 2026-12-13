"use client";

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { PlayerColor } from '@3077/engine/types';
import { EmojiPackGrid, useEmojiPacks } from './EmojiPicker';
import {
    PRESET_EMOTES,
    PROJECTILES,
    createEmoteEvent,
    isEmoteId,
    type EmoteEvent,
    type EmoteId,
    type ProjectileId,
} from '@3077/tokens/emotes';

import type { ReactNode } from 'react';

interface EmoteTrayProps {
    myColor: PlayerColor;
    onEmote: (event: EmoteEvent) => void;
    opponents?: { color: PlayerColor; name: string }[];
    onThrowProjectile?: (projectileId: ProjectileId, toColor: PlayerColor) => void;
    disabled?: boolean;
    triggerClassName?: string;
    triggerIcon?: ReactNode;
    onOpenChange?: (open: boolean) => void;
}

/**
 * G5 — preset emote tray + floating phrases over seats.
 * No voice. No free-text (keeps moderation trivial).
 */
export function EmoteTray({
    myColor,
    onEmote,
    opponents = [],
    onThrowProjectile,
    disabled,
    triggerClassName = '',
    triggerIcon,
    onOpenChange,
}: EmoteTrayProps) {
    const [open, setOpen] = useState(false);
    const [tab, setTab] = useState<'text' | 'throw' | string>('text');
    const [targetColor, setTargetColor] = useState<PlayerColor | null>(null);
    const packs = useEmojiPacks();
    const [custom, setCustom] = useState(['', '']);
    const [editingSlot, setEditingSlot] = useState<number | null>(null);
    const [draft, setDraft] = useState('');

    useEffect(() => {
        try {
            const saved = window.localStorage.getItem('ludo-custom-emotes');
            if (saved) {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed)) setCustom([String(parsed[0] ?? '').slice(0, 32), String(parsed[1] ?? '').slice(0, 32)]);
            }
        } catch {
            // Ignore malformed local preferences and use empty slots.
        }
    }, []);

    const saveCustom = (slot: number) => {
        const value = draft.trim().slice(0, 32);
        if (!value) return;
        const next = custom.map((item, index) => index === slot ? value : item);
        setCustom(next);
        window.localStorage.setItem('ludo-custom-emotes', JSON.stringify(next));
        setEditingSlot(null);
        setDraft('');
    };

    return (
        <div className={`emote-tray ${triggerClassName ? 'w-full' : ''}`}>
            <button
                type="button"
                className={`match-foot-pill ${open ? 'on' : ''} ${triggerClassName}`.trim()}
                onClick={() => {
                    const next = !open;
                    setOpen(next);
                    onOpenChange?.(next);
                }}
                aria-expanded={open}
                aria-label="Emotes"
                disabled={disabled}
            >
                {triggerIcon}
                <span>Emotes</span>
            </button>
            <AnimatePresence>
                {open && (
                    <motion.div
                        className="emote-sheet board-sheet"
                        initial={{ opacity: 0, y: 14, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.98 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    >
                        <div className="emote-sheet-head">
                            <span className="chat-sheet-dot" />
                            <span className="chat-sheet-title">Quick reactions</span>
                            <button
                                type="button"
                                className="chat-sheet-x"
                                aria-label="Close emotes"
                                onClick={() => {
                                    setOpen(false);
                                    onOpenChange?.(false);
                                }}
                            >
                                ×
                            </button>
                        </div>
                        <div className="emote-tabs" role="tablist">
                            <button className={tab === 'text' ? 'active' : ''} onClick={() => setTab('text')} role="tab">Text</button>
                            {opponents.length > 0 && onThrowProjectile && (
                                <button className={tab === 'throw' ? 'active' : ''} onClick={() => setTab('throw')} role="tab">Throw</button>
                            )}
                            <div className="emote-pack-tabs-inline">
                                {packs.map((pack) => (
                                    <button key={pack.id} className={tab === pack.id ? 'active' : ''} onClick={() => setTab(pack.id)} role="tab" aria-label={pack.name}>{pack.tabGlyph}</button>
                                ))}
                            </div>
                        </div>
                        {tab === 'throw' && opponents.length > 0 && onThrowProjectile ? (
                            <div className="space-y-2 p-2">
                                {opponents.length > 1 && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {opponents.map((opp) => {
                                            const selectedColor =
                                                targetColor && opponents.some((o) => o.color === targetColor)
                                                    ? targetColor
                                                    : opponents[0].color;
                                            const active = selectedColor === opp.color;
                                            return (
                                                <button
                                                    key={opp.color}
                                                    type="button"
                                                    onClick={() => setTargetColor(opp.color)}
                                                    className={`px-2 py-1 rounded-lg text-ludo-xs font-mono font-bold border transition-colors ${
                                                        active
                                                            ? 'bg-accent-soft border-accent text-accent'
                                                            : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong'
                                                    }`}
                                                >
                                                    {opp.name}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                                <div className="emote-sheet-grid">
                                    {PROJECTILES.map((proj) => {
                                        const effectiveTarget =
                                            targetColor && opponents.some((o) => o.color === targetColor)
                                                ? targetColor
                                                : opponents[0].color;
                                        return (
                                            <button
                                                key={proj.id}
                                                type="button"
                                                className="emote-sheet-option"
                                                onClick={() => {
                                                    onThrowProjectile(proj.id, effectiveTarget);
                                                    setOpen(false);
                                                }}
                                            >
                                                <span className="emote-option-glyph" aria-hidden="true">{proj.badge}</span>
                                                <span>{proj.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ) : tab === 'text' ? <div className="emote-sheet-grid">
                        {PRESET_EMOTES.map((e) => (
                            <button
                                key={e.id}
                                type="button"
                                className="emote-sheet-option"
                                onClick={() => {
                                    onEmote(createEmoteEvent(e.id, myColor));
                                    setOpen(false);
                                }}
                            >
                                <span className={`emote-option-glyph emote-option-${e.id}`} aria-hidden="true">{getEmoteGlyph(e.id)}</span>
                                {e.text}
                            </button>
                        ))}
                        {custom.map((value, index) => (
                            editingSlot === index ? (
                                <div className="custom-emote-edit" key={`custom-edit-${index}`}>
                                    <input
                                        autoFocus
                                        value={draft}
                                        maxLength={32}
                                        placeholder="Write a reaction"
                                        autoComplete="off"
                                        autoCorrect="off"
                                        spellCheck={false}
                                        onChange={(event) => setDraft(event.target.value)}
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter') saveCustom(index);
                                            if (event.key === 'Escape') setEditingSlot(null);
                                        }}
                                    />
                                    <button type="button" onClick={() => saveCustom(index)} disabled={!draft.trim()}>Save</button>
                                </div>
                            ) : (
                                <button
                                    key={`custom-${index}`}
                                    type="button"
                                    className={`emote-sheet-option ${value ? '' : 'custom-emote-empty'}`}
                                    onClick={() => {
                                        if (!value) {
                                            setEditingSlot(index);
                                            setDraft('');
                                            return;
                                        }
                                        onEmote({ emoteId: 'custom', customText: value, color: myColor, t: Date.now() });
                                        setOpen(false);
                                    }}
                                >
                                    <span className="emote-option-glyph" aria-hidden="true">{value ? '✦' : '+'}</span>
                                    {value || `Custom ${index + 1}`}
                                </button>
                            )
                        ))}
                        </div> : (
                            <EmojiPackGrid
                                packs={packs}
                                tab={tab}
                                onTabChange={setTab}
                                showTabs={false}
                                onSelect={(e) => {
                                    onEmote({ emoteId: 'custom', customText: e.glyph, assetUrl: e.assetUrl, color: myColor, t: Date.now() });
                                    setOpen(false);
                                }}
                            />
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

export function getEmoteGlyph(id: EmoteId): string {
    switch (id) {
        case 'gl': return '✦';
        case 'nice': return '★';
        case 'oops': return '!';
        case 'think': return '…';
        case 'wow': return '⚡';
        case 'phew': return '♡';
        case 'thanks': return '✓';
        case 'brb': return '◌';
        case 'custom': return '＋';
    }
}

/** Parse an inbound emote wire payload. */
export function parseEmotePayload(payload: unknown): EmoteEvent | null {
    if (!payload || typeof payload !== 'object') return null;
    const p = payload as Record<string, unknown>;
    if (!isEmoteId(p.emoteId) && p.emoteId !== 'custom') return null;
    if (typeof p.color !== 'string') return null;
    if (typeof p.t !== 'number') return null;
    return {
        emoteId: p.emoteId as EmoteId,
        color: p.color as PlayerColor,
        actor: typeof p.actor === 'string' ? p.actor : undefined,
        customText: typeof p.customText === 'string' ? p.customText.slice(0, 32) : undefined,
        assetUrl: typeof p.assetUrl === 'string' && p.assetUrl.startsWith('/emotes/') ? p.assetUrl : undefined,
        t: p.t,
    };
}
