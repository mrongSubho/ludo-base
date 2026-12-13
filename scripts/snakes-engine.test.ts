import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    SNAKES_LADDERS,
    SNAKES_SERPENTS,
    SNAKES_ALL_LINKS,
    SNAKES_JUMP_MAP,
    tileToGridCoord,
    gridCoordToTile,
    tileToSvgCenter,
    computeSnakesCubicBezier,
    evalCubicBezier,
    buildTaperedSnakeBodyPath,
    createInitialPositions,
    resolveBoardVariant,
    resolveRollWithBoost,
    resolveNetworkedMove,
    evaluateVictory,
    activeColorsForTurns,
    type ColorCorner,
    type EngineGameState,
} from '@3077/engine/core';
import { getBestMove } from '@3077/engine/aiEngine';
import { estimateTransitionDurationMs } from '@3077/engine/animationBarrier';
import { diffGameStateForAudio } from '@3077/engine/audio/boardAudioState';
import { deriveMatchFeedEvent } from '@3077/engine/matchFeed';
import type { GameState } from '@3077/engine/types';

const CC: ColorCorner = { green: 'BL', red: 'TL', yellow: 'TR', blue: 'BR' };

function makeSnakesState(overrides: Partial<EngineGameState> = {}): EngineGameState {
    return {
        positions: createInitialPositions(CC, 'snakes', 'snakes10'),
        currentPlayer: 'green',
        diceValue: null,
        gamePhase: 'rolling',
        status: 'playing',
        winner: null,
        winners: [],
        consecutiveSixes: 0,
        playerCount: '1v1',
        gameMode: 'snakes',
        boardVariant: 'snakes10',
        activeShields: [],
        activeTraps: [],
        activeBoost: null,
        powerSpentThisTurn: false,
        lastUpdate: 1000,
        ...overrides,
    };
}

describe('Snakes & Ladders (snakes10) topology & geometry', () => {
    it('defines exactly 7 ladders and 7 snakes with 28 disjoint endpoints in 2..99 and zero chains', () => {
        assert.equal(SNAKES_LADDERS.length, 7);
        assert.equal(SNAKES_SERPENTS.length, 7);
        assert.equal(SNAKES_ALL_LINKS.length, 14);
        assert.equal(SNAKES_JUMP_MAP.size, 14);

        const endpoints = new Set<number>();
        for (const link of SNAKES_ALL_LINKS) {
            assert.ok(link.from >= 2 && link.from <= 99, `${link.id} from=${link.from} out of 2..99`);
            assert.ok(link.to >= 2 && link.to <= 99, `${link.id} to=${link.to} out of 2..99`);
            if (link.kind === 'ladder') {
                assert.ok(link.to > link.from, `${link.id} ladder must go up`);
            } else {
                assert.ok(link.to < link.from, `${link.id} snake must go down`);
            }
            assert.ok(!endpoints.has(link.from), `Duplicate endpoint ${link.from}`);
            assert.ok(!endpoints.has(link.to), `Duplicate endpoint ${link.to}`);
            endpoints.add(link.from);
            endpoints.add(link.to);
        }
        assert.equal(endpoints.size, 28);
    });

    it('maps 1..100 bijectively to 10x10 serpentine grid (1 at BL, 10 at BR, 100 at TL)', () => {
        assert.deepEqual(tileToGridCoord(1), { r: 10, c: 1 });
        assert.deepEqual(tileToGridCoord(10), { r: 10, c: 10 });
        assert.deepEqual(tileToGridCoord(11), { r: 9, c: 10 });
        assert.deepEqual(tileToGridCoord(20), { r: 9, c: 1 });
        assert.deepEqual(tileToGridCoord(91), { r: 1, c: 10 });
        assert.deepEqual(tileToGridCoord(100), { r: 1, c: 1 });

        for (let t = 1; t <= 100; t++) {
            const { r, c } = tileToGridCoord(t);
            assert.equal(gridCoordToTile(r, c), t);
        }
    });

    it('generates smooth cubic Bézier splines with lateral bow even on vertical snakes', () => {
        for (const link of SNAKES_ALL_LINKS) {
            const segs = computeSnakesCubicBezier(link);
            assert.ok(segs.length >= 1);
            const pStart = evalCubicBezier(segs, 0);
            const pEnd = evalCubicBezier(segs, 1);
            const expStart = tileToSvgCenter(link.from);
            const expEnd = tileToSvgCenter(link.to);
            assert.ok(Math.abs(pStart.x - expStart.x) < 0.01);
            assert.ok(Math.abs(pStart.y - expStart.y) < 0.01);
            assert.ok(Math.abs(pEnd.x - expEnd.x) < 0.01);
            assert.ok(Math.abs(pEnd.y - expEnd.y) < 0.01);
            if (link.kind === 'snake') {
                const body = buildTaperedSnakeBodyPath(segs);
                assert.ok(body.startsWith('M ') && body.endsWith('Z'));
            }
        }
    });

    it('guarantees zero snake-snake centerline crossings across all 7 serpents', () => {
        const polylines = SNAKES_SERPENTS.map((s) => {
            const segs = computeSnakesCubicBezier(s);
            const pts: Array<{ x: number; y: number }> = [];
            for (let i = 0; i <= 48; i++) pts.push(evalCubicBezier(segs, i / 48));
            return { id: s.id, pts };
        });

        const segsIntersect = (
            a: { x: number; y: number },
            b: { x: number; y: number },
            c: { x: number; y: number },
            d: { x: number; y: number },
        ): boolean => {
            const cross = (o: { x: number; y: number }, p: { x: number; y: number }, q: { x: number; y: number }) =>
                (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
            const d1 = cross(a, b, c);
            const d2 = cross(a, b, d);
            const d3 = cross(c, d, a);
            const d4 = cross(c, d, b);
            return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
        };

        for (let i = 0; i < polylines.length; i++) {
            for (let j = i + 1; j < polylines.length; j++) {
                const A = polylines[i];
                const B = polylines[j];
                for (let p = 0; p < A.pts.length - 1; p++) {
                    for (let q = 0; q < B.pts.length - 1; q++) {
                        assert.equal(
                            segsIntersect(A.pts[p], A.pts[p + 1], B.pts[q], B.pts[q + 1]),
                            false,
                            `Snakes ${A.id} and ${B.id} cross centerlines`,
                        );
                    }
                }
            }
        }
    });
});

describe('Snakes & Ladders (snakes10) rules & core engine integration', () => {
    it('resolves snakes10 variant for 1v1 and 4P and starts all tokens off-board at 0', () => {
        assert.equal(resolveBoardVariant('snakes', '1v1'), 'snakes10');
        assert.equal(resolveBoardVariant('snakes', '4P'), 'snakes10');
        const pos = createInitialPositions(CC, 'snakes', 'snakes10');
        assert.deepEqual(pos, { green: [0], red: [0], yellow: [0], blue: [0] });
    });

    it('requires rolling a 6 to enter from 0 onto Tile 1 and grants a bonus roll on 6', () => {
        const s0 = makeSnakesState();
        const roll4 = resolveRollWithBoost({
            state: s0,
            color: 'green',
            rollValue: 4,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(roll4.outcome, 'no_moves');
        assert.equal(roll4.state.currentPlayer, 'yellow');

        const roll6 = resolveRollWithBoost({
            state: s0,
            color: 'green',
            rollValue: 6,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(roll6.outcome, 'moving');
        assert.deepEqual(roll6.legalMoves, [0]);

        const move = resolveNetworkedMove({
            state: roll6.state,
            color: 'green',
            tokenIndex: 0,
            dice: 6,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(move.ok, true);
        assert.equal(move.state?.positions.green[0], 1);
        assert.equal(move.bonusRoll, true);
        assert.equal(move.state?.currentPlayer, 'green');
        assert.equal(move.state?.consecutiveSixes, 1);
        assert.equal(move.state?.lastSnakesJump?.kind, 'walk');
    });

    it('climbs super-ladder 22 -> 79, grants bonus roll, and resets consecutiveSixes streak', () => {
        const s = makeSnakesState({
            positions: { green: [18], red: [0], yellow: [1], blue: [0] },
            consecutiveSixes: 2,
            diceValue: 4,
            gamePhase: 'moving',
        });
        const res = resolveNetworkedMove({
            state: s,
            color: 'green',
            tokenIndex: 0,
            dice: 4,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.state?.positions.green[0], 79);
        assert.equal(res.bonusRoll, true);
        assert.equal(res.state?.currentPlayer, 'green');
        assert.equal(res.state?.consecutiveSixes, 0);
        assert.equal(res.state?.lastSnakesJump?.kind, 'ladder');
        assert.equal(res.state?.lastSnakesJump?.landedTile, 22);
        assert.equal(res.state?.lastSnakesJump?.finalTile, 79);
    });

    it('slides down boss serpent 65 -> 11 and passes turn on non-6', () => {
        const s = makeSnakesState({
            positions: { green: [62], red: [0], yellow: [10], blue: [0] },
            diceValue: 3,
            gamePhase: 'moving',
        });
        const res = resolveNetworkedMove({
            state: s,
            color: 'green',
            tokenIndex: 0,
            dice: 3,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.state?.positions.green[0], 11);
        assert.equal(res.bonusRoll, false);
        assert.equal(res.state?.currentPlayer, 'yellow');
        assert.equal(res.state?.lastSnakesJump?.kind, 'snake');
        assert.equal(res.state?.lastSnakesJump?.landedTile, 65);
        assert.equal(res.state?.lastSnakesJump?.finalTile, 11);
    });

    it('enforces exact-100 finish and declares winner on landing 100', () => {
        const s97 = makeSnakesState({
            positions: { green: [97], red: [0], yellow: [50], blue: [0] },
        });
        const overshoot = resolveRollWithBoost({
            state: s97,
            color: 'green',
            rollValue: 5,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(overshoot.outcome, 'no_moves');
        assert.equal(overshoot.state.currentPlayer, 'yellow');

        const exact = resolveNetworkedMove({
            state: { ...s97, diceValue: 3, gamePhase: 'moving' },
            color: 'green',
            tokenIndex: 0,
            dice: 3,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(exact.ok, true);
        assert.equal(exact.state?.positions.green[0], 100);
        assert.equal(exact.state?.winner, 'green');
        assert.equal(exact.state?.status, 'finished');
        assert.deepEqual(
            evaluateVictory(exact.state!.positions, '1v1', null, 'playing', 'snakes10', 'snakes'),
            { winner: 'green', status: 'finished' },
        );
        assert.deepEqual(activeColorsForTurns(exact.state!), ['yellow']);
    });

    it('integrates with AI fast-path, AnimationBarrier duration, and MatchFeed commentary', () => {
        const prev = makeSnakesState({
            positions: { green: [18], red: [0], yellow: [1], blue: [0] },
            lastUpdate: 1000,
        }) as unknown as GameState;
        assert.deepEqual(getBestMove(prev.positions, 'green', 4, CC, '1v1', [], prev), {
            color: 'green',
            tokenIndex: 0,
        });

        const move = resolveNetworkedMove({
            state: { ...(prev as unknown as EngineGameState), diceValue: 4, gamePhase: 'moving' },
            color: 'green',
            tokenIndex: 0,
            dice: 4,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
            now: 2000,
        });
        const next = move.state as unknown as GameState;
        const ms = estimateTransitionDurationMs(prev, next, CC);
        assert.ok(ms >= 900 && ms <= 2500, `expected 2-phase ladder timing, got ${ms}`);

        const feed = deriveMatchFeedEvent(prev, next, {
            myColor: 'green',
            playerCount: '1v1',
            colorCorner: CC,
        });
        assert.ok(feed?.text.includes('CLIMBED LADDER 22 → 79'));
    });

    it('kicks enemy tokens back to safe Tile 1 on landing, grants bonus roll, updates matchStats, and emits kick audio/feed', () => {
        const prev = makeSnakesState({
            positions: { green: [10], red: [0], yellow: [13], blue: [0] },
            consecutiveSixes: 2,
            diceValue: 3,
            gamePhase: 'moving',
            lastUpdate: 1000,
        });
        const res = resolveNetworkedMove({
            state: prev,
            color: 'green',
            tokenIndex: 0,
            dice: 3,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
            now: 2000,
        });
        assert.equal(res.ok, true);
        assert.equal(res.captured, true);
        assert.equal(res.bonusRoll, true);
        assert.equal(res.state?.positions.green[0], 13);
        assert.equal(res.state?.positions.yellow[0], 1, 'enemy kicked back to safe Tile 1');
        assert.equal(res.state?.currentPlayer, 'green', 'kicker keeps turn');
        assert.equal(res.state?.consecutiveSixes, 0, 'kick resets 6-streak');
        assert.equal(res.state?.matchStats?.green.kicks, 1);
        assert.equal(res.state?.matchStats?.yellow.gotKicked, 1);

        const audio = diffGameStateForAudio(
            prev as unknown as GameState,
            res.state as unknown as GameState,
            { myColor: 'green', playerCount: '1v1', colorCorner: CC },
        );
        assert.ok(audio.some((e) => e.id === 'capture_kick'), 'plays capture_kick SFX');

        const feed = deriveMatchFeedEvent(
            prev as unknown as GameState,
            res.state as unknown as GameState,
            { myColor: 'green', playerCount: '1v1', colorCorner: CC },
        );
        assert.equal(feed?.tone, 'capture');
        assert.ok(feed?.text.includes('YELLOW KICKED BY GREEN'));
    });

    it('kicks enemy resting on a ladder or snake destination tile, keeps Tile 1 safe, and never kicks on Tile 100', () => {
        // Green at 62 rolls 3 -> lands on snake 65 -> slides to 11 where yellow is sitting
        const snakeKickState = makeSnakesState({
            positions: { green: [62], red: [0], yellow: [11], blue: [0] },
            diceValue: 3,
            gamePhase: 'moving',
        });
        const snakeRes = resolveNetworkedMove({
            state: snakeKickState,
            color: 'green',
            tokenIndex: 0,
            dice: 3,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(snakeRes.ok, true);
        assert.equal(snakeRes.captured, true);
        assert.equal(snakeRes.bonusRoll, true);
        assert.equal(snakeRes.state?.positions.green[0], 11);
        assert.equal(snakeRes.state?.positions.yellow[0], 1);

        // Tile 1 (START) is safe: green rolling 6 from 0 -> 1 does NOT kick yellow resting on Tile 1
        const safeTile1State = makeSnakesState({
            positions: { green: [0], red: [0], yellow: [1], blue: [0] },
            diceValue: 6,
            gamePhase: 'moving',
        });
        const safeTile1Res = resolveNetworkedMove({
            state: safeTile1State,
            color: 'green',
            tokenIndex: 0,
            dice: 6,
            cc: CC,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(safeTile1Res.ok, true);
        assert.equal(safeTile1Res.captured, false);
        assert.equal(safeTile1Res.state?.positions.green[0], 1);
        assert.equal(safeTile1Res.state?.positions.yellow[0], 1, 'Tile 1 is safe from kicks');

        // 4P podium: green already finished on 100, red lands on 100 -> green stays on 100
        const podiumState = makeSnakesState({
            playerCount: '4P',
            currentPlayer: 'red',
            winners: ['green'],
            positions: { green: [100], red: [97], yellow: [40], blue: [20] },
            diceValue: 3,
            gamePhase: 'moving',
        });
        const podiumRes = resolveNetworkedMove({
            state: podiumState,
            color: 'red',
            tokenIndex: 0,
            dice: 3,
            cc: CC,
            playerCount: '4P',
        });
        assert.equal(podiumRes.ok, true);
        assert.equal(podiumRes.captured, false);
        assert.equal(podiumRes.state?.positions.green[0], 100, 'finished winner on 100 is never kicked');
        assert.equal(podiumRes.state?.positions.red[0], 100);
    });
});
