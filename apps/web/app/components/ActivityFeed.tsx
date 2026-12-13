"use client";

// Home of the live broadcast card + re-exports of the split live panels under `./activity/`.

import React, { useEffect, useState, useRef } from 'react';
import { supabase } from '@3077/client/supabase';
import { useAccount } from 'wagmi';
import { GamePanelShell } from './GamePanelShell';
import { usePreferences } from '@/hooks/usePreferences';
import { prefersReducedMotion } from '@3077/client/motion';
import { useBroadcastData, useJoinableCount } from './activity/useBroadcastData';
import { UnifiedBroadcastFeed } from './activity/UnifiedBroadcastFeed';
import type { BroadcastData, RoomRow } from './activity/activityTypes';

export { LiveChatPanel } from './activity/LiveChatPanel';
export { LiveMatchSearchesPanel } from './activity/LiveMatchSearchesPanel';
export { UnifiedBroadcastFeed } from './activity/UnifiedBroadcastFeed';
export { useBroadcastData } from './activity/useBroadcastData';
export type { BroadcastData } from './activity/activityTypes';

export const LiveBroadcastCard = ({
    onOpenProfile,
    onOpenChange,
    onOpenArena,
    externalFeedData,
}: {
    onOpenProfile?: (address: string) => void;
    onOpenChange?: (open: boolean) => void;
    onOpenArena?: (tab?: 'arena' | 'comms') => void;
    externalFeedData?: BroadcastData;
}) => {
    const { preferences } = usePreferences();
    const is3077 = preferences.theme === '3077';
    const [isOpen, setIsOpen] = useState(false);
    const joinable = useJoinableCount();
    const internalFeedData = useBroadcastData();
    const feedData = externalFeedData ?? internalFeedData;
    const [latestRoom, setLatestRoom] = useState<{ roomCode: string; content: string } | null>(null);
    const [tickerIdx, setTickerIdx] = useState(0);
    const [tickerPaused, setTickerPaused] = useState(false);
    const { address: cardAddr } = useAccount();
    const cardMe = (cardAddr || '').toLowerCase();
    const latestRef = useRef<{ roomCode: string; content: string } | null>(null);
    const setRoom = (r: { roomCode: string; content: string } | null) => {
        latestRef.current = r;
        setLatestRoom(r);
    };
    const roomSessionStart = useRef(Date.now());
    useEffect(() => {
        onOpenChange?.(isOpen);
    }, [isOpen, onOpenChange]);
    useEffect(() => {
        const pick = (row: RoomRow | null | undefined) => {
            if (!row?.room_code || row.room_open === false) return null;
            if ((row.sender_id || '').toLowerCase() === cardMe) return null;
            if (!row.created_at || new Date(row.created_at).getTime() < roomSessionStart.current) return null;
            return { roomCode: row.room_code, content: row.content || '' };
        };
        const fetchLatest = async () => {
            try {
                const { data, error } = await supabase
                    .from('live_chat')
                    .select('room_code, content, room_open, created_at')
                    .not('room_code', 'is', null)
                    .eq('room_open', true)
                    .gt('created_at', new Date(Date.now() - 10 * 60 * 1000).toISOString())
                    .order('created_at', { ascending: false })
                    .limit(5);
                if (error) throw error;
                for (const row of (data || []) as RoomRow[]) {
                    const r = pick(row);
                    if (r) { setRoom(r); return; }
                }
                setRoom(null);
            } catch { /* ON AIR fallback stands */ }
        };
        void fetchLatest();
        const ch = supabase
            .channel('live-latest-room')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat' }, (payload) => {
                const r = pick(payload.new as RoomRow);
                if (r) setRoom(r);
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_chat' }, (payload) => {
                const row = payload.new as RoomRow | null;
                if (!row?.room_code) return;
                if (row.room_open === false) {
                    if (latestRef.current?.roomCode === row.room_code) {
                        setRoom(null);
                        void fetchLatest();
                    }
                    return;
                }
                const r = pick(row);
                if (r) setRoom(r);
            })
            .subscribe();
        return () => {
            void supabase.removeChannel(ch);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!is3077 || tickerPaused || prefersReducedMotion()) return;
        const id = window.setInterval(() => setTickerIdx((v) => (v + 1) % 2), 6000);
        return () => window.clearInterval(id);
    }, [is3077, tickerPaused]);

    const tickerItems = is3077
        ? [
              {
                  key: latestRoom ? `room-${latestRoom.roomCode}` : 'arena-live',
                  dotColor: latestRoom ? 'var(--sig-ok)' : 'var(--sig-info)',
                  label: latestRoom ? latestRoom.content : 'ON AIR · LIVE ARENA FEED',
                  roomCode: latestRoom?.roomCode ?? null,
              },
              {
                  key: `joinable-${joinable}`,
                  dotColor: joinable > 0 ? 'var(--sig-ok)' : 'var(--sig-info)',
                  label: `${joinable} JOINABLE ${joinable === 1 ? 'ROOM' : 'ROOMS'}`,
                  roomCode: null,
              },
          ]
        : [];
    const activeTicker = tickerItems[tickerIdx % Math.max(1, tickerItems.length)];

    return (
        <>
            <div className="ludo-ticker-scope w-full flex justify-center pointer-events-none">
                {is3077 ? (
                    <div
                        className="broadcast-tier pointer-events-auto h-[48px] w-full max-w-[480px] rounded-xl flex items-center justify-between px-4 relative overflow-hidden cursor-pointer border"
                        style={{ borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
                        onClick={() => (onOpenArena ? onOpenArena('arena') : setIsOpen(true))}
                        onMouseEnter={() => setTickerPaused(true)}
                        onMouseLeave={() => setTickerPaused(false)}
                        onFocus={() => setTickerPaused(true)}
                        onBlur={() => setTickerPaused(false)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                if (onOpenArena) onOpenArena('arena');
                                else setIsOpen(true);
                            }
                        }}
                        aria-label="Open live arena & broadcast"
                    >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <span
                                className="ticker-status-dot w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: 'var(--accent)' }}
                                aria-hidden
                            />
                            <span
                                key={activeTicker?.key}
                                className="ticker-crossfade-3077 font-mono text-xs font-medium uppercase tracking-wider truncate"
                                style={{ color: 'var(--accent-bright)' }}
                            >
                                {activeTicker?.label}
                            </span>
                        </div>
                        <div
                            className="flex items-center gap-2 shrink-0 pl-3 border-l"
                            style={{ borderColor: 'rgba(var(--accent-rgb), 0.25)' }}
                        >
                            <span className="font-mono text-xs font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                                {joinable}
                            </span>
                            <span className="font-mono text-ludo-xs uppercase tracking-wider" style={{ color: 'var(--accent)', opacity: 0.85 }}>
                                Live
                            </span>
                        </div>
                    </div>
                ) : (
                    <div
                        className="broadcast-tier pointer-events-auto h-[64px] w-full max-w-[480px] rounded-2xl flex items-center justify-between px-5 relative overflow-hidden transition-all group cursor-pointer border border-line-soft bg-surface-panel backdrop-blur-3xl hover:border-accent/50 hover:shadow-[0_0_24px_color-mix(in_srgb,var(--accent)_16%,transparent)]"
                        onClick={() => (onOpenArena ? onOpenArena('arena') : setIsOpen(true))}
                        role="button"
                        data-press="subtle"
                        aria-label="Open live arena & broadcast"
                    >
                        <div className="flex items-center gap-3 relative z-10 min-w-0 flex-1">
                            <div className="w-10 h-10 rounded-xl border border-accent/35 bg-accent-soft flex items-center justify-center overflow-hidden relative shrink-0">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 text-accent relative z-10">
                                    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                                    <circle cx="12" cy="12" r="3" />
                                </svg>
                            </div>
                            <div className="flex flex-col min-w-0 flex-1">
                                <span className="text-ludo-xs font-extrabold text-ink-muted uppercase tracking-[0.26em]">Live Broadcast</span>
                                {latestRoom ? (
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            window.dispatchEvent(new CustomEvent('join_party', {
                                                detail: { roomCode: latestRoom.roomCode },
                                            }));
                                        }}
                                        title={`Join ${latestRoom.roomCode}`}
                                        className="flex items-center gap-2 mt-0.5 rounded-md hover:opacity-80 active:scale-95 transition-all text-left min-w-0"
                                    >
                                        <div className="h-1.5 w-1.5 rounded-full bg-positive animate-pulse shrink-0" />
                                        <span className="text-ludo-sm font-extrabold text-accent uppercase tracking-wider leading-none truncate underline underline-offset-2">
                                            {latestRoom.content}
                                        </span>
                                    </button>
                                ) : (
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            if (onOpenArena) {
                                                onOpenArena('comms');
                                            } else {
                                                window.dispatchEvent(new CustomEvent('open_live_matches'));
                                                setIsOpen(true);
                                            }
                                        }}
                                        title="Open live comms"
                                        className="flex items-center gap-2 mt-0.5 rounded-md hover:opacity-80 active:scale-95 transition-all text-left"
                                    >
                                        <div className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
                                        <span className="text-ludo-sm font-extrabold text-accent uppercase tracking-widest leading-none underline underline-offset-2">
                                            On air
                                        </span>
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-3 relative z-10 ml-3 shrink-0">
                            <div className="h-6 w-[1px] bg-line-soft" />
                            <div className="flex flex-col items-end justify-center h-full" title="Rooms and searches you can join right now">
                                <span className="text-ludo-lg font-extrabold text-accent tabular-nums leading-tight">
                                    {joinable}
                                </span>
                                <span className="text-ludo-xs font-extrabold text-ink-faint uppercase tracking-[0.18em] leading-tight">Joinable</span>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {!onOpenArena && isOpen && (
                <GamePanelShell
                    scopeClass="ludo-broadcast-scope"
                    kicker="// LIVE COMMS"
                    title="Live Broadcast"
                    onClose={() => setIsOpen(false)}
                    hideOrbs
                >
                    <div className="flex-1 min-h-0 overflow-hidden relative z-10 flex flex-col">
                        <UnifiedBroadcastFeed onOpenProfile={onOpenProfile} onJoin={() => setIsOpen(false)} data={feedData} />
                    </div>
                </GamePanelShell>
            )}
        </>
    );
};
