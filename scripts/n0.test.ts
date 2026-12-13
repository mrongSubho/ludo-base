/**
 * N0 / S5 unit tests — resync session proof & peerFactory/peerjs retirement.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildResyncRequest, isResyncRequest } from '@3077/protocol/netcode/resyncProof';

const root = join(import.meta.dirname ?? __dirname, '..');

test('N0 resync requires session + actor', () => {
    const bad = buildResyncRequest({ matchId: 'm1', sessionId: undefined, actor: '0xabc' });
    assert.equal(bad.ok, false);
    assert.equal(bad.ok === false && bad.reason, 'SESSION_REQUIRED');

    const noActor = buildResyncRequest({ matchId: 'm1', sessionId: 's1', actor: '' });
    assert.equal(noActor.ok, false);

    const local = buildResyncRequest({ matchId: 'local', sessionId: 's1', actor: '0xabc' });
    assert.equal(local.ok, false);

    const ok = buildResyncRequest({
        matchId: 'm1',
        sessionId: 'sess-1',
        actor: '0xABC',
        sinceSeq: 3,
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
        assert.equal(ok.request.action, 'resync');
        assert.equal(ok.request.actor, '0xabc', 'actor is lowercased');
        assert.equal(ok.request.sessionId, 'sess-1');
        assert.equal(ok.request.sinceSeq, 3);
    }
});

test('N0 isResyncRequest parse-or-drop', () => {
    assert.equal(isResyncRequest({
        action: 'resync',
        matchId: 'm',
        sessionId: 's',
        actor: 'a',
    }), true);
    assert.equal(isResyncRequest({ action: 'get', matchId: 'm', sessionId: 's', actor: 'a' }), false);
    assert.equal(isResyncRequest({ action: 'resync', matchId: 'm', sessionId: 's', actor: 'a', sinceSeq: 'x' }), false);
    assert.equal(isResyncRequest(null), false);
});

test('N0 / S5: peerFactory and peerjs dependency are permanently retired', () => {
    assert.equal(existsSync(join(root, 'lib/peerFactory.ts')), false, 'lib/peerFactory.ts must be deleted in S5');
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
    };
    assert.equal(pkg.dependencies?.peerjs, undefined, 'peerjs must not be in dependencies');
    assert.equal(pkg.devDependencies?.['@types/peerjs'], undefined, '@types/peerjs must not be in devDependencies');
});
