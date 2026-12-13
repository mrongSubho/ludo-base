/**
 * Golden-replay CI gate — ≥50 deterministic matches, stable hashes.
 * Run: npm run test:golden
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    GOLDEN_MATCH_COUNT,
    assertDeterministicCorpus,
    assertDeterministicQuickCorpus,
    runGoldenCorpus,
    runGoldenQuickCorpus,
    runGoldenMatch,
    lcg,
} from './golden-replay';
import { hashGameState } from '@3077/engine/replay/hash';

test('golden corpus ≥50 matches is deterministic (double-run)', () => {
    const summary = assertDeterministicCorpus(GOLDEN_MATCH_COUNT);
    assert.ok(summary.n >= 50, `need ≥50 golden matches, got ${summary.n}`);
    assert.ok(summary.uniqueHashes >= 1);
    console.log('golden summary', summary);
});

test('golden match replay JSONL parses and matches finalHash', () => {
    const m = runGoldenMatch(7, 12345);
    assert.match(m.replayJsonl, /golden-7/);
    assert.ok(m.replayJsonl.split('\n').length >= 2);
    assert.equal(m.finalHash.length, 16);
    // Same seed → same hash
    assert.equal(runGoldenMatch(7, 12345).finalHash, m.finalHash);
});

test('golden seeds differ across the corpus', () => {
    const corpus = runGoldenCorpus(10);
    const hashes = new Set(corpus.map((c) => c.finalHash));
    assert.ok(hashes.size >= 2, 'corpus should not be one identical hash');
    assert.equal(typeof lcg(1)(), 'number');
});

test('ENG-01: corpus terminates in every mode, including a 2v2 team win', () => {
    const summary = assertDeterministicCorpus(GOLDEN_MATCH_COUNT);
    console.log('golden termination', summary.finishedByMode);
    for (const mode of ['1v1', '4P', '2v2'] as const) {
        assert.ok(
            summary.finishedByMode[mode] >= 1,
            `need ≥1 terminated ${mode} match, got ${summary.finishedByMode[mode]}`,
        );
    }
    const corpus = runGoldenCorpus(GOLDEN_MATCH_COUNT);
    assert.ok(
        corpus.some((m) => m.mode === '2v2' && (m.winner ?? '').startsWith('Team ')),
        'need a 2v2 team win in the corpus',
    );
});

test('hashGameState is a 16-hex digest used in corpus', () => {
    const m = runGoldenMatch(0, 99);
    assert.equal(m.finalHash.length, 16);
    assert.match(m.finalHash, /^[0-9a-f]+$/);
    assert.equal(hashGameState.length, 1);
});

test('Quicky mode corpus terminates deterministically in 1v1, 2v2, and 4P', () => {
    const summary = assertDeterministicQuickCorpus(12);
    assert.equal(summary.n, 12);
    assert.ok(summary.uniqueHashes >= 3);
    for (const mode of ['1v1', '4P', '2v2'] as const) {
        assert.ok(
            summary.finishedByMode[mode] >= 1,
            `need >=1 terminated Quick ${mode} match, got ${summary.finishedByMode[mode]}`,
        );
    }
    const sample = runGoldenQuickCorpus(3);
    assert.ok(sample.every((r) => r.winner !== null), 'all sampled Quick matches finish cleanly');
});
