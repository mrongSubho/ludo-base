"use client";

import React from "react";
import {
    LuCrown,
    LuEye,
    LuEyeOff,
    LuGlobe,
    LuLock,
    LuPlus,
    LuSwords,
    LuUsers,
    LuZap,
} from "react-icons/lu";
import {
    formatArenaChips,
    type ArenaDirectoryRoom,
    type ArenaPlayerSeat,
} from "@3077/protocol/arena/types";
import { PILOT_AVATAR_IDS } from "@3077/protocol/avatars";
import { HudCornerTicks } from "../HudPrimitives";
import { PilotAvatar } from "../PilotAvatar";
import { ChipsHexIcon } from "../icons";

interface ArenaRoomCardProps {
    room: ArenaDirectoryRoom;
    onInspect: (room: ArenaDirectoryRoom) => void;
    onJoinSeat: (room: ArenaDirectoryRoom, seatIndex?: number) => void;
    onWatch: (roomCode: string) => void;
    onOpenProfile?: (wallet: string) => void;
    /** Desktop widescreen card variants; omitted on mobile (<1024px) to preserve legacy layout 100%. */
    desktopLayout?: "card" | "featured";
}

function resolveDesktopSeatAvatar(seat: ArenaPlayerSeat, seatIndex: number): string {
    if (seat.avatarUrl && seat.avatarUrl.trim()) return seat.avatarUrl;
    const seedStr = `${seat.username || "pilot"}-${seatIndex}`;
    let hash = 0;
    for (let i = 0; i < seedStr.length; i++) {
        hash = (hash * 31 + seedStr.charCodeAt(i)) >>> 0;
    }
    return `avatar:${PILOT_AVATAR_IDS[hash % PILOT_AVATAR_IDS.length]}`;
}

function DesktopSeatTile({
    seat,
    seatIndex,
    featured = false,
    canJoin,
    onJoin,
    onOpenProfile,
}: {
    seat?: ArenaPlayerSeat;
    seatIndex: number;
    featured?: boolean;
    canJoin: boolean;
    onJoin: (seatIndex: number) => void;
    onOpenProfile?: (wallet: string) => void;
}) {
    const boxCls = featured ? "w-14 h-14 rounded-xl" : "w-10 h-10 rounded-xl";
    const widthCls = featured ? "w-[74px]" : "w-[66px]";

    if (!seat) {
        return (
            <button
                type="button"
                disabled={!canJoin}
                onClick={(e) => {
                    e.stopPropagation();
                    if (canJoin) onJoin(seatIndex);
                }}
                className={`flex flex-col items-center gap-1 group/slot shrink-0 ${widthCls} ${
                    canJoin ? "cursor-pointer" : "cursor-default"
                }`}
                title={canJoin ? `Join Seat #${seatIndex + 1}` : "Open seat"}
            >
                <span
                    className={`${boxCls} border border-dashed flex items-center justify-center transition-colors ${
                        canJoin
                            ? "border-accent/60 bg-accent-soft/60 text-accent group-hover/slot:border-accent group-hover/slot:bg-accent-soft"
                            : "border-line-soft bg-surface-recessed text-ink-faint"
                    }`}
                >
                    <LuPlus className="w-4 h-4" />
                </span>
                <span className="text-ludo-xs font-mono text-ink-muted truncate w-full text-center">
                    {canJoin ? "Open Seat" : "Open"}
                </span>
            </button>
        );
    }

    const avatarRef = resolveDesktopSeatAvatar(seat, seatIndex);
    const cleanName = (seat.username || "Pilot").replace(/^Bot\s+/i, "");
    const canOpenProfile = Boolean(onOpenProfile && seat.walletAddress);
    const seatContent = (
        <>
            <div className="relative">
                <div
                    className={`${boxCls} overflow-hidden border border-line-strong bg-surface-recessed flex items-center justify-center group-hover/seat:border-accent transition-colors`}
                >
                    <PilotAvatar
                        avatarUrl={avatarRef}
                        name={cleanName}
                        size={featured ? "lg" : "sm"}
                        className="!w-full !h-full !rounded-none !border-0 !ring-0"
                    />
                </div>
                {seat.isHost && (
                    <span className="absolute -bottom-1 -left-1 w-4 h-4 rounded-full bg-warn text-accent-ink flex items-center justify-center shadow">
                        <LuCrown className="w-2.5 h-2.5" />
                    </span>
                )}
            </div>
            <span className="text-ludo-xs font-semibold text-ink-strong truncate w-full text-center leading-tight">
                {cleanName}
            </span>
            {seat.clanTag && (
                <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-ink-faint uppercase leading-none max-w-full truncate">
                    {seat.clanTag}
                </span>
            )}
        </>
    );

    if (canOpenProfile) {
        return (
            <button
                type="button"
                onClick={(e) => {
                    e.stopPropagation();
                    if (seat.walletAddress) onOpenProfile?.(seat.walletAddress);
                }}
                aria-label={`Open ${cleanName} profile`}
                className={`flex flex-col items-center gap-1 shrink-0 ${widthCls} cursor-pointer group/seat bg-transparent border-0 p-0 text-center`}
                title={seat.clanTag ? `[${seat.clanTag}] ${seat.username}` : seat.username}
            >
                {seatContent}
            </button>
        );
    }

    return (
        <div
            className={`flex flex-col items-center gap-1 shrink-0 ${widthCls}`}
            title={seat.clanTag ? `[${seat.clanTag}] ${seat.username}` : seat.username}
        >
            {seatContent}
        </div>
    );
}

function SeatAvatarSlot({
    seat,
    seatIndex,
    accentColor,
    canJoin,
    onJoin,
    onOpenProfile,
}: {
    seat?: ArenaPlayerSeat;
    seatIndex: number;
    accentColor: string;
    canJoin: boolean;
    onJoin: (seatIndex: number) => void;
    onOpenProfile?: (wallet: string) => void;
}) {
    if (!seat) {
        return (
            <button
                type="button"
                disabled={!canJoin}
                onClick={(e) => {
                    e.stopPropagation();
                    if (canJoin) onJoin(seatIndex);
                }}
                className="flex flex-col items-center gap-0.5 group/slot shrink-0 w-[40px]"
                title={canJoin ? `Join Seat #${seatIndex + 1}` : "Empty seat"}
            >
                <span
                    className={`w-8 h-8 rounded-full border border-dashed flex items-center justify-center transition-all ${
                        canJoin
                            ? "border-accent/65 bg-accent-soft text-accent group-hover/slot:scale-105 group-hover/slot:border-accent"
                            : "border-line-soft bg-surface-recessed text-ink-faint"
                    }`}
                >
                    <LuPlus className="w-3.5 h-3.5" />
                </span>
                <span className="text-ludo-xs leading-tight font-mono text-ink-muted truncate w-full text-center">
                    {canJoin ? "Join" : "Open"}
                </span>
            </button>
        );
    }

    const initials = (seat.username || "PL").slice(0, 2).toUpperCase();
    const canOpenProfile = Boolean(onOpenProfile && seat.walletAddress);
    const slotContent = (
        <>
            <div className="relative">
                <div
                    className="hud-avatar-frame w-8 h-8 rounded-full overflow-hidden flex items-center justify-center font-mono text-ludo-xs font-bold border bg-surface-recessed text-ink-strong"
                    style={{
                        borderColor: `${accentColor}88`,
                        boxShadow: `0 0 8px ${accentColor}26`,
                    }}
                >
                    {seat.avatarUrl ? (
                        <PilotAvatar
                            avatarUrl={seat.avatarUrl}
                            name={seat.username}
                            size="xs"
                            className="!w-full !h-full !border-0 !rounded-none !ring-0"
                        />
                    ) : (
                        <span>{initials}</span>
                    )}
                </div>

                {seat.isHost && (
                    <span className="absolute -bottom-0.5 -left-1 w-3.5 h-3.5 rounded-full bg-warn text-accent-ink flex items-center justify-center shadow z-10">
                        <LuCrown className="w-2 h-2" />
                    </span>
                )}

                {seat.clanTag && (
                    <span
                        className="text-ludo-xs leading-none absolute -top-1.5 -right-1.5 z-10 px-1 py-[1px] rounded-[4px] bg-surface-page/95 border font-mono font-extrabold uppercase tracking-wider shadow-sm max-w-[34px] truncate"
                        style={{
                            borderColor: `${accentColor}88`,
                            color: accentColor,
                            boxShadow: `0 2px 6px ${accentColor}30`,
                        }}
                    >
                        {seat.clanTag}
                    </span>
                )}
            </div>

            <span className="text-ludo-xs leading-tight font-mono text-ink-strong truncate w-full text-center">
                {seat.username}
            </span>
        </>
    );

    if (canOpenProfile) {
        return (
            <button
                type="button"
                onClick={(e) => {
                    e.stopPropagation();
                    if (seat.walletAddress) onOpenProfile?.(seat.walletAddress);
                }}
                aria-label={`Open ${seat.username} profile`}
                className="flex flex-col items-center gap-0.5 shrink-0 w-[40px] cursor-pointer bg-transparent border-0 p-0 text-center"
                title={seat.clanTag ? `[${seat.clanTag}] ${seat.username}` : seat.username}
            >
                {slotContent}
            </button>
        );
    }

    return (
        <div
            className="flex flex-col items-center gap-0.5 shrink-0 w-[40px]"
            title={seat.clanTag ? `[${seat.clanTag}] ${seat.username}` : seat.username}
        >
            {slotContent}
        </div>
    );
}

export function ArenaRoomCard({
    room,
    onInspect,
    onJoinSeat,
    onWatch,
    onOpenProfile,
    desktopLayout,
}: ArenaRoomCardProps) {
    const isOpen = room.kind === "open";
    const canJoin = isOpen && room.seats.length < room.maxSeats;
    const allowInspect = room.allowInspect !== false;
    const canWatch = allowInspect && Boolean(room.roomCode);
    const allowBetting = room.allowBetting !== false;
    const isBetOpen = allowBetting && room.betWindowStatus === "open";
    const accent = room.tier.accentColor;

    const seatsByIndex: Array<ArenaPlayerSeat | undefined> = Array.from(
        { length: room.maxSeats },
        (_, idx) => room.seats[idx],
    );

    if (desktopLayout) {
        const isFeatured = desktopLayout === "featured";
        const renderDesktopMatchup = () => {
            if (room.matchShape === "1v1") {
                return (
                    <>
                        <DesktopSeatTile seat={seatsByIndex[0]} seatIndex={0} featured={isFeatured} canJoin={canJoin} onJoin={(i) => onJoinSeat(room, i)} onOpenProfile={onOpenProfile} />
                        <span className="px-1.5 font-mono text-ludo-xs font-extrabold text-accent shrink-0">VS</span>
                        <DesktopSeatTile seat={seatsByIndex[1]} seatIndex={1} featured={isFeatured} canJoin={canJoin} onJoin={(i) => onJoinSeat(room, i)} onOpenProfile={onOpenProfile} />
                    </>
                );
            }
            if (room.matchShape === "2v2") {
                return (
                    <>
                        <DesktopSeatTile seat={seatsByIndex[0]} seatIndex={0} featured={isFeatured} canJoin={canJoin} onJoin={(i) => onJoinSeat(room, i)} onOpenProfile={onOpenProfile} />
                        <DesktopSeatTile seat={seatsByIndex[1]} seatIndex={1} featured={isFeatured} canJoin={canJoin} onJoin={(i) => onJoinSeat(room, i)} onOpenProfile={onOpenProfile} />
                        <span className="px-1.5 font-mono text-ludo-xs font-extrabold text-accent shrink-0">VS</span>
                        <DesktopSeatTile seat={seatsByIndex[2]} seatIndex={2} featured={isFeatured} canJoin={canJoin} onJoin={(i) => onJoinSeat(room, i)} onOpenProfile={onOpenProfile} />
                        <DesktopSeatTile seat={seatsByIndex[3]} seatIndex={3} featured={isFeatured} canJoin={canJoin} onJoin={(i) => onJoinSeat(room, i)} onOpenProfile={onOpenProfile} />
                    </>
                );
            }
            return seatsByIndex.map((s, idx) => (
                <DesktopSeatTile key={idx} seat={s} seatIndex={idx} featured={isFeatured} canJoin={canJoin} onJoin={(i) => onJoinSeat(room, i)} onOpenProfile={onOpenProfile} />
            ));
        };

        return (
            <div
                onClick={() => onInspect(room)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onInspect(room);
                    }
                }}
                className={`desktop-card group relative flex flex-col justify-between gap-3 cursor-pointer hover:border-line-strong transition-colors ${
                    isFeatured
                        ? "p-5 border-accent/40 bg-surface-panel/95"
                        : "p-4"
                }`}
            >
                {isFeatured && (
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-[0.18em] text-accent">
                            Featured Live Match
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-ludo-xs font-mono text-ink-muted tabular-nums">
                            <span className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot" />
                            <span>LIVE BROADCAST</span>
                            <span>·</span>
                            <LuEye className="w-3.5 h-3.5 text-accent" />
                            <span>{room.spectatorCount}</span>
                        </span>
                    </div>
                )}

                {/* Meta Row */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span
                            className={`font-extrabold uppercase tracking-wider text-ink-strong ${
                                isFeatured ? "text-ludo-xl" : "text-ludo-sm font-mono"
                            }`}
                        >
                            {room.tier.label}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft inline-flex items-center gap-1 text-ludo-xs font-mono font-semibold text-ink-strong uppercase">
                            {room.gameMode === "power" ? (
                                <LuZap className="w-3 h-3 text-warn" />
                            ) : (
                                <LuSwords className="w-3 h-3 text-accent" />
                            )}
                            <span>{room.matchShape} {room.gameMode}</span>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft inline-flex items-center gap-1 text-ludo-xs font-mono font-bold text-warn tabular-nums">
                            <ChipsHexIcon className="w-3 h-3 shrink-0" active={room.wager > 0} />
                            <span>{room.wager > 0 ? `${formatArenaChips(room.wager)} CHIPS` : "FREE"}</span>
                        </span>
                        {room.isDemoAi && (
                            <span className="px-1.5 py-0.5 rounded-md bg-surface-recessed border border-line-soft font-mono text-ludo-xs font-bold uppercase text-ink-muted">
                                AI
                            </span>
                        )}
                        {isBetOpen && (
                            <span className="px-2 py-0.5 rounded-md bg-positive/15 border border-positive/35 text-positive text-ludo-xs font-mono font-bold uppercase tabular-nums">
                                {room.totalBetVolume > 0 ? `BET POT ${formatArenaChips(room.totalBetVolume)}` : "BET OPEN"}
                            </span>
                        )}
                    </div>

                    {!isFeatured && (
                        <div className="flex items-center gap-1.5 shrink-0 text-ludo-xs font-mono text-ink-muted tabular-nums">
                            {room.isPrivate ? (
                                <LuLock className="w-3.5 h-3.5 text-warn" title="Private Room" />
                            ) : (
                                <LuGlobe className="w-3.5 h-3.5 text-ink-faint" title="Public Table" />
                            )}
                            {room.streamingEnabled ? (
                                <LuEye className="w-3.5 h-3.5 text-accent" />
                            ) : (
                                <LuEyeOff className="w-3.5 h-3.5 text-ink-faint" />
                            )}
                            <span>{room.spectatorCount}</span>
                        </div>
                    )}
                </div>

                {/* Matchup Avatars + Action CTA */}
                <div className="flex items-center justify-between gap-4 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar py-0.5">
                        {renderDesktopMatchup()}
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1">
                        {isOpen ? (
                            <button
                                type="button"
                                disabled={!canJoin}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (canJoin) onJoinSeat(room);
                                }}
                                className={`h-9 px-4 rounded-lg font-mono text-ludo-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 transition-opacity ${
                                    canJoin
                                        ? "bg-accent hover:brightness-105 text-accent-ink cursor-pointer"
                                        : "bg-surface-recessed border border-line-soft text-ink-faint cursor-not-allowed opacity-60"
                                }`}
                            >
                                {canJoin && <LuPlus className="w-3.5 h-3.5" />}
                                <span>{canJoin ? "Join" : "Full"}</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                disabled={!canWatch}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (canWatch && room.roomCode) onWatch(room.roomCode);
                                }}
                                className={`h-9 px-4 rounded-lg font-mono text-ludo-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors ${
                                    !canWatch
                                        ? "bg-surface-recessed border border-line-soft text-ink-faint cursor-not-allowed opacity-60"
                                        : isFeatured || isBetOpen
                                          ? "bg-accent hover:brightness-105 text-accent-ink cursor-pointer"
                                          : "bg-surface-recessed hover:bg-surface-hover border border-accent/45 text-accent cursor-pointer"
                                }`}
                            >
                                <LuEye className="w-3.5 h-3.5" />
                                <span>{!allowInspect ? "Private" : !room.roomCode ? "Unavailable" : isBetOpen ? "Watch & Predict" : "Watch Match"}</span>
                            </button>
                        )}
                        {!allowBetting && (
                            <span className="text-ludo-xs font-mono text-ink-faint uppercase">
                                No Bets
                            </span>
                        )}
                        {room.totalBetVolume > 0 && !isBetOpen && (
                            <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                                Pot {formatArenaChips(room.totalBetVolume)}
                            </span>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div
            onClick={() => onInspect(room)}
            role="button"
            data-press="none"
            tabIndex={0}
            onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onInspect(room);
                }
            }}
            className="card-3077 relative rounded-xl border px-2.5 py-2 transition-all cursor-pointer overflow-hidden space-y-1 bg-surface-panel"
            style={{
                borderColor: `${accent}4D`,
                backgroundImage: `radial-gradient(circle at top right, ${accent}22, transparent 62%)`,
                boxShadow: `inset 2px 0 0 ${accent}99`,
            }}
        >
            {room.tier.isVip && <HudCornerTicks />}
            {room.wager > 0 && (
                <span
                    aria-hidden="true"
                    className="pointer-events-none select-none absolute bottom-1 right-2 font-mono font-extrabold text-ludo-lg tracking-widest opacity-10"
                    style={{ color: accent }}
                >
                    {room.tier.label}
                </span>
            )}

            {/* Top Meta Ribbon (compact single line) */}
            <div className="flex items-center justify-between gap-1.5 relative z-[1] min-w-0">
                <div className="flex items-center gap-1 min-w-0 flex-nowrap overflow-hidden">
                    <span
                        className="px-1.5 py-[1px] rounded font-mono text-ludo-xs font-extrabold uppercase tracking-wider border shrink-0"
                        style={{
                            backgroundColor: `${accent}24`,
                            borderColor: `${accent}66`,
                            color: accent,
                        }}
                    >
                        {room.tier.label}
                    </span>

                    <span className="inline-flex items-center gap-0.5 text-ludo-xs font-bold uppercase text-ink-strong shrink-0">
                        {room.gameMode === "power" ? (
                            <LuZap className="w-3 h-3 text-warn" />
                        ) : (
                            <LuSwords className="w-3 h-3 text-accent" />
                        )}
                        <span>{room.gameMode}</span>
                    </span>

                    <span className="inline-flex items-center gap-0.5 text-ludo-xs font-mono text-ink-muted shrink-0">
                        <LuUsers className="w-2.5 h-2.5" />
                        <span>{room.matchShape}</span>
                    </span>

                    <span
                        className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded bg-surface-recessed border text-ludo-xs font-mono font-bold shrink-0"
                        style={{
                            borderColor: `${accent}44`,
                            color: room.wager > 0 ? accent : "var(--ink-muted)",
                        }}
                    >
                        <ChipsHexIcon className="w-3 h-3 shrink-0" active={room.wager > 0} />
                        <span>{formatArenaChips(room.wager)}</span>
                    </span>

                    {room.isDemoAi && (
                        <span className="px-1 py-[1px] rounded bg-surface-recessed border border-line-soft font-mono text-ludo-xs font-bold uppercase text-ink-muted shrink-0">
                            AI
                        </span>
                    )}
                </div>

                {/* Right Status */}
                <div className="flex items-center gap-1.5 shrink-0 text-ludo-xs font-mono text-ink-muted">
                    {isBetOpen && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded bg-positive/15 border border-positive/40 text-positive font-bold uppercase">
                            <span className="hud-status-breath w-1.5 h-1.5 rounded-full bg-positive" />
                            <span>BET</span>
                        </span>
                    )}
                    {room.isPrivate ? (
                        <LuLock className="w-3 h-3 text-warn" title="Private Room" />
                    ) : (
                        <LuGlobe className="w-3 h-3 text-ink-faint" title="Public Table" />
                    )}
                    <span className="inline-flex items-center gap-0.5">
                        {room.streamingEnabled ? (
                            <LuEye className="w-3 h-3 text-accent" />
                        ) : (
                            <LuEyeOff className="w-3 h-3 text-ink-faint" />
                        )}
                        <span className="tabular-nums">{room.spectatorCount}</span>
                    </span>
                </div>
            </div>

            {/* Bottom Matrix: Compact Avatars (with pt-2 for clan tag headroom) + Action CTA */}
            <div className="flex items-center justify-between gap-2 relative z-[1]">
                <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar pt-2 pb-0.5">
                    {room.matchShape === "1v1" ? (
                        <>
                            <SeatAvatarSlot
                                seat={seatsByIndex[0]}
                                seatIndex={0}
                                accentColor={accent}
                                canJoin={canJoin}
                                onJoin={(idx) => onJoinSeat(room, idx)}
                                onOpenProfile={onOpenProfile}
                            />
                            <span className="px-0.5 font-mono text-ludo-xs font-extrabold italic text-ink-muted shrink-0">
                                VS
                            </span>
                            <SeatAvatarSlot
                                seat={seatsByIndex[1]}
                                seatIndex={1}
                                accentColor={accent}
                                canJoin={canJoin}
                                onJoin={(idx) => onJoinSeat(room, idx)}
                                onOpenProfile={onOpenProfile}
                            />
                        </>
                    ) : room.matchShape === "2v2" ? (
                        <>
                            <SeatAvatarSlot
                                seat={seatsByIndex[0]}
                                seatIndex={0}
                                accentColor={accent}
                                canJoin={canJoin}
                                onJoin={(idx) => onJoinSeat(room, idx)}
                                onOpenProfile={onOpenProfile}
                            />
                            <SeatAvatarSlot
                                seat={seatsByIndex[1]}
                                seatIndex={1}
                                accentColor={accent}
                                canJoin={canJoin}
                                onJoin={(idx) => onJoinSeat(room, idx)}
                                onOpenProfile={onOpenProfile}
                            />
                            <span className="px-0.5 font-mono text-ludo-xs font-extrabold italic text-ink-muted shrink-0">
                                VS
                            </span>
                            <SeatAvatarSlot
                                seat={seatsByIndex[2]}
                                seatIndex={2}
                                accentColor={accent}
                                canJoin={canJoin}
                                onJoin={(idx) => onJoinSeat(room, idx)}
                                onOpenProfile={onOpenProfile}
                            />
                            <SeatAvatarSlot
                                seat={seatsByIndex[3]}
                                seatIndex={3}
                                accentColor={accent}
                                canJoin={canJoin}
                                onJoin={(idx) => onJoinSeat(room, idx)}
                                onOpenProfile={onOpenProfile}
                            />
                        </>
                    ) : (
                        seatsByIndex.map((s, idx) => (
                            <SeatAvatarSlot
                                key={idx}
                                seat={s}
                                seatIndex={idx}
                                accentColor={accent}
                                canJoin={canJoin}
                                onJoin={(seatIdx) => onJoinSeat(room, seatIdx)}
                                onOpenProfile={onOpenProfile}
                            />
                        ))
                    )}
                </div>

                {/* Primary CTA on Right */}
                <div className="shrink-0 flex flex-col items-end gap-0.5 pt-1">
                    {isOpen ? (
                        <button
                            type="button"
                            disabled={!canJoin}
                            onClick={(e) => {
                                e.stopPropagation();
                                if (canJoin) onJoinSeat(room);
                            }}
                            className={`fee-preset-3077 px-2.5 py-1.5 rounded-lg font-mono text-ludo-xs font-bold uppercase tracking-wider inline-flex items-center gap-1 transition-all active:scale-95 ${
                                canJoin
                                    ? "bg-accent hover:opacity-90 text-accent-ink shadow-[0_0_12px_color-mix(in_srgb,var(--accent)_26%,transparent)]"
                                    : "bg-surface-recessed border border-line-soft text-ink-faint cursor-not-allowed opacity-70"
                            }`}
                        >
                            {canJoin && <LuPlus className="w-3 h-3" />}
                            <span>{canJoin ? "Join" : "Full"}</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            disabled={!canWatch}
                            onClick={(e) => {
                                e.stopPropagation();
                                if (canWatch && room.roomCode) onWatch(room.roomCode);
                            }}
                            title={canWatch ? (isBetOpen ? "Watch match & place predictions" : "Watch live match") : "Inspect disabled by host"}
                            className={`fee-preset-3077 px-2.5 py-1.5 rounded-lg font-mono text-ludo-xs font-bold uppercase tracking-wider inline-flex items-center gap-1 transition-all active:scale-95 ${
                                !canWatch
                                    ? "bg-surface-recessed border border-line-soft text-ink-faint cursor-not-allowed opacity-70"
                                    : isBetOpen
                                    ? "bg-positive hover:opacity-90 text-accent-ink shadow-[0_0_12px_color-mix(in_srgb,var(--positive)_28%,transparent)]"
                                    : "bg-accent-soft hover:bg-accent/20 border border-accent/45 text-accent"
                            }`}
                        >
                            <LuEye className="w-3 h-3" />
                            <span>{!allowInspect ? "No Inspect" : !room.roomCode ? "Unavailable" : isBetOpen ? "Watch & Bet" : "Watch"}</span>
                        </button>
                    )}

                    {!allowBetting && (
                        <span className="text-ludo-xs leading-tight font-mono text-ink-faint uppercase">
                            No Bets
                        </span>
                    )}

                    {room.totalBetVolume > 0 && (
                        <span className="text-ludo-xs leading-tight font-mono text-ink-faint tabular-nums">
                            Pot {formatArenaChips(room.totalBetVolume)}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
}
