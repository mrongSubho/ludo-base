import type { ArenaDirectoryResponse, ArenaDirectoryRoom, ArenaGameMode, ArenaMatchShape } from './types';
import { getArenaWagerTier, maxSeatsForShape } from './types';
import type { ArenaDirectoryDelta } from '../realtime/serverBroadcast';

function matchesDelta(room: ArenaDirectoryRoom, delta: ArenaDirectoryDelta): boolean {
    if (delta.matchId && room.matchId && room.matchId === delta.matchId) return true;
    if (delta.roomCode && room.roomCode && room.roomCode.toUpperCase() === delta.roomCode.toUpperCase()) return true;
    return false;
}

function recomputeStats(rooms: ArenaDirectoryRoom[]): ArenaDirectoryResponse['stats'] {
    let openCount = 0;
    let liveCount = 0;
    let watchingTotal = 0;
    let volumeTotal = 0;

    for (const r of rooms) {
        if (r.kind === 'open') openCount += 1;
        else liveCount += 1;
        watchingTotal += r.spectatorCount || 0;
        volumeTotal += r.totalBetVolume || 0;
    }

    return { openCount, liveCount, watchingTotal, volumeTotal };
}

/**
 * Pure reducer that applies a server-pushed ArenaDirectoryDelta to the current
 * Live Arena directory snapshot so room removals, starts, seat changes, and
 * privacy updates render immediately before the coalesced hydration fetch lands.
 */
export function applyArenaDirectoryDelta(
    current: ArenaDirectoryResponse | null,
    delta: ArenaDirectoryDelta,
): ArenaDirectoryResponse | null {
    if (!current) return current;

    const nowIso = new Date().toISOString();

    if (delta.event === 'room_removed') {
        const nextRooms = current.rooms.filter((r) => !matchesDelta(r, delta));
        if (nextRooms.length === current.rooms.length) {
            return { ...current, updatedAt: nowIso };
        }
        return {
            rooms: nextRooms,
            stats: recomputeStats(nextRooms),
            updatedAt: nowIso,
        };
    }

    if (delta.event === 'room_started') {
        let changed = false;
        const nextRooms = current.rooms.map((r) => {
            if (!matchesDelta(r, delta)) return r;
            changed = true;
            return {
                ...r,
                kind: 'live' as const,
                joinMode: 'watch' as const,
                matchId: delta.matchId || r.matchId,
                roomCode: delta.roomCode || r.roomCode,
                allowInspect: delta.allowInspect ?? r.allowInspect,
                allowBetting: delta.allowBetting ?? r.allowBetting,
                betWindowStatus: (delta.allowBetting === false ? 'closed' : r.betWindowStatus) as ArenaDirectoryRoom['betWindowStatus'],
            };
        });
        if (!changed) return { ...current, updatedAt: nowIso };
        return {
            rooms: nextRooms,
            stats: recomputeStats(nextRooms),
            updatedAt: nowIso,
        };
    }

    if (delta.event === 'room_seats_changed') {
        let changed = false;
        const nextRooms = current.rooms.map((r) => {
            if (!matchesDelta(r, delta)) return r;
            changed = true;
            const nextMax = typeof delta.maxSeats === 'number' && delta.maxSeats > 0 ? delta.maxSeats : r.maxSeats;
            return {
                ...r,
                maxSeats: nextMax,
            };
        });
        if (!changed) return { ...current, updatedAt: nowIso };
        return {
            rooms: nextRooms,
            stats: recomputeStats(nextRooms),
            updatedAt: nowIso,
        };
    }

    if (delta.event === 'room_upsert') {
        let changed = false;
        const nextRooms = current.rooms.map((r) => {
            if (!matchesDelta(r, delta)) return r;
            changed = true;
            const nextWager = typeof delta.entryFee === 'number' ? delta.entryFee : r.wager;
            const nextMode: ArenaGameMode =
                delta.gameMode === 'classic' || delta.gameMode === 'power' ? delta.gameMode : r.gameMode;
            const nextShape: ArenaMatchShape =
                delta.matchShape === '1v1' || delta.matchShape === '2v2' || delta.matchShape === '4P'
                    ? delta.matchShape
                    : r.matchShape;
            return {
                ...r,
                gameMode: nextMode,
                matchShape: nextShape,
                wager: nextWager,
                tier: getArenaWagerTier(nextWager),
                maxSeats: maxSeatsForShape(nextShape),
                allowInspect: delta.allowInspect ?? r.allowInspect,
                allowBetting: delta.allowBetting ?? r.allowBetting,
                betWindowStatus: (delta.allowBetting === false ? 'closed' : r.betWindowStatus) as ArenaDirectoryRoom['betWindowStatus'],
            };
        });
        if (!changed) return { ...current, updatedAt: nowIso };
        return {
            rooms: nextRooms,
            stats: recomputeStats(nextRooms),
            updatedAt: nowIso,
        };
    }

    return { ...current, updatedAt: nowIso };
}
