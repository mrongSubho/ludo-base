/**
 * AFK state transition & timeout-event builders for MatchRoomCore (Wave 5.1).
 */

import type { AfkPlayerStats, GameState, KickReason, SeatPresenceState } from '@3077/engine/types';
import {
  AFK_CLEAN_TURNS_TO_FORGIVE,
  AFK_MAX_FORGIVEN_STRIKES,
  isSeatPermanentlyLocked,
  normalizeSeatAfkStats,
} from '@3077/engine/afkPolicy';
import type { MatchEvent } from '@3077/engine/matchEvents';
import type { PlayerColor } from '@3077/engine/core';

export function clearAfkActiveStats(cur: AfkPlayerStats, now: number): AfkPlayerStats {
  return {
    ...cur,
    mode: 'human',
    isAutoPlaying: false,
    consecutiveTurns: 0,
    afkSinceAt: null,
    afkDeadlineAt: null,
    afkWindowMs: null,
    presence: 'active',
    presenceUpdatedAt: now,
    warnedLastTurn: false,
  };
}

/**
 * Record a completed clean human turn (human rolled/moved without timing out).
 * Clears `warnedLastTurn`, increments `cleanTurnsSinceLastAfk`, and forgives
 * 1 strike every `AFK_CLEAN_TURNS_TO_FORGIVE` (6) clean turns, capped at
 * `AFK_MAX_FORGIVEN_STRIKES` (2) and never forgiving at 4+ strikes or after kick.
 */
export function recordCleanHumanTurn(cur: AfkPlayerStats, now: number): AfkPlayerStats {
  const base = clearAfkActiveStats(cur, now);
  if (isSeatPermanentlyLocked(base)) return base;

  const nextClean = (base.cleanTurnsSinceLastAfk ?? 0) + 1;
  const triggers = base.afkTriggers ?? base.totalTriggers ?? 0;
  const forgiven = base.forgivenStrikes ?? 0;

  if (
    nextClean >= AFK_CLEAN_TURNS_TO_FORGIVE &&
    triggers > 0 &&
    triggers < 4 &&
    forgiven < AFK_MAX_FORGIVEN_STRIKES
  ) {
    const nextTriggers = Math.max(0, triggers - 1);
    return {
      ...base,
      afkTriggers: nextTriggers,
      totalTriggers: nextTriggers,
      cleanTurnsSinceLastAfk: 0,
      forgivenStrikes: forgiven + 1,
    };
  }

  return {
    ...base,
    cleanTurnsSinceLastAfk: nextClean,
  };
}

export function buildPermanentlyKickedState(
  baseState: GameState,
  color: PlayerColor,
  reason: KickReason,
  fallbackWallet?: string,
  opts?: { nextTriggers?: number; explicitLeave?: boolean },
): GameState {
  const now = Date.now();
  const cur = normalizeSeatAfkStats(baseState.afkStats?.[color]);
  const nextTriggers = opts?.nextTriggers ?? cur.afkTriggers ?? cur.totalTriggers ?? 0;
  const wallet =
    baseState.initialBoardConfig?.players
      ?.find((p) => p.color === color)
      ?.walletAddress?.toLowerCase() || fallbackWallet;

  const nextForfeited = Array.from(
    new Set([...(baseState.forfeitedWallets ?? []), ...(wallet ? [wallet] : [])]),
  );
  const nextKickedSeats = {
    ...(baseState.kickedSeats ?? {}),
    [color]: { ...(wallet ? { wallet } : {}), reason, at: now },
  };

  return {
    ...baseState,
    afkStats: {
      ...baseState.afkStats,
      [color]: {
        ...cur,
        mode: opts?.explicitLeave ? 'left_forfeited' : 'kicked_smart_bot',
        isAutoPlaying: false,
        isKicked: true,
        afkTriggers: nextTriggers,
        totalTriggers: nextTriggers,
        afkSinceAt: null,
        afkDeadlineAt: null,
        afkWindowMs: null,
        kickReason: reason,
        kickedAt: now,
        ...(opts?.explicitLeave ? { presence: 'disconnected' as SeatPresenceState, presenceUpdatedAt: now } : {}),
      },
    },
    forfeitedWallets: nextForfeited,
    kickedSeats: nextKickedSeats,
    lastUpdate: now,
  };
}

export function buildTimeoutEvents(
  color: PlayerColor,
  workingState: GameState,
  opts?: { eventTypeOverride?: string; eventExtra?: Record<string, unknown> },
): MatchEvent[] {
  if (opts?.eventTypeOverride !== 'turn_timeout') return [];
  const afk = normalizeSeatAfkStats(workingState.afkStats?.[color]);
  const triggers = Number(opts.eventExtra?.afkTriggers ?? opts.eventExtra?.strikeCount ?? afk.afkTriggers ?? 1);
  const kicked = Boolean(opts.eventExtra?.isKicked ?? isSeatPermanentlyLocked(afk));
  return [
    {
      type: 'TURN_TIMEOUT',
      color,
      strikeCount: triggers,
      afkTriggers: triggers,
      kicked,
      ...(kicked && afk.kickReason ? { kickReason: afk.kickReason } : {}),
    },
  ];
}
