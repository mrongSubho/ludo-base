'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LobbyState } from '@3077/engine/types';
import { useAppSession } from '@/hooks/useAppSession';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { describeSendFailure } from '@3077/web3/sendErrors';
import {
    finishLatencyTrace,
    parseServerTimingHeader,
    recordServerTiming,
    startLatencyTrace,
} from '@3077/client/latencyTrace';

const MODE_LABELS: Record<string, string> = {
    power: 'Power',
    classic: 'Classic',
    quicky: 'Quicky',
    snakes: 'Snakes',
    ctf: 'CTF',
};

interface UseRoomAnnounceParams {
    lobbyState: LobbyState | null;
    address?: string;
    isHost: boolean;
    roomSecret: string | null;
    updateLobbyPrivacy?: (patch: { joinPolicy?: 'open' | 'invite' }) => Promise<boolean>;
    onToast?: (msg: string, tone: 'info' | 'error' | 'success') => void;
}

export function useRoomAnnounce({
    lobbyState,
    address,
    isHost,
    roomSecret,
    updateLobbyPrivacy,
    onToast,
}: UseRoomAnnounceParams) {
    const { peekAppSession, ensureAppSession } = useAppSession();
    const [announceCd, setAnnounceCd] = useState(0);
    const [isBroadcasting, setIsBroadcasting] = useState(false);

    const announcedRef = useRef(false);
    const lastCountRef = useRef(-1);
    const lastPostAtRef = useRef(0);
    const lobbyCountsRef = useRef({ joined: 0, total: 0 });

    const roomCode = lobbyState?.roomCode ?? '';
    const matchType = lobbyState?.matchType ?? '4P';
    const modeLabel = MODE_LABELS[lobbyState?.gameMode ?? 'power'] ?? 'Power';
    const fee = lobbyState?.entryFee ?? 0;
    const feeLabel = fee > 0 ? fee.toLocaleString() : 'Free';
    const isPublicRoom = lobbyState?.joinPolicy === 'open';
    const canAnnounceRoom = isPublicRoom || !roomSecret;

    const hostSlot = lobbyState?.slots?.find((s) => s.role === 'host') ?? lobbyState?.slots?.[0];
    const joinedCount = lobbyState?.slots?.filter((s) => s.status === 'joined').length ?? 0;
    const totalSeats = lobbyState?.slots?.length ?? 0;
    lobbyCountsRef.current = { joined: joinedCount, total: totalSeats };

    useEffect(() => {
        if (announceCd <= 0) return;
        const id = window.setTimeout(() => setAnnounceCd((c) => Math.max(0, c - 1)), 1000);
        return () => window.clearTimeout(id);
    }, [announceCd]);

    useEffect(() => {
        if (!roomCode) {
            announcedRef.current = false;
            lastCountRef.current = -1;
            setAnnounceCd(0);
        }
    }, [roomCode]);

    const postAnnounce = useCallback(
        async (content: string, open: boolean): Promise<boolean> => {
            if (!roomCode || !address) return false;
            const trace = startLatencyTrace('live_chat_announce');
            const optimisticId = `opt-${roomCode}-${Date.now()}`;
            if (typeof window !== 'undefined') {
                window.dispatchEvent(
                    new CustomEvent('ludo-live-chat-optimistic', {
                        detail: {
                            id: optimisticId,
                            sender_id: address.toLowerCase(),
                            username: hostSlot?.playerName || `User ${address.slice(0, 6).toUpperCase()}`,
                            avatar_url: hostSlot?.playerAvatar || null,
                            content,
                            country: 'XX',
                            created_at: new Date().toISOString(),
                            room_code: roomCode,
                            room_open: open,
                        },
                    }),
                );
            }
            try {
                const sid = peekAppSession() ?? (await ensureAppSession());
                const res = await fetch('/api/live-chat', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Trace-Id': trace.traceId,
                        ...(sid ? { Authorization: `Bearer ${sid}`, 'x-session-id': sid } : {}),
                    },
                    body: JSON.stringify({
                        wallet: address,
                        content,
                        roomCode,
                        roomOpen: open,
                        sessionId: sid ?? undefined,
                        traceId: trace.traceId,
                    }),
                });
                if (!res.ok) {
                    if (typeof window !== 'undefined') {
                        window.dispatchEvent(
                            new CustomEvent('ludo-live-chat-optimistic-rollback', { detail: { id: optimisticId } }),
                        );
                    }
                    const { message } = await describeSendFailure(res);
                    onToast?.(message || 'Could not broadcast room to Live Arena.', 'error');
                    return false;
                }
                const timing = parseServerTimingHeader(res.headers.get('Server-Timing'));
                recordServerTiming(trace.traceId, { db: timing.db, api: timing.api });
                finishLatencyTrace(trace.traceId, 'db_commit');
                return true;
            } catch {
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(
                        new CustomEvent('ludo-live-chat-optimistic-rollback', { detail: { id: optimisticId } }),
                    );
                }
                onToast?.('Live Arena broadcast unreachable right now.', 'error');
                return false;
            }
        },
        [roomCode, address, hostSlot?.playerName, hostSlot?.playerAvatar, peekAppSession, ensureAppSession, onToast],
    );

    const buildContent = useCallback(
        (joined: number, total: number) => `${matchType} · ${modeLabel} · ${feeLabel} · ${joined}/${total} · join`,
        [matchType, modeLabel, feeLabel],
    );

    const announceRoom = useCallback(
        async (opts?: { makePublicIfPrivate?: boolean }): Promise<boolean> => {
            if (!isHost || !roomCode || !address || announceCd > 0 || isBroadcasting) return false;
            if (totalSeats > 0 && joinedCount >= totalSeats) {
                onToast?.('All seats are already filled.', 'info');
                return false;
            }
            setIsBroadcasting(true);
            try {
                if (!canAnnounceRoom) {
                    if (!opts?.makePublicIfPrivate || !updateLobbyPrivacy) {
                        onToast?.('Switch room to Public to broadcast in Live Arena.', 'info');
                        return false;
                    }
                    const flipped = await updateLobbyPrivacy({ joinPolicy: 'open' });
                    if (!flipped) {
                        onToast?.('Could not switch room to Public.', 'error');
                        return false;
                    }
                }
                getSoundEngine().play('ui_select');
                const ok = await postAnnounce(buildContent(joinedCount, totalSeats), true);
                if (!ok) return false;
                announcedRef.current = true;
                lastCountRef.current = joinedCount;
                lastPostAtRef.current = Date.now();
                setAnnounceCd(10);
                onToast?.(`Room #${roomCode} broadcast to Live Arena.`, 'info');
                return true;
            } finally {
                setIsBroadcasting(false);
            }
        },
        [
            isHost,
            roomCode,
            address,
            announceCd,
            isBroadcasting,
            totalSeats,
            joinedCount,
            canAnnounceRoom,
            updateLobbyPrivacy,
            postAnnounce,
            buildContent,
            onToast,
        ],
    );

    const markBroadcastClosed = useCallback(
        (label: 'Started' | 'Closed') => {
            if (!announcedRef.current || !roomCode || !address) return;
            announcedRef.current = false;
            setAnnounceCd(0);
            void postAnnounce(`${matchType} · ${modeLabel} · ${feeLabel} · ${label}`, false);
        },
        [roomCode, address, postAnnounce, matchType, modeLabel, feeLabel],
    );

    // Auto-update seat count in Live Arena when players join or leave
    useEffect(() => {
        if (!announcedRef.current || !roomCode || !address) return;
        if (joinedCount === lastCountRef.current) return;
        if (Date.now() - lastPostAtRef.current < 10_000) return;
        lastCountRef.current = joinedCount;
        lastPostAtRef.current = Date.now();
        void postAnnounce(buildContent(joinedCount, totalSeats), true);
    }, [joinedCount, totalSeats, roomCode, address, postAnnounce, buildContent]);

    // Periodic 60s heartbeat refresh while announced
    useEffect(() => {
        if (!roomCode || !address) return;
        const id = window.setInterval(() => {
            if (!announcedRef.current) return;
            const { joined, total } = lobbyCountsRef.current;
            void postAnnounce(buildContent(joined, total), true);
            lastPostAtRef.current = Date.now();
        }, 60_000);
        return () => window.clearInterval(id);
    }, [roomCode, address, postAnnounce, buildContent]);

    // Best-effort beacon close on tab unload
    useEffect(() => {
        const onUnload = () => {
            if (!announcedRef.current || !roomCode || !address) return;
            try {
                navigator.sendBeacon?.(
                    '/api/live-chat',
                    JSON.stringify({
                        wallet: address,
                        roomCode,
                        roomOpen: false,
                        content: `${matchType} · ${modeLabel} · ${feeLabel} · Closed`,
                    }),
                );
            } catch {
                // Best effort only
            }
        };
        window.addEventListener('beforeunload', onUnload);
        return () => window.removeEventListener('beforeunload', onUnload);
    }, [roomCode, address, matchType, modeLabel, feeLabel]);

    return {
        announced: announceCd > 0,
        announceCd,
        isBroadcasting,
        canAnnounceRoom,
        isPublicRoom,
        announceRoom,
        markBroadcastClosed,
    };
}
