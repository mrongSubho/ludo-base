/**
 * Lobby join doors (S3 server-owned formation model).
 *
 * Replaces the pre-S3 P2P `lobby_join_policies` + `/api/lobby/policy` polling
 * flow with transactional Postgres doors enforced on `matches.join_policy`
 * (`open`, `invite`, `matchmaking`, `clan_war`) inside `lobby_create` / `lobby_join`:
 *   - `lobby_create` mints `roomSecret` on the server via `sha256`.
 *   - `lobby_join` enforces `INVITE_REQUIRED`, `MATCHMAKING_ONLY`, `NOT_AUTHORIZED_CLAN_WAR`,
 *     and `LOBBY_KICKED` atomically under `FOR UPDATE` row locks.
 *   - `/api/lobby/policy` is cleanly retired (`410 Gone`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SESSION_GATED, RATE_LIMITS } from '@3077/protocol/rateLimitRoutes';
import { join } from 'node:path';

const root = join(import.meta.dirname ?? __dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const code = (p: string) =>
    read(p)
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*'))
        .join('\n');

const policyRoute = code('apps/web/app/api/lobby/policy/route.ts');
const joinRoute = code('apps/web/app/api/lobby/join/route.ts');
const s3Sql = read('supabase/migrations/202612020003_unified_lobby_rpcs.sql');
const s1Sql = read('supabase/migrations/202612020001_durable_matchmaking_lifecycle.sql');

test('S3 schema defines explicit join_policy doors on public.matches', () => {
    assert.match(s1Sql, /join_policy IN \('open', 'invite', 'matchmaking', 'clan_war'\)/);
    assert.match(s3Sql, /^BEGIN;/m);
    assert.match(s3Sql, /^COMMIT;/m);
});

test('legacy /api/lobby/policy is cleanly retired (410 Gone)', () => {
    assert.ok(existsSync(at('apps/web/app/api/lobby/policy/route.ts')));
    assert.match(policyRoute, /status:\s*410/);
    assert.match(policyRoute, /RETIRED_ENDPOINT/);
    assert.ok(SESSION_GATED.has('lobby/policy'));
});

test('POST /api/lobby/join is transactional via lobby_join RPC and properly rate-limited', () => {
    assert.match(joinRoute, /export async function POST/);
    assert.doesNotMatch(joinRoute, /export async function GET/);
    assert.match(joinRoute, /runLobbyRpc\('lobby_join'/);
    assert.ok(SESSION_GATED.has('lobby/join'));
    assert.ok(RATE_LIMITS['lobby/join']);
});

test('lobby_join RPC enforces matchmaking, clan_war, invite, and kick doors atomically', () => {
    assert.match(s3Sql, /IF v_match\.join_policy = 'matchmaking' THEN[\s\S]{0,120}MATCHMAKING_ONLY/);
    assert.match(s3Sql, /ELSIF v_match\.join_policy = 'clan_war' THEN[\s\S]{0,160}NOT_AUTHORIZED_CLAN_WAR/);
    assert.match(s3Sql, /ELSIF v_match\.join_policy = 'invite' THEN[\s\S]{0,200}INVITE_REQUIRED/);
    assert.match(s3Sql, /kickedWallets[\s\S]{0,120}LOBBY_KICKED/);
});

test('invite secret is minted server-side in lobby_create', () => {
    assert.match(s3Sql, /v_secret := substr\(encode\(sha256/);
    assert.match(s3Sql, /'roomSecret',\s*v_secret/);
});

test('MM-14: legacy P2P host REST poll and door deadlock are retired from TeamUpContext', () => {
    const teamUp = read('apps/web/hooks/TeamUpContext.tsx');
    assert.doesNotMatch(teamUp, /lobbyDoorReady/, 'lobbyDoorReady retired from TeamUpContext');
    assert.doesNotMatch(teamUp, /doorGraceElapsed/, 'doorGraceElapsed retired from TeamUpContext');
});

function at(p: string): string {
    return join(root, p);
}
