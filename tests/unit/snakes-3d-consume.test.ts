import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SFX_CATALOG } from '../../lib/audio/sfxCatalog';
import { diffGameStateForAudio } from '../../lib/audio/boardAudioState';
import { estimateTransitionDurationMs } from '../../lib/animationBarrier';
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
        positions: { green: [15], red: [1], yellow: [0], blue: [0] },
        winner: null,
        winners: [],
        strikes: { green: 0, red: 0, yellow: 0, blue: 0 },
        lastUpdate: 1000,
        ...overrides,
    } as GameState;
}

test('baked 3D PBR snake overlays exist as valid 1024x1024 RGBA PNGs for all 3 themes', () => {
    for (const theme of ['3077', 'retro', 'daybreak'] as const) {
        const filePath = join(process.cwd(), 'public', 'snakes', `serpents-${theme}.png`);
        const buf = readFileSync(filePath);
        assert.ok(buf.length > 50_000, `${theme} PNG should be non-trivial`);
        // PNG magic signature
        assert.deepEqual(Array.from(buf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
        // IHDR width & height = 1024x1024
        assert.equal(buf.readUInt32BE(16), 1024);
        assert.equal(buf.readUInt32BE(20), 1024);
    }
});

test('3-beat snake consumption SFX are registered in SFX_CATALOG', () => {
    assert.equal(SFX_CATALOG.snakes_snake_gulp.category, 'sfx');
    assert.deepEqual(SFX_CATALOG.snakes_snake_gulp.haptic, [25]);
    assert.equal(SFX_CATALOG.snakes_snake_digest.category, 'sfx');
    assert.equal(SFX_CATALOG.snakes_snake_spit.category, 'sfx');
    assert.deepEqual(SFX_CATALOG.snakes_snake_spit.haptic, [18]);
});

test('diffGameStateForAudio skips snakes_snake_slide in full motion and keeps it for reduced motion', () => {
    const prev = makeSnakesState({ positions: { green: [15], red: [1], yellow: [0], blue: [0] }, lastUpdate: 1000 });
    const next = makeSnakesState({
        positions: { green: [2], red: [1], yellow: [0], blue: [0] },
        lastUpdate: 2000,
        lastSnakesJump: {
            color: 'green',
            fromPos: 15,
            dice: 4,
            landedTile: 19,
            finalTile: 2,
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

test('estimateTransitionDurationMs accounts for 1100ms mouth-to-tail snake consumption sequence', () => {
    const prev = makeSnakesState({ positions: { green: [15], red: [1], yellow: [0], blue: [0] }, lastUpdate: 1000 });
    const next = makeSnakesState({
        positions: { green: [2], red: [1], yellow: [0], blue: [0] },
        lastUpdate: 2000,
        lastSnakesJump: {
            color: 'green',
            fromPos: 15,
            dice: 4,
            landedTile: 19,
            finalTile: 2,
            kind: 'snake',
            linkId: 'S1',
        },
    });
    const colorCorner = { green: 'BL', red: 'TR', yellow: 'BR', blue: 'TL' } as const;
    const est = estimateTransitionDurationMs(prev, next, colorCorner);
    // 4 steps * 145ms + 1100ms consumption + 90ms pad = 1770ms
    assert.equal(est, 1770);
});
