import { isSeatInTier1Afk, isSeatPermanentlyLocked } from '@/lib/afkPolicy';
import type { GameState, PlayerColor } from '@/lib/types';

export interface RollNudgeMilestone {
    id: '4s' | '7s' | '10s';
    elapsedMs: number;
    urgentLevel: 1 | 2 | 3;
    haptic: number[] | null;
}

/**
 * Local-only rolling-turn reminder cadence (never fires at 0s; turn_mine handles handover):
 * - 4s: gentle chime + single short buzz
 * - 7s: brighter chime, audio-only
 * - 10s: urgent double-tap chime + double buzz
 */
export const ROLL_NUDGE_MILESTONES: readonly RollNudgeMilestone[] = [
    { id: '4s', elapsedMs: 4_000, urgentLevel: 1, haptic: [25] },
    { id: '7s', elapsedMs: 7_000, urgentLevel: 2, haptic: null },
    { id: '10s', elapsedMs: 10_000, urgentLevel: 3, haptic: [45, 50, 45] },
] as const;

export function isLocalRollNudgeEligible(params: {
    gameState: Pick<GameState, 'winner' | 'abortReason' | 'currentPlayer' | 'gamePhase' | 'diceValue' | 'isRolling' | 'afkStats'>;
    myColor?: PlayerColor;
    spectatorMode?: boolean;
    isPassAndPlay?: boolean;
    isBotSeat?: boolean;
}): boolean {
    const { gameState, myColor, spectatorMode = false, isPassAndPlay = false, isBotSeat = false } = params;
    if (spectatorMode || isPassAndPlay || isBotSeat) return false;
    if (!myColor || gameState.winner || gameState.abortReason) return false;
    if (gameState.currentPlayer !== myColor) return false;
    if (gameState.gamePhase !== 'rolling' || gameState.diceValue !== null || gameState.isRolling) {
        return false;
    }
    const myAfk = gameState.afkStats?.[myColor];
    if (isSeatInTier1Afk(myAfk) || isSeatPermanentlyLocked(myAfk)) return false;
    return true;
}

export function computeRollTurnElapsedMs(params: {
    deadlineAt?: number | null;
    turnDurationMs?: number | null;
    localTurnStartedAt: number;
    nowMs: number;
}): number {
    const { deadlineAt, turnDurationMs, localTurnStartedAt, nowMs } = params;
    if (
        typeof deadlineAt === 'number' &&
        Number.isFinite(deadlineAt) &&
        deadlineAt > 0 &&
        typeof turnDurationMs === 'number' &&
        Number.isFinite(turnDurationMs) &&
        turnDurationMs > 0
    ) {
        const startedAt = deadlineAt - turnDurationMs;
        return Math.max(0, nowMs - startedAt);
    }
    return Math.max(0, nowMs - localTurnStartedAt);
}

/**
 * Returns at most the highest newly-due milestone so waking from a throttled tab
 * never stacks multiple chimes on top of each other, while marking all passed
 * milestones in `firedIds`.
 */
export function takeNextDueRollNudge(
    elapsedMs: number,
    firedIds: Set<string>,
): RollNudgeMilestone | null {
    let highestDue: RollNudgeMilestone | null = null;
    for (const m of ROLL_NUDGE_MILESTONES) {
        if (elapsedMs >= m.elapsedMs && !firedIds.has(m.id)) {
            firedIds.add(m.id);
            highestDue = m;
        }
    }
    return highestDue;
}
