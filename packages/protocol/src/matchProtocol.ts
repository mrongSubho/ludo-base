import type { ColorCorner, GameState, KickReason, PlayerColor } from '@3077/engine/types';

/** Server-authoritative actions that advance a networked match sequence. */
export type MatchAction = 'seed' | 'move' | 'pass' | 'power';

export type MatchConnectionStatus = 'offline' | 'connected' | 'reconnecting' | 'syncing' | 'ended';

export type MatchLifecycleStatus =
    | 'forming'
    | 'reserved'
    | 'joining'
    | 'active'
    | 'finished'
    | 'aborted'
    | 'expired';

export interface ActiveMatchSummary {
    matchId: string;
    roomCode: string | null;
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    playerCount: '1v1' | '2v2' | '4P';
    seatColor: PlayerColor;
    seatStatus: 'active' | 'tier1_afk' | 'kicked';
    lifecycleStatus?: MatchLifecycleStatus;
    joinDeadlineAt?: number | null;
    afkTriggers: number;
    afkDeadlineAt: number | null;
    afkWindowMs: number | null;
    kickReason: KickReason | null;
    initialBoardConfig?: {
        players: NonNullable<GameState['initialBoardConfig']>['players'];
        colorCorner: ColorCorner;
    };
    isOffline?: boolean;
    serverNow: number;
}

/**
 * Stable machine-readable errors returned by move-auth.
 * UI code should branch on `code`, not the human-readable `error`.
 */
export type MatchActionErrorCode =
    | 'STALE_SEQ'
    | 'DUPLICATE_ACTION'
    | 'NOT_AUTHORIZED'
    | 'MATCH_NOT_FOUND'
    | 'MATCH_FINISHED'
    | 'ILLEGAL_ACTION'
    | 'ROLL_NOT_FOUND'
    | 'ROLL_CONSUMED'
    | 'SESSION_EXPIRED';

export interface MatchStateSnapshot {
    seq: number;
    state: GameState;
}

export interface MatchActionError {
    error: string;
    code?: MatchActionErrorCode;
    seq?: number;
    state?: GameState;
    legal?: number[];
}

export interface MatchActionSuccess extends MatchStateSnapshot {
    captured?: boolean;
    bonusRoll?: boolean;
    message?: string;
}
