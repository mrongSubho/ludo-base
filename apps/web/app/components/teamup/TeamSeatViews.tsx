'use client';

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { LobbySlot, PlayerColor } from '@3077/engine/types';
import { emoteById, type EmoteEvent } from '@3077/tokens/emotes';
import { Button } from '../Button';
import { PilotAvatar } from '../PilotAvatar';
import { getEmoteGlyph } from '../EmoteTray';
import { CyberSticker } from '../emotes/CyberStickers';
import { COLOR_DOT, DashedRadarRing, PersonPlusIcon } from './teamupHelpers';

export const HuntView = ({
    empty,
    total,
    isHost,
    onCancel,
    expired,
    timeoutS,
}: {
    empty: number;
    total: number;
    isHost: boolean;
    onCancel: () => void;
    expired?: boolean;
    timeoutS?: number;
}) => {
    const span = timeoutS ?? 40;
    const [secsLeft, setSecsLeft] = useState(span);
    useEffect(() => {
        if (expired) return;
        if (secsLeft <= 0) return;
        const t = setTimeout(() => setSecsLeft(s => Math.max(0, s - 1)), 1000);
        return () => clearTimeout(t);
    }, [secsLeft, expired]);
    if (expired) {
        return (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2.5 p-5 mx-5 rounded-2xl bg-surface-panel border border-line-soft backdrop-blur-lg overflow-hidden animate-in fade-in duration-200">
                <span className="text-sm font-extrabold text-ink-strong uppercase tracking-[0.2em]">
                    No players found
                </span>
                <span className="text-ludo-xs font-bold text-ink-faint tracking-wide">
                    The pool stayed empty — back to invites…
                </span>
            </div>
        );
    }
    return (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-2.5 p-5 mx-5 rounded-2xl bg-accent-soft/40 border border-accent/30 backdrop-blur-lg overflow-hidden animate-in fade-in duration-200">
            <span className="px-2.5 py-0.5 rounded-full bg-surface-recessed border border-line-soft text-ludo-xs font-extrabold tabular-nums text-ink-strong tracking-[0.2em]">
                0:{String(secsLeft).padStart(2, '0')}
            </span>
            <div className="relative w-20 h-20">
                <DashedRadarRing />
                <div className="absolute inset-0 flex items-center justify-center">
                    <span className="w-2.5 h-2.5 rounded-full bg-accent animate-ping" />
                </div>
                <div className="absolute inset-0 flex items-center justify-center">
                    <span className="w-2.5 h-2.5 rounded-full bg-accent" />
                </div>
            </div>
            <p className="text-sm font-extrabold text-ink-strong uppercase tracking-[0.2em]">
                Hunting {empty} player{empty === 1 ? '' : 's'}…
            </p>
            <p className="text-ludo-xs font-extrabold text-accent uppercase tracking-[0.25em]">
                {total - empty}/{total} seated · room live
            </p>
            <p className="text-ludo-xs font-bold text-ink-faint tracking-wide">
                Strangers join straight into this room
            </p>
            {isHost && (
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={onCancel}
                    className="mt-1 rounded-full px-5 uppercase tracking-[0.2em]"
                >
                    Cancel hunt
                </Button>
            )}
        </div>
    );
};

export const TeamDisc = ({
    slot,
    tint,
    you,
    sizeMode = '4P',
    activeEmote,
    recentlySpoke = false,
    onInvite,
    onKick,
    onDragStart,
    onDrop,
    selected,
    onSelect,
    entryFee = 0,
    showLowBadge = false,
}: {
    slot: LobbySlot | null | undefined;
    tint: 'accent' | 'rival';
    you?: boolean;
    sizeMode?: '1v1' | '2v2' | '4P';
    activeEmote?: EmoteEvent;
    recentlySpoke?: boolean;
    onInvite?: () => void;
    onKick?: () => void;
    onDragStart?: () => void;
    onDrop?: () => void;
    selected?: boolean;
    onSelect?: () => void;
    entryFee?: number;
    showLowBadge?: boolean;
}) => {
    const filled = !!slot && slot.status === 'joined';
    const invited = !!slot && slot.status === 'invited';
    const canKick = filled && !!onKick && !you && slot?.role !== 'host';
    const lowBalance = showLowBadge
        && filled
        && entryFee > 0
        && typeof slot?.playerCoins === 'number'
        && slot.playerCoins < entryFee;
    const ring = selected
        ? 'border-warn shadow-[0_0_20px_rgba(252,211,77,0.45)]'
        : recentlySpoke
            ? 'border-accent shadow-[0_0_16px_color-mix(in_srgb,var(--accent)_45%,transparent)]'
            : filled
                ? (tint === 'accent' ? 'border-accent/70 shadow-[0_0_16px_color-mix(in_srgb,var(--accent)_25%,transparent)]' : 'border-negative/60 shadow-[0_0_16px_rgba(251,113,133,0.24)]')
                : invited
                    ? 'border-dashed border-line-strong bg-surface-recessed'
                    : 'border-dashed border-line-soft bg-surface-recessed hover:border-accent/70 active:scale-90 cursor-pointer';
    const discSize =
        sizeMode === '1v1'
            ? 'w-20 h-20 sm:w-24 sm:h-24'
            : sizeMode === '2v2'
                ? 'w-14 h-14 sm:w-[74px] sm:h-[74px]'
                : 'w-12 h-12 sm:w-16 sm:h-16';
    const nameWidth =
        sizeMode === '1v1'
            ? 'max-w-[116px] sm:max-w-[140px]'
            : sizeMode === '2v2'
                ? 'max-w-[80px] sm:max-w-[96px]'
                : 'max-w-[66px] sm:max-w-[84px]';
    const inviteIconSize =
        sizeMode === '1v1' ? 'w-7 h-7 text-ink-faint' : sizeMode === '2v2' ? 'w-6 h-6 text-ink-faint' : 'w-5 h-5 sm:w-6 sm:h-6 text-ink-faint';
    const emoteLabel = activeEmote
        ? (activeEmote.emoteId === 'custom' ? (activeEmote.customText || 'Reaction') : emoteById(activeEmote.emoteId)?.text)
        : null;

    return (
        <div className="relative flex flex-col items-center gap-1.5 min-w-0">
            <AnimatePresence>
                {activeEmote && emoteLabel && (
                    <motion.div
                        key={`disc-emote-${activeEmote.color}-${activeEmote.t}`}
                        initial={{ opacity: 0, y: 8, scale: 0.75 }}
                        animate={{ opacity: 1, y: -4, scale: 1 }}
                        exit={{ opacity: 0, y: -12, scale: 0.8 }}
                        transition={{ duration: 0.2 }}
                        className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center"
                    >
                        {activeEmote.assetUrl?.includes('/cyber-orb/') ? (
                            <div className="rounded-2xl bg-surface-panel/95 border border-accent/45 p-1 shadow-lg">
                                <CyberSticker id={activeEmote.assetUrl} size={44} alt={emoteLabel} />
                            </div>
                        ) : activeEmote.assetUrl ? (
                            <div className="rounded-2xl bg-surface-panel/95 border border-accent/45 p-1 shadow-lg">
                                <img src={activeEmote.assetUrl} alt={emoteLabel} width={44} height={44} className="w-11 h-11 object-contain" />
                            </div>
                        ) : (
                            <div className="px-2 py-0.5 rounded-full bg-surface-panel/95 border border-accent/55 shadow-lg flex items-center gap-1 whitespace-nowrap">
                                <span className="text-ludo-xs text-accent font-extrabold" aria-hidden="true">
                                    {getEmoteGlyph(activeEmote.emoteId)}
                                </span>
                                <span className="text-ludo-xs font-extrabold text-ink-strong uppercase tracking-wider max-w-[96px] truncate">
                                    {emoteLabel}
                                </span>
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>

            <button
                type="button"
                disabled={!filled && !onInvite && !onDrop}
                draggable={!!onDragStart}
                onDragStart={(e) => {
                    if (!onDragStart) return;
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', slot?.slotIndex != null ? String(slot.slotIndex) : '');
                    onDragStart();
                }}
                onDragOver={(e) => { if (onDrop) e.preventDefault(); }}
                onDrop={(e) => {
                    if (!onDrop) return;
                    e.preventDefault();
                    onDrop();
                }}
                onClick={filled ? onSelect : onInvite}
                className="flex flex-col items-center gap-1 min-w-0"
            >
                <span className={`relative ${discSize} rounded-full overflow-hidden flex items-center justify-center border-2 transition-all ${ring} bg-surface-recessed ${selected ? 'scale-105' : ''}`}>
                    {filled ? (
                        <PilotAvatar
                            avatarUrl={slot?.playerAvatar}
                            name={slot?.playerName || 'Player'}
                            className="!w-full !h-full !rounded-none !border-0 !ring-0"
                        />
                    ) : invited ? (
                        <span className="text-ludo-xs font-extrabold uppercase tracking-[0.12em] text-warn px-1 text-center leading-tight">Sent…</span>
                    ) : (
                        <PersonPlusIcon className={inviteIconSize} />
                    )}
                    {you && (
                        <span className="absolute bottom-0 inset-x-0 py-px bg-accent text-ludo-xs font-extrabold uppercase tracking-[0.18em] text-accent-ink">
                            You
                        </span>
                    )}
                    {lowBalance && (
                        <span
                            className="absolute top-0 inset-x-0 py-px bg-warn text-ludo-xs font-extrabold uppercase tracking-[0.12em] text-accent-ink text-center"
                            title={`${slot?.playerName || 'Player'} has ${(slot?.playerCoins ?? 0).toLocaleString()} · entry ${entryFee.toLocaleString()}`}
                        >
                            Low
                        </span>
                    )}
                </span>
                <span className={`text-ludo-xs font-extrabold text-ink-strong uppercase tracking-wider truncate ${nameWidth}`}>
                    {filled ? slot?.playerName : invited ? 'Invited' : 'Invite'}
                </span>
                <span className="flex items-center gap-1 text-ludo-xs font-bold uppercase tracking-[0.12em] text-ink-faint">
                    {slot?.color && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: COLOR_DOT[slot.color] || '#94a3b8' }} />}
                    {slot?.role === 'teammate' ? 'Partner' : slot?.role === 'opponent' ? 'Rival' : slot?.role === 'host' ? 'Host' : 'Open'}
                </span>
            </button>
            {canKick && (
                <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onKick?.(); }}
                    aria-label={`Kick ${slot?.playerName || 'player'}`}
                    title="Remove from seat"
                    className="absolute -top-0.5 -right-0.5 w-5 h-5 rounded-full bg-surface-panel border border-negative/60 text-negative text-ludo-xs font-extrabold flex items-center justify-center hover:bg-negative hover:text-accent-ink transition-all z-10"
                >
                    ×
                </button>
            )}
        </div>
    );
};

export const TeamSplitView = ({
    slots,
    mode,
    isSelfHost,
    myAddress,
    emoteFloats = [],
    recentSpeakerColors,
    onInviteSlot,
    onSwapPlayers,
    onKickPlayer,
    entryFee = 0,
    showLowBadges = false,
}: {
    slots: LobbySlot[];
    mode: '1v1' | '2v2' | '4P';
    isSelfHost: boolean;
    myAddress?: string;
    emoteFloats?: EmoteEvent[];
    recentSpeakerColors?: Set<PlayerColor>;
    onInviteSlot: (slot: LobbySlot) => void;
    onSwapPlayers?: (a: number, b: number) => void;
    onKickPlayer?: (slotIndex: number) => void;
    entryFee?: number;
    showLowBadges?: boolean;
}) => {
    const [selectedSeat, setSelectedSeat] = useState<number | null>(null);
    const dragFromRef = useRef<number | null>(null);
    const mine = Array.isArray(slots) ? slots.filter(s => s && (s.role === 'host' || s.role === 'teammate')) : [];
    const theirs = Array.isArray(slots) ? slots.filter(s => s && s.role === 'opponent') : [];
    const mineTitle = mode === '2v2' ? 'Your team' : 'You';
    const theirsTitle = mode === '1v1' ? 'Rival' : 'Rivals';
    const meLower = myAddress?.toLowerCase();

    const handleSeatClick = (s: LobbySlot) => {
        if (!isSelfHost || !onSwapPlayers) return;
        if (s.status !== 'joined') return;
        if (s.role === 'host') return;
        if (selectedSeat === null) {
            setSelectedSeat(s.slotIndex);
            return;
        }
        if (selectedSeat === s.slotIndex) {
            setSelectedSeat(null);
            return;
        }
        onSwapPlayers(selectedSeat, s.slotIndex);
        setSelectedSeat(null);
    };

    const dropOn = (s: LobbySlot) => {
        if (!isSelfHost || !onSwapPlayers) return;
        const from = dragFromRef.current;
        dragFromRef.current = null;
        if (from === null || from === s.slotIndex) return;
        onSwapPlayers(from, s.slotIndex);
        setSelectedSeat(null);
    };

    const emoteForSlot = (s: LobbySlot): EmoteEvent | undefined => {
        const slotWallet = s.playerId?.toLowerCase();
        for (let i = emoteFloats.length - 1; i >= 0; i -= 1) {
            const ev = emoteFloats[i];
            if (ev.color && s.color && ev.color === s.color) return ev;
            if (ev.actor && slotWallet && ev.actor.toLowerCase() === slotWallet) return ev;
        }
        return undefined;
    };

    const is4P = mode === '4P';
    const is1v1 = mode === '1v1';
    const half = (title: string, tone: 'accent' | 'rival', list: LobbySlot[]) => {
        const is4PMine = is4P && tone === 'accent';
        const is4PRivals = is4P && tone === 'rival';
        const cardWidthClass = is4PMine ? 'w-[104px] sm:w-[136px] shrink-0' : 'flex-1 min-w-0';
        const cardPadClass = is1v1
            ? 'px-4 py-5 sm:px-6 sm:py-6 gap-3'
            : is4P
                ? 'px-2 py-4 sm:px-3.5 sm:py-5 gap-2.5'
                : 'px-3 py-4 sm:px-5 sm:py-5 gap-3';
        const rowLayoutClass = is4PRivals
            ? 'w-full grid grid-cols-3 gap-1 sm:gap-2.5 justify-items-center items-start'
            : is1v1
                ? 'w-full flex items-start justify-center'
                : 'w-full flex items-start justify-center gap-2 sm:gap-4';
        return (
            <div
                className={`${cardWidthClass} rounded-3xl border backdrop-blur-lg ${cardPadClass} flex flex-col items-center justify-center ${tone === 'accent' ? 'bg-accent-soft/45 border-accent/30' : 'bg-negative/10 border-negative/30'}`}
            >
                <span className={`text-ludo-xs font-extrabold uppercase tracking-[0.22em] ${tone === 'accent' ? 'text-accent' : 'text-negative'}`}>
                    {title}
                </span>
                <div className={rowLayoutClass}>
                    {list.map(s => (
                        <TeamDisc
                            key={s.slotIndex}
                            slot={s}
                            tint={tone}
                            sizeMode={mode}
                            you={Boolean((meLower && s.playerId?.toLowerCase() === meLower) || (isSelfHost && s.role === 'host'))}
                            activeEmote={s.status === 'joined' ? emoteForSlot(s) : undefined}
                            recentlySpoke={Boolean(s.color && recentSpeakerColors?.has(s.color))}
                            onInvite={s.status === 'empty' ? () => onInviteSlot(s) : undefined}
                            onKick={isSelfHost && onKickPlayer && s.status === 'joined' && s.role !== 'host'
                                ? () => onKickPlayer(s.slotIndex)
                                : undefined}
                            onDragStart={isSelfHost && s.status === 'joined' && s.role !== 'host'
                                ? () => { dragFromRef.current = s.slotIndex; setSelectedSeat(s.slotIndex); }
                                : undefined}
                            onDrop={isSelfHost && onSwapPlayers ? () => dropOn(s) : undefined}
                            selected={selectedSeat === s.slotIndex}
                            onSelect={() => handleSeatClick(s)}
                            entryFee={entryFee}
                            showLowBadge={showLowBadges}
                        />
                    ))}
                </div>
            </div>
        );
    };

    return (
        <div className="w-full shrink-0 flex items-stretch gap-0 animate-in fade-in duration-200">
            {half(mineTitle, 'accent', mine)}
            <div className="w-px self-stretch mx-1.5 sm:mx-2 bg-gradient-to-b from-transparent via-line-strong to-transparent -skew-x-12 shrink-0" aria-hidden />
            {half(theirsTitle, 'rival', theirs)}
        </div>
    );
};
