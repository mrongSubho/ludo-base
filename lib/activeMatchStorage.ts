import type { ActiveMatchSummary } from '@/app/api/matches/active/route';
import { isSeatInTier1Afk, isSeatPermanentlyLocked, normalizeSeatAfkStats } from '@/lib/afkPolicy';
import { getLegalTokenIndices, isHomeGateLocked, resolveControllableColor, type EngineGameState } from '@/lib/engine/core';
import type { BotDifficulty, ColorCorner, GameState, PlayerColor } from '@/lib/types';

export const ACTIVE_MATCH_STORAGE_KEY = 'ludo_active_online_match_v1';
export const OFFLINE_MATCH_STORAGE_KEY = 'ludo_active_offline_match_v1';
export const DISMISSED_KICKED_STORAGE_KEY = 'ludo_dismissed_kicked_matches_v1';

const MAX_OFFLINE_SNAPSHOT_AGE_MS = 6 * 60 * 60 * 1000;

export interface PersistedOfflineMatch {
    matchId: string;
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    playerCount: '1v1' | '2v2' | '4P';
    isBotMatch: boolean;
    botDifficulty: BotDifficulty;
    players: NonNullable<GameState['initialBoardConfig']>['players'];
    colorCorner: ColorCorner;
    gameState: GameState;
    savedAt: number;
}

export function saveActiveOnlineMatch(matchId: string): void {
    if (typeof window === 'undefined') return;
    if (!matchId || matchId === 'local' || matchId.startsWith('local-')) return;
    try {
        window.localStorage.setItem(ACTIVE_MATCH_STORAGE_KEY, matchId);
    } catch {
        // Ignore storage quota / private-mode errors
    }
}

export function readActiveOnlineMatch(): string | null {
    if (typeof window === 'undefined') return null;
    try {
        const val = window.localStorage.getItem(ACTIVE_MATCH_STORAGE_KEY);
        if (!val || val === 'local' || val.startsWith('local-')) return null;
        return val;
    } catch {
        return null;
    }
}

export function clearActiveOnlineMatch(onlyIfMatchId?: string): void {
    if (typeof window === 'undefined') return;
    try {
        if (onlyIfMatchId) {
            const cur = window.localStorage.getItem(ACTIVE_MATCH_STORAGE_KEY);
            if (cur && cur !== onlyIfMatchId) return;
        }
        window.localStorage.removeItem(ACTIVE_MATCH_STORAGE_KEY);
    } catch {
        // Ignore storage errors
    }
}

export function saveOfflineMatchSnapshot(snapshot: PersistedOfflineMatch): void {
    if (typeof window === 'undefined') return;
    if (!snapshot?.matchId || !snapshot.players?.length || !snapshot.colorCorner || !snapshot.gameState) return;
    try {
        window.localStorage.setItem(OFFLINE_MATCH_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
        // Ignore storage quota / private-mode errors
    }
}

export function readOfflineMatchSnapshot(now = Date.now()): PersistedOfflineMatch | null {
    if (typeof window === 'undefined') return null;
    try {
        const raw = window.localStorage.getItem(OFFLINE_MATCH_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<PersistedOfflineMatch> | null;
        if (
            !parsed ||
            typeof parsed.matchId !== 'string' ||
            !Array.isArray(parsed.players) ||
            parsed.players.length === 0 ||
            !parsed.colorCorner ||
            !parsed.gameState ||
            typeof parsed.savedAt !== 'number'
        ) {
            return null;
        }
        if (now - parsed.savedAt > MAX_OFFLINE_SNAPSHOT_AGE_MS) {
            clearOfflineMatchSnapshot();
            return null;
        }
        if (parsed.gameState.winner || parsed.gameState.abortReason || parsed.gameState.status === 'finished') {
            clearOfflineMatchSnapshot();
            return null;
        }
        return parsed as PersistedOfflineMatch;
    } catch {
        return null;
    }
}

export function clearOfflineMatchSnapshot(): void {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage.removeItem(OFFLINE_MATCH_STORAGE_KEY);
    } catch {
        // Ignore storage errors
    }
}

/**
 * Normalize an offline snapshot before hydrating `useGameEngine` so a browser
 * closed mid-roll or mid-hop never wakes up wedged in `isRolling` or `landing`.
 */
export function sanitizeResumedOfflineState(state: GameState, now = Date.now()): GameState {
    const candidateDice =
        state.gamePhase === 'landing' && state.boostPendingDice != null
            ? state.boostPendingDice
            : state.gamePhase === 'moving'
              ? state.diceValue
              : null;

    // T2-D3: Verify at least one legal token exists before waking up in `moving` phase
    // (especially when recovering a split-step `boostPendingDice` after Step 1).
    let hasLegalMove = false;
    if (candidateDice != null && state.positions && state.currentPlayer) {
        const cc = state.initialBoardConfig?.colorCorner || { green: 'BL', yellow: 'BR', blue: 'TR', red: 'TL' };
        const isSnakes = state.gameMode === 'snakes' || state.boardVariant === 'snakes10';
        const effectiveVariant = isSnakes ? 'snakes10' : state.boardVariant;
        const targetColor = isSnakes
            ? state.currentPlayer
            : resolveControllableColor(state.positions, state.currentPlayer, state.playerCount || '4P', state.boardVariant);
        const gateLocked = isSnakes ? false : isHomeGateLocked(state as unknown as EngineGameState, targetColor);
        hasLegalMove = getLegalTokenIndices(state.positions, targetColor, candidateDice, cc, effectiveVariant, gateLocked).length > 0;
    }

    const recoveredPhase: GameState['gamePhase'] =
        candidateDice != null && hasLegalMove
            ? 'moving'
            : 'rolling';

    const recoveredDice = recoveredPhase === 'moving' ? candidateDice : null;
    const nextTimeLeft = recoveredPhase === 'moving' ? 15 : 12;

    return {
        ...state,
        isStarted: true,
        isRolling: false,
        gamePhase: recoveredPhase,
        diceValue: recoveredDice,
        boostPendingDice: state.gamePhase === 'landing' || recoveredPhase === 'rolling' ? null : state.boostPendingDice,
        ...(recoveredPhase === 'rolling' ? { boostSubMoveBonus: false, powerSpentThisTurn: false } : {}),
        timeLeft: nextTimeLeft,
        turnDurationMs: nextTimeLeft * 1000,
        deadlineAt: now + nextTimeLeft * 1000,
        lastUpdate: now,
    };
}

export function offlineSnapshotToActiveSummary(
    snap: PersistedOfflineMatch,
    now = Date.now(),
): ActiveMatchSummary {
    const humanSeat = snap.players.find((p) => !p.isAi) ?? snap.players[0];
    const seatColor = (humanSeat?.color || 'green') as PlayerColor;
    const seatAfk = normalizeSeatAfkStats(snap.gameState.afkStats?.[seatColor]);
    const alreadyLocked = isSeatPermanentlyLocked(seatAfk);
    const tier1 = !alreadyLocked && isSeatInTier1Afk(seatAfk);
    const expiredWhileAway =
        tier1 && typeof seatAfk.afkDeadlineAt === 'number' && now >= seatAfk.afkDeadlineAt;
    const kicked = alreadyLocked || expiredWhileAway;

    return {
        matchId: snap.matchId,
        roomCode: null,
        gameMode: snap.gameMode,
        playerCount: snap.playerCount,
        seatColor,
        seatStatus: kicked ? 'kicked' : tier1 ? 'tier1_afk' : 'active',
        afkTriggers: Number(seatAfk.afkTriggers ?? seatAfk.totalTriggers ?? 0),
        afkDeadlineAt: kicked ? null : typeof seatAfk.afkDeadlineAt === 'number' ? seatAfk.afkDeadlineAt : null,
        afkWindowMs: kicked ? null : typeof seatAfk.afkWindowMs === 'number' ? seatAfk.afkWindowMs : null,
        kickReason: kicked ? (seatAfk.kickReason ?? 'afk_timeout') : null,
        initialBoardConfig: {
            players: snap.players,
            colorCorner: snap.colorCorner,
        },
        isOffline: true,
        serverNow: now,
    };
}

export function readDismissedKickedMatches(): string[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = window.localStorage.getItem(DISMISSED_KICKED_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

export function markKickedMatchDismissed(matchId: string): void {
    if (typeof window === 'undefined' || !matchId) return;
    try {
        const existing = readDismissedKickedMatches();
        const next = Array.from(new Set([...existing.slice(-19), matchId]));
        window.localStorage.setItem(DISMISSED_KICKED_STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Ignore storage errors
    }
}

export function isKickedMatchDismissed(matchId: string): boolean {
    if (!matchId) return false;
    return readDismissedKickedMatches().includes(matchId);
}
