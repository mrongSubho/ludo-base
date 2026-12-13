/**
 * Drift gate (Phase 2 / ENG-17).
 *
 * `lib/engine/core.ts` is the authority and is copied verbatim into
 * `supabase/functions/_shared/engine.ts` (guarded by `npm run check:engine`).
 * But `core.ts` also *duplicates* the board tables that `lib/constants.ts` and
 * `lib/boardLayout.ts` own. Nothing compared them, so the app and the authority
 * could disagree about where a cell is, and the symptom would be a capture that
 * only resolves on one side of the wire.
 *
 *   npm run check:drift
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as engine from '@3077/engine/core';
import * as constants from '@3077/engine/constants';
import * as boardLayout from '@3077/engine/boardLayout';
import { calculateNextPosition as glNextPosition } from '@3077/engine/gameLogic';

const root = join(import.meta.dirname ?? __dirname, '..');

test('TEAM_PAIRINGS agrees between the engine and lib/constants', () => {
    assert.deepEqual(engine.TEAM_PAIRINGS, constants.TEAM_PAIRINGS as typeof engine.TEAM_PAIRINGS);
});

test('TEAM_ID agrees between the engine and lib/constants', () => {
    assert.deepEqual(engine.TEAM_ID, constants.TEAM_ID as typeof engine.TEAM_ID);
});

test('TU-6: the seated-colour table is one list, not two', () => {
    // `activeColorsForTurns` reads the seat table from the authority; the lobby
    // reads it to build `LOBBY_COLORS['1v1']`. Two lists is how a 1v1 match ends
    // up handing turns to a colour the lobby never seated.
    for (const mode of ['1v1', '2v2', '4P']) {
        const seated = engine.seatedColorsFor(mode);
        assert.ok(seated.length > 0, `${mode} must seat at least one colour`);
        if (mode === '1v1') {
            assert.deepEqual([...seated], ['green', 'yellow']);
        } else {
            assert.equal(seated.length, 4, `${mode} must seat all four colours`);
        }
    }
    // Unknown format: seat everyone rather than silently dropping colours.
    assert.equal(engine.seatedColorsFor('anything').length, 4);
});

test('TU-6: gameLogic derives its 1v1 seat set from the authority table', () => {
    const src = readFileSync(join(root, 'packages/engine/src/gameLogic.ts'), 'utf8');
    assert.match(
        src,
        /'1v1':\s*\[\.\.\.seatedColorsFor\('1v1'\)\]/,
        "LOBBY_COLORS['1v1'] must be derived from seatedColorsFor('1v1')",
    );
});

test('SHARED_PATH is identical, index for index', () => {
    assert.equal(engine.SHARED_PATH.length, 52, 'the shared path must be 52 cells');
    assert.deepEqual(engine.SHARED_PATH, boardLayout.SHARED_PATH);
});

test('CORNER_SLOTS agrees cell for cell', () => {
    // boardLayout carries extra rendering fields (gridRow, arrowDir, ...) that
    // the authority has no use for. Compare the four the engine depends on, so
    // this asserts the rules and not the shape of a UI table.
    for (const corner of ['BL', 'BR', 'TR', 'TL'] as const) {
        const a = engine.CORNER_SLOTS[corner];
        const b = boardLayout.CORNER_SLOTS[corner];
        assert.equal(a.startIdx, b.startIdx, `CORNER_SLOTS.${corner}.startIdx drifted`);
        assert.deepEqual(a.homeCells, b.homeCells, `CORNER_SLOTS.${corner}.homeCells drifted`);
        assert.deepEqual(a.finishCell, b.finishCell, `CORNER_SLOTS.${corner}.finishCell drifted`);
        assert.deepEqual(a.startCell, b.startCell, `CORNER_SLOTS.${corner}.startCell drifted`);
    }
});

test('SAFE_POSITIONS agrees', () => {
    assert.deepEqual(engine.SAFE_POSITIONS, boardLayout.SAFE_POSITIONS);
});

test('board constants agree', () => {
    assert.equal(engine.BOARD_FINISH_INDEX, constants.BOARD_FINISH_INDEX);
    assert.equal(engine.BASE_INDEX, constants.BASE_INDEX);
    assert.equal(engine.DICE_ROLL_SIX, constants.DICE_ROLL_SIX);
    assert.equal(engine.MAX_CONSECUTIVE_SIXES, constants.MAX_CONSECUTIVE_SIXES);
    assert.equal(engine.HOME_LANE_START_INDEX, 52);
    assert.equal(constants.TOTAL_PATH_CELLS, 52);
});

test('getBoardCoordinate agrees between the engine and boardLayout', () => {
    const cc = boardLayout.assignCorners2v2();
    for (const color of ['green', 'red', 'yellow', 'blue'] as const) {
        for (let pos = -1; pos <= 57; pos++) {
            assert.deepEqual(
                engine.getBoardCoordinate(pos, color, cc),
                boardLayout.getBoardCoordinate(pos, color, cc),
                `coordinate drift at pos=${pos} color=${color}`,
            );
        }
    }
});

test('calculateNextPosition agrees between the engine and gameLogic', () => {
    // The app resolves moves with gameLogic and the authority with core.ts. If
    // the gate arithmetic drifts, the same roll sends a token to different cells.
    const cc = boardLayout.assignCorners2v2();
    for (const color of ['green', 'red', 'yellow', 'blue'] as const) {
        for (let pos = -1; pos <= 57; pos++) {
            for (let steps = 1; steps <= 12; steps++) {
                assert.equal(
                    engine.calculateNextPosition(pos, steps, color, cc),
                    glNextPosition(pos, steps, color, cc),
                    `next-position drift at pos=${pos} steps=${steps} color=${color}`,
                );
            }
        }
    }
});

test('the authority rules are single-sourced, not reimplemented in hooks', () => {
    // The active-colour rule lived in three places and each could drift from the
    // others (ENG-04). Pin that the hooks call the engine instead.
    for (const f of ['apps/web/hooks/useGameActions.ts', 'apps/web/hooks/useGameEngine.ts']) {
        const src = readFileSync(join(root, f), 'utf8')
            .split('\n')
            .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
            .join('\n');
        assert.doesNotMatch(
            src,
            /isAutoPlaying\s*\|\|\s*teammateHasTokens|hasTokens\s*\|\|\s*teammateHasTokens/,
            `${f} must not reimplement activeColorsForTurns`,
        );
        assert.match(src, /activeColorsForTurns/, `${f} must call the engine's rule`);
    }
});

test('getBoardCoordinate & calculateNextPosition agree for mini11_1v1', () => {
    const cc = boardLayout.assignCornersForShape('1v1', 'quicky');
    for (const color of ['green', 'yellow'] as const) {
        for (let pos = -1; pos <= 39; pos++) {
            assert.deepEqual(
                engine.getBoardCoordinate(pos, color, cc, 'mini11_1v1'),
                boardLayout.getBoardCoordinate(pos, color, cc, 'mini11_1v1'),
                `mini11_1v1 coordinate drift at pos=${pos} color=${color}`,
            );
            for (const gateLocked of [false, true]) {
                for (let steps = 1; steps <= 6; steps++) {
                    assert.equal(
                        engine.calculateNextPosition(pos, steps, color, cc, 'mini11_1v1', gateLocked),
                        glNextPosition(pos, steps, color, cc, 'mini11_1v1', gateLocked),
                        `mini11_1v1 next-position drift at pos=${pos} steps=${steps} color=${color} locked=${gateLocked}`,
                    );
                }
            }
        }
    }
});

test('the engine has a single source of truth — src/room/engine.ts duplicate is retired (Wave 6.3)', () => {
    const retiredPath = join(root, 'apps/web/src/room/engine.ts');
    assert.equal(
        existsSync(retiredPath),
        false,
        'src/room/engine.ts must stay deleted; src/room/* imports @3077/engine/core directly',
    );
    const coreRoom = readFileSync(join(root, 'apps/web/src/room/MatchRoomCore.ts'), 'utf8');
    assert.match(coreRoom, /from ['"]@3077\/engine\/core['"]/);
});
