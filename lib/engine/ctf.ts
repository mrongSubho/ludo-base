/**
 * Capture the Flag (`ctf`) — Pure Deterministic Engine (CODM-Inspired Tactical Extraction)
 *
 * Single source of truth consumed by `lib/engine/core.ts` (client + Cloudflare MatchRoomCore DO).
 * Zero React/DOM imports so Cloudflare Workers / Node tests import it directly.
 */

import type {
    BoardProfile,
    BoardVariant,
    ColorCorner,
    PlayerColor,
} from './core';
import type { CtfFlagState } from '../types';

/** Max forward steps on the outer track within which passing over an unprotected enemy carrier steals the flag. */
export const CTF_PASS_OVER_STEAL_RANGE = 3;

export function emptyCtfSteals(): Record<PlayerColor, number> {
    return { green: 0, red: 0, yellow: 0, blue: 0 };
}

/**
 * Compute remaining outer-track steps from a token's current position to its Home Gate (`turnInDist`).
 * Lower = closer to extraction. Returns 0 if already inside Home Lane.
 */
export function stepsToHomeGate(
    pos: number,
    color: PlayerColor,
    cc: ColorCorner,
    profile: BoardProfile,
): number {
    if (pos >= profile.homeLaneStart) {
        return Math.max(0, profile.finishIndex - pos);
    }
    if (pos < 0) return profile.pathLen + profile.homeLaneLen;
    const corner = cc[color];
    const startIdx = corner ? profile.cornerSlots[corner].startIdx : 0;
    const distTraveled = (pos - startIdx + profile.pathLen) % profile.pathLen;
    if (distTraveled <= profile.turnInDist) {
        return (profile.turnInDist - distTraveled) + profile.homeLaneLen + 1;
    }
    // Past the gate (distanceTraveled === pathLen - 1): must wrap around full lap
    return (profile.pathLen - distTraveled) + profile.turnInDist + profile.homeLaneLen + 1;
}

/**
 * Returns whether a global outer-track index is a Safe Star cell.
 */
export function isGlobalTileSafeStar(
    globalIdx: number,
    profile: BoardProfile,
): boolean {
    if (globalIdx < 0 || globalIdx >= profile.pathLen) return false;
    const pt = profile.sharedPath[globalIdx];
    if (!pt) return false;
    return profile.safePositions.some((s) => s.r === pt.r && s.c === pt.c);
}

/**
 * Deterministic seeded random spawn for the neutral un-captured flag.
 * Strictly excludes all seated players' start tiles AND all Safe Star cells.
 */
export function spawnNeutralFlagIndex(
    cc: ColorCorner,
    seatedColors: readonly PlayerColor[],
    profile: BoardProfile,
    seed: number,
): number {
    const excluded = new Set<number>();
    for (const c of seatedColors) {
        const corner = cc[c];
        if (corner) excluded.add(profile.cornerSlots[corner].startIdx);
    }
    for (let i = 0; i < profile.pathLen; i++) {
        if (isGlobalTileSafeStar(i, profile)) excluded.add(i);
    }

    const candidates: number[] = [];
    for (let i = 0; i < profile.pathLen; i++) {
        if (!excluded.has(i)) candidates.push(i);
    }
    if (candidates.length === 0) return 0;

    // Deterministic 32-bit LCG draw
    let s = ((seed >>> 0) ^ 0x9e3779b9) >>> 0;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const idx = Math.floor((s / 0x100000000) * candidates.length);
    return candidates[Math.min(candidates.length - 1, Math.max(0, idx))]!;
}

/**
 * Create the initial neutral CTF flag state for a match.
 */
export function createInitialCtfState(
    cc: ColorCorner,
    seatedColors: readonly PlayerColor[],
    profile: BoardProfile,
    seed: number = 1,
): CtfFlagState {
    return {
        tileIndex: spawnNeutralFlagIndex(cc, seatedColors, profile, seed),
        carrier: null,
        status: 'ground',
        stealsByColor: emptyCtfSteals(),
        totalSteals: 0,
        lastEvent: null,
    };
}

/**
 * Returns all outer-track indices traversed (including landing) during a move from
 * `fromPos` by `steps` on the outer track. Used for pass-over neutral flag pickup.
 */
export function collectOuterTrackTraversedIndices(
    fromPos: number,
    steps: number,
    profile: BoardProfile,
): number[] {
    if (fromPos < 0 || fromPos >= profile.homeLaneStart || steps < 1) return [];
    const out: number[] = [];
    for (let s = 1; s <= steps; s++) {
        out.push((fromPos + s) % profile.pathLen);
    }
    return out;
}

export interface CtfMoveResolution {
    nextCtfState: CtfFlagState;
    /** True when the mover stole the flag from an enemy carrier (grants bonus roll + resets 6-streak). */
    stoleFlag: boolean;
    /** True when the mover picked up the neutral ground flag (resets 6-streak; bonus roll only on 6). */
    pickedUpFlag: boolean;
    /** True when a 2v2 teammate took over the flag because they are closer to Home Gate. */
    handedOffFlag: boolean;
    /** True when the mover landed on a Star-shielded enemy carrier (steal blocked). */
    starShielded: boolean;
    /** True when the carrier reached finishIndex while carrying the flag. */
    extractedWin: boolean;
    captureMessage: string | null;
}

/**
 * Resolve all Capture the Flag interactions for a single legal token move (`fromPos -> nextPos`).
 * - Never kicks any token.
 * - Neutral ground flag: pass-over pickup (passing through OR landing on `tileIndex` grabs it).
 * - Enemy carrier: exact landing on unprotected (non-Safe-Star) outer-track tile steals the flag + bonus roll.
 * - 2v2 teammate carrier: exact landing hands off the flag if the mover is strictly closer to their Home Gate.
 * - Carrier reaching `profile.finishIndex`: immediate extraction victory!
 */
export function resolveCtfStepOutcome(params: {
    ctfState: CtfFlagState;
    tokenColor: PlayerColor;
    fromPos: number;
    nextPos: number;
    steps: number;
    positions: Record<PlayerColor, number[]>;
    playerCount: string;
    cc: ColorCorner;
    profile: BoardProfile;
    getTeamFn: (color: PlayerColor, playerCount: string) => number;
}): CtfMoveResolution {
    const {
        ctfState,
        tokenColor,
        fromPos,
        nextPos,
        steps,
        positions,
        playerCount,
        cc,
        profile,
        getTeamFn,
    } = params;

    const prevSeq = ctfState.lastEvent?.seq ?? 0;
    const stealsByColor: Record<PlayerColor, number> = { ...ctfState.stealsByColor };

    // Case 1: Neutral flag on the ground — pass-over OR exact landing picks it up
    if (ctfState.status === 'ground' || !ctfState.carrier) {
        const rawFlagIdx = Number(ctfState.tileIndex);
        const flagTile = Number.isFinite(rawFlagIdx)
            ? ((Math.trunc(rawFlagIdx) % profile.pathLen) + profile.pathLen) % profile.pathLen
            : 0;
        const traversed =
            fromPos >= 0 && fromPos < profile.homeLaneStart
                ? collectOuterTrackTraversedIndices(fromPos, steps, profile)
                : nextPos >= 0 && nextPos < profile.homeLaneStart
                    ? [nextPos]
                    : [];
        const capturedGroundFlag =
            traversed.includes(flagTile) ||
            (nextPos >= 0 && nextPos < profile.homeLaneStart && nextPos === flagTile);
        if (capturedGroundFlag) {
            return {
                nextCtfState: {
                    tileIndex: nextPos,
                    carrier: tokenColor,
                    status: 'carried',
                    stealsByColor,
                    totalSteals: ctfState.totalSteals,
                    lastEvent: {
                        kind: 'pickup',
                        actor: tokenColor,
                        victim: null,
                        tileIndex: flagTile,
                        seq: prevSeq + 1,
                    },
                },
                stoleFlag: false,
                pickedUpFlag: true,
                handedOffFlag: false,
                starShielded: false,
                extractedWin: false,
                captureMessage: `${tokenColor.toUpperCase()} SECURED THE FLAG!`,
            };
        }
        return {
            nextCtfState: { ...ctfState, tileIndex: flagTile, stealsByColor },
            stoleFlag: false,
            pickedUpFlag: false,
            handedOffFlag: false,
            starShielded: false,
            extractedWin: false,
            captureMessage: null,
        };
    }

    const carrier = ctfState.carrier;

    // Case 2: Mover IS the current carrier
    if (carrier === tokenColor) {
        const extractedWin = nextPos === profile.finishIndex;
        return {
            nextCtfState: {
                tileIndex: nextPos,
                carrier: tokenColor,
                status: 'carried',
                stealsByColor,
                totalSteals: ctfState.totalSteals,
                lastEvent: extractedWin
                    ? {
                          kind: 'extract',
                          actor: tokenColor,
                          victim: null,
                          tileIndex: nextPos,
                          seq: prevSeq + 1,
                      }
                    : ctfState.lastEvent ?? null,
            },
            stoleFlag: false,
            pickedUpFlag: false,
            handedOffFlag: false,
            starShielded: false,
            extractedWin,
            captureMessage: extractedWin ? `${tokenColor.toUpperCase()} EXTRACTED THE FLAG!` : null,
        };
    }

    // Case 3: Mover is NOT the carrier — exact landing OR pass-over within +3 range (enemy only)
    const carrierTokens = (positions[carrier] || []).map(Number);
    const exactCarrierPos = carrierTokens.find(
        (p) => p >= 0 && p < profile.homeLaneStart && p === nextPos,
    );
    const landedOnCarrier =
        nextPos >= 0 &&
        nextPos < profile.homeLaneStart &&
        exactCarrierPos !== undefined;

    const sameTeam =
        playerCount === '2v2' && getTeamFn(tokenColor, '2v2') === getTeamFn(carrier, '2v2');

    // Pass-over steal check for enemy carrier within CTF_PASS_OVER_STEAL_RANGE (+3) steps
    let passOverCarrierPos: number | undefined;
    if (!landedOnCarrier && !sameTeam && fromPos >= 0 && fromPos < profile.homeLaneStart) {
        const traversed = collectOuterTrackTraversedIndices(fromPos, steps, profile);
        for (const p of carrierTokens) {
            if (p < 0 || p >= profile.homeLaneStart) continue;
            const stepIdx = traversed.indexOf(p);
            if (stepIdx >= 0 && stepIdx + 1 <= CTF_PASS_OVER_STEAL_RANGE) {
                passOverCarrierPos = p;
                break;
            }
        }
    }

    const contactPos = exactCarrierPos ?? passOverCarrierPos;
    if (contactPos === undefined) {
        return {
            nextCtfState: { ...ctfState, stealsByColor },
            stoleFlag: false,
            pickedUpFlag: false,
            handedOffFlag: false,
            starShielded: false,
            extractedWin: false,
            captureMessage: null,
        };
    }

    // Subcase 3A: 2v2 Teammate Carrier — tactical handoff on exact landing if mover is strictly closer to Home Gate
    if (sameTeam) {
        const moverDist = stepsToHomeGate(nextPos, tokenColor, cc, profile);
        const carrierDist = stepsToHomeGate(contactPos, carrier, cc, profile);
        if (moverDist < carrierDist) {
            return {
                nextCtfState: {
                    tileIndex: nextPos,
                    carrier: tokenColor,
                    status: 'carried',
                    stealsByColor,
                    totalSteals: ctfState.totalSteals,
                    lastEvent: {
                        kind: 'handoff',
                        actor: tokenColor,
                        victim: carrier,
                        tileIndex: nextPos,
                        seq: prevSeq + 1,
                    },
                },
                stoleFlag: false,
                pickedUpFlag: false,
                handedOffFlag: true,
                starShielded: false,
                extractedWin: false,
                captureMessage: `HANDOFF! ${tokenColor.toUpperCase()} TOOK THE FLAG!`,
            };
        }
        return {
            nextCtfState: { ...ctfState, stealsByColor },
            stoleFlag: false,
            pickedUpFlag: false,
            handedOffFlag: false,
            starShielded: false,
            extractedWin: false,
            captureMessage: null,
        };
    }

    // Subcase 3B: Enemy Carrier on Safe Star — blocks both exact and pass-over steals!
    if (isGlobalTileSafeStar(contactPos, profile)) {
        return {
            nextCtfState: {
                ...ctfState,
                stealsByColor,
                lastEvent: {
                    kind: 'star_shielded',
                    actor: tokenColor,
                    victim: carrier,
                    tileIndex: contactPos,
                    seq: prevSeq + 1,
                },
            },
            stoleFlag: false,
            pickedUpFlag: false,
            handedOffFlag: false,
            starShielded: true,
            extractedWin: false,
            captureMessage: `STAR SHIELD! ${carrier.toUpperCase()} HELD THE FLAG.`,
        };
    }

    // Subcase 3C: Enemy Carrier on unprotected tile (exact landing or +3 pass-over) — STEAL + BONUS ROLL!
    stealsByColor[tokenColor] = (stealsByColor[tokenColor] ?? 0) + 1;
    return {
        nextCtfState: {
            tileIndex: nextPos,
            carrier: tokenColor,
            status: 'carried',
            stealsByColor,
            totalSteals: ctfState.totalSteals + 1,
            lastEvent: {
                kind: 'steal',
                actor: tokenColor,
                victim: carrier,
                tileIndex: contactPos,
                seq: prevSeq + 1,
            },
        },
        stoleFlag: true,
        pickedUpFlag: false,
        handedOffFlag: false,
        starShielded: false,
        extractedWin: false,
        captureMessage: `${tokenColor.toUpperCase()} STOLE THE FLAG FROM ${carrier.toUpperCase()}!`,
    };
}

/** Resolve board variant for CTF (`mini11_1v1` for 1v1, `standard` for 2v2 / 4P). */
export function resolveCtfBoardVariant(playerCount: string): BoardVariant {
    return playerCount === '1v1' ? 'mini11_1v1' : 'standard';
}
