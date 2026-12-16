'use client';

import React, { useMemo, useState } from 'react';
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

const CORNER_BOX_CLASS: Record<Corner, string> = {
    TL: 'top-[2.5%] left-[2.5%]',
    TR: 'top-[2.5%] right-[2.5%]',
    BL: 'bottom-[2.5%] left-[2.5%]',
    BR: 'bottom-[2.5%] right-[2.5%]',
};

const BUBBLE_ANCHOR_CLASS: Record<Corner, string> = {
    TL: 'top-1 left-1/2 -translate-x-1/2 -translate-y-full',
    TR: 'top-1 left-1/2 -translate-x-1/2 -translate-y-full',
    BL: 'bottom-1 left-1/2 -translate-x-1/2 translate-y-full',
    BR: 'bottom-1 left-1/2 -translate-x-1/2 translate-y-full',
};

const COLOR_BORDER_CLASS: Record<PlayerColor, string> = {
    green: 'border-positive/55',
    blue: 'border-accent/55',
    red: 'border-negative/55',
    yellow: 'border-warn/55',
};

function SeatSocialFloat({
    corner,
    emote,
    chat,
}: {
    corner: Corner;
    emote?: EmoteEvent;
    chat?: ChatEvent & { senderName?: string };
}) {
    if (!emote && !chat) return null;

    const emotePhrase = emote
        ? emote.customText || emoteById(emote.emoteId)?.text || emote.emoteId
        : null;
    const hasStickerAsset = Boolean(emote?.assetUrl && isSafeEmoteAssetUrl(emote.assetUrl));

    return (
        <AnimatePresence>
            <motion.div
                key={emote ? `e-${emote.t}` : `c-${chat?.t}`}
                initial={{ opacity: 0, scale: 0.88, y: corner === 'TL' || corner === 'TR' ? 6 : -6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.18 }}
                className={`pointer-events-none absolute z-40 ${BUBBLE_ANCHOR_CLASS[corner]} max-w-[170px]`}
            >
                <div className="px-2.5 py-1 rounded-xl bg-surface-panel/96 border border-line-strong shadow-xl backdrop-blur-md flex items-center gap-1.5">
                    {hasStickerAsset && emote?.assetUrl ? (
                        <img
                            src={emote.assetUrl}
                            alt={emotePhrase || 'Sticker'}
                            width={28}
                            height={28}
                            className="w-7 h-7 object-contain shrink-0"
                        />
                    ) : null}
                    {emote && !hasStickerAsset ? (
                        <span className="text-ludo-xs font-extrabold text-ink-strong whitespace-nowrap">
                            {emotePhrase}
                        </span>
                    ) : null}
                    {!emote && chat ? (
                        <span className="text-ludo-xs font-semibold text-ink-strong truncate">
                            {chat.audience === 'team' && (
                                <span className="mr-1 text-accent font-mono uppercase">[Team]</span>
                            )}
                            <ChatContent value={chat.text} />
                        </span>
                    ) : null}
                </div>
            </motion.div>
        </AnimatePresence>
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

    const latestEmoteByColor = useMemo(() => {
        const map: Partial<Record<PlayerColor, EmoteEvent>> = {};
        for (const ev of emotes) {
            map[ev.color as PlayerColor] = ev;
        }
        return map;
    }, [emotes]);

    const latestChatByColor = useMemo(() => {
        const map: Partial<Record<PlayerColor, ChatEvent & { senderName?: string }>> = {};
        const now = Date.now();
        for (const msg of chats) {
            if (now - msg.t < 7_000) {
                map[msg.color] = msg;
            }
        }
        return map;
    }, [chats]);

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

                    return (
                        <div
                            key={`${slot.slotIndex}-${slot.color}`}
                            data-character-anchor={corner}
                            className={`pointer-events-auto absolute w-[36.5%] h-[36.5%] ${CORNER_BOX_CLASS[corner]} flex items-center justify-center p-2`}
                        >
                            <SeatSocialFloat
                                corner={corner}
                                emote={latestEmoteByColor[slot.color]}
                                chat={latestChatByColor[slot.color]}
                            />

                            {occupied ? (
                                <div
                                    onClick={() => {
                                        if (canTargetSwap) {
                                            handleCornerSwapClick(slot);
                                        }
                                    }}
                                    className={`arena-board-seat-card relative w-full h-full rounded-2xl bg-surface-panel/92 backdrop-blur-md border-2 ${
                                        isSwapSelected
                                            ? 'border-accent ring-2 ring-accent/40'
                                            : canTargetSwap
                                              ? 'border-accent/65 border-dashed cursor-pointer'
                                              : COLOR_BORDER_CLASS[slot.color]
                                    } shadow-lg flex flex-col items-center justify-center gap-1 p-2 text-center transition-all`}
                                >
                                    {/* Top micro-badges: Host / AI / Swap / Kick */}
                                    <div className="absolute top-1.5 inset-x-1.5 flex items-center justify-between gap-1">
                                        {slot.role === 'host' ? (
                                            <span className="px-1.5 py-0.5 rounded-md bg-warn/20 border border-warn/45 text-warn text-ludo-xs font-mono font-extrabold uppercase tracking-wider">
                                                HOST
                                            </span>
                                        ) : isBot ? (
                                            <span className="px-1.5 py-0.5 rounded-md bg-accent-soft border border-accent/40 text-accent text-ludo-xs font-mono font-extrabold uppercase tracking-wider">
                                                AI · {botTier}
                                            </span>
                                        ) : lobbyState.matchType === '2v2' ? (
                                            <span className="px-1.5 py-0.5 rounded-md bg-surface-recessed border border-line-soft text-ink-faint text-ludo-xs font-mono uppercase">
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
                                        className={`relative mt-2 w-11 h-11 rounded-full border-2 overflow-hidden bg-surface-recessed flex items-center justify-center shrink-0 ${
                                            slot.ready ? 'border-positive' : 'border-line-strong'
                                        } ${isBot ? 'cursor-default' : 'cursor-pointer hover:scale-105 transition-transform'}`}
                                    >
                                        {isBot ? (
                                            <SimBotIcon className="w-6 h-6 text-accent" active />
                                        ) : slot.playerAvatar ? (
                                            <PilotAvatar
                                                avatarUrl={slot.playerAvatar}
                                                name={slot.playerName || 'Pilot'}
                                                size="sm"
                                                className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                            />
                                        ) : (
                                            <PilotAvatarFallbackIcon className="w-6 h-6 text-accent" active />
                                        )}
                                    </button>

                                    {/* Callsign */}
                                    <span className="max-w-full px-1 text-ludo-xs font-bold text-ink-strong truncate leading-tight">
                                        {slot.playerName || `Pilot ${slot.playerId?.slice(-4).toUpperCase()}`}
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
                                                className={`px-2 py-0.5 rounded-full text-ludo-xs font-mono font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
                                                    slot.ready
                                                        ? 'bg-positive/15 border-positive/45 text-positive'
                                                        : 'bg-accent-soft border-accent/45 text-accent hover:bg-accent hover:text-accent-ink'
                                                }`}
                                            >
                                                {slot.ready ? 'Ready' : 'Tap Ready'}
                                            </button>
                                        ) : slot.ready ? (
                                            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-positive/15 border border-positive/35 text-positive text-ludo-xs font-mono font-bold uppercase tracking-wider">
                                                <CheckGlyphIcon className="w-3 h-3" />
                                                <span>Ready</span>
                                            </span>
                                        ) : (
                                            <span className="px-2 py-0.5 rounded-full bg-surface-recessed border border-line-soft text-ink-faint text-ludo-xs font-mono uppercase">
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
                                /* Open Corner Drop-Zone: Dashed Radar + Invite Friend + Free-only Add Bot */
                                <div
                                    onClick={() => {
                                        if (canTargetSwap) {
                                            handleCornerSwapClick(slot);
                                        }
                                    }}
                                    className={`relative w-full h-full rounded-2xl bg-surface-panel/72 backdrop-blur-sm border-2 border-dashed ${
                                        canTargetSwap
                                            ? 'border-accent cursor-pointer'
                                            : 'border-line-strong/80'
                                    } flex flex-col items-center justify-center gap-1.5 p-2 text-center transition-colors`}
                                >
                                    <div className="pointer-events-none absolute inset-2 flex items-center justify-center opacity-55">
                                        <div className="relative w-20 h-20">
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
                                                className="relative z-10 px-2.5 py-1 rounded-full bg-surface-panel/95 border border-line-strong hover:border-accent text-ink-strong hover:text-accent text-ludo-xs font-semibold shadow-sm transition-colors cursor-pointer whitespace-nowrap"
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
                                                    className="relative z-10 px-2 py-0.5 rounded-full bg-surface-recessed/90 border border-line-soft hover:border-accent/50 text-ink-muted hover:text-accent text-ludo-xs font-mono font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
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
                                className={`pointer-events-none absolute w-[35%] h-[35%] ${CORNER_BOX_CLASS[corner]} flex items-center justify-center p-2`}
                            >
                                <div className="w-full h-full rounded-2xl border border-dashed border-accent/35 bg-surface-panel/45 backdrop-blur-xs flex flex-col items-center justify-center gap-1">
                                    <div className="relative w-12 h-12">
                                        <DashedRadarRing className="text-accent/60" />
                                    </div>
                                    <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-faint">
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
                            className={`pointer-events-auto absolute w-[36%] h-[36%] ${CORNER_BOX_CLASS[corner]} flex items-center justify-center p-2`}
                        >
                            <SeatSocialFloat
                                corner={corner}
                                emote={latestEmoteByColor[color]}
                                chat={latestChatByColor[color]}
                            />

                            <motion.div
                                initial={isMatched && !isSelfCorner ? { opacity: 0, scale: 0.84 } : false}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                className={`arena-board-seat-card relative w-full h-full rounded-2xl bg-surface-panel/94 backdrop-blur-md border-2 ${
                                    isMatched && seated?.connected
                                        ? COLOR_BORDER_CLASS[color]
                                        : 'border-line-strong'
                                } shadow-xl flex flex-col items-center justify-center gap-1 p-2 text-center`}
                            >
                                <button
                                    type="button"
                                    disabled={!seated || seated.isAi || seated.isSelf}
                                    onClick={() => {
                                        if (seated && !seated.isAi && !seated.isSelf) {
                                            liveOnline.onOpenProfile?.(seated.address);
                                        }
                                    }}
                                    className={`relative w-12 h-12 rounded-full border-2 overflow-hidden bg-surface-recessed flex items-center justify-center shrink-0 ${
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
                                        <span className="px-1.5 py-0.5 rounded-full bg-positive/15 border border-positive/35 text-positive text-ludo-xs font-mono font-bold uppercase tracking-wider">
                                            YOU · LV {prog ? prog.level : idleSelf?.level ?? 1}
                                        </span>
                                    ) : seated?.isAi ? (
                                        <span className="px-1.5 py-0.5 rounded-full bg-accent-soft border border-accent/35 text-accent text-ludo-xs font-mono font-bold uppercase tracking-wider">
                                            PRO AI
                                        </span>
                                    ) : (
                                        <span className="px-1.5 py-0.5 rounded-full bg-surface-recessed border border-line-soft text-ink-muted text-ludo-xs font-mono font-bold uppercase tabular-nums">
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
                    className={`absolute ${CORNER_BOX_CLASS[corner]} w-[36%] p-1.5 flex items-end justify-start`}
                >
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-surface-panel/85 border border-line-soft backdrop-blur-md shadow-sm">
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
