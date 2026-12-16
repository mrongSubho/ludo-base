'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { ColorCorner, Corner, LobbySlot, PlayerColor } from '@3077/engine/types';
import { getProgression } from '@3077/engine/progression';
import { emoteById, isSafeEmoteAssetUrl, type EmoteEvent } from '@3077/tokens/emotes';
import type { ChatEvent } from '@3077/client/chat';
import { PilotAvatar } from '../../PilotAvatar';
import { ChatContent } from '../../EmojiPicker';
import { DashedRadarRing } from '../../teamup/teamupHelpers';
import {
    CheckGlyphIcon,
    CloseReticleIcon,
    PilotAvatarFallbackIcon,
    SimBotIcon,
    SquadLinkIcon,
    WarningHexIcon,
} from '../../icons';
import type { ShowcaseLiveOnlineConfig, ShowcaseLiveSquadConfig } from './showcaseTypes';

interface BoardCornerSeatsOverlayProps {
    colorCorner: ColorCorner;
    activeCorners: readonly Corner[];
    matchType: '1v1' | '2v2' | '4P';
    viewMode: 'top' | '3d';
    idleSelf?: {
        name: string;
        avatarUrl?: string;
        level: number;
    } | null;
    liveOnline?: ShowcaseLiveOnlineConfig;
    liveSquad?: ShowcaseLiveSquadConfig;
    emotes?: EmoteEvent[];
    chats?: Array<ChatEvent & { senderName?: string }>;
}

const CHAT_BUBBLE_TTL_MS = 9_500;

// Tightly centered inside each 6x6 inner yard frame so cards never crowd track lanes or tokens
const CORNER_BOX_CLASS: Record<Corner, string> = {
    TL: 'top-[3.4%] left-[3.4%]',
    TR: 'top-[3.4%] right-[3.4%]',
    BL: 'bottom-[3.4%] left-[3.4%]',
    BR: 'bottom-[3.4%] right-[3.4%]',
};

const COLOR_BORDER_CLASS: Record<PlayerColor, string> = {
    green: 'border-positive/60',
    blue: 'border-accent/60',
    red: 'border-negative/60',
    yellow: 'border-warn/60',
};

const COLOR_STRIPE_CLASS: Record<PlayerColor, string> = {
    green: 'bg-positive',
    blue: 'bg-accent',
    red: 'bg-negative',
    yellow: 'bg-warn',
};

function SeatSocialFloat({
    corner,
    color,
    emote,
    messages,
    fallbackName,
}: {
    corner: Corner;
    color: PlayerColor;
    emote?: EmoteEvent;
    messages: Array<ChatEvent & { senderName?: string }>;
    fallbackName: string;
}) {
    if (!emote && messages.length === 0) return null;

    const isLeftSide = corner === 'TL' || corner === 'BL';
    const sideClass = isLeftSide
        ? 'arena-seat-speech-left right-full mr-3 items-end'
        : 'arena-seat-speech-right left-full ml-3 items-start';

    const emotePhrase = emote
        ? emote.customText || emoteById(emote.emoteId)?.text || emote.emoteId
        : null;
    const hasStickerAsset = Boolean(emote?.assetUrl && isSafeEmoteAssetUrl(emote.assetUrl));

    return (
        <div
            className={`arena-seat-speech-stack pointer-events-none absolute top-1/2 -translate-y-1/2 z-40 flex flex-col gap-1.5 w-[204px] ${sideClass}`}
        >
            <AnimatePresence initial={false}>
                {emote && (
                    <motion.div
                        key={`e-${emote.t}`}
                        initial={{ opacity: 0, scale: 0.88, x: isLeftSide ? 8 : -8 }}
                        animate={{ opacity: 1, scale: 1, x: 0 }}
                        exit={{ opacity: 0, scale: 0.92 }}
                        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                        className={`arena-seat-speech-bubble relative px-2.5 py-1.5 rounded-2xl bg-surface-panel/96 border border-line-strong shadow-xl backdrop-blur-md flex items-center gap-2 max-w-full ${
                            isLeftSide ? 'arena-speech-tail-right' : 'arena-speech-tail-left'
                        }`}
                    >
                        <span className={`w-1 self-stretch rounded-full shrink-0 ${COLOR_STRIPE_CLASS[color]}`} />
                        {hasStickerAsset && emote.assetUrl ? (
                            <img
                                src={emote.assetUrl}
                                alt={emotePhrase || 'Sticker'}
                                width={28}
                                height={28}
                                className="w-7 h-7 object-contain shrink-0"
                            />
                        ) : null}
                        {(!hasStickerAsset || emotePhrase) && (
                            <span className="text-ludo-xs font-extrabold text-ink-strong leading-snug break-words">
                                {emotePhrase}
                            </span>
                        )}
                    </motion.div>
                )}

                {messages.map((msg, idx) => (
                    <motion.div
                        key={`c-${msg.t}-${idx}`}
                        initial={{ opacity: 0, scale: 0.92, x: isLeftSide ? 10 : -10 }}
                        animate={{ opacity: 1, scale: 1, x: 0 }}
                        exit={{ opacity: 0, scale: 0.94 }}
                        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                        className={`arena-seat-speech-bubble relative px-3 py-2 rounded-2xl bg-surface-panel/96 border border-line-strong shadow-xl backdrop-blur-md flex items-start gap-2 max-w-full ${
                            idx === messages.length - 1
                                ? isLeftSide
                                    ? 'arena-speech-tail-right'
                                    : 'arena-speech-tail-left'
                                : ''
                        }`}
                    >
                        <span className={`w-1 self-stretch rounded-full shrink-0 ${COLOR_STRIPE_CLASS[color]}`} />
                        <div className="flex flex-col gap-0.5 min-w-0 text-left">
                            <div className="flex items-center gap-1.5">
                                <span className="text-ludo-xs font-mono font-extrabold uppercase tracking-wider text-ink-muted truncate">
                                    {msg.senderName || fallbackName}
                                </span>
                                {msg.audience === 'team' && (
                                    <span className="px-1 py-px rounded bg-accent-soft border border-accent/35 text-accent text-ludo-xs font-mono font-bold uppercase shrink-0">
                                        Team
                                    </span>
                                )}
                            </div>
                            <span className="text-ludo-xs font-semibold text-ink-strong leading-snug break-words">
                                <ChatContent value={msg.text} />
                            </span>
                        </div>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}

export function BoardCornerSeatsOverlay({
    colorCorner,
    activeCorners,
    matchType,
    viewMode,
    idleSelf,
    liveOnline,
    liveSquad,
    emotes = [],
    chats = [],
}: BoardCornerSeatsOverlayProps) {
    const [swapSourceIdx, setSwapSourceIdx] = useState<number | null>(null);
    const [nowMs, setNowMs] = useState(() => Date.now());

    // Automatically fade out side speech bubbles after CHAT_BUBBLE_TTL_MS
    useEffect(() => {
        if (chats.length === 0) return;
        const latest = Math.max(...chats.map((c) => c.t));
        const rem = latest + CHAT_BUBBLE_TTL_MS - Date.now();
        if (rem <= 0) return;
        setNowMs(Date.now());
        const id = window.setInterval(() => {
            const cur = Date.now();
            setNowMs(cur);
            if (cur >= latest + CHAT_BUBBLE_TTL_MS + 200) {
                window.clearInterval(id);
            }
        }, 750);
        return () => window.clearInterval(id);
    }, [chats]);

    const latestEmoteByColor = useMemo(() => {
        const map: Partial<Record<PlayerColor, EmoteEvent>> = {};
        for (const ev of emotes) {
            map[ev.color as PlayerColor] = ev;
        }
        return map;
    }, [emotes]);

    const recentChatsByColor = useMemo(() => {
        const map: Record<PlayerColor, Array<ChatEvent & { senderName?: string }>> = {
            green: [],
            blue: [],
            red: [],
            yellow: [],
        };
        for (const msg of chats) {
            if (nowMs - msg.t < CHAT_BUBBLE_TTL_MS) {
                map[msg.color].push(msg);
            }
        }
        // Keep the latest 2 readable bubbles per player
        (['green', 'blue', 'red', 'yellow'] as const).forEach((c) => {
            if (map[c].length > 2) map[c] = map[c].slice(-2);
        });
        return map;
    }, [chats, nowMs]);

    // ── Mode A: Live Squad Room Seated Directly on the Board ──────────────────
    if (liveSquad) {
        const {
            lobbyState,
            isHost,
            myAddress,
            isHunting,
            botFillBusy,
            onInviteSlot,
            onSwapSeats,
            onKickSlot,
            onToggleReady,
            onFillSeatWithBot,
            onOpenProfile,
        } = liveSquad;
        const meLower = myAddress?.toLowerCase();
        const isFreeRoom = lobbyState.entryFee === 0;
        const botTier = lobbyState.botDifficulty ?? 'pro';

        const handleCornerSwapClick = (slot: LobbySlot) => {
            if (!isHost) return;
            if (swapSourceIdx === null) {
                setSwapSourceIdx(slot.slotIndex);
                return;
            }
            if (swapSourceIdx === slot.slotIndex) {
                setSwapSourceIdx(null);
                return;
            }
            onSwapSeats(swapSourceIdx, slot.slotIndex);
            setSwapSourceIdx(null);
        };

        return (
            <div
                className="pointer-events-none absolute inset-0 z-30"
                style={viewMode === '3d' ? { transform: 'translateZ(18px)', transformStyle: 'preserve-3d' } : undefined}
            >
                {(lobbyState.slots || []).map((slot) => {
                    const corner = colorCorner[slot.color];
                    if (!corner || !activeCorners.includes(corner)) return null;

                    const occupied = slot.status === 'joined' && Boolean(slot.playerId);
                    const isSelf = Boolean(occupied && meLower && slot.playerId?.toLowerCase() === meLower);
                    const isBot = Boolean(slot.isBot || slot.playerId?.startsWith('bot:'));
                    const isLowBal =
                        occupied &&
                        !isBot &&
                        lobbyState.entryFee > 0 &&
                        typeof slot.playerCoins === 'number' &&
                        slot.playerCoins < lobbyState.entryFee;
                    const isSwapSelected = swapSourceIdx === slot.slotIndex;
                    const canTargetSwap = isHost && swapSourceIdx !== null && swapSourceIdx !== slot.slotIndex;
                    const seatLabel =
                        slot.playerName || `Pilot ${slot.playerId?.slice(-4).toUpperCase() || slot.color}`;

                    return (
                        <div
                            key={`${slot.slotIndex}-${slot.color}`}
                            data-character-anchor={corner}
                            className={`pointer-events-auto absolute w-[33%] h-[33%] ${CORNER_BOX_CLASS[corner]} flex items-center justify-center p-1`}
                        >
                            <SeatSocialFloat
                                corner={corner}
                                color={slot.color}
                                emote={latestEmoteByColor[slot.color]}
                                messages={recentChatsByColor[slot.color]}
                                fallbackName={seatLabel}
                            />

                            {occupied ? (
                                <div
                                    onClick={() => {
                                        if (canTargetSwap) {
                                            handleCornerSwapClick(slot);
                                        }
                                    }}
                                    className={`arena-board-seat-card relative w-full h-full rounded-2xl bg-surface-panel/95 backdrop-blur-md border-2 ${
                                        isSwapSelected
                                            ? 'border-accent ring-2 ring-accent/40'
                                            : canTargetSwap
                                              ? 'border-accent/65 border-dashed cursor-pointer'
                                              : COLOR_BORDER_CLASS[slot.color]
                                    } shadow-lg flex flex-col items-center justify-center gap-1 p-1.5 text-center transition-all`}
                                >
                                    {/* Top micro-badges: Host / AI / Swap / Kick */}
                                    <div className="absolute top-1 inset-x-1 flex items-center justify-between gap-1">
                                        {slot.role === 'host' ? (
                                            <span className="px-1.5 py-px rounded-md bg-warn/20 border border-warn/45 text-warn text-ludo-xs font-mono font-extrabold uppercase tracking-wider">
                                                HOST
                                            </span>
                                        ) : isBot ? (
                                            <span className="px-1.5 py-px rounded-md bg-accent-soft border border-accent/40 text-accent text-ludo-xs font-mono font-extrabold uppercase tracking-wider">
                                                AI · {botTier}
                                            </span>
                                        ) : lobbyState.matchType === '2v2' ? (
                                            <span className="px-1.5 py-px rounded-md bg-surface-recessed border border-line-soft text-ink-faint text-ludo-xs font-mono uppercase">
                                                {slot.role === 'teammate' ? 'ALLY' : 'RIVAL'}
                                            </span>
                                        ) : (
                                            <span />
                                        )}

                                        {isHost && (
                                            <div className="flex items-center gap-0.5">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleCornerSwapClick(slot);
                                                    }}
                                                    title={
                                                        isSwapSelected
                                                            ? 'Cancel seat swap'
                                                            : swapSourceIdx !== null
                                                              ? 'Swap into this corner'
                                                              : 'Swap seat with another corner'
                                                    }
                                                    aria-label="Swap seat"
                                                    className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                                                        isSwapSelected
                                                            ? 'bg-accent text-accent-ink border-accent'
                                                            : 'bg-surface-recessed border-line-soft text-ink-faint hover:text-accent'
                                                    }`}
                                                >
                                                    <SquadLinkIcon className="w-3 h-3" />
                                                </button>
                                                {slot.role !== 'host' && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setSwapSourceIdx(null);
                                                            onKickSlot(slot.slotIndex);
                                                        }}
                                                        title={isBot ? 'Remove AI bot' : 'Kick player'}
                                                        aria-label={isBot ? 'Remove AI bot' : 'Kick player'}
                                                        className="w-5 h-5 rounded-md bg-surface-recessed border border-line-soft text-ink-faint hover:text-negative flex items-center justify-center transition-colors cursor-pointer"
                                                    >
                                                        <CloseReticleIcon className="w-3 h-3" />
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Avatar */}
                                    <button
                                        type="button"
                                        disabled={isBot || !slot.playerId}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            if (canTargetSwap) {
                                                handleCornerSwapClick(slot);
                                                return;
                                            }
                                            if (!isBot && slot.playerId) onOpenProfile?.(slot.playerId);
                                        }}
                                        className={`relative mt-2.5 w-10 h-10 rounded-full border-2 overflow-hidden bg-surface-recessed flex items-center justify-center shrink-0 ${
                                            slot.ready ? 'border-positive' : 'border-line-strong'
                                        } ${isBot ? 'cursor-default' : 'cursor-pointer hover:scale-105 transition-transform'}`}
                                    >
                                        {isBot ? (
                                            <SimBotIcon className="w-5 h-5 text-accent" active />
                                        ) : slot.playerAvatar ? (
                                            <PilotAvatar
                                                avatarUrl={slot.playerAvatar}
                                                name={slot.playerName || 'Pilot'}
                                                size="sm"
                                                className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                            />
                                        ) : (
                                            <PilotAvatarFallbackIcon className="w-5 h-5 text-accent" active />
                                        )}
                                    </button>

                                    {/* Callsign */}
                                    <span className="max-w-full px-1 text-ludo-xs font-bold text-ink-strong truncate leading-tight">
                                        {seatLabel}
                                    </span>

                                    {/* Ready badge / Guest toggle / Low-balance flag */}
                                    <div className="flex items-center gap-1">
                                        {isSelf && !isHost ? (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onToggleReady(!slot.ready);
                                                }}
                                                className={`px-2 py-px rounded-full text-ludo-xs font-mono font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
                                                    slot.ready
                                                        ? 'bg-positive/15 border-positive/45 text-positive'
                                                        : 'bg-accent-soft border-accent/45 text-accent hover:bg-accent hover:text-accent-ink'
                                                }`}
                                            >
                                                {slot.ready ? 'Ready' : 'Tap Ready'}
                                            </button>
                                        ) : slot.ready ? (
                                            <span className="inline-flex items-center gap-0.5 px-2 py-px rounded-full bg-positive/15 border border-positive/35 text-positive text-ludo-xs font-mono font-bold uppercase tracking-wider">
                                                <CheckGlyphIcon className="w-3 h-3" />
                                                <span>Ready</span>
                                            </span>
                                        ) : (
                                            <span className="px-2 py-px rounded-full bg-surface-recessed border border-line-soft text-ink-faint text-ludo-xs font-mono uppercase">
                                                Waiting
                                            </span>
                                        )}

                                        {isLowBal && (
                                            <span
                                                title="Player may be short on CHIPS for this stake"
                                                className="text-warn"
                                            >
                                                <WarningHexIcon className="w-3.5 h-3.5" />
                                            </span>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                /* Crisp Open Corner Drop-Zone: Dashed Radar + Invite Friend + Free-only Add Bot */
                                <div
                                    onClick={() => {
                                        if (canTargetSwap) {
                                            handleCornerSwapClick(slot);
                                        }
                                    }}
                                    className={`relative w-full h-full rounded-2xl bg-surface-panel/92 border-2 border-dashed ${
                                        canTargetSwap
                                            ? 'border-accent cursor-pointer'
                                            : 'border-line-strong/85'
                                    } shadow-sm flex flex-col items-center justify-center gap-1.5 p-1.5 text-center transition-colors`}
                                >
                                    <div className="pointer-events-none absolute inset-2 flex items-center justify-center opacity-50">
                                        <div className="relative w-16 h-16">
                                            <DashedRadarRing
                                                className={isHunting ? 'text-accent' : 'text-ink-faint/60'}
                                            />
                                        </div>
                                    </div>

                                    {isHunting ? (
                                        <span className="relative z-10 px-2.5 py-1 rounded-full bg-accent-soft border border-accent/45 text-accent text-ludo-xs font-mono font-bold uppercase tracking-wider">
                                            Scanning…
                                        </span>
                                    ) : (
                                        <>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (canTargetSwap) {
                                                        handleCornerSwapClick(slot);
                                                        return;
                                                    }
                                                    onInviteSlot(slot);
                                                }}
                                                className="relative z-10 px-2.5 py-1 rounded-full bg-surface-panel border border-line-strong hover:border-accent text-ink-strong hover:text-accent text-ludo-xs font-semibold shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                                            >
                                                {canTargetSwap ? 'Move Here' : '+ Invite Friend'}
                                            </button>

                                            {isHost && isFreeRoom && !canTargetSwap && onFillSeatWithBot && (
                                                <button
                                                    type="button"
                                                    disabled={botFillBusy}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        onFillSeatWithBot(slot.slotIndex, botTier);
                                                    }}
                                                    className="relative z-10 px-2 py-0.5 rounded-full bg-surface-recessed border border-line-soft hover:border-accent/50 text-ink-muted hover:text-accent text-ludo-xs font-mono font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                                                >
                                                    <SimBotIcon className="w-3 h-3" />
                                                    <span>+ AI Bot</span>
                                                </button>
                                            )}
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        );
    }

    // ── Mode B: Online Queue & Live Matched Seating ───────────────────────────
    if (liveOnline && liveOnline.active) {
        const isMatched = liveOnline.mmStatus === 'matched' || liveOnline.isLockInActive;
        const requiredColors: PlayerColor[] =
            matchType === '1v1' ? ['green', 'yellow'] : ['green', 'yellow', 'blue', 'red'];

        const seatsByColor = new Map(liveOnline.matchedPlayers.map((p) => [p.color, p]));

        return (
            <div
                className="pointer-events-none absolute inset-0 z-30"
                style={viewMode === '3d' ? { transform: 'translateZ(18px)', transformStyle: 'preserve-3d' } : undefined}
            >
                {requiredColors.map((color) => {
                    const corner = colorCorner[color];
                    if (!corner || !activeCorners.includes(corner)) return null;
                    const seated = seatsByColor.get(color);
                    const isSelfCorner = seated?.isSelf || (!isMatched && color === 'green');

                    if (!isMatched && !isSelfCorner) {
                        return (
                            <div
                                key={color}
                                data-character-anchor={corner}
                                className={`pointer-events-none absolute w-[33%] h-[33%] ${CORNER_BOX_CLASS[corner]} flex items-center justify-center p-1`}
                            >
                                {/* Crisp non-blurry frosted radar target card */}
                                <div className="w-full h-full rounded-2xl border-2 border-dashed border-accent/45 bg-surface-panel/92 shadow-sm flex flex-col items-center justify-center gap-1.5">
                                    <div className="relative w-12 h-12 flex items-center justify-center">
                                        <DashedRadarRing className="text-accent" />
                                        <span className="w-2 h-2 rounded-full bg-accent/70 desktop-live-dot" />
                                    </div>
                                    <span className="text-ludo-xs font-mono font-extrabold uppercase tracking-wider text-ink-muted">
                                        Scanning
                                    </span>
                                </div>
                            </div>
                        );
                    }

                    const displayName = seated
                        ? seated.username
                        : idleSelf?.name || 'You';
                    const avatarUrl = seated ? seated.avatarUrl : idleSelf?.avatarUrl;
                    const prog = seated
                        ? getProgression(seated.lxp, seated.rxp)
                        : null;
                    const winRate =
                        seated && seated.totalGames > 0
                            ? Math.round((seated.totalWins / seated.totalGames) * 100)
                            : null;

                    return (
                        <div
                            key={color}
                            data-character-anchor={corner}
                            className={`pointer-events-auto absolute w-[33%] h-[33%] ${CORNER_BOX_CLASS[corner]} flex items-center justify-center p-1`}
                        >
                            <SeatSocialFloat
                                corner={corner}
                                color={color}
                                emote={latestEmoteByColor[color]}
                                messages={recentChatsByColor[color]}
                                fallbackName={displayName}
                            />

                            <motion.div
                                initial={isMatched && !isSelfCorner ? { opacity: 0, scale: 0.84 } : false}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                className={`arena-board-seat-card relative w-full h-full rounded-2xl bg-surface-panel/95 backdrop-blur-md border-2 ${
                                    isMatched && seated?.connected
                                        ? COLOR_BORDER_CLASS[color]
                                        : 'border-line-strong'
                                } shadow-xl flex flex-col items-center justify-center gap-1 p-1.5 text-center`}
                            >
                                <button
                                    type="button"
                                    disabled={!seated || seated.isAi || seated.isSelf}
                                    onClick={() => {
                                        if (seated && !seated.isAi && !seated.isSelf) {
                                            liveOnline.onOpenProfile?.(seated.address);
                                        }
                                    }}
                                    className={`relative w-11 h-11 rounded-full border-2 overflow-hidden bg-surface-recessed flex items-center justify-center shrink-0 ${
                                        seated?.connected || isSelfCorner ? 'border-positive' : 'border-warn'
                                    } ${seated && !seated.isAi && !seated.isSelf ? 'cursor-pointer hover:scale-105 transition-transform' : 'cursor-default'}`}
                                >
                                    {seated?.isAi ? (
                                        <SimBotIcon className="w-6 h-6 text-accent" active />
                                    ) : avatarUrl ? (
                                        <PilotAvatar
                                            avatarUrl={avatarUrl}
                                            name={displayName}
                                            size="sm"
                                            className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                        />
                                    ) : (
                                        <PilotAvatarFallbackIcon className="w-6 h-6 text-accent" active />
                                    )}
                                </button>

                                <span className="max-w-full px-1 text-ludo-xs font-extrabold text-ink-strong truncate leading-tight">
                                    {displayName}
                                </span>

                                <div className="flex items-center justify-center gap-1 flex-wrap">
                                    {isSelfCorner ? (
                                        <span className="px-1.5 py-px rounded-full bg-positive/15 border border-positive/35 text-positive text-ludo-xs font-mono font-bold uppercase tracking-wider">
                                            YOU · LV {prog ? prog.level : idleSelf?.level ?? 1}
                                        </span>
                                    ) : seated?.isAi ? (
                                        <span className="px-1.5 py-px rounded-full bg-accent-soft border border-accent/35 text-accent text-ludo-xs font-mono font-bold uppercase tracking-wider">
                                            PRO AI
                                        </span>
                                    ) : (
                                        <span className="px-1.5 py-px rounded-full bg-surface-recessed border border-line-soft text-ink-muted text-ludo-xs font-mono font-bold uppercase tabular-nums">
                                            LV {prog?.level ?? 1}
                                            {winRate !== null ? ` · ${winRate}% WR` : ''}
                                        </span>
                                    )}
                                </div>
                            </motion.div>
                        </div>
                    );
                })}
            </div>
        );
    }

    // ── Mode C: Idle Tabletop — Quiet Real Pilot Badge in Your Corner ─────────
    if (idleSelf) {
        const corner = colorCorner.green;
        if (!corner || !activeCorners.includes(corner)) return null;
        return (
            <div className="pointer-events-none absolute inset-0 z-10">
                <div
                    className={`absolute ${CORNER_BOX_CLASS[corner]} w-[33%] p-1.5 flex items-end justify-start`}
                >
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-surface-panel/88 border border-line-soft backdrop-blur-md shadow-sm">
                        <span className="w-4 h-4 rounded-full overflow-hidden bg-surface-recessed flex items-center justify-center shrink-0">
                            {idleSelf.avatarUrl ? (
                                <PilotAvatar
                                    avatarUrl={idleSelf.avatarUrl}
                                    name={idleSelf.name}
                                    size="xs"
                                    className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                />
                            ) : (
                                <PilotAvatarFallbackIcon className="w-3 h-3 text-accent" />
                            )}
                        </span>
                        <span className="text-ludo-xs font-semibold text-ink-strong max-w-[84px] truncate">
                            {idleSelf.name}
                        </span>
                    </div>
                </div>
            </div>
        );
    }

    return null;
}
