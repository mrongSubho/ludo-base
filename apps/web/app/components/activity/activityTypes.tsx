"use client";

import React from 'react';

export interface ActivityMetadata {
    tournament_title?: string;
    amount?: number | string;
    room_code?: string;
    level?: number | string;
    trophy_name?: string;
}

export interface Activity {
    id: string;
    actor_id: string;
    type: 'win' | 'join_tournament' | 'level_up' | 'big_bet' | 'trophy';
    metadata: ActivityMetadata;
    created_at: string;
    actor?: {
        username: string;
        avatar_url: string;
    };
}

export interface RoomRow {
    room_code?: string | null;
    content?: string | null;
    username?: string | null;
    avatar_url?: string | null;
    created_at?: string | null;
    room_open?: boolean | null;
    country?: string | null;
    sender_id?: string | null;
}

export interface QueueRow {
    player_id?: string | null;
    status?: string | null;
    game_mode?: string | null;
    match_type?: string | null;
    wager?: number | string | null;
    created_at?: string | null;
    room_code?: string | null;
}

export interface LiveSearch {
    key: string;
    playerId: string;
    hostName: string;
    avatar: string | null;
    gameMode: string;
    matchType: string;
    wager: number;
    createdAt: number;
    started: boolean;
    roomCode: string | null;
}

export const SEATS_NEEDED: Record<string, number> = { '1v1': 1, '2v2': 3, '4P': 3 };

export interface LiveRoom {
    key: string;
    roomCode: string;
    content: string;
    hostName: string;
    avatar: string | null;
    createdAt: number;
    open: boolean;
    country?: string;
    senderId?: string;
}

export type CScope = 'global' | 'local';

export interface ChatMsg {
    id: string;
    sender_id: string;
    username: string | null;
    avatar_url: string | null;
    content: string;
    country: string;
    created_at: string;
    room_code?: string | null;
    room_open?: boolean | null;
}

export interface BroadcastData {
    chats: ChatMsg[];
    rooms: LiveRoom[];
    searches: LiveSearch[];
    activities: Activity[];
    country: string;
}

export interface FeedItem {
    key: string;
    ts: number;
    kind: 'chat' | 'room' | 'search' | 'activity';
    msg?: ChatMsg;
    room?: LiveRoom;
    search?: LiveSearch;
    activity?: Activity;
}

export const ModeGlyph = ({ mode }: { mode: string }) => (
    mode === 'power' ? (
        <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" /></svg>
    ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></svg>
    )
);

export function formatActivityText(activity: Activity): string {
    switch (activity.type) {
        case 'join_tournament': return `joined the ${activity.metadata.tournament_title || 'Arena'} tournament`;
        case 'win': return `won ${activity.metadata.amount} coins in #${activity.metadata.room_code}`;
        case 'level_up': return `reached Level ${activity.metadata.level}!`;
        case 'big_bet': return `placed a ${activity.metadata.amount} bet on #${activity.metadata.room_code}`;
        case 'trophy': return `earned the "${activity.metadata.trophy_name}" trophy!`;
        default: return 'is active in the Arena';
    }
}
