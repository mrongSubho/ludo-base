import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    BASE_INDEX,
    calculateNextPosition,
    createInitialCtfState,
    createInitialPositions,
    getBoardProfile,
    getLegalTokenIndices,
    isGlobalTileSafeStar,
    isHomeGateLocked,
    processMove,
    resolveBoardVariant,
    resolveNetworkedMove,
    seatedColorsFor,
    spawnNeutralFlagIndex,
    type ColorCorner,
    type EngineGameState,
} from '@3077/engine/core';
import { assignCornersForShape } from '@3077/engine/boardLayout';

const CC_1V1: ColorCorner = {
    green: 'BL',
    yellow: 'TR',
    red: 'BR',
    blue: 'TL',
};

const CC_4P: ColorCorner = {
    green: 'BL',
    red: 'BR',
    yellow: 'TR',
    blue: 'TL',
};

function makeCtfState(overrides: Partial<EngineGameState> = {}): EngineGameState {
    const playerCount = (overrides.playerCount ?? '1v1') as '1v1' | '2v2' | '4P';
    const variant = resolveBoardVariant('ctf', playerCount);
    const profile = getBoardProfile(variant);
    const cc = playerCount === '1v1' ? CC_1V1 : CC_4P;
    const positions = createInitialPositions(cc, 'ctf', variant);
    const ctfState = createInitialCtfState(cc, seatedColorsFor(playerCount), profile, 42);
    return {
        positions,
        currentPlayer: 'green',
        diceValue: null,
        gamePhase: 'rolling',
        status: 'playing',
        winner: null,
        winners: [],
        consecutiveSixes: 0,
        playerCount,
        gameMode: 'ctf',
        boardVariant: variant,
        activeShields: [],
        activeTraps: [],
        activeBoost: null,
        powerSpentThisTurn: false,
        lastUpdate: 1,
        powerTileSeed: 42,
        ctfState,
        ...overrides,
    };
}

describe('Capture the Flag (ctf) — Geometry, Spawn & Loop Guard', () => {
    it('resolves mini11_1v1 for 1v1 and standard 15x15 for 2v2 and 4P', () => {
        assert.equal(resolveBoardVariant('ctf', '1v1'), 'mini11_1v1');
        assert.equal(resolveBoardVariant('ctf', '2v2'), 'standard');
        assert.equal(resolveBoardVariant('ctf', '4P'), 'standard');
    });

    it('always seats 1v1 CTF players on the BL/TR active diagonal of mini11_1v1', () => {
        for (let i = 0; i < 60; i++) {
            const cc = assignCornersForShape('1v1', 'ctf');
            assert.deepEqual(new Set([cc.green, cc.yellow]), new Set(['BL', 'TR']));
            assert.deepEqual(new Set([cc.red, cc.blue]), new Set(['BR', 'TL']));
        }
    });

    it('deploys 1 token per seated player onto their 1st track square at match start', () => {
        const pos1v1 = createInitialPositions(CC_1V1, 'ctf', 'mini11_1v1');
        assert.deepEqual(pos1v1.green, [0]);
        assert.deepEqual(pos1v1.yellow, [18]);
        assert.deepEqual(pos1v1.red, [BASE_INDEX]);
        assert.deepEqual(pos1v1.blue, [BASE_INDEX]);

        const pos4p = createInitialPositions(CC_4P, 'ctf', 'standard');
        assert.deepEqual(pos4p.green, [34]);
        assert.deepEqual(pos4p.red, [21]);
        assert.deepEqual(pos4p.yellow, [8]);
        assert.deepEqual(pos4p.blue, [47]);
    });

    it('spawns the neutral flag deterministically outside start squares and Safe Stars', () => {
        const profile11 = getBoardProfile('mini11_1v1');
        for (let seed = 1; seed <= 50; seed++) {
            const tile = spawnNeutralFlagIndex(CC_1V1, seatedColorsFor('1v1'), profile11, seed);
            assert.ok(tile >= 0 && tile < profile11.pathLen);
            assert.notEqual(tile, 0, 'flag must not spawn on BL startIdx');
            assert.notEqual(tile, 18, 'flag must not spawn on TR startIdx');
            assert.equal(isGlobalTileSafeStar(tile, profile11), false, 'flag must not spawn on Safe Star');
        }
    });

    it('fixes the turnInDist+1 warp bug: unlocking Home Gate while on wrap tile loops clockwise', () => {
        // On mini11_1v1 (pathLen=36, turnInDist=34), green BL startIdx=0 -> wrap tile is 35 (dist=35 > 34).
        // If green unlocks its gate on tile 35 and rolls 3, it MUST wrap to tile 2, NOT warp into Home Lane!
        const next = calculateNextPosition(35, 3, 'green', CC_1V1, 'mini11_1v1', false);
        assert.equal(next, 2);

        // On standard 15x15 (pathLen=52, turnInDist=50), green BL startIdx=34 -> wrap tile is 33 (dist=51 > 50).
        const nextStd = calculateNextPosition(33, 4, 'green', CC_4P, 'standard', false);
        assert.equal(nextStd, 37);
    });

    it('locks Home Gate for non-carriers so they loop clockwise, and unlocks for the carrier', () => {
        const state = makeCtfState({ playerCount: '1v1' });
        assert.equal(isHomeGateLocked(state, 'green'), true);
        // Non-carrier green at tile 33 rolling 4 loops past gate 34 onto tile 1
        const loopPos = calculateNextPosition(33, 4, 'green', CC_1V1, 'mini11_1v1', isHomeGateLocked(state, 'green'));
        assert.equal(loopPos, 1);

        // Carrier green unlocks Home Gate: tile 33 rolling 4 enters Home Lane index 38
        const carrierState = makeCtfState({
            playerCount: '1v1',
            ctfState: { ...state.ctfState!, status: 'carried', carrier: 'green', tileIndex: 33 },
        });
        assert.equal(isHomeGateLocked(carrierState, 'green'), false);
        const homePos = calculateNextPosition(33, 4, 'green', CC_1V1, 'mini11_1v1', isHomeGateLocked(carrierState, 'green'));
        assert.equal(homePos, 38);
    });
});

describe('Capture the Flag (ctf) — Pass-Over Pickup, No-Kick Steal, Star Shield & Extraction', () => {
    it('supports pass-over pickup on the neutral ground flag and resets 6-streak without unrequested bonus roll on non-6', () => {
        const state = makeCtfState({
            playerCount: '1v1',
            consecutiveSixes: 2,
            ctfState: {
                tileIndex: 2,
                carrier: null,
                status: 'ground',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        // Green at 0 rolls 4 -> passes over neutral flag at tile 2, lands on tile 4
        const res = resolveNetworkedMove({
            state,
            color: 'green',
            tokenIndex: 0,
            dice: 4,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.state?.positions.green[0], 4);
        assert.equal(res.state?.ctfState?.status, 'carried');
        assert.equal(res.state?.ctfState?.carrier, 'green');
        assert.equal(res.state?.ctfState?.lastEvent?.kind, 'pickup');
        assert.equal(res.state?.consecutiveSixes, 0, 'pickup resets six streak');
        assert.equal(res.bonusRoll, false, 'non-6 ground pickup passes turn');
        assert.equal(res.state?.currentPlayer, 'yellow');
    });

    it('steals the flag with a bonus roll on exact landing off-star without kicking the carrier', () => {
        const state = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'yellow',
            positions: { green: [10], yellow: [6], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 10,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        // Yellow at 6 rolls 4 -> lands exactly on carrier green at tile 10 (not a Safe Star)
        const res = resolveNetworkedMove({
            state,
            color: 'yellow',
            tokenIndex: 0,
            dice: 4,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.state?.positions.green[0], 10, 'no kicking: green stays on tile 10');
        assert.equal(res.state?.positions.yellow[0], 10);
        assert.equal(res.state?.ctfState?.carrier, 'yellow');
        assert.equal(res.state?.ctfState?.stealsByColor.yellow, 1);
        assert.equal(res.state?.ctfState?.totalSteals, 1);
        assert.equal(res.state?.ctfState?.lastEvent?.kind, 'steal');
        assert.equal(res.bonusRoll, true, 'stealing flag grants bonus roll');
        assert.equal(res.state?.currentPlayer, 'yellow');
    });

    it('blocks flag steals when the carrier is standing on a Safe Star', () => {
        // On mini11_1v1, tile 7 ({r:6, c:1}) is a Safe Star.
        const state = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'yellow',
            positions: { green: [7], yellow: [4], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 7,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const res = resolveNetworkedMove({
            state,
            color: 'yellow',
            tokenIndex: 0,
            dice: 3,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.state?.positions.green[0], 7);
        assert.equal(res.state?.positions.yellow[0], 7);
        assert.equal(res.state?.ctfState?.carrier, 'green', 'Safe Star blocks steal');
        assert.equal(res.state?.ctfState?.lastEvent?.kind, 'star_shielded');
        assert.equal(res.bonusRoll, false);
        assert.equal(res.state?.currentPlayer, 'green');
    });

    it('supports 2v2 teammate handoff when the landing teammate is strictly closer to their Home Gate', () => {
        // On standard 15x15: green BL startIdx=34 (gate=32), blue TL startIdx=47 (gate=45).
        // Tile 40: blue distTraveled=(40-47+52)=45 -> 5 steps to gate 45!
        //          green distTraveled=(40-34)=6 -> 44 steps to gate 32!
        // So blue is MUCH closer to Home Gate than green on tile 40.
        const state = makeCtfState({
            playerCount: '2v2',
            currentPlayer: 'blue',
            positions: { green: [40], blue: [36], red: [21], yellow: [8] },
            ctfState: {
                tileIndex: 40,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const res = processMove(state, 'blue', 0, 4, '2v2', CC_4P, 'blue', ['green', 'red', 'yellow', 'blue']);
        assert.equal(res.applied, true);
        assert.equal(res.newState.ctfState?.carrier, 'blue', 'closer teammate takes over flag');
        assert.equal(res.newState.ctfState?.lastEvent?.kind, 'handoff');
        assert.equal(res.newState.ctfState?.totalSteals, 0, 'handoff does not count as enemy steal');
        assert.equal(res.bonusRoll, false, 'handoff does not grant free bonus roll');
    });

    it('declares immediate victory when the flag carrier extracts onto exact finishIndex', () => {
        // mini11_1v1 finishIndex = 39
        const state = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'green',
            positions: { green: [37], yellow: [18], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 37,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 1, red: 0, yellow: 0, blue: 0 },
                totalSteals: 1,
                lastEvent: null,
            },
        });
        // Overshoot (rolling 4 from 37 -> 41 > 39) is illegal
        assert.deepEqual(getLegalTokenIndices(state.positions, 'green', 4, CC_1V1, 'mini11_1v1', false), []);

        // Exact roll of 2 reaches finishIndex 39 and wins immediately
        const res = resolveNetworkedMove({
            state,
            color: 'green',
            tokenIndex: 0,
            dice: 2,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.state?.winner, 'green');
        assert.equal(res.state?.status, 'finished');
        assert.equal(res.state?.ctfState?.lastEvent?.kind, 'extract');
    });

    it('kicks non-carrier enemy tokens on unprotected tiles with bonus roll and matchStats', () => {
        const state = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'green',
            consecutiveSixes: 2,
            positions: { green: [6], yellow: [10], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 20,
                carrier: null,
                status: 'ground',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        // Green at 6 rolls 4 -> lands on non-carrier yellow at tile 10 (not Safe Star, not flag capture)
        const res = resolveNetworkedMove({
            state,
            color: 'green',
            tokenIndex: 0,
            dice: 4,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.captured, true);
        assert.equal(res.bonusRoll, true);
        assert.equal(res.state?.positions.green[0], 10);
        assert.equal(res.state?.positions.yellow[0], BASE_INDEX, 'non-carrier enemy kicked to base');
        assert.equal(res.state?.currentPlayer, 'green', 'kicker gets bonus roll');
        assert.equal(res.state?.consecutiveSixes, 0, 'kick resets 6-streak');
        assert.equal(res.state?.matchStats?.green.kicks, 1);
        assert.equal(res.state?.matchStats?.yellow.gotKicked, 1);
    });

    it('lets the flag carrier kick enemies while keeping the flag, and respects Safe Stars and 2v2 truce', () => {
        // Carrier green lands on yellow at unprotected tile 10 -> kicks yellow and keeps flag
        const carrierKick = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'green',
            positions: { green: [6], yellow: [10], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 6,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const resKick = resolveNetworkedMove({
            state: carrierKick,
            color: 'green',
            tokenIndex: 0,
            dice: 4,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(resKick.ok, true);
        assert.equal(resKick.captured, true);
        assert.equal(resKick.bonusRoll, true);
        assert.equal(resKick.state?.positions.yellow[0], BASE_INDEX, 'carrier kicks enemy');
        assert.equal(resKick.state?.ctfState?.carrier, 'green', 'carrier keeps flag');
        assert.equal(resKick.state?.ctfState?.tileIndex, 10);

        // Safe Star tile 7 protects non-carrier enemy from being kicked
        const safeStarState = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'green',
            positions: { green: [4], yellow: [7], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 20,
                carrier: null,
                status: 'ground',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const resSafe = resolveNetworkedMove({
            state: safeStarState,
            color: 'green',
            tokenIndex: 0,
            dice: 3,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(resSafe.ok, true);
        assert.equal(resSafe.captured, false);
        assert.equal(resSafe.state?.positions.yellow[0], 7, 'Safe Star protects enemy from kick');

        // 2v2 teammate truce: green landing on teammate blue never kicks blue
        const truceState = makeCtfState({
            playerCount: '2v2',
            currentPlayer: 'green',
            positions: { green: [36], blue: [40], red: [21], yellow: [8] },
            ctfState: {
                tileIndex: 10,
                carrier: null,
                status: 'ground',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const resTruce = processMove(truceState, 'green', 0, 4, '2v2', CC_4P, 'green', ['green', 'red', 'yellow', 'blue']);
        assert.equal(resTruce.applied, true);
        assert.equal(resTruce.captured, false);
        assert.equal(resTruce.newState.positions.blue[0], 40, '2v2 teammate is never kicked');
    });

    it('does not kick an enemy during neutral ground flag capture (flag capture only takes over the flag)', () => {
        const state = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'green',
            positions: { green: [1], yellow: [5], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 3,
                carrier: null,
                status: 'ground',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        // Green at 1 rolls 4 -> passes over ground flag at 3 and lands on yellow at 5
        const res = resolveNetworkedMove({
            state,
            color: 'green',
            tokenIndex: 0,
            dice: 4,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(res.ok, true);
        assert.equal(res.state?.ctfState?.carrier, 'green', 'captured the ground flag');
        assert.equal(res.state?.positions.yellow[0], 5, 'did not kick enemy during flag capture');
        assert.equal(res.state?.matchStats?.green.kicks, 0);
    });

    it('supports +3 pass-over flag steal with bonus roll, blocked by Safe Stars and capped at 3 tiles', () => {
        // Distance 3: yellow at 8 rolls 5 -> passes over carrier green at 11 (unprotected), lands at 13
        const passOver = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'yellow',
            positions: { green: [11], yellow: [8], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 11,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const resSteal = resolveNetworkedMove({
            state: passOver,
            color: 'yellow',
            tokenIndex: 0,
            dice: 5,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(resSteal.ok, true);
        assert.equal(resSteal.captured, true);
        assert.equal(resSteal.bonusRoll, true, 'pass-over steal grants bonus roll');
        assert.equal(resSteal.state?.currentPlayer, 'yellow');
        assert.equal(resSteal.state?.ctfState?.carrier, 'yellow');
        assert.equal(resSteal.state?.ctfState?.tileIndex, 13);
        assert.equal(resSteal.state?.positions.green[0], 11, 'carrier is not kicked on pass-over steal');

        // Guardrail 1: Safe Star tile 7 blocks pass-over steal (yellow at 5 rolls 4 -> passes over green at 7)
        const starBlocked = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'yellow',
            positions: { green: [7], yellow: [5], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 7,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const resStar = resolveNetworkedMove({
            state: starBlocked,
            color: 'yellow',
            tokenIndex: 0,
            dice: 4,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(resStar.ok, true);
        assert.equal(resStar.captured, false);
        assert.equal(resStar.bonusRoll, false);
        assert.equal(resStar.state?.ctfState?.carrier, 'green', 'Safe Star blocks pass-over steal');
        assert.equal(resStar.state?.ctfState?.lastEvent?.kind, 'star_shielded');

        // Beyond +3 range: yellow at 8 rolls 6 -> passes over carrier green at 12 (distance 4 > 3) -> no steal
        const outOfRange = makeCtfState({
            playerCount: '1v1',
            currentPlayer: 'yellow',
            positions: { green: [12], yellow: [8], red: [BASE_INDEX], blue: [BASE_INDEX] },
            ctfState: {
                tileIndex: 12,
                carrier: 'green',
                status: 'carried',
                stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                totalSteals: 0,
                lastEvent: null,
            },
        });
        const resMiss = resolveNetworkedMove({
            state: outOfRange,
            color: 'yellow',
            tokenIndex: 0,
            dice: 6,
            cc: CC_1V1,
            playerCount: '1v1',
            activeColors: ['green', 'yellow'],
        });
        assert.equal(resMiss.ok, true);
        assert.equal(resMiss.captured, false);
        assert.equal(resMiss.state?.ctfState?.carrier, 'green', 'distance 4 pass-over does not steal');
    });
});
