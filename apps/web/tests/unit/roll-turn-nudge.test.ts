import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    computeRollTurnElapsedMs,
    isLocalRollNudgeEligible,
    takeNextDueRollNudge,
} from '@3077/engine/audio/rollTurnNudge';
import { createInitialAfkStatsMap } from '@3077/engine/afkPolicy';
import { SFX_CATALOG } from '@3077/client/audio/sfxCatalog';

function makeState(overrides?: Record<string, unknown>) {
    return {
        winner: null,
        abortReason: undefined,
        currentPlayer: 'green' as const,
        gamePhase: 'rolling' as const,
        diceValue: null,
        isRolling: false,
        afkStats: createInitialAfkStatsMap(),
        ...overrides,
    };
}

describe('Local rolling-turn nudge scheduler', () => {
    it('registers roll_nudge in SFX_CATALOG without baked-in haptic', () => {
        const recipe = SFX_CATALOG.roll_nudge;
        assert.ok(recipe);
        assert.equal(recipe.category, 'sfx');
        assert.equal(recipe.haptic, undefined);
    });

    it('fires 4s (audio+buzz), 7s (audio-only), and 10s (audio+double-buzz) once each and stays silent at 0s', () => {
        const fired = new Set<string>();
        assert.equal(takeNextDueRollNudge(0, fired), null);
        assert.equal(takeNextDueRollNudge(3_999, fired), null);

        const m4 = takeNextDueRollNudge(4_000, fired);
        assert.equal(m4?.id, '4s');
        assert.equal(m4?.urgentLevel, 1);
        assert.deepEqual(m4?.haptic, [25]);
        assert.equal(takeNextDueRollNudge(5_500, fired), null);

        const m7 = takeNextDueRollNudge(7_000, fired);
        assert.equal(m7?.id, '7s');
        assert.equal(m7?.urgentLevel, 2);
        assert.equal(m7?.haptic, null);
        assert.equal(takeNextDueRollNudge(9_999, fired), null);

        const m10 = takeNextDueRollNudge(10_000, fired);
        assert.equal(m10?.id, '10s');
        assert.equal(m10?.urgentLevel, 3);
        assert.deepEqual(m10?.haptic, [45, 50, 45]);
        assert.equal(takeNextDueRollNudge(12_000, fired), null);
    });

    it('coalesces stacked milestones if a throttled tab wakes up late', () => {
        const fired = new Set<string>();
        const due = takeNextDueRollNudge(10_500, fired);
        assert.equal(due?.id, '10s');
        assert.equal(fired.has('4s'), true);
        assert.equal(fired.has('7s'), true);
        assert.equal(fired.has('10s'), true);
        assert.equal(takeNextDueRollNudge(11_000, fired), null);
    });

    it('computes elapsed ms from server deadline without triggering early during boot grace', () => {
        const now = 100_000;
        const turnDurationMs = 20_000; // 12s cast + 8s boot grace
        const deadlineAt = now + 19_500; // 500ms elapsed
        assert.equal(
            computeRollTurnElapsedMs({ deadlineAt, turnDurationMs, localTurnStartedAt: now, nowMs: now }),
            500,
        );
        assert.equal(
            computeRollTurnElapsedMs({ deadlineAt: null, turnDurationMs: null, localTurnStartedAt: 90_000, nowMs: 94_200 }),
            4_200,
        );
    });

    it('gates strictly to local human rolling turns (never opponents, spectators, AI, AFK, moving, or pass-and-play)', () => {
        assert.equal(
            isLocalRollNudgeEligible({ gameState: makeState(), myColor: 'green' }),
            true,
        );
        assert.equal(
            isLocalRollNudgeEligible({ gameState: makeState(), myColor: 'red' }),
            false,
        );
        assert.equal(
            isLocalRollNudgeEligible({ gameState: makeState(), myColor: 'green', spectatorMode: true }),
            false,
        );
        assert.equal(
            isLocalRollNudgeEligible({ gameState: makeState(), myColor: 'green', isPassAndPlay: true }),
            false,
        );
        assert.equal(
            isLocalRollNudgeEligible({ gameState: makeState(), myColor: 'green', isBotSeat: true }),
            false,
        );
        assert.equal(
            isLocalRollNudgeEligible({ gameState: makeState({ gamePhase: 'moving', diceValue: 4 }), myColor: 'green' }),
            false,
        );
        const afkStats = createInitialAfkStatsMap();
        afkStats.green.mode = 'afk_random_bot';
        afkStats.green.isAutoPlaying = true;
        assert.equal(
            isLocalRollNudgeEligible({ gameState: makeState({ afkStats }), myColor: 'green' }),
            false,
        );
    });
});
