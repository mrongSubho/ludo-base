"use client";

import { useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '@3077/client/supabase';
import { uniqueRealtimeTopic } from '@/lib/realtimeTopic';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import type {
    Activity,
    BroadcastData,
    ChatMsg,
    LiveRoom,
    LiveSearch,
    QueueRow,
    RoomRow,
} from './activityTypes';

export function useBroadcastData(): BroadcastData {
    const { address, isGuest } = useCurrentUser();
    const me = !isGuest && address ? address.toLowerCase() : '';
    const [country, setCountry] = useState('XX');
    const [chats, setChats] = useState<ChatMsg[]>([]);
    const [rooms, setRooms] = useState<LiveRoom[]>([]);
    const [searches, setSearches] = useState<LiveSearch[]>([]);
    const [activities, setActivities] = useState<Activity[]>([]);
    const hostCache = useRef<Map<string, { name: string; avatar: string | null }>>(new Map());
    const sessionStart = useRef(Date.now());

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

    const toRoom = useCallback((row: RoomRow | null | undefined): LiveRoom | null => {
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
            senderId: (row.sender_id || '').toLowerCase() || undefined,
        };
    }, []);

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch('/api/geo');
                const data = await res.json();
                if (data.country) setCountry(data.country);
            } catch {
                /* unknown — global only */
            }
        })();
    }, []);

    useEffect(() => {
        const channel = supabase
            .channel(uniqueRealtimeTopic('unified-chat'))
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat' }, (payload) => {
                const m = payload.new as ChatMsg;
                setChats(prev => (prev.some(x => x.id === m.id) ? prev : [...prev, m].slice(-40)));
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_chat' }, (payload) => {
                const m = payload.new as ChatMsg;
                setChats(prev => {
                    if (!prev.some(x => x.id === m.id)) return prev;
                    return prev.map(x => (x.id === m.id ? { ...x, ...m } : x));
                });
            })
            .subscribe();

        const onOptimistic = (event: Event) => {
            const m = (event as CustomEvent<ChatMsg>).detail;
            if (!m?.id) return;
            setChats(prev => (prev.some(x => x.id === m.id) ? prev : [...prev, m].slice(-40)));
        };
        const onRollback = (event: Event) => {
            const id = (event as CustomEvent<{ id?: string }>).detail?.id;
            if (!id) return;
            setChats(prev => prev.filter(x => x.id !== id));
        };
        window.addEventListener('ludo-live-chat-optimistic', onOptimistic);
        window.addEventListener('ludo-live-chat-optimistic-rollback', onRollback);

        return () => {
            window.removeEventListener('ludo-live-chat-optimistic', onOptimistic);
            window.removeEventListener('ludo-live-chat-optimistic-rollback', onRollback);
            void supabase.removeChannel(channel);
        };
    }, []);

    useEffect(() => {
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
                const since = sessionStart.current;
                for (const row of (data || []) as RoomRow[]) {
                    const r = toRoom(row);
                    if (r && !seen.has(r.roomCode) && r.createdAt >= since) seen.set(r.roomCode, r);
                }
                setRooms([...seen.values()]);
            } catch {
                /* offline — searches still work */
            }
        })();
        const channel = supabase
            .channel(uniqueRealtimeTopic('unified-rooms'))
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat' }, (payload) => {
                const r = toRoom(payload.new as RoomRow);
                if (!r) return;
                setRooms(prev => [r, ...prev.filter(x => x.roomCode !== r.roomCode)].slice(0, 20));
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_chat' }, (payload) => {
                const r = toRoom(payload.new as RoomRow);
                if (!r) return;
                setRooms(prev => [r, ...prev.filter(x => x.roomCode !== r.roomCode)].slice(0, 20));
            })
            .subscribe();
        return () => {
            void supabase.removeChannel(channel);
        };
    }, [toRoom]);

    useEffect(() => {
        const channel = supabase
            .channel(uniqueRealtimeTopic('unified-searches'))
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
        const loadActivities = async () => {
            try {
                const response = await fetch('/api/activities');
                if (response.ok) setActivities(await response.json());
            } catch {
                /* activities unavailable */
            }
        };
        void loadActivities();
        const refresh = window.setInterval(() => {
            void loadActivities();
        }, 15000);
        return () => window.clearInterval(refresh);
    }, []);

    return { chats, rooms, searches, activities, country };
}

export function useJoinableCount(): number {
    const [count, setCount] = useState(0);
    useEffect(() => {
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const recompute = async () => {
            try {
                const res = await fetch('/api/live-arena/directory', { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                if (!cancelled && typeof data?.stats?.openCount === 'number') {
                    setCount(data.stats.openCount);
                }
            } catch { /* keep last count */ }
        };
        const debounced = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(recompute, 1500);
        };
        void recompute();
        const pollId = window.setInterval(recompute, 10000);
        const ch = supabase.channel(uniqueRealtimeTopic('live-count'))
            .on('postgres_changes', { event: '*', schema: 'public', table: 'live_chat' }, debounced)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'live_matches' }, debounced)
            .subscribe();
        return () => {
            cancelled = true;
            window.clearInterval(pollId);
            if (timer) clearTimeout(timer);
            void supabase.removeChannel(ch);
        };
    }, []);
    return count;
}
