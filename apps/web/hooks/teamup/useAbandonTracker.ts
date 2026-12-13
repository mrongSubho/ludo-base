"use client";

import { useCallback, useRef } from 'react';
import {
    ABANDON_GRACE_MS,
    abandonGraceRemainingMs,
    classifyAbandon,
    recordAbandonAttempt,
    type AbandonOutcome,
} from '@3077/client/netcode/abandon';
import type { GameState } from '@3077/engine/types';

export function useAbandonTracker(gameStateRef: React.MutableRefObject<GameState>) {
    const disconnectSinceRef = useRef<Map<string, number>>(new Map());

    const recordDisconnect = useCallback((wallet: string | undefined) => {
        if (!wallet) return;
        disconnectSinceRef.current.set(String(wallet).toLowerCase(), Date.now());
    }, []);

    const clearDisconnect = useCallback((wallet: string | undefined) => {
        if (!wallet) return;
        disconnectSinceRef.current.delete(String(wallet).toLowerCase());
    }, []);

    const classifyAndRecordAbandon = useCallback((params: {
        accusedSeat: string;
        hasEdgeSig: boolean;
        hasHostSig: boolean;
        matchEnded?: boolean;
    }): AbandonOutcome => {
        const seat = String(params.accusedSeat || '').toLowerCase();
        const since = disconnectSinceRef.current.get(seat);
        const sinceMs = since === undefined ? ABANDON_GRACE_MS + 1 : Date.now() - since;
        const outcome = classifyAbandon({
            hasEdgeSig: params.hasEdgeSig,
            hasHostSig: params.hasHostSig,
            sinceDisconnectMs: sinceMs,
            matchEnded: params.matchEnded,
        });
        recordAbandonAttempt(outcome, gameStateRef.current.matchId);
        return outcome;
    }, [gameStateRef]);

    /** Remaining grace for a disconnected seat (UI countdown). */
    const abandonGraceFor = useCallback((wallet: string | undefined): number | null => {
        if (!wallet) return null;
        const since = disconnectSinceRef.current.get(String(wallet).toLowerCase());
        if (since === undefined) return null;
        return abandonGraceRemainingMs(Date.now() - since);
    }, []);

    return {
        recordDisconnect,
        clearDisconnect,
        classifyAndRecordAbandon,
        abandonGraceFor,
    };
}
