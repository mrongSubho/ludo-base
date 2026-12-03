/**
 * Timer min-heap & DO alarm helpers for MatchRoomCore (Wave 5.1).
 */

import type { PlayerColor } from '../../lib/engine/core';
import type { RoomCtx, ScheduledTimer } from './roomTypes';

export const TURN_TIMER_KINDS = new Set<ScheduledTimer['kind']>([
  'turn',
  'cast',
  'move',
  'ai_roll',
  'ai_move',
  'ai_turn',
  'TURN_TIMEOUT',
]);

export function turnTimerId(matchId: string): string {
  return `${matchId}:turn`;
}

export function deadMatchTimerId(matchId: string): string {
  return `${matchId}:dead_match`;
}

export function afkExpireTimerId(matchId: string, color: PlayerColor): string {
  return `${matchId}:afk_expire:${color}`;
}

export function disconnectGraceTimerId(matchId: string, color: PlayerColor): string {
  return `${matchId}:disconnect_grace:${color}`;
}

export function checkpointFlushTimerId(matchId: string): string {
  return `${matchId}:checkpoint_flush`;
}

export function hasActiveTurnTimer(heap: ScheduledTimer[]): boolean {
  return heap.some((t) => TURN_TIMER_KINDS.has(t.kind));
}

export function getTurnDeadline(heap: ScheduledTimer[]): number | null {
  return heap.find((t) => TURN_TIMER_KINDS.has(t.kind))?.deadlineAt ?? null;
}

export function upsertSortedTimer(
  heap: ScheduledTimer[],
  timer: ScheduledTimer,
): ScheduledTimer[] {
  const next = heap.filter((t) => t.id !== timer.id);
  next.push(timer);
  next.sort((a, b) => a.deadlineAt - b.deadlineAt);
  return next;
}

export function partitionExpiredTimers(
  heap: ScheduledTimer[],
  now: number,
): { expired: ScheduledTimer[]; remaining: ScheduledTimer[] } {
  const expired: ScheduledTimer[] = [];
  const remaining: ScheduledTimer[] = [];
  for (const timer of heap) {
    if (timer.deadlineAt <= now) {
      expired.push(timer);
    } else {
      remaining.push(timer);
    }
  }
  return { expired, remaining };
}

export async function syncAlarmToHeap(
  ctx: RoomCtx,
  heap: ScheduledTimer[],
  walFlushAt?: number | null,
): Promise<void> {
  const heapEarliest = heap[0]?.deadlineAt;
  const nextEarliest =
    heapEarliest !== undefined && walFlushAt !== undefined && walFlushAt !== null
      ? Math.min(heapEarliest, walFlushAt)
      : heapEarliest !== undefined
        ? heapEarliest
        : walFlushAt ?? undefined;
  if (nextEarliest && typeof ctx.storage.setAlarm === 'function') {
    await ctx.storage.setAlarm(nextEarliest);
  } else if (!nextEarliest && typeof ctx.storage.deleteAlarm === 'function') {
    await ctx.storage.deleteAlarm();
  }
}
