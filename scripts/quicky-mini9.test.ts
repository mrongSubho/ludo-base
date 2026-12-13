import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MINI11_SHARED_PATH,
    MINI11_SAFE_POSITIONS,
    MINI11_1V1_PROFILE,
    STANDARD_15X15_PROFILE,
    QUICKY_WIN_TARGET,
    QUICKY_2V2_WIN_TARGET,
    resolveBoardVariant,
    getBoardProfile,
    createInitialPositions,
    getBoardCoordinate,
    calculateNextPosition,
    getLegalTokenIndices,
    checkMultiCapture,
    processMove,
    evaluateVictory,
    computeQuickyScore,
    computeQuickyTeamScore,
    isHomeGateLocked,
    emptyEngineMatchStats,
    type EngineGameState,
} from '@3077/engine/core';
import {
    assignCornersForShape,
    buildPathCellsDynamic,
    getGridCellInfo,
} from '@3077/engine/boardLayout';
import { getBestMove } from '@3077/engine/aiEngine';
import { computeMovePreview, computeSingleLegalMovePreview } from '@3077/engine/movePreview';
import { stepsRemainingToFinish, computeMatchAudioMood } from '@3077/engine/audio/boardAudioState';
import type { ColorCorner, GameState, PlayerColor } from '@3077/engine/types';

const MINI11_CC: ColorCorner = {
    green: 'BL',
    yellow: 'TR',
    red: 'TL',
    blue: 'BR',
};

const STD_CC: ColorCorner = {
    green: 'BL',
    red: 'TL',
    yellow: 'TR',
    blue: 'BR',
};

test('resolveBoardVariant maps only quicky+1v1 to mini11_1v1 and preserves mini9_1v1 alias', () => {
    assert.equal(resolveBoardVariant('quicky', '1v1'), 'mini11_1v1');
    assert.equal(resolveBoardVariant('quicky', '2v2'), 'standard');
    assert.equal(resolveBoardVariant('quicky', '4P'), 'standard');
    assert.equal(resolveBoardVariant('classic', '1v1'), 'standard');
    assert.equal(resolveBoardVariant('power', '1v1'), 'standard');
    assert.equal(getBoardProfile(undefined), STANDARD_15X15_PROFILE);
    assert.equal(getBoardProfile('mini11_1v1'), MINI11_1V1_PROFILE);
    assert.equal(getBoardProfile('mini9_1v1'), MINI11_1V1_PROFILE);
});

test('MINI11_SHARED_PATH has 36 unique cells, orthogonal wrap, and exact 180-degree symmetry', () => {
    assert.equal(MINI11_SHARED_PATH.length, 36);
    const seen = new Set(MINI11_SHARED_PATH.map((p) => `${p.r},${p.c}`));
    assert.equal(seen.size, 36, 'all 36 loop cells must be unique');

    // Wrap from 35:(11,5) to 0:(10,5) is orthogonal
    const last = MINI11_SHARED_PATH[35];
    const first = MINI11_SHARED_PATH[0];
    assert.deepEqual(last, { r: 11, c: 5 });
    assert.deepEqual(first, { r: 10, c: 5 });
    assert.equal(Math.abs(last.r - first.r) + Math.abs(last.c - first.c), 1);

    // Exact 180° rotational symmetry across all 18 opposite pairs
    for (let i = 0; i < 18; i++) {
        const a = MINI11_SHARED_PATH[i];
        const b = MINI11_SHARED_PATH[i + 18];
        assert.deepEqual(b, { r: 12 - a.r, c: 12 - a.c }, `symmetry mismatch at index ${i}`);
    }
});

test('11x11 classic compact cross partitions cleanly into 121 disjoint cells with 4 safe stars', () => {
    const counts: Record<string, number> = {
        'home-base': 0,
        finish: 0,
        'home-lane': 0,
        safe: 0,
        path: 0,
        empty: 0,
    };

    for (let r = 1; r <= 11; r++) {
        for (let c = 1; c <= 11; c++) {
            const info = getGridCellInfo(r, c, MINI11_CC, 'mini11_1v1');
            counts[info.type] = (counts[info.type] ?? 0) + 1;
        }
    }

    assert.equal(counts['home-base'], 64, '4 corner 4x4 plates = 64 cells');
    assert.equal(counts['finish'], 9, '3x3 finish center = 9 cells');
    assert.equal(counts['home-lane'], 6, '3 home-lane cells per active player = 6 cells');
    assert.equal(counts['safe'], 4, 'strictly 4 safe stars (1st & 8th positions)');
    assert.equal(counts['path'], 32, '36 loop cells minus 4 safe stars = 32 live path cells');
    assert.equal(counts['empty'], 6, '6 muted horizontal mid-lane cells at r=6');
    assert.equal(
        Object.values(counts).reduce((a, b) => a + b, 0),
        121,
        'total cells must equal 121',
    );

    const pathCells = buildPathCellsDynamic(MINI11_CC, 'mini11_1v1');
    assert.equal(pathCells.length, 42, '36 shared loop + 6 home lane = 42 rendered path cells');
    assert.equal(
        pathCells.filter((c) => c.cls.includes('star-cell')).length,
        4,
        '4 star-cells rendered',
    );
});

test('mini11_1v1 gate, finish, and home-gate-locked loop-around arithmetic for BL and TR', () => {
    // BL green at gate idx 34 (11,6)
    assert.deepEqual(getBoardCoordinate(34, 'green', MINI11_CC, 'mini11_1v1'), { r: 11, c: 6 });
    assert.equal(calculateNextPosition(34, 1, 'green', MINI11_CC, 'mini11_1v1', false), 36);
    assert.equal(calculateNextPosition(34, 2, 'green', MINI11_CC, 'mini11_1v1', false), 37);
    assert.equal(calculateNextPosition(34, 3, 'green', MINI11_CC, 'mini11_1v1', false), 38);
    assert.equal(calculateNextPosition(34, 4, 'green', MINI11_CC, 'mini11_1v1', false), 39);
    assert.equal(calculateNextPosition(34, 5, 'green', MINI11_CC, 'mini11_1v1', false), 34, 'overshoot stays at gate');
    assert.equal(calculateNextPosition(34, 6, 'green', MINI11_CC, 'mini11_1v1', false), 34, 'overshoot stays at gate');
    assert.deepEqual(getBoardCoordinate(36, 'green', MINI11_CC, 'mini11_1v1'), { r: 10, c: 6 });
    assert.deepEqual(getBoardCoordinate(37, 'green', MINI11_CC, 'mini11_1v1'), { r: 9, c: 6 });
    assert.deepEqual(getBoardCoordinate(38, 'green', MINI11_CC, 'mini11_1v1'), { r: 8, c: 6 });
    assert.deepEqual(getBoardCoordinate(39, 'green', MINI11_CC, 'mini11_1v1'), { r: 7, c: 6 });

    // BL green gate-locked loops clockwise past gate on outer track
    assert.equal(calculateNextPosition(34, 1, 'green', MINI11_CC, 'mini11_1v1', true), 35);
    assert.equal(calculateNextPosition(34, 2, 'green', MINI11_CC, 'mini11_1v1', true), 0);
    assert.equal(calculateNextPosition(34, 4, 'green', MINI11_CC, 'mini11_1v1', true), 2);

    // TR yellow at gate idx 16 (1,6)
    assert.deepEqual(getBoardCoordinate(16, 'yellow', MINI11_CC, 'mini11_1v1'), { r: 1, c: 6 });
    assert.equal(calculateNextPosition(16, 1, 'yellow', MINI11_CC, 'mini11_1v1', false), 36);
    assert.equal(calculateNextPosition(16, 2, 'yellow', MINI11_CC, 'mini11_1v1', false), 37);
    assert.equal(calculateNextPosition(16, 3, 'yellow', MINI11_CC, 'mini11_1v1', false), 38);
    assert.equal(calculateNextPosition(16, 4, 'yellow', MINI11_CC, 'mini11_1v1', false), 39);
    assert.equal(calculateNextPosition(16, 5, 'yellow', MINI11_CC, 'mini11_1v1', false), 16, 'overshoot stays at gate');
    assert.deepEqual(getBoardCoordinate(36, 'yellow', MINI11_CC, 'mini11_1v1'), { r: 2, c: 6 });
    assert.deepEqual(getBoardCoordinate(37, 'yellow', MINI11_CC, 'mini11_1v1'), { r: 3, c: 6 });
    assert.deepEqual(getBoardCoordinate(38, 'yellow', MINI11_CC, 'mini11_1v1'), { r: 4, c: 6 });
    assert.deepEqual(getBoardCoordinate(39, 'yellow', MINI11_CC, 'mini11_1v1'), { r: 5, c: 6 });

    // TR yellow gate-locked loops clockwise past gate
    assert.equal(calculateNextPosition(16, 1, 'yellow', MINI11_CC, 'mini11_1v1', true), 17);
    assert.equal(calculateNextPosition(16, 2, 'yellow', MINI11_CC, 'mini11_1v1', true), 18);
    assert.equal(calculateNextPosition(16, 4, 'yellow', MINI11_CC, 'mini11_1v1', true), 20);
});

test('mini11_1v1 enforces 4 safe stars (1st & 8th positions) and live captures on all other loop cells', () => {
    assert.deepEqual(MINI11_SAFE_POSITIONS, [
        { r: 10, c: 5 },
        { r: 6, c: 1 },
        { r: 2, c: 7 },
        { r: 6, c: 11 },
    ]);

    const makeState = (greenPos: number, yellowPos: number): EngineGameState => ({
        boardVariant: 'mini11_1v1',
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

    // Safe stars at idx 0 (BL 1st), 7 (BL 8th), 18 (TR 1st), and 25 (TR 8th) cannot be captured
    const safeIndices = new Set([0, 7, 18, 25]);
    for (const safeIdx of safeIndices) {
        assert.equal(checkMultiCapture('green', safeIdx, makeState((safeIdx + 35) % 36, safeIdx), MINI11_CC, '1v1').length, 0);
    }

    // Every other loop index is a live capture square
    for (let idx = 0; idx < 36; idx++) {
        if (safeIndices.has(idx)) continue;
        const caps = checkMultiCapture('green', idx, makeState((idx + 35) % 36, idx), MINI11_CC, '1v1');
        assert.equal(caps.length, 1, `loop index ${idx} must be capturable on mini11_1v1`);
    }
});

test('Quicky 0/3 scoring and 2nd-token kick gate (Option A2) enforce combat-to-win without soft-lock', () => {
    const baseState = (
        greenPos: number[],
        yellowPos: number[],
        greenKicks = 0,
    ): EngineGameState => {
        const stats = emptyEngineMatchStats();
        stats.green.kicks = greenKicks;
        return {
            boardVariant: 'mini11_1v1',
            gameMode: 'quicky',
            status: 'playing',
            playerCount: '1v1',
            lastUpdate: 0,
            positions: {
                green: greenPos,
                yellow: yellowPos,
                red: [-1, -1],
                blue: [-1, -1],
            },
            matchStats: stats,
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
        };
    };

    // 1st token can enter Home Lane and finish freely with 0 kicks for 1/3
    assert.equal(isHomeGateLocked(baseState([34, 0], [18, -1], 0), 'green'), false);
    const firstFinishState = baseState([38, 0], [18, -1], 0);
    // Once 1st token is committed inside Home Lane, 2nd token's gate is locked until 1 kick
    assert.equal(isHomeGateLocked(firstFinishState, 'green'), true);
    const r1 = processMove(firstFinishState, 'green', 0, 1, '1v1', MINI11_CC);
    assert.equal(r1.applied, true);
    assert.equal(r1.newState.positions.green[0], 39);
    assert.equal(computeQuickyScore(r1.newState.positions, r1.newState.matchStats, 'green', 'mini11_1v1').total, 1);
    assert.equal(r1.newState.winner, null);

    // Once 1st token is home and kicks === 0, 2nd token's Home Gate is LOCKED
    const lockedState = baseState([39, 34], [18, -1], 0);
    assert.equal(isHomeGateLocked(lockedState, 'green'), true);
    const rLocked = processMove(lockedState, 'green', 1, 2, '1v1', MINI11_CC);
    assert.equal(rLocked.applied, true);
    assert.equal(rLocked.newState.positions.green[1], 0, 'gate-locked 2nd token loops around outer track instead of entering home lane');

    // Hypothetical 2 home + 0 kicks does NOT win (2/3 < 3/3)
    const noWin2Home = evaluateVictory(
        { green: [39, 39], yellow: [18, -1], red: [-1, -1], blue: [-1, -1] },
        '1v1',
        null,
        'playing',
        'mini11_1v1',
        'quicky',
        emptyEngineMatchStats(),
    );
    assert.equal(noWin2Home.winner, null);
    assert.equal(noWin2Home.status, 'playing');

    // Scoring 1 kick unlocks Home Gate so 2nd token enters home lane and wins at 3/3 (2 home + 1 kick)
    const unlockedState = baseState([39, 34], [18, -1], 1);
    assert.equal(isHomeGateLocked(unlockedState, 'green'), false);
    const rWin1 = processMove(unlockedState, 'green', 1, 4, '1v1', MINI11_CC);
    assert.equal(rWin1.newState.positions.green[1], 39);
    assert.equal(computeQuickyScore(rWin1.newState.positions, rWin1.newState.matchStats, 'green', 'mini11_1v1').total, QUICKY_WIN_TARGET);
    assert.equal(rWin1.newState.winner, 'green');
    assert.equal(rWin1.newState.status, 'finished');

    // 1 home + 2 kicks = 3/3 wins immediately on the 2nd kick
    const kickWinState = baseState([39, 4], [6, -1], 1);
    const rWin2 = processMove(kickWinState, 'green', 1, 2, '1v1', MINI11_CC);
    assert.equal(rWin2.captured, true);
    assert.equal(rWin2.newState.matchStats?.green.kicks, 2);
    assert.equal(rWin2.newState.winner, 'green');
    assert.equal(rWin2.newState.status, 'finished');

    // 0 home + 3 kicks = 3/3 instant KO win
    const koState = baseState([4, -1], [6, -1], 2);
    const rKo = processMove(koState, 'green', 0, 2, '1v1', MINI11_CC);
    assert.equal(rKo.captured, true);
    assert.equal(rKo.newState.matchStats?.green.kicks, 3);
    assert.equal(rKo.newState.winner, 'green');
    assert.equal(rKo.newState.status, 'finished');
});

test('Quicky 2v2 uses Team-6 victory target and team-shared Home Gate unlock (Option 2v2-A)', () => {
    const stats = emptyEngineMatchStats();
    const state2v2: EngineGameState = {
        boardVariant: 'standard',
        gameMode: 'quicky',
        status: 'playing',
        playerCount: '2v2',
        lastUpdate: 0,
        positions: {
            green: [57, 34],
            blue: [21, -1],
            red: [47, -1],
            yellow: [8, -1],
        },
        matchStats: stats,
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
    };

    // Team 1 has 0 kicks → green's 2nd token is gate-locked
    assert.equal(isHomeGateLocked(state2v2, 'green'), true);

    // T2-C1: In 2v2 Quicky (target 6), 1 kick stays locked (4 home + 1 kick = 5 < 6 deadlock guard)
    stats.blue.kicks = 1;
    assert.equal(isHomeGateLocked(state2v2, 'green'), true);

    // Teammate blue scores 2nd team kick → unlocks green's Home Gate too!
    stats.blue.kicks = 2;
    assert.equal(isHomeGateLocked(state2v2, 'green'), false);

    // Team 1 combined score 5 (green 1 home + 1 kick, blue 1 home + 2 kicks) does NOT win
    stats.green.kicks = 1;
    const pos5 = { green: [57, 34], blue: [57, 21], red: [47, -1], yellow: [8, -1] };
    assert.equal(computeQuickyTeamScore(pos5, stats, 1, 'standard').total, 5);
    assert.equal(
        evaluateVictory(pos5, '2v2', null, 'playing', 'standard', 'quicky', stats).winner,
        null,
    );

    // Team 1 reaches combined 6 points → Team 1 wins
    stats.green.kicks = 2;
    assert.equal(computeQuickyTeamScore(pos5, stats, 1, 'standard').total, QUICKY_2V2_WIN_TARGET);
    const v6 = evaluateVictory(pos5, '2v2', null, 'playing', 'standard', 'quicky', stats);
    assert.equal(v6.winner, 'Team 1');
    assert.equal(v6.status, 'finished');
});

test('createInitialPositions produces true 2-token Quicky roster and preserves 4-token Classic/Power', () => {
    // Quicky 1v1 on mini11_1v1: active BL/TR get [startIdx, -1]; unseated TL/BR get [-1, -1]
    const q1v1 = createInitialPositions(MINI11_CC, 'quicky', 'mini11_1v1');
    assert.deepEqual(q1v1.green, [0, -1]);
    assert.deepEqual(q1v1.yellow, [18, -1]);
    assert.deepEqual(q1v1.red, [-1, -1]);
    assert.deepEqual(q1v1.blue, [-1, -1]);

    // Quicky 4P/2v2 on standard 15x15: all 4 colors get [startIdx, -1]
    const q4p = createInitialPositions(STD_CC, 'quicky', 'standard');
    assert.deepEqual(q4p.green, [34, -1]);
    assert.deepEqual(q4p.red, [47, -1]);
    assert.deepEqual(q4p.yellow, [8, -1]);
    assert.deepEqual(q4p.blue, [21, -1]);

    // Classic & Power remain 4-token [-1, -1, -1, -1]
    const classic = createInitialPositions(STD_CC, 'classic', 'standard');
    assert.deepEqual(classic.green, [-1, -1, -1, -1]);
    const power = createInitialPositions(STD_CC, 'power', 'standard');
    assert.deepEqual(power.green, [-1, -1, -1, -1]);
});

test('assignCornersForShape pins Quicky 1v1 active players to BL and TR', () => {
    for (let i = 0; i < 20; i++) {
        const cc = assignCornersForShape('1v1', 'quicky');
        const activeCorners = new Set([cc.green, cc.yellow]);
        assert.deepEqual(activeCorners, new Set(['BL', 'TR']));
    }
});

test('deterministic bot-vs-bot Quicky 1v1 simulation on mini11_1v1 completes cleanly at 3/3 with zero deadlock', () => {
    let seed = 1337;
    const nextDie = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed % 6) + 1;
    };

    let state: EngineGameState = {
        boardVariant: 'mini11_1v1',
        gameMode: 'quicky',
        status: 'playing',
        playerCount: '1v1',
        lastUpdate: 0,
        positions: createInitialPositions(MINI11_CC, 'quicky', 'mini11_1v1'),
        matchStats: emptyEngineMatchStats(),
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
    while (!state.winner && turns < 400) {
        turns++;
        const roll = nextDie();
        const actor = state.currentPlayer;
        const gateLocked = isHomeGateLocked(state, actor);
        const legal = getLegalTokenIndices(state.positions, actor, roll, MINI11_CC, 'mini11_1v1', gateLocked);
        if (legal.length === 0) {
            state = { ...state, currentPlayer: actor === 'green' ? 'yellow' : 'green', diceValue: null };
            continue;
        }
        const best = getBestMove(
            state.positions,
            actor,
            roll,
            MINI11_CC,
            '1v1',
            [],
            state as unknown as GameState,
            'pro',
        );
        assert.ok(best && legal.includes(best.tokenIndex), `AI picked legal move on turn ${turns}`);

        const outcome = processMove(state, best.color, best.tokenIndex, roll, '1v1', MINI11_CC);
        assert.ok(outcome.applied, 'processMove must apply legal move');
        const nextPositions = outcome.newState.positions;
        for (const c of ['green', 'yellow'] as PlayerColor[]) {
            assert.equal(nextPositions[c].length, 2);
            for (const p of nextPositions[c]) {
                assert.ok(p === -1 || (p >= 0 && p <= 39), `out of bounds pos ${p}`);
            }
        }
        state = {
            ...outcome.newState,
            currentPlayer: outcome.bonusRoll && !outcome.newState.winner
                ? actor
                : actor === 'green' ? 'yellow' : 'green',
            diceValue: null,
        };
    }

    assert.ok(state.winner === 'green' || state.winner === 'yellow', `mini11_1v1 Quicky bot game finished in ${turns} turns`);
    const winnerScore = computeQuickyScore(state.positions, state.matchStats, state.winner as PlayerColor, 'mini11_1v1');
    assert.ok(winnerScore.total >= QUICKY_WIN_TARGET, `winner reached ${winnerScore.total}/3`);
    assert.ok(winnerScore.kicks >= 1, 'winner must have at least 1 kick in Quicky mode');
});

test('movePreview and boardAudioState work accurately on mini11_1v1 and 2-token Quicky', () => {
    const stats = emptyEngineMatchStats();
    stats.green.kicks = 1;
    const state = {
        boardVariant: 'mini11_1v1',
        gameMode: 'quicky',
        positions: {
            green: [38, 39],
            yellow: [18, -1],
            red: [-1, -1],
            blue: [-1, -1],
        },
        matchStats: stats,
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
        initialBoardConfig: { players: [], colorCorner: MINI11_CC },
    } as unknown as GameState;

    const preview = computeMovePreview({
        state,
        color: 'green',
        tokenIndex: 0,
        colorCorner: MINI11_CC,
        playerCount: '1v1',
    });
    assert.deepEqual(preview, { r: 6, c: 6, kind: 'finish', color: 'green', steps: 1 });

    const autoPreview = computeSingleLegalMovePreview({
        state,
        myColor: 'green',
        colorCorner: MINI11_CC,
        playerCount: '1v1',
    });
    assert.deepEqual(autoPreview, preview);

    // stepsRemainingToFinish on mini11_1v1
    assert.equal(stepsRemainingToFinish(39, 'green', MINI11_CC, 'mini11_1v1'), 0);
    assert.equal(stepsRemainingToFinish(38, 'green', MINI11_CC, 'mini11_1v1'), 1);
    assert.equal(stepsRemainingToFinish(34, 'green', MINI11_CC, 'mini11_1v1'), 4);
    assert.equal(stepsRemainingToFinish(0, 'green', MINI11_CC, 'mini11_1v1'), 38);

    // Crunch mood activates when 1/2 tokens are home and final token is 1 step away
    const mood = computeMatchAudioMood(state, '1v1', MINI11_CC);
    assert.equal(mood.scene, 'match_crunch');
    assert.ok(mood.urgency > 0.8);
});
