/**
 * Podium XP gate — 1st place is credited locally the moment it is clinched
 * (before `match_states.state.winner` exists), and the signed server record
 * uses the authoritative `winners[0]` when the match finishes.
 *
 * `useGameEngine` owns the wallet signer, so — like the other hook gates —
 * these invariants are pinned by source instead of mounted with mocks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname ?? __dirname, '..');
const code = (p: string) =>
    readFileSync(join(root, p), 'utf8')
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
        .join('\n');

const actions = code('apps/web/hooks/useGameActions.ts');
const engine = code('apps/web/hooks/useGameEngine.ts');

test('podium clinch credits 1st place locally without a premature signed record', () => {
    assert.match(actions, /else if \(actingClinchedTop2\)[\s\S]*?void recordWin\(actingSeat, \{ localOnly: true, quietUnlessMe: true \}\)/);
    assert.match(engine, /!opts\?\.localOnly && !hasRecordedWin\.current/);
});

test('podium finish records the authoritative 1st-place winner and credits 2nd locally', () => {
    assert.match(actions, /top2Podium && newState\.winners\.length >= 2/);
    assert.match(actions, /const \[firstPlace, secondPlace\] = newState\.winners as PlayerColor\[\]/);
    assert.match(actions, /void recordWin\(firstPlace, \{ podiumWinners: newState\.winners \}\)/);
    assert.match(actions, /void recordWin\(secondPlace, \{ localOnly: true, podiumWinners: newState\.winners \}\)/);
});

test('local leaderboard credit is idempotent across clinch and match finish', () => {
    assert.match(engine, /if \(!creditedLocalWins\.current\.has\(player\.name\)\) \{/);
    assert.match(engine, /creditedLocalWins\.current\.add\(player\.name\)/);
});

test('non-podium match records still use the acting winner', () => {
    assert.match(actions, /recordWin\(color\);/);
});
