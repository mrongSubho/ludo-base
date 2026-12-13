'use client';

import { useCallback, useEffect, useState } from 'react';
import { getDemoExhibitionByRoomCode } from '@3077/protocol/arena/demoArenas';
import { useSpectatorSync } from '@/hooks/useSpectatorSync';
import { useSpectatorPresence } from '@/hooks/useSpectatorPresence';

interface UseSpectatorControllerParams {
    appState: 'dashboard' | 'game' | 'spectating';
    address: string | undefined;
    ensureAppSession: () => Promise<string | null>;
    peekAppSession: () => string | null;
    setAppState: (state: 'dashboard' | 'game' | 'spectating') => void;
}

export function useSpectatorController({
    appState,
    address,
    ensureAppSession,
    peekAppSession,
    setAppState,
}: UseSpectatorControllerParams) {
    const [spectatingRoomCode, setSpectatingRoomCode] = useState<string | null>(null);
    const [arenaIsHost, setArenaIsHost] = useState(false);
    const [watchingArenaKey, setWatchingArenaKey] = useState<string | null>(null);

    const {
        matchId: spectatorMatchId,
        gameState: spectatorGameState,
        activeBetWindow,
        isConnected: spectatorConnected,
    } = useSpectatorSync(spectatingRoomCode);
    const { spectatorCount } = useSpectatorPresence(spectatingRoomCode, address?.toLowerCase());

    const handleWatchMatch = useCallback(async (roomCode: string) => {
        let resolvedRoom = roomCode;
        const demoExhibition = getDemoExhibitionByRoomCode(roomCode);
        if (demoExhibition) {
            const sid = await ensureAppSession();
            if (!sid || !address) return;
            // T3-A11: Pass session token in Authorization header instead of URL query string.
            const qs = new URLSearchParams({
                walletAddress: address.toLowerCase(),
                arenaKey: demoExhibition.arenaKey,
            });
            const response = await fetch(`/api/live-arena/power4p?${qs.toString()}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${sid}` },
                signal: AbortSignal.timeout(15000),
            });
            const data = await response.json();
            if (!response.ok || !data.roomCode) return;
            resolvedRoom = data.roomCode;
            setWatchingArenaKey(data.arenaKey || demoExhibition.arenaKey);
            setArenaIsHost(Boolean(data.isHost));
        } else {
            setWatchingArenaKey(null);
            setArenaIsHost(false);
        }
        setSpectatingRoomCode(resolvedRoom);
        setAppState('spectating');
    }, [address, ensureAppSession, setAppState]);

    useEffect(() => {
        if (appState !== 'spectating' || !watchingArenaKey) return;
        if (!arenaIsHost || !address) return;
        const authorityId = crypto.randomUUID();
        const sid = peekAppSession();
        if (!sid) return;
        const tick = () => fetch('/api/live-arena/power4p', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                arenaKey: watchingArenaKey,
                authorityId,
                walletAddress: address.toLowerCase(),
                sessionId: sid,
            }),
        }).catch(() => undefined);
        void tick();
        const timer = window.setInterval(tick, 3000);
        return () => window.clearInterval(timer);
    }, [appState, watchingArenaKey, arenaIsHost, address, peekAppSession]);

    const handleLeaveSpectating = useCallback(() => {
        setSpectatingRoomCode(null);
        setWatchingArenaKey(null);
        setArenaIsHost(false);
        setAppState('dashboard');
    }, [setAppState]);

    return {
        spectatingRoomCode,
        setSpectatingRoomCode,
        spectatorMatchId,
        spectatorGameState,
        activeBetWindow,
        spectatorConnected,
        spectatorCount,
        handleWatchMatch,
        handleLeaveSpectating,
    };
}
