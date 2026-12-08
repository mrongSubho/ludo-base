import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SFX_CATALOG } from '../../lib/audio/sfxCatalog';
import { diffGameStateForAudio } from '../../lib/audio/boardAudioState';
import { estimateTransitionDurationMs } from '../../lib/animationBarrier';
import { SNAKES_SPRITE_MANIFEST } from '../../lib/snakesSpriteManifest';
import type { GameState } from '../../lib/types';

function makeSnakesState(overrides: Partial<GameState> = {}): GameState {
    return {
        matchId: 'snakes-test-1',
        gameMode: 'snakes',
        boardVariant: 'snakes10',
        status: 'active',
        currentPlayer: 'green',
        gamePhase: 'landing',
        diceValue: 4,
        isRolling: false,
        consecutiveSixes: 0,
        timeLeft: 15,
        positions: { green: [16], red: [1], yellow: [0], blue: [0] },
        winner: null,
        winners: [],
        strikes: { green: 0, red: 0, yellow: 0, blue: 0 },
        lastUpdate: 1000,
        ...overrides,
    } as GameState;
}

test('baked per-snake 3D sprites and strike head exist as valid PNGs for all 3 themes', () => {
    assert.equal(SNAKES_SPRITE_MANIFEST.length, 7);
    const strikeBuf = readFileSync(join(process.cwd(), 'public', 'snakes', 'head-strike.png'));
    assert.deepEqual(Array.from(strikeBuf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(strikeBuf.readUInt32BE(16), 256);
    assert.equal(strikeBuf.readUInt32BE(20), 256);

    for (const theme of ['3077', 'retro', 'daybreak'] as const) {
        for (const species of ['viper', 'krait', 'cobra'] as const) {
            const headPath = join(process.cwd(), 'public', 'snakes', theme, `head-${species}.png`);
            const hBuf = readFileSync(headPath);
            assert.deepEqual(Array.from(hBuf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
            const expectedPx = species === 'cobra' ? 320 : 256;
            assert.equal(hBuf.readUInt32BE(16), expectedPx);
            assert.equal(hBuf.readUInt32BE(20), expectedPx);
        }
        for (const entry of SNAKES_SPRITE_MANIFEST) {
            const filePath = join(process.cwd(), 'public', 'snakes', theme, `${entry.id}.png`);
            const buf = readFileSync(filePath);
            assert.deepEqual(Array.from(buf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
            assert.equal(buf.readUInt32BE(16), entry.pxWidth);
            assert.equal(buf.readUInt32BE(20), entry.pxHeight);
        }
    }
});

test('proximity hiss and 3-beat snake consumption SFX are registered in SFX_CATALOG', () => {
    assert.equal(SFX_CATALOG.snakes_snake_hiss.category, 'sfx');
    assert.deepEqual(SFX_CATALOG.snakes_snake_hiss.haptic, [12, 35, 16]);
    assert.equal(SFX_CATALOG.snakes_snake_gulp.category, 'sfx');
    assert.deepEqual(SFX_CATALOG.snakes_snake_gulp.haptic, [30, 20]);
    assert.equal(SFX_CATALOG.snakes_snake_digest.category, 'sfx');
    assert.equal(SFX_CATALOG.snakes_snake_spit.category, 'sfx');
    assert.deepEqual(SFX_CATALOG.snakes_snake_spit.haptic, [20]);
});

test('diffGameStateForAudio skips snakes_snake_slide in full motion and keeps it for reduced motion', () => {
    const prev = makeSnakesState({ positions: { green: [16], red: [1], yellow: [0], blue: [0] }, lastUpdate: 1000 });
    const next = makeSnakesState({
        positions: { green: [3], red: [1], yellow: [0], blue: [0] },
        lastUpdate: 2000,
        lastSnakesJump: {
            color: 'green',
            fromPos: 16,
            dice: 4,
            landedTile: 20,
            finalTile: 3,
            kind: 'snake',
            linkId: 'S1',
        },
    });
    const colorCorner = { green: 'BL', red: 'TR', yellow: 'BR', blue: 'TL' } as const;

    const fullMotionEvents = diffGameStateForAudio(prev, next, {
        myColor: 'green',
        playerCount: '1v1',
        colorCorner,
        reducedMotion: false,
    });
    assert.equal(
        fullMotionEvents.some((e) => e.id === 'snakes_snake_slide'),
        false,
        'full motion delegates snake audio to GSAP 3-beat gulp/digest/spit callbacks',
    );

    const reducedMotionEvents = diffGameStateForAudio(prev, next, {
        myColor: 'green',
        playerCount: '1v1',
        colorCorner,
        reducedMotion: true,
    });
    assert.equal(
        reducedMotionEvents.some((e) => e.id === 'snakes_snake_slide'),
        true,
        'reduced motion falls back to snakes_snake_slide',
    );
});

test('estimateTransitionDurationMs accounts for 1160ms mouth-to-tail snake consumption sequence', () => {
    const prev = makeSnakesState({ positions: { green: [16], red: [1], yellow: [0], blue: [0] }, lastUpdate: 1000 });
    const next = makeSnakesState({
        positions: { green: [3], red: [1], yellow: [0], blue: [0] },
        lastUpdate: 2000,
        lastSnakesJump: {
            color: 'green',
            fromPos: 16,
            dice: 4,
            landedTile: 20,
            finalTile: 3,
            kind: 'snake',
            linkId: 'S1',
        },
    });
    const colorCorner = { green: 'BL', red: 'TR', yellow: 'BR', blue: 'TL' } as const;
    const est = estimateTransitionDurationMs(prev, next, colorCorner);
    // 4 steps * 145ms + 1160ms consumption + 90ms pad = 1830ms
    assert.equal(est, 1830);
});
