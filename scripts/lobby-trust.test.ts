/**
 * Lobby join trust boundary (S3 server-owned lobbies).
 *
 * `POST /api/lobby/join` strictly binds caller identity to the authenticated session,
 * rejects spoofed wallet or client-supplied coin balances, rate-limits join calls,
 * and reads authoritative player balances inside Postgres (`lobby_build_state`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname ?? __dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const code = (p: string) =>
    read(p)
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*'))
        .join('\n');

const route = code('apps/web/app/api/lobby/join/route.ts');
const teamUp = code('apps/web/hooks/TeamUpContext.tsx');
const s3Sql = read('supabase/migrations/202612020003_unified_lobby_rpcs.sql');

test('SEC-12 / S3: caller wallet comes from verified session, never unverified body.wallet', () => {
    assert.match(route, /requireSession\(request, 'app', 'lobby\.manage'\)/);
    assert.match(route, /requireAppSession\(body\.walletAddress, body\.sessionId\)/);
    assert.doesNotMatch(route, /body\.wallet\b/);
    assert.match(route, /if \(!actorWallet\)[\s\S]{0,120}status:\s*401/);
});

test('SEC-12 / S3: client-declared coins field and legacy queue table are completely gone', () => {
    assert.doesNotMatch(route, /body\.coins/, 'coins must never be read from client body');
    assert.doesNotMatch(route, /lobby_join_requests/, 'legacy polling table must not be written');
    assert.match(s3Sql, /p\.coins[\s\S]{0,900}'playerCoins',\s*v_seat\.coins/);
});

test('SEC-12 / S3: joining is rate-limited per wallet via shared rate limiter', () => {
    assert.match(route, /checkRateLimitShared\(/);
    assert.match(route, /rateKey\('lobby:join', actorWallet\)/);
    assert.match(route, /status:\s*429/);
});

test('S3: TeamUpContext never polls GET /api/lobby/join and quick match uses room DO', () => {
    assert.doesNotMatch(teamUp, /fetch\(['"`]\/api\/lobby\/join\?/);
    const quick = code('apps/web/app/components/QuickMatchPanel.tsx');
    assert.match(quick, /connectRoom/, 'quick match connects to server room DO');
});
