import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    activeColorsForTurns,
    createInitialPositions,
    emptyCtfSteals,
    emptyEngineMatchStats,
    getNextPlayer,
    isTop2PodiumMode,
    processMove,
    resolveNetworkedMove,
    type ColorCorner,
    type EngineGameState,
} from '../../lib/engine/core';

const CC: ColorCorner = {
    green: 'BL',
    red: 'BR',
    yellow: 'TR',
    blue: 'TL',
};

function makeCtfState(overrides?: Partial<EngineGameState>): EngineGameState {
    return {
        positions: {
            green: [4],
            red: [21],
            yellow: [18],
            blue: [47],
        },
        currentPlayer: 'green',
        diceValue: 4,
        gamePhase: 'moving',
        status: 'playing',
        winner: null,
        winners: [],
        consecutiveSixes: 0,
        playerCount: '1v1',
        gameMode: 'ctf',
        boardVariant: 'mini11_1v1',
        activeShields: [],
        activeTraps: [],
        activeBoost: null,
        powerSpentThisTurn: false,
        lastUpdate: 1,
        ctfState: {
            tileIndex: 6,
            carrier: null,
            status: 'ground',
            stealsByColor: emptyCtfSteals(),
            totalSteals: 0,
            lastEvent: null,
        },
        ...overrides,
    };
}

describe('CTF flag capture & steal rules', () => {
    it('captures neutral ground flag when passing over its tile', () => {
        const state = makeCtfState();
        const res = processMove(state, 'green', 0, 4, '1v1', CC);
        assert.equal(res.applied, true);
        assert.equal(res.newState.positions.green[0], 8);
        assert.equal(res.newState.ctfState?.status, 'carried');
        assert.equal(res.newState.ctfState?.carrier, 'green');
        assert.equal(res.newState.ctfState?.tileIndex, 8);
    });

    it('captures neutral ground flag on exact landing', () => {
        const state = makeCtfState();
        const res = processMove(state, 'green', 0, 2, '1v1', CC);
        assert.equal(res.applied, true);
        assert.equal(res.newState.positions.green[0], 6);
        assert.equal(res.newState.ctfState?.status, 'carried');
        assert.equal(res.newState.ctfState?.carrier, 'green');
    });

    it('steals carried flag when passing over an unprotected enemy carrier within +3 range, with bonus roll and zero kicking', () => {
        const state = makeCtfState({
            positions: { green: [8], red: [-1], yellow: [6], blue: [-1] },
            currentPlayer: 'yellow',
            ctfState: {
                tileIndex: 8,
                carrier: 'green',
                status: 'carried',
                stealsByColor: emptyCtfSteals(),
                totalSteals: 0,
                lastEvent: null,
            },
        });
        // Yellow at 6 -> passes over green at 8 (distance 2 <= 3) and lands at 10
        const res = processMove(state, 'yellow', 0, 4, '1v1', CC);
        assert.equal(res.applied, true);
        assert.equal(res.newState.positions.yellow[0], 10);
        assert.equal(res.newState.positions.green[0], 8, 'pass-over steal does not kick carrier');
        assert.equal(res.newState.ctfState?.carrier, 'yellow');
        assert.equal(res.newState.ctfState?.tileIndex, 10);
        assert.equal(res.captured, true);
        assert.equal(res.bonusRoll, true);
    });

    it('does NOT steal carried flag when passing over an enemy carrier beyond +3 range', () => {
        const state = makeCtfState({
            positions: { green: [8], red: [-1], yellow: [4], blue: [-1] },
            currentPlayer: 'yellow',
            ctfState: {
                tileIndex: 8,
                carrier: 'green',
                status: 'carried',
                stealsByColor: emptyCtfSteals(),
                totalSteals: 0,
                lastEvent: null,
            },
        });
        // Yellow at 4 -> passes over green at 8 (distance 4 > 3) and lands at 10
        const res = processMove(state, 'yellow', 0, 6, '1v1', CC);
        assert.equal(res.applied, true);
        assert.equal(res.newState.positions.yellow[0], 10);
        assert.equal(res.newState.ctfState?.carrier, 'green');
        assert.equal(res.captured, false);
    });

    it('steals carried flag on exact landing on unprotected enemy carrier with bonus roll and zero kicking', () => {
        const state = makeCtfState({
            positions: { green: [8], red: [-1], yellow: [5], blue: [-1] },
            currentPlayer: 'yellow',
            ctfState: {
                tileIndex: 8,
                carrier: 'green',
                status: 'carried',
                stealsByColor: emptyCtfSteals(),
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const res = processMove(state, 'yellow', 0, 3, '1v1', CC);
        assert.equal(res.applied, true);
        assert.equal(res.captured, true);
        assert.equal(res.bonusRoll, true);
        assert.equal(res.newState.ctfState?.carrier, 'yellow');
        assert.equal(res.newState.ctfState?.stealsByColor.yellow, 1);
        assert.equal(res.newState.positions.green[0], 8);
    });

    it('protects carried flag when enemy carrier stands on a Safe Star', () => {
        const state = makeCtfState({
            positions: { green: [7], red: [-1], yellow: [5], blue: [-1] },
            currentPlayer: 'yellow',
            ctfState: {
                tileIndex: 7,
                carrier: 'green',
                status: 'carried',
                stealsByColor: emptyCtfSteals(),
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const res = processMove(state, 'yellow', 0, 2, '1v1', CC);
        assert.equal(res.applied, true);
        assert.equal(res.captured, false);
        assert.equal(res.newState.ctfState?.carrier, 'green');
        assert.equal(res.newState.ctfState?.lastEvent?.kind, 'star_shielded');
    });
});

describe('4P Snakes & Quicky 2nd-place podium continuation', () => {
    it('continues 4P Snakes after 1st winner and finishes on 2nd place', () => {
        assert.equal(isTop2PodiumMode('4P', 'snakes', 'snakes10'), true);
        assert.equal(isTop2PodiumMode('1v1', 'snakes', 'snakes10'), false);

        const state: EngineGameState = {
            positions: { green: [97], red: [96], yellow: [40], blue: [20] },
            currentPlayer: 'green',
            diceValue: 3,
            gamePhase: 'moving',
            status: 'playing',
            winner: null,
            winners: [],
            consecutiveSixes: 0,
            playerCount: '4P',
            gameMode: 'snakes',
            boardVariant: 'snakes10',
            activeShields: [],
            activeTraps: [],
            activeBoost: null,
            powerSpentThisTurn: false,
            lastUpdate: 1,
        };

        const firstFinish = resolveNetworkedMove({
            state,
            color: 'green',
            tokenIndex: 0,
            dice: 3,
            cc: CC,
            playerCount: '4P',
            now: 2,
        });
        assert.equal(firstFinish.ok, true);
        assert.ok(firstFinish.state);
        assert.equal(firstFinish.state.status, 'playing');
        assert.equal(firstFinish.state.winner, null);
        assert.deepEqual(firstFinish.state.winners, ['green']);
        assert.equal(firstFinish.bonusRoll, false);
        assert.equal(firstFinish.state.currentPlayer, 'red');
        assert.deepEqual(activeColorsForTurns(firstFinish.state), ['red', 'yellow', 'blue']);

        // 1st winner cannot move again
        const blocked = processMove(firstFinish.state, 'green', 0, 1, '4P', CC);
        assert.equal(blocked.applied, false);

        // 2nd player reaches 100 -> match finishes with [green, red]
        const secondFinish = resolveNetworkedMove({
            state: { ...firstFinish.state, currentPlayer: 'red', diceValue: 4, gamePhase: 'moving' },
            color: 'red',
            tokenIndex: 0,
            dice: 4,
            cc: CC,
            playerCount: '4P',
            now: 3,
        });
        assert.equal(secondFinish.ok, true);
        assert.ok(secondFinish.state);
        assert.equal(secondFinish.state.status, 'finished');
        assert.equal(secondFinish.state.winner, 'green');
        assert.deepEqual(secondFinish.state.winners, ['green', 'red']);
    });

    it('continues 4P Quicky after 1st winner reaches 3/3 via kick and skips them in turns', () => {
        const stats = emptyEngineMatchStats();
        stats.green.kicks = 2;

        const positions = createInitialPositions(CC, 'quicky', 'standard');
        positions.green = [10, 15];
        positions.red = [12, -1];

        const state: EngineGameState = {
            positions,
            currentPlayer: 'green',
            diceValue: 2,
            gamePhase: 'moving',
            status: 'playing',
            winner: null,
            winners: [],
            consecutiveSixes: 0,
            playerCount: '4P',
            gameMode: 'quicky',
            boardVariant: 'standard',
            activeShields: [],
            activeTraps: [],
            activeBoost: null,
            powerSpentThisTurn: false,
            matchStats: stats,
            lastUpdate: 1,
        };

        const res = resolveNetworkedMove({
            state,
            color: 'green',
            tokenIndex: 0,
            dice: 2,
            cc: CC,
            playerCount: '4P',
            now: 2,
        });
        assert.equal(res.ok, true);
        assert.ok(res.state);
        assert.equal(res.state.status, 'playing');
        assert.equal(res.state.winner, null);
        assert.deepEqual(res.state.winners, ['green']);
        assert.equal(res.bonusRoll, false);
        assert.deepEqual(activeColorsForTurns(res.state), ['red', 'yellow', 'blue']);
        assert.equal(getNextPlayer('blue', '4P', activeColorsForTurns(res.state), CC), 'red');
    });
});
