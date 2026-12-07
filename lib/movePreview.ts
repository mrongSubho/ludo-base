import type { ColorCorner, GameState, PlayerColor } from './types';
import { getBoardCoordinate } from './boardLayout';
import { collectOuterTrackTraversedIndices, getBoardProfile, isHomeGateLocked, type EngineGameState } from './engine/core';
import { BASE_INDEX } from './constants';
import { calculateNextPosition, checkMultiCapture, getTeammateColor } from './gameLogic';

export type MovePreviewKind = 'move' | 'safe' | 'power' | 'capture' | 'finish';

export interface MovePreviewTarget {
    r: number;
    c: number;
    kind: MovePreviewKind;
    color: PlayerColor;
    steps: number;
}

/**
 * Preview a candidate token move using authoritative engine movement & capture rules.
 */
export function computeMovePreview(params: {
    state: GameState;
    color: PlayerColor;
    tokenIndex: number;
    colorCorner: ColorCorner;
    playerCount: '1v1' | '4P' | '2v2';
}): MovePreviewTarget | null {
    const { state, color, tokenIndex, colorCorner, playerCount } = params;
    const rawDice = state.diceValue;
    if (rawDice === null || rawDice === undefined || state.gamePhase !== 'moving') return null;

    const boardVariant = state.boardVariant;
    const profile = getBoardProfile(boardVariant);
    const pos = Number(state.positions?.[color]?.[tokenIndex]);
    if (!Number.isFinite(pos) || pos === profile.finishIndex) return null;

    const effectiveSteps = Number(rawDice);
    const gateLocked = isHomeGateLocked(state as unknown as EngineGameState, color);
    const nextPos = calculateNextPosition(pos, effectiveSteps, color, colorCorner, boardVariant, gateLocked);
    if (nextPos === pos || nextPos === BASE_INDEX) return null;

    if (nextPos === profile.finishIndex) {
        const centerCoord = Math.ceil(profile.gridSize / 2);
        return { r: centerCoord, c: centerCoord, kind: 'finish', color, steps: effectiveSteps };
    }

    const destPt = getBoardCoordinate(nextPos, color, colorCorner, boardVariant);
    if (!destPt) return null;

    if (state.gameMode === 'ctf') {
        const ctf = state.ctfState;
        const isSafeCell = nextPos >= profile.homeLaneStart || profile.safePositions.some((p) => p.r === destPt.r && p.c === destPt.c);
        if (ctf && nextPos < profile.homeLaneStart) {
            if (ctf.carrier && ctf.carrier !== color) {
                const isTeammate = playerCount === '2v2' && getTeammateColor(color, playerCount) === ctf.carrier;
                const carrierPos = Number(state.positions?.[ctf.carrier]?.[0]);
                if (!isTeammate && carrierPos === nextPos && !isSafeCell) {
                    return { r: destPt.r, c: destPt.c, kind: 'capture', color, steps: effectiveSteps };
                }
            }
            if ((ctf.status === 'ground' || !ctf.carrier) && ctf.tileIndex !== null) {
                const traversed = collectOuterTrackTraversedIndices(pos, effectiveSteps, profile);
                if (nextPos === ctf.tileIndex || traversed.includes(ctf.tileIndex)) {
                    return { r: destPt.r, c: destPt.c, kind: 'power', color, steps: effectiveSteps };
                }
            }
        }
        return { r: destPt.r, c: destPt.c, kind: isSafeCell ? 'safe' : 'move', color, steps: effectiveSteps };
    }

    const captures = checkMultiCapture(color, nextPos, state, colorCorner, playerCount);
    if (captures.length > 0) {
        return { r: destPt.r, c: destPt.c, kind: 'capture', color, steps: effectiveSteps };
    }

    const hasTrap = (state.activeTraps || []).some((t) => t.r === destPt.r && t.c === destPt.c);
    const hasPowerTile = !hasTrap && (state.powerTiles || []).some((pt) => pt.r === destPt.r && pt.c === destPt.c);
    if (hasPowerTile) {
        return { r: destPt.r, c: destPt.c, kind: 'power', color, steps: effectiveSteps };
    }

    const isSafeCell = nextPos >= profile.homeLaneStart || profile.safePositions.some((p) => p.r === destPt.r && p.c === destPt.c);
    if (isSafeCell) {
        return { r: destPt.r, c: destPt.c, kind: 'safe', color, steps: effectiveSteps };
    }

    return { r: destPt.r, c: destPt.c, kind: 'move', color, steps: effectiveSteps };
}

/**
 * Automatically surface the destination reticle when the active turn player has
 * only one unique landing square (including multiple yard tokens deploying on a 6).
 */
export function computeSingleLegalMovePreview(params: {
    state: GameState;
    myColor: PlayerColor | undefined;
    colorCorner: ColorCorner;
    playerCount: '1v1' | '4P' | '2v2';
}): MovePreviewTarget | null {
    const { state, myColor, colorCorner, playerCount } = params;
    if (!myColor || state.gamePhase !== 'moving' || state.currentPlayer !== myColor) return null;

    const profile = getBoardProfile(state.boardVariant);
    const ownFinished = (state.positions?.[myColor] || []).every((p) => Number(p) === profile.finishIndex);
    const teammate = ownFinished && playerCount === '2v2' ? getTeammateColor(myColor, playerCount) : null;
    const controllableColor = teammate ?? myColor;
    const tokenCount = state.positions?.[controllableColor]?.length ?? 4;

    const uniqueByCoord = new Map<string, MovePreviewTarget>();
    for (let idx = 0; idx < tokenCount; idx += 1) {
        const preview = computeMovePreview({
            state,
            color: controllableColor,
            tokenIndex: idx,
            colorCorner,
            playerCount,
        });
        if (!preview) continue;
        const key = `${preview.kind}:${preview.r}-${preview.c}`;
        if (!uniqueByCoord.has(key)) {
            uniqueByCoord.set(key, preview);
        }
    }

    if (uniqueByCoord.size !== 1) return null;
    return Array.from(uniqueByCoord.values())[0] ?? null;
}
