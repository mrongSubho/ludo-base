"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { FiTv, FiStar } from "react-icons/fi";
import { LuMonitor, LuRefreshCw, LuUsers, LuEye, LuCrown } from "react-icons/lu";
import { supabase } from "@3077/client/supabase";
import { getFollowed, toggleFollow } from "@3077/client/follow";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useGuestWall } from "@/hooks/GuestWallContext";
import { uniqueRealtimeTopic } from "@/lib/realtimeTopic";
import { LiveArenaStage, type StageRoom } from "./LiveArenaStage";
import { ArenaRoomCard } from "./arena/ArenaRoomCard";
import { MatchInspectionSheet } from "./arena/MatchInspectionSheet";
import type { ArenaDirectoryDelta, ArenaDirectoryResponse, ArenaDirectoryRoom } from "@3077/protocol/arena/types";
import { applyArenaDirectoryDelta } from "@3077/protocol/arena/directoryDelta";
import { recordLatencyObservation } from "@3077/client/latencyTrace";
import { ThinkingOrb } from "./ThinkingOrb";
import { ArenaBladesIcon } from "./icons";
import { useIsDesktop } from "@/hooks/useIsDesktop";

const ClanProfileModal = dynamic(() => import("./ClanProfileModal"), { ssr: false });

export const LiveTile = () => (
    <div className="hud-chamfer-sm w-6 h-6 rounded-lg bg-accent-soft border border-accent/35 flex items-center justify-center">
        <ArenaBladesIcon className="w-3.5 h-3.5 text-accent" />
    </div>
);

type ArenaFilter = "all" | "open" | "live" | "vip";

interface LiveArenaContentProps {
    onWatchMatch?: (roomCode: string) => void;
    onJoinDemoMatch?: (room: ArenaDirectoryRoom) => void;
    onOpenProfile?: (wallet: string) => void;
    onClosePanel?: () => void;
    onStats?: (live: number, watching: number, vol: number, openCount?: number) => void;
}

const PredictorsStrip = ({ refreshSignal }: { refreshSignal: number }) => {
    const [board, setBoard] = useState<
        { rank: number; player_id: string; username: string; avatar_url: string | null; wins: number; profit: number }[]
    >([]);
    const { address, isGuest } = useCurrentUser();
    const activeAddress = !isGuest && address ? address : undefined;
    const [followed, setFollowed] = useState<string[]>([]);

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch(`/api/predictors/board?_t=${refreshSignal}`, { cache: "no-store" });
                if (res.ok) setBoard((await res.json()).slice(0, 3));
            } catch {
                /* decorative strip */
            }
        })();
        setFollowed(getFollowed(activeAddress));
    }, [activeAddress, refreshSignal]);

    if (board.length === 0) return null;

    return (
        <div className="px-3 pt-1.5 relative z-10 shrink-0">
            <div className="flex items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft/45 px-2.5 py-1">
                <span className="text-ludo-xs font-bold uppercase tracking-[0.16em] text-accent shrink-0 font-mono">
                    Sharpest
                </span>
                <div className="flex-1 min-w-0 flex items-center gap-2.5 overflow-hidden">
                    {board.map((p) => (
                        <div key={p.player_id} className="flex items-center gap-1 min-w-0">
                            <span className="text-ludo-xs font-bold text-accent/80 tabular-nums font-mono">
                                #{p.rank}
                            </span>
                            <span className="text-ludo-xs font-bold text-ink-strong truncate max-w-[72px]">
                                {p.username}
                            </span>
                            <span
                                className={`text-ludo-xs font-bold tabular-nums font-mono ${
                                    p.profit >= 0 ? "text-positive" : "text-ink-muted"
                                }`}
                            >
                                {p.profit >= 0 ? "+" : ""}
                                {p.profit.toLocaleString()}
                            </span>
                            {activeAddress && (
                                <button
                                    type="button"
                                    onClick={() => setFollowed(toggleFollow(activeAddress, p.player_id))}
                                    aria-label={
                                        followed.includes(p.player_id.toLowerCase())
                                            ? `Unfollow ${p.username}`
                                            : `Follow ${p.username}`
                                    }
                                    className="shrink-0 w-5 h-5 flex items-center justify-center rounded-full hover:bg-surface-hover transition-all"
                                >
                                    <FiStar
                                        className={`w-3 h-3 ${
                                            followed.includes(p.player_id.toLowerCase())
                                                ? "text-warn fill-warn"
                                                : "text-ink-faint"
                                        }`}
                                    />
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
};

export const LiveArenaContent = ({
    onWatchMatch,
    onJoinDemoMatch,
    onOpenProfile,
    onClosePanel,
    onStats,
}: LiveArenaContentProps) => {
    const isDesktop = useIsDesktop();
    const { guard } = useGuestWall();
    const [directory, setDirectory] = useState<ArenaDirectoryResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [refreshSignal, setRefreshSignal] = useState(0);
    const [view, setView] = useState<"list" | "stage">("list");
    const [filter, setFilter] = useState<ArenaFilter>("all");
    const [inspectRoomId, setInspectRoomId] = useState<string | null>(null);
    const [inspectClanTag, setInspectClanTag] = useState<string | null>(null);
    const refreshingRef = useRef(false);

    const fetchDirectory = useCallback(async (bypassCache = false) => {
        try {
            const url = bypassCache
                ? `/api/live-arena/directory?_t=${Date.now()}`
                : "/api/live-arena/directory";
            const res = await fetch(url, { cache: "no-store" });
            if (!res.ok) return;
            const data = (await res.json()) as ArenaDirectoryResponse;
            setDirectory(data);
        } catch {
            /* keep previous snapshot */
        } finally {
            setLoading(false);
        }
    }, []);

    const handleManualRefresh = useCallback(async () => {
        if (refreshingRef.current) return;
        refreshingRef.current = true;
        setRefreshing(true);
        setRefreshSignal((s) => s + 1);
        const minSpin = new Promise((r) => window.setTimeout(r, 420));
        try {
            await Promise.all([fetchDirectory(true), minSpin]);
        } finally {
            refreshingRef.current = false;
            setRefreshing(false);
        }
    }, [fetchDirectory]);

    useEffect(() => {
        let initialFetched = false;
        let subscribed = false;
        let hydrateTimer: number | null = null;

        const runInitialFetch = () => {
            if (initialFetched) return;
            initialFetched = true;
            void fetchDirectory();
        };

        const scheduleHydrate = (delayMs = 300) => {
            if (hydrateTimer !== null) return;
            hydrateTimer = window.setTimeout(() => {
                hydrateTimer = null;
                void fetchDirectory(true);
            }, delayMs);
        };

        const deltaChannel = supabase
            .channel("live-arena-directory")
            .on("broadcast", { event: "directory-delta" }, ({ payload }) => {
                const delta = (payload || {}) as ArenaDirectoryDelta;
                if (!delta.event) return;
                setDirectory((prev) => applyArenaDirectoryDelta(prev, delta));
                if (typeof delta.sentAt === "number") {
                    recordLatencyObservation(
                        "live_arena_delta",
                        Math.max(0, Date.now() - delta.sentAt),
                        { traceId: delta.traceId },
                    );
                }
                scheduleHydrate(300);
            })
            .subscribe((status) => {
                if (status === "SUBSCRIBED") {
                    subscribed = true;
                    runInitialFetch();
                } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
                    subscribed = false;
                    runInitialFetch();
                }
            });

        const fallbackInitTimer = window.setTimeout(runInitialFetch, 1500);

        const changesChannel = supabase
            .channel(uniqueRealtimeTopic("live-arena-unified-directory"))
            .on("postgres_changes", { event: "*", schema: "public", table: "live_matches" }, () => {
                scheduleHydrate(300);
            })
            .on("postgres_changes", { event: "*", schema: "public", table: "live_chat" }, () => {
                scheduleHydrate(300);
            })
            .subscribe();

        const pollId = window.setInterval(() => {
            if (document.visibilityState === "hidden") return;
            if (!subscribed) {
                void fetchDirectory(true);
            }
        }, 8000);

        const healthyFallbackPollId = window.setInterval(() => {
            if (document.visibilityState === "hidden") return;
            void fetchDirectory(true);
        }, 20000);

        const onVisibility = () => {
            if (document.visibilityState === "visible") {
                void fetchDirectory(true);
            }
        };
        document.addEventListener("visibilitychange", onVisibility);

        return () => {
            window.clearTimeout(fallbackInitTimer);
            if (hydrateTimer !== null) window.clearTimeout(hydrateTimer);
            window.clearInterval(pollId);
            window.clearInterval(healthyFallbackPollId);
            document.removeEventListener("visibilitychange", onVisibility);
            void supabase.removeChannel(deltaChannel);
            void supabase.removeChannel(changesChannel);
        };
    }, [fetchDirectory]);

    const rooms = useMemo(() => directory?.rooms || [], [directory]);

    const inspectRoom = useMemo(
        () => (inspectRoomId ? rooms.find((r) => r.id === inspectRoomId) ?? null : null),
        [rooms, inspectRoomId],
    );

    useEffect(() => {
        const stats = directory?.stats;
        if (!stats) return;
        onStats?.(stats.liveCount, stats.watchingTotal, stats.volumeTotal, stats.openCount);
    }, [directory?.stats, onStats]);

    const filteredRooms = useMemo(() => {
        if (filter === "open") return rooms.filter((r) => r.kind === "open");
        if (filter === "live") return rooms.filter((r) => r.kind === "live");
        if (filter === "vip") return rooms.filter((r) => r.tier.isVip || Math.max(r.wager, r.totalBetVolume) >= 500_000);
        return rooms;
    }, [rooms, filter]);

    const featuredRoom = useMemo(() => {
        if (!isDesktop || filter === "open") return null;
        const liveCandidates = filteredRooms.filter((r) => r.kind === "live" && r.allowInspect !== false);
        if (liveCandidates.length === 0) return null;
        return [...liveCandidates].sort(
            (a, b) =>
                (b.totalBetVolume + b.wager) - (a.totalBetVolume + a.wager) ||
                b.spectatorCount - a.spectatorCount,
        )[0];
    }, [isDesktop, filter, filteredRooms]);

    const gridRooms = useMemo(() => {
        if (!featuredRoom) return filteredRooms;
        return filteredRooms.filter((r) => r.id !== featuredRoom.id);
    }, [filteredRooms, featuredRoom]);

    const stageMatches: StageRoom[] = useMemo(() => {
        const liveOnly = rooms.filter((r) => r.kind === "live" && r.roomCode && r.allowInspect !== false);
        if (liveOnly.length > 0) {
            return liveOnly.map((r) => ({
                match_id: r.matchId || r.id,
                room_code: r.roomCode!,
                bet_window_status: r.betWindowStatus === "settled" ? "closed" : r.betWindowStatus,
                spectator_count: r.spectatorCount,
                created_at: r.createdAt,
                game_mode: r.gameMode,
                total_bet_volume: r.totalBetVolume,
            }));
        }
        return [
            {
                match_id: "power4p-ai",
                room_code: "ARENA-POWER-4P",
                bet_window_status: "closed",
                spectator_count: 0,
                created_at: new Date().toISOString(),
                game_mode: "power",
                total_bet_volume: 0,
            },
        ];
    }, [rooms]);

    const handleWatch = useCallback(
        (roomCode: string) => {
            onWatchMatch?.(roomCode);
        },
        [onWatchMatch],
    );

    const handleJoinSeat = useCallback(
        (room: ArenaDirectoryRoom, seatIndex?: number) => {
            if (room.joinMode === "ai_match" && onJoinDemoMatch) {
                onJoinDemoMatch(room);
                onClosePanel?.();
                return;
            }
            if (!guard("online-play")) return;
            if (room.joinMode === "party" && room.roomCode) {
                window.dispatchEvent(
                    new CustomEvent("join_party", {
                        detail: { roomCode: room.roomCode, seat: seatIndex },
                    }),
                );
            } else {
                window.dispatchEvent(
                    new CustomEvent("join_pool", {
                        detail: {
                            entryFee: room.wager,
                            mode: room.gameMode,
                            matchType: room.matchShape,
                        },
                    }),
                );
            }
            onClosePanel?.();
        },
        [guard, onJoinDemoMatch, onClosePanel],
    );

    const openTotal = rooms.filter((r) => r.kind === "open").length;
    const liveTotal = rooms.filter((r) => r.kind === "live").length;
    const vipTotal = rooms.filter((r) => r.tier.isVip || Math.max(r.wager, r.totalBetVolume) >= 500_000).length;
    const watchingTotal = directory?.stats?.watchingTotal ?? rooms.reduce((s, r) => s + r.spectatorCount, 0);

    if (isDesktop) {
        return (
            <div className="flex-1 min-h-0 flex flex-col relative z-10 overflow-hidden">
                {/* Single Clean 52px Underline Toolbar */}
                <div className="px-6 h-[52px] border-b border-line-soft bg-surface-panel/45 flex items-center justify-between gap-4 shrink-0">
                    <div role="tablist" aria-label="Arena filters" className="flex items-center gap-6 h-full overflow-x-auto no-scrollbar">
                        {(
                            [
                                { id: "all", label: `All (${rooms.length})` },
                                { id: "open", label: `Open Tables (${openTotal})` },
                                { id: "live", label: `Live Broadcasts (${liveTotal})` },
                                { id: "vip", label: `High Stakes (${vipTotal})` },
                            ] as Array<{ id: ArenaFilter; label: string }>
                        ).map((f) => {
                            const active = filter === f.id && view === "list";
                            return (
                                <button
                                    key={f.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    onClick={() => {
                                        setView("list");
                                        setFilter(f.id);
                                    }}
                                    className={`h-full -mb-px border-b-2 text-ludo-xs font-mono font-bold uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer ${
                                        active
                                            ? "border-accent text-accent"
                                            : "border-transparent text-ink-muted hover:text-ink-strong"
                                    }`}
                                >
                                    {f.label}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                        <div className="hidden 2xl:flex items-center gap-3 text-ludo-xs font-mono text-ink-muted tabular-nums">
                            <span className="inline-flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-positive" />
                                <strong className="text-ink-strong">{openTotal}</strong> OPEN
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-accent" />
                                <strong className="text-ink-strong">{liveTotal}</strong> LIVE
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <strong className="text-ink-strong">{watchingTotal.toLocaleString()}</strong> WATCHING
                            </span>
                        </div>

                        <button
                            type="button"
                            aria-pressed={view === "stage"}
                            onClick={() => setView((v) => (v === "stage" ? "list" : "stage"))}
                            className={`h-8 px-3 rounded-lg border font-mono text-ludo-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                view === "stage"
                                    ? "bg-accent-soft border-accent text-accent"
                                    : "bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong"
                            }`}
                        >
                            <LuMonitor className="w-3.5 h-3.5" />
                            <span>{view === "stage" ? "Directory" : "3D Stage"}</span>
                        </button>

                        <button
                            type="button"
                            disabled={refreshing}
                            onClick={() => void handleManualRefresh()}
                            className="w-8 h-8 rounded-lg border border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60"
                            title="Refresh Arena Directory"
                            aria-label="Refresh Arena Directory"
                        >
                            <LuRefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-accent" : ""}`} />
                        </button>
                    </div>
                </div>

                <PredictorsStrip refreshSignal={refreshSignal} />

                {view === "stage" ? (
                    <LiveArenaStage
                        matches={stageMatches}
                        onWatch={handleWatch}
                        onSwitchToList={() => setView("list")}
                    />
                ) : (
                    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
                        {loading && rooms.length === 0 ? (
                            <div className="py-20 flex flex-col items-center justify-center text-center gap-3">
                                <ThinkingOrb state="searching" size={32} tone="accent" label="Scanning live arena tables" />
                                <p className="text-ludo-xs font-mono text-ink-faint uppercase tracking-wider">
                                    Scanning Live Arena Tables…
                                </p>
                            </div>
                        ) : filteredRooms.length > 0 ? (
                            <>
                                {featuredRoom && (
                                    <ArenaRoomCard
                                        room={featuredRoom}
                                        desktopLayout="featured"
                                        onInspect={(r) => {
                                            if (r.allowInspect === false) return;
                                            setInspectRoomId(r.id);
                                        }}
                                        onJoinSeat={handleJoinSeat}
                                        onWatch={handleWatch}
                                        onOpenProfile={onOpenProfile}
                                    />
                                )}

                                {gridRooms.length > 0 && (
                                    <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2 gap-3.5">
                                        {gridRooms.map((room) => (
                                            <ArenaRoomCard
                                                key={room.id}
                                                room={room}
                                                desktopLayout="card"
                                                onInspect={(r) => {
                                                    if (r.allowInspect === false) return;
                                                    setInspectRoomId(r.id);
                                                }}
                                                onJoinSeat={handleJoinSeat}
                                                onWatch={handleWatch}
                                                onOpenProfile={onOpenProfile}
                                            />
                                        ))}
                                    </div>
                                )}
                            </>
                        ) : (
                            <div className="desktop-card p-10 text-center space-y-3 my-4">
                                <div className="w-14 h-14 rounded-2xl bg-surface-recessed border border-line-soft mx-auto flex items-center justify-center text-accent">
                                    <FiTv className="w-6 h-6" />
                                </div>
                                <p className="text-ink-strong font-bold text-ludo-md">
                                    {filter === "all" ? "No Open or Live Tables Right Now" : "No Tables Match This Filter"}
                                </p>
                                <div className="flex items-center justify-center gap-2 pt-1">
                                    {filter !== "all" && (
                                        <button
                                            type="button"
                                            onClick={() => setFilter("all")}
                                            className="h-9 px-4 rounded-lg border border-line-soft bg-surface-recessed text-ink-strong font-mono text-ludo-xs font-bold uppercase hover:bg-surface-hover cursor-pointer"
                                        >
                                            Show All
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => handleWatch("ARENA-POWER-4P")}
                                        className="h-9 px-4 rounded-lg bg-accent text-accent-ink font-mono text-ludo-xs font-bold uppercase hover:brightness-105 cursor-pointer"
                                    >
                                        Watch Exhibition
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <MatchInspectionSheet
                    room={inspectRoom}
                    onClose={() => setInspectRoomId(null)}
                    onJoinSeat={handleJoinSeat}
                    onWatch={handleWatch}
                    onOpenProfile={onOpenProfile}
                    onInspectClan={(tag) => setInspectClanTag(tag)}
                />

                <ClanProfileModal
                    isOpen={Boolean(inspectClanTag)}
                    clanIdOrTag={inspectClanTag}
                    onClose={() => setInspectClanTag(null)}
                    onInspectMember={onOpenProfile}
                />
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col relative z-10 overflow-hidden">
            <PredictorsStrip refreshSignal={refreshSignal} />

            {/* Mobile Filter & Reload Bar */}
            <div className="px-3 pt-1.5 pb-1.5 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {(
                        [
                            { id: "all", label: `All (${rooms.length})` },
                            { id: "open", label: `Join (${openTotal})`, icon: <LuUsers className="w-3 h-3" /> },
                            { id: "live", label: `Watch (${liveTotal})`, icon: <LuEye className="w-3 h-3" /> },
                            { id: "vip", label: `500K–10M (${vipTotal})`, icon: <LuCrown className="w-3 h-3" /> },
                        ] as Array<{ id: ArenaFilter; label: string; icon?: React.ReactNode }>
                    ).map((f) => {
                        const active = filter === f.id && view === "list";
                        return (
                            <button
                                key={f.id}
                                type="button"
                                onClick={() => {
                                    setView("list");
                                    setFilter(f.id);
                                }}
                                className={`px-2.5 py-1 rounded-full border font-mono text-ludo-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                                    active
                                        ? "bg-accent-soft border-accent/50 text-accent"
                                        : "bg-surface-panel border-line-soft text-ink-muted hover:text-ink-strong"
                                }`}
                            >
                                {f.icon}
                                <span>{f.label}</span>
                            </button>
                        );
                    })}
                </div>

                <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => void handleManualRefresh()}
                    className={`p-1.5 rounded-full border border-line-soft bg-surface-panel transition-colors shrink-0 cursor-pointer disabled:opacity-70 ${
                        refreshing
                            ? "border-accent/50 text-accent"
                            : "text-ink-muted hover:text-ink-strong"
                    }`}
                    title="Refresh Arena Directory"
                    aria-label="Refresh Arena Directory"
                >
                    <LuRefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                </button>
            </div>

            {view === "stage" ? (
                <LiveArenaStage
                    matches={stageMatches}
                    onWatch={handleWatch}
                    onSwitchToList={() => setView("list")}
                />
            ) : (
                <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-3 pb-2 space-y-1.5 relative z-10">
                    {loading && rooms.length === 0 ? (
                        <div className="py-14 flex flex-col items-center justify-center text-center space-y-2">
                            <ThinkingOrb state="searching" size={32} tone="accent" label="Scanning live arena tables" />
                            <p className="text-ludo-xs font-mono text-ink-faint uppercase tracking-wider">
                                Scanning Live Arena Tables...
                            </p>
                        </div>
                    ) : filteredRooms.length > 0 ? (
                        filteredRooms.map((room) => (
                            <ArenaRoomCard
                                key={room.id}
                                room={room}
                                onInspect={(r) => {
                                    if (r.allowInspect === false) return;
                                    setInspectRoomId(r.id);
                                }}
                                onJoinSeat={handleJoinSeat}
                                onWatch={handleWatch}
                                onOpenProfile={onOpenProfile}
                            />
                        ))
                    ) : (
                        <div className="rounded-2xl border border-line-soft bg-surface-panel p-6 text-center space-y-3 my-2">
                            <div className="w-14 h-14 rounded-2xl bg-surface-recessed border border-line-soft mx-auto flex items-center justify-center text-accent">
                                <FiTv className="w-6 h-6" />
                            </div>
                            <div className="space-y-1">
                                <p className="text-ink-strong font-bold text-ludo-md">
                                    {filter === "all"
                                        ? "No Open or Live Tables Right Now"
                                        : "No Tables Match This Filter"}
                                </p>
                                <p className="text-ink-muted text-ludo-xs max-w-xs mx-auto leading-relaxed">
                                    Any player with enough CHIPS can start a match in the lobby or jump into the 3D Arena Demo Stage.
                                </p>
                            </div>
                            <div className="flex items-center justify-center gap-2 pt-1">
                                {filter !== "all" && (
                                    <button
                                        type="button"
                                        onClick={() => setFilter("all")}
                                        className="px-3.5 py-2 rounded-xl border border-line-soft bg-surface-recessed text-ink-strong font-mono text-ludo-xs font-bold uppercase hover:bg-surface-hover"
                                    >
                                        Show All
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => handleWatch("ARENA-POWER-4P")}
                                    className="px-3.5 py-2 rounded-xl bg-accent-soft border border-accent/45 text-accent font-mono text-ludo-xs font-bold uppercase hover:bg-accent/20"
                                >
                                    Watch Exhibition
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Pinned Mobile Footer */}
            <div className="w-full px-3 py-2 bg-surface-recessed border-t border-line-soft flex items-center justify-between gap-2 relative z-20 shrink-0">
                <span className="text-ludo-xs font-mono text-ink-faint uppercase truncate">
                    Tap [+] to Join Open Seats · Tap Card to Inspect
                </span>

                <button
                    type="button"
                    onClick={() => setView((v) => (v === "stage" ? "list" : "stage"))}
                    className={`px-2.5 py-1 rounded-full border font-mono text-ludo-xs font-bold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer ${
                        view === "stage"
                            ? "bg-accent-soft border-accent/50 text-accent"
                            : "bg-surface-panel border-line-soft text-ink-muted hover:text-ink-strong"
                    }`}
                    title={view === "stage" ? "Back to Room Cards" : "Open 3D LED Stage"}
                >
                    <LuMonitor className="w-3 h-3" />
                    <span>{view === "stage" ? "Cards" : "Stage"}</span>
                </button>
            </div>

            <MatchInspectionSheet
                room={inspectRoom}
                onClose={() => setInspectRoomId(null)}
                onJoinSeat={handleJoinSeat}
                onWatch={handleWatch}
                onOpenProfile={onOpenProfile}
                onInspectClan={(tag) => setInspectClanTag(tag)}
            />

            <ClanProfileModal
                isOpen={Boolean(inspectClanTag)}
                clanIdOrTag={inspectClanTag}
                onClose={() => setInspectClanTag(null)}
                onInspectMember={onOpenProfile}
            />
        </div>
    );
};
