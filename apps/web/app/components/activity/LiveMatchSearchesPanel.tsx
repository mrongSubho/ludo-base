"use client";

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '@3077/client/supabase';
import { useAccount } from 'wagmi';
import { HudSectionLabel } from '../HudPrimitives';
import {
    ModeGlyph,
    SEATS_NEEDED,
    formatActivityText,
    type Activity,
    type LiveRoom,
    type LiveSearch,
    type QueueRow,
    type RoomRow,
} from './activityTypes';

const SectionLabel = HudSectionLabel;

export const LiveMatchSearchesPanel = ({ onJoin }: { onJoin?: () => void }) => {
    const [activities, setActivities] = useState<Activity[]>([]);
    const [searches, setSearches] = useState<LiveSearch[]>([]);
    const [rooms, setRooms] = useState<LiveRoom[]>([]);
    const sessionStart = useRef(Date.now());
    useEffect(() => {
        const toRoom = (row: RoomRow | null | undefined): LiveRoom | null => {
            if (!row?.room_code) return null;
            return {
                key: `${row.room_code}`,
                roomCode: row.room_code,
                content: row.content || '',
                hostName: row.username || 'Host',
                avatar: row.avatar_url ?? null,
                createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
                open: row.room_open !== false,
                country: row.country || 'XX',
            };
        };
        (async () => {
            try {
                const { data, error } = await supabase
                    .from('live_chat')
                    .select('room_code, content, username, avatar_url, sender_id, room_open, country, created_at')
                    .not('room_code', 'is', null)
                    .eq('room_open', true)
                    .gt('created_at', new Date(Date.now() - 10 * 60 * 1000).toISOString())
                    .order('created_at', { ascending: false })
                    .limit(20);
                if (error) throw error;
                const seen = new Map<string, LiveRoom>();
                for (const row of (data || []) as RoomRow[]) {
                    const r = toRoom(row);
                    if (r && !seen.has(r.roomCode) && r.createdAt >= sessionStart.current) seen.set(r.roomCode, r);
                }
                setRooms([...seen.values()]);
            } catch {
                /* pre-migration DB or offline */
            }
        })();
        const channel = supabase
            .channel('live-broadcast-rooms')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat' }, (payload) => {
                const r = toRoom(payload.new as RoomRow);
                if (!r) return;
                setRooms(prev => [r, ...prev.filter(x => x.roomCode !== r.roomCode)].slice(0, 20));
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_chat' }, (payload) => {
                const r = toRoom(payload.new as RoomRow);
                if (!r) return;
                setRooms(prev => r.open
                    ? [r, ...prev.filter(x => x.roomCode !== r.roomCode)].slice(0, 20)
                    : prev.filter(x => x.roomCode !== r.roomCode));
            })
            .subscribe();
        return () => {
            void supabase.removeChannel(channel);
        };
    }, []);
    const { address } = useAccount();
    const me = (address || '').toLowerCase();
    const hostCache = useRef<Map<string, { name: string; avatar: string | null }>>(new Map());

    const resolveHost = useCallback(async (playerId: string) => {
        const key = playerId.toLowerCase();
        const cached = hostCache.current.get(key);
        if (cached) return cached;
        try {
            const { data } = await supabase
                .from('players')
                .select('username, avatar_url')
                .ilike('wallet_address', playerId)
                .single();
            const name = (data?.username && !data.username.startsWith('0x'))
                ? data.username
                : `User ${playerId.slice(0, 6).toUpperCase()}`;
            const entry = { name, avatar: data?.avatar_url || null };
            hostCache.current.set(key, entry);
            return entry;
        } catch {
            const entry = { name: `User ${playerId.slice(0, 6).toUpperCase()}`, avatar: null };
            hostCache.current.set(key, entry);
            return entry;
        }
    }, []);

    useEffect(() => {
        const channel = supabase
            .channel('live-broadcast-searches')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'matchmaking_queue' }, async (payload) => {
                const row = payload.new as QueueRow | null;
                if (!row || row.status !== 'searching' || !row.player_id) return;
                if (row.player_id.toLowerCase() === me) return;
                if (row.player_id.toLowerCase().startsWith('guest_')) return;
                const host = await resolveHost(row.player_id);
                const entry: LiveSearch = {
                    key: `${row.player_id}-${row.created_at || Date.now()}`,
                    playerId: row.player_id,
                    hostName: host.name,
                    avatar: host.avatar,
                    gameMode: row.game_mode || 'classic',
                    matchType: row.match_type || '4P',
                    wager: Number(row.wager) || 0,
                    createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
                    started: false,
                    roomCode: row.room_code ?? null,
                };
                setSearches(prev => [...prev, entry].slice(-10));
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matchmaking_queue' }, (payload) => {
                const row = payload.new as QueueRow | null;
                if (!row || row.status === 'searching') return;
                setSearches(prev => prev.map(s =>
                    s.playerId.toLowerCase() === (row.player_id || '').toLowerCase() && !s.started
                        ? { ...s, started: true }
                        : s,
                ));
            })
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'matchmaking_queue' }, (payload) => {
                const row = payload.old as QueueRow | null;
                if (!row?.player_id) return;
                setSearches(prev => prev.filter(s => s.playerId.toLowerCase() !== (row.player_id || '').toLowerCase()));
            })
            .subscribe();
        return () => {
            void supabase.removeChannel(channel);
        };
    }, [me, resolveHost]);

    useEffect(() => {
        const fetchInitial = async () => {
            const response = await fetch('/api/activities');
            if (response.ok) setActivities(await response.json());
        };

        void fetchInitial();

        const refresh = window.setInterval(fetchInitial, 15000);
        return () => window.clearInterval(refresh);
    }, []);

    const joinSearch = (s: LiveSearch) => {
        if (s.roomCode) {
            window.dispatchEvent(new CustomEvent('join_party', {
                detail: { roomCode: s.roomCode },
            }));
            onJoin?.();
            return;
        }
        window.dispatchEvent(new CustomEvent('join_pool', {
            detail: { entryFee: s.wager, mode: s.gameMode, matchType: s.matchType },
        }));
        onJoin?.();
    };

    const seatsFor = (s: LiveSearch) => {
        const need = SEATS_NEEDED[s.matchType] ?? 3;
        const others = searches.filter(o =>
            !o.started &&
            o.gameMode === s.gameMode &&
            o.matchType === s.matchType &&
            o.wager === s.wager &&
            o.playerId.toLowerCase() !== s.playerId.toLowerCase(),
        ).length;
        return `${Math.min(others, need)}/${need}`;
    };

    const totalWaiting = searches.filter(s => !s.started).length;
    const recentActivity = activities.slice(0, 3);

    return (
        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pt-2 px-5 mb-2 space-y-3">
            {rooms.length > 0 && (
                <>
                    <SectionLabel>Open rooms · {rooms.length}</SectionLabel>
                    <div className="flex flex-col gap-2 pb-1">
                        {rooms.map((r) => (
                            <button
                                key={r.key}
                                onClick={() => {
                                    window.dispatchEvent(new CustomEvent('join_party', {
                                        detail: { roomCode: r.roomCode },
                                    }));
                                    onJoin?.();
                                }}
                                data-press="none"
                                title={`Join ${r.hostName}'s room`}
                                className="room-join-row flex items-center gap-3 p-3 rounded-2xl border border-accent/40 bg-accent-soft/50 backdrop-blur-md transition-all text-left w-full hover:bg-accent-soft hover:border-accent/65 cursor-pointer"
                            >
                                <div className="w-10 h-10 rounded-full overflow-hidden bg-surface-recessed border border-line-soft shrink-0 flex items-center justify-center">
                                    {r.avatar ? (
                                        <img loading="lazy" decoding="async" src={r.avatar} alt="" aria-hidden className="w-full h-full object-cover pointer-events-none" width={96} height={96} />
                                    ) : (
                                        <span className="text-ink-muted font-extrabold text-sm pointer-events-none">{r.hostName[0]?.toUpperCase()}</span>
                                    )}
                                </div>
                                <div className="flex-1 min-w-0 flex flex-col">
                                    <span className="text-ludo-md font-extrabold text-ink-strong truncate">{r.hostName}</span>
                                    <span className="text-ludo-xs font-bold text-ink-muted tabular-nums mt-0.5 truncate">
                                        {r.content}
                                    </span>
                                </div>
                                <span className="shrink-0 px-2.5 py-1.5 rounded-xl bg-accent text-accent-ink text-ludo-xs font-extrabold uppercase tracking-[0.15em] pointer-events-none">
                                    Join
                                </span>
                            </button>
                        ))}
                    </div>
                </>
            )}
            <SectionLabel>Live now{totalWaiting > 0 ? ` · ${totalWaiting} waiting` : ''}</SectionLabel>
            {searches.length > 0 ? (
                <div className="flex flex-col gap-2 pb-1">
                    {[...searches].reverse().map((s) => (
                        <div
                            key={s.key}
                            className={`flex items-center gap-3 p-3 rounded-2xl border backdrop-blur-md transition-colors ${s.started ? 'bg-surface-recessed border-line-soft opacity-70' : 'bg-surface-panel border-line-soft hover:border-accent/40'}`}
                        >
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-surface-recessed border border-line-soft shrink-0 flex items-center justify-center">
                                {s.avatar ? (
                                    <img loading="lazy" decoding="async" src={s.avatar} alt={s.hostName} className="w-full h-full object-cover" width={96} height={96} />
                                ) : (
                                    <span className="text-ink-muted font-extrabold text-sm">{s.hostName[0]?.toUpperCase()}</span>
                                )}
                            </div>
                            <div className="flex-1 min-w-0 flex flex-col">
                                <span className="text-ludo-md font-extrabold text-ink-strong truncate">
                                    {s.hostName}
                                    {s.roomCode && (
                                        <span className="ml-1.5 px-1.5 py-0.5 rounded-md bg-warn/15 border border-warn/40 text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-warn align-middle">
                                            Party
                                        </span>
                                    )}
                                </span>
                                <span className="text-ludo-xs font-bold text-ink-muted tabular-nums mt-0.5 truncate">
                                    {s.matchType} · {s.gameMode} · {seatsFor(s)} · {s.wager === 0 ? 'Free' : `${s.wager.toLocaleString()}`}
                                </span>
                            </div>
                            {s.started ? (
                                <span className="shrink-0 px-2.5 py-1.5 rounded-xl bg-surface-recessed border border-line-soft text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-ink-faint">
                                    Started
                                </span>
                            ) : (
                                <button
                                    onClick={() => joinSearch(s)}
                                    className="shrink-0 px-4 py-2 rounded-xl bg-accent-soft border border-accent/40 text-ludo-xs font-extrabold uppercase tracking-[0.15em] text-accent hover:bg-accent hover:text-accent-ink active:scale-95 transition-all"
                                >
                                    {s.roomCode ? 'Join Party' : 'Join'}
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            ) : (
                <div className="flex flex-col items-center justify-center text-center py-12 px-6">
                    <div className="w-16 h-16 rounded-3xl bg-surface-panel border border-line-soft flex items-center justify-center mb-4 text-ink-faint">
                        <ModeGlyph mode="classic" />
                    </div>
                    <h3 className="text-ink-strong font-extrabold text-sm mb-1">Quiet airwaves</h3>
                    <p className="text-ink-muted text-xs max-w-[220px]">Searches that start while you&apos;re here appear instantly.</p>
                </div>
            )}

            <SectionLabel>Recent arena</SectionLabel>
            {recentActivity.length > 0 ? (
                <div className="flex flex-col gap-2 pb-2">
                    {recentActivity.map((activity) => (
                        <div
                            key={activity.id}
                            className="flex items-center gap-3 p-3 bg-surface-panel border border-line-soft rounded-2xl backdrop-blur-md"
                        >
                            <div className="w-8 h-8 rounded-full border border-line-soft overflow-hidden bg-surface-recessed shrink-0">
                                <img
                                    src={activity.actor?.avatar_url || `https://avatar.vercel.sh/${activity.actor_id}`}
                                    alt="avatar"
                                    className="w-full h-full object-cover"
                                    width={96}
                                    height={96}
                                />
                            </div>
                            <div className="flex flex-col min-w-0">
                                <span className="text-ludo-md text-ink-strong truncate font-semibold">
                                    <span className="text-accent font-extrabold">
                                        {activity.actor?.username || activity.actor_id.slice(0, 6)}
                                    </span>
                                    {' '}{formatActivityText(activity)}
                                </span>
                                <span className="text-ludo-xs text-ink-faint font-bold uppercase tracking-widest mt-0.5">
                                    {new Date(activity.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="py-5 text-center border-2 border-dashed border-line-soft rounded-3xl">
                    <span className="text-ludo-xs font-extrabold text-ink-faint uppercase tracking-[0.3em]">No broadcasts detected</span>
                </div>
            )}
        </div>
    );
};
