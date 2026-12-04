import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MINI9_SHARED_PATH,
    MINI9_SAFE_POSITIONS,
    MINI9_1V1_PROFILE,
    STANDARD_15X15_PROFILE,
    resolveBoardVariant,
    getBoardProfile,
    createInitialPositions,
    getBoardCoordinate,
    calculateNextPosition,
    getLegalTokenIndices,
    checkMultiCapture,
    processMove,
    evaluateVictory,
    type EngineGameState,
} from '../lib/engine/core';
import {
    assignCornersForShape,
    buildPathCellsDynamic,
    getGridCellInfo,
} from '../lib/boardLayout';
import { getBestMove } from '../lib/aiEngine';
import { computeMovePreview, computeSingleLegalMovePreview } from '../lib/movePreview';
import { stepsRemainingToFinish, computeMatchAudioMood } from '../lib/audio/boardAudioState';
import type { ColorCorner, GameState, PlayerColor } from '../lib/types';

const MINI9_CC: ColorCorner = {
    green: 'BL',
    yellow: 'TR',
    red: 'TL',
    blue: 'BR',
};

test('resolveBoardVariant maps only quicky+1v1 to mini9_1v1', () => {
    assert.equal(resolveBoardVariant('quicky', '1v1'), 'mini9_1v1');
    assert.equal(resolveBoardVariant('quicky', '2v2'), 'standard');
    assert.equal(resolveBoardVariant('quicky', '4P'), 'standard');
    assert.equal(resolveBoardVariant('classic', '1v1'), 'standard');
    assert.equal(resolveBoardVariant('power', '1v1'), 'standard');
    assert.equal(getBoardProfile(undefined), STANDARD_15X15_PROFILE);
    assert.equal(getBoardProfile('mini9_1v1'), MINI9_1V1_PROFILE);
});

test('MINI9_SHARED_PATH has 30 unique cells, orthogonal wrap, and exact 180-degree symmetry', () => {
    assert.equal(MINI9_SHARED_PATH.length, 30);
    const seen = new Set(MINI9_SHARED_PATH.map((p) => `${p.r},${p.c}`));
    assert.equal(seen.size, 30, 'all 30 loop cells must be unique');

    // Wrap from 29:(9,4) to 0:(8,4) is orthogonal
    const last = MINI9_SHARED_PATH[29];
    const first = MINI9_SHARED_PATH[0];
    assert.deepEqual(last, { r: 9, c: 4 });
    assert.deepEqual(first, { r: 8, c: 4 });
    assert.equal(Math.abs(last.r - first.r) + Math.abs(last.c - first.c), 1);

    // Exact 180° rotational symmetry across all 15 opposite pairs
    for (let i = 0; i < 15; i++) {
        const a = MINI9_SHARED_PATH[i];
        const b = MINI9_SHARED_PATH[i + 15];
        assert.deepEqual(b, { r: 10 - a.r, c: 10 - a.c }, `symmetry mismatch at index ${i}`);
    }
});

test('9x9 grid partitions cleanly into 81 disjoint cells with 2 safe stars', () => {
    const counts: Record<string, number> = {
        'home-base': 0,
        finish: 0,
        'home-lane': 0,
        safe: 0,
        path: 0,
        empty: 0,
    };

    for (let r = 1; r <= 9; r++) {
        for (let c = 1; c <= 9; c++) {
            const info = getGridCellInfo(r, c, MINI9_CC, 'mini9_1v1');
            counts[info.type] = (counts[info.type] ?? 0) + 1;
        }
    }

    assert.equal(counts['home-base'], 18, '2 active 3x3 yards = 18 cells');
    assert.equal(counts['finish'], 9, '3x3 finish center = 9 cells');
    assert.equal(counts['home-lane'], 4, '2 home-lane cells per active player = 4 cells');
    assert.equal(counts['safe'], 2, 'strictly 2 safe stars');
    assert.equal(counts['path'], 28, '30 loop cells minus 2 safe stars = 28 live path cells');
    assert.equal(counts['empty'], 20, '20 recessed interior bay/shoulder cells');
    assert.equal(
        Object.values(counts).reduce((a, b) => a + b, 0),
        81,
        'total cells must equal 81',
    );

    const pathCells = buildPathCellsDynamic(MINI9_CC, 'mini9_1v1');
    assert.equal(pathCells.length, 34, '30 shared loop + 4 home lane = 34 rendered path cells');
    assert.equal(
        pathCells.filter((c) => c.cls.includes('star-cell')).length,
        2,
        'only 2 star-cells rendered',
    );
});

test('mini9_1v1 gate and finish arithmetic for BL (startIdx 0) and TR (startIdx 15)', () => {
    // BL green at gate idx 28 (9,5)
    assert.deepEqual(getBoardCoordinate(28, 'green', MINI9_CC, 'mini9_1v1'), { r: 9, c: 5 });
    assert.equal(calculateNextPosition(28, 1, 'green', MINI9_CC, 'mini9_1v1'), 30);
    assert.equal(calculateNextPosition(28, 2, 'green', MINI9_CC, 'mini9_1v1'), 31);
    assert.equal(calculateNextPosition(28, 3, 'green', MINI9_CC, 'mini9_1v1'), 32);
    assert.equal(calculateNextPosition(28, 4, 'green', MINI9_CC, 'mini9_1v1'), 28, 'overshoot stays at gate');
    assert.equal(calculateNextPosition(28, 6, 'green', MINI9_CC, 'mini9_1v1'), 28, 'overshoot stays at gate');
    assert.deepEqual(getBoardCoordinate(30, 'green', MINI9_CC, 'mini9_1v1'), { r: 8, c: 5 });
    assert.deepEqual(getBoardCoordinate(31, 'green', MINI9_CC, 'mini9_1v1'), { r: 7, c: 5 });
    assert.deepEqual(getBoardCoordinate(32, 'green', MINI9_CC, 'mini9_1v1'), { r: 6, c: 5 });

    // TR yellow at gate idx 13 (1,5)
    assert.deepEqual(getBoardCoordinate(13, 'yellow', MINI9_CC, 'mini9_1v1'), { r: 1, c: 5 });
    assert.equal(calculateNextPosition(13, 1, 'yellow', MINI9_CC, 'mini9_1v1'), 30);
    assert.equal(calculateNextPosition(13, 2, 'yellow', MINI9_CC, 'mini9_1v1'), 31);
    assert.equal(calculateNextPosition(13, 3, 'yellow', MINI9_CC, 'mini9_1v1'), 32);
    assert.equal(calculateNextPosition(13, 4, 'yellow', MINI9_CC, 'mini9_1v1'), 13, 'overshoot stays at gate');
    assert.deepEqual(getBoardCoordinate(30, 'yellow', MINI9_CC, 'mini9_1v1'), { r: 2, c: 5 });
    assert.deepEqual(getBoardCoordinate(31, 'yellow', MINI9_CC, 'mini9_1v1'), { r: 3, c: 5 });
    assert.deepEqual(getBoardCoordinate(32, 'yellow', MINI9_CC, 'mini9_1v1'), { r: 4, c: 5 });
});

test('mini9_1v1 enforces 2 safe stars and live captures on all other loop cells', () => {
    assert.deepEqual(MINI9_SAFE_POSITIONS, [
        { r: 8, c: 4 },
        { r: 2, c: 6 },
    ]);

    const makeState = (greenPos: number, yellowPos: number): EngineGameState => ({
        boardVariant: 'mini9_1v1',
        gameMode: 'quicky',
        status: 'playing',
        playerCount: '1v1',
        lastUpdate: 0,
        positions: {
            green: [greenPos, -1],
            yellow: [yellowPos, -1],
            red: [-1, -1],
            blue: [-1, -1],
        },
        currentPlayer: 'green',
        diceValue: 1,
        gamePhase: 'moving',
        consecutiveSixes: 0,
        winner: null,
        winners: [],
        activeTraps: [],
        powerTiles: [],
        playerPowers: { green: [], red: [], yellow: [], blue: [] },
        activeShields: [],
        activeBoost: null,
        powerSpentThisTurn: false,
    });

    // Safe star at idx 0 (BL start) and idx 15 (TR start) cannot be captured
    assert.equal(checkMultiCapture('green', 0, makeState(29, 0), MINI9_CC, '1v1').length, 0);
    assert.equal(checkMultiCapture('green', 15, makeState(14, 15), MINI9_CC, '1v1').length, 0);

    // Every other loop index is a live capture square
    for (let idx = 1; idx < 30; idx++) {
        if (idx === 15) continue;
        const caps = checkMultiCapture('green', idx, makeState((idx + 29) % 30, idx), MINI9_CC, '1v1');
        assert.equal(caps.length, 1, `loop index ${idx} must be capturable on mini9_1v1`);
    }
});

test('createInitialPositions produces true 2-token Quicky roster and preserves 4-token Classic/Power', () => {
    // Quicky 1v1 on mini9_1v1: active BL/TR get [startIdx, -1]; unseated TL/BR get [-1, -1]
    const q1v1 = createInitialPositions(MINI9_CC, 'quicky', 'mini9_1v1');
    assert.deepEqual(q1v1.green, [0, -1]);
    assert.deepEqual(q1v1.yellow, [15, -1]);
    assert.deepEqual(q1v1.red, [-1, -1]);
    assert.deepEqual(q1v1.blue, [-1, -1]);

    // Quicky 4P/2v2 on standard 15x15: all 4 colors get [startIdx, -1]
    const stdCc: ColorCorner = { green: 'BL', red: 'TL', yellow: 'TR', blue: 'BR' };
    const q4p = createInitialPositions(stdCc, 'quicky', 'standard');
    assert.deepEqual(q4p.green, [34, -1]);
    assert.deepEqual(q4p.red, [47, -1]);
    assert.deepEqual(q4p.yellow, [8, -1]);
    assert.deepEqual(q4p.blue, [21, -1]);

    // Classic & Power remain 4-token [-1, -1, -1, -1]
    const classic = createInitialPositions(stdCc, 'classic', 'standard');
    assert.deepEqual(classic.green, [-1, -1, -1, -1]);
    const power = createInitialPositions(stdCc, 'power', 'standard');
    assert.deepEqual(power.green, [-1, -1, -1, -1]);
});

test('assignCornersForShape pins Quicky 1v1 active players to BL and TR', () => {
    for (let i = 0; i < 20; i++) {
        const cc = assignCornersForShape('1v1', 'quicky');
        const activeCorners = new Set([cc.green, cc.yellow]);
        assert.deepEqual(activeCorners, new Set(['BL', 'TR']));
    }
});

test('deterministic 200-turn bot-vs-bot simulation on mini9_1v1 completes cleanly', () => {
    let seed = 1337;
    const nextDie = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed % 6) + 1;
    };

    let state: EngineGameState = {
        boardVariant: 'mini9_1v1',
        gameMode: 'quicky',
        status: 'playing',
        playerCount: '1v1',
        lastUpdate: 0,
        positions: createInitialPositions(MINI9_CC, 'quicky', 'mini9_1v1'),
        currentPlayer: 'green',
        diceValue: null,
        gamePhase: 'rolling',
        consecutiveSixes: 0,
        winner: null,
        winners: [],
        activeTraps: [],
        powerTiles: [],
        playerPowers: { green: [], red: [], yellow: [], blue: [] },
        activeShields: [],
        activeBoost: null,
        powerSpentThisTurn: false,
    };

    let turns = 0;
    while (!state.winner && turns < 200) {
        turns++;
        const roll = nextDie();
        const actor = state.currentPlayer;
        const legal = getLegalTokenIndices(state.positions, actor, roll, MINI9_CC, 'mini9_1v1');
        if (legal.length === 0) {
            state = { ...state, currentPlayer: actor === 'green' ? 'yellow' : 'green', diceValue: null };
            continue;
        }
        const best = getBestMove(
            state.positions,
            actor,
            roll,
            MINI9_CC,
            '1v1',
            [],
            state as unknown as GameState,
            'pro',
        );
        assert.ok(best && legal.includes(best.tokenIndex), `AI picked legal move on turn ${turns}`);

        const outcome = processMove(state, best.color, best.tokenIndex, roll, '1v1', MINI9_CC);
        assert.ok(outcome.applied, 'processMove must apply legal move');
        const nextPositions = outcome.newState.positions;
        // Verify every active token position is valid in mini9_1v1 bounds
        for (const c of ['green', 'yellow'] as PlayerColor[]) {
            assert.equal(nextPositions[c].length, 2);
            for (const p of nextPositions[c]) {
                assert.ok(p === -1 || (p >= 0 && p <= 32), `out of bounds pos ${p}`);
            }
        }
        const victory = evaluateVictory(nextPositions, '1v1', state.winner, state.status, 'mini9_1v1');
        state = {
            ...outcome.newState,
            winner: victory.winner,
            status: victory.status,
            currentPlayer: outcome.bonusRoll ? actor : actor === 'green' ? 'yellow' : 'green',
            diceValue: null,
        };
    }

    assert.ok(state.winner === 'green' || state.winner === 'yellow', `mini9_1v1 bot game finished in ${turns} turns`);
    assert.ok(
        state.positions[state.winner as PlayerColor].every((p) => p === 32),
        'winner must have both tokens at finishIndex 32',
    );
});

test('movePreview and boardAudioState work accurately on mini9_1v1 and 2-token Quicky', () => {
    const state = {
        boardVariant: 'mini9_1v1',
        gameMode: 'quicky',
        positions: {
            green: [31, 32],
            yellow: [15, -1],
            red: [-1, -1],
            blue: [-1, -1],
        },
        currentPlayer: 'green',
        diceValue: 1,
        gamePhase: 'moving',
        consecutiveSixes: 0,
        winner: null,
        winners: [],
        activeTraps: [],
        powerTiles: [],
        playerPowers: { green: [], red: [], yellow: [], blue: [] },
        activeShields: [],
        activeBoost: null,
        powerSpentThisTurn: false,
        initialBoardConfig: { players: [], colorCorner: MINI9_CC },
    } as unknown as GameState;

    const preview = computeMovePreview({
        state,
        color: 'green',
        tokenIndex: 0,
        colorCorner: MINI9_CC,
        playerCount: '1v1',
    });
    assert.deepEqual(preview, { r: 5, c: 5, kind: 'finish', color: 'green', steps: 1 });

    const autoPreview = computeSingleLegalMovePreview({
        state,
        myColor: 'green',
        colorCorner: MINI9_CC,
        playerCount: '1v1',
    });
    assert.deepEqual(autoPreview, preview);

    // stepsRemainingToFinish on mini9_1v1
    assert.equal(stepsRemainingToFinish(32, 'green', MINI9_CC, 'mini9_1v1'), 0);
    assert.equal(stepsRemainingToFinish(31, 'green', MINI9_CC, 'mini9_1v1'), 1);
    assert.equal(stepsRemainingToFinish(28, 'green', MINI9_CC, 'mini9_1v1'), 3);
    assert.equal(stepsRemainingToFinish(0, 'green', MINI9_CC, 'mini9_1v1'), 31);

    // Crunch mood activates when 1/2 tokens are home and final token is 1 step away
    const mood = computeMatchAudioMood(state, '1v1', MINI9_CC);
    assert.equal(mood.scene, 'match_crunch');
    assert.ok(mood.urgency > 0.8);
});
