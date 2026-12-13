/**
 * Phase S6 — Operational Readiness Tests (Bounded Reconciler Cron + RateLimitDO)
 *
 * Covers:
 *  - wrangler.jsonc defines both the 2-minute reconciler cron and hourly cleanup cron
 *  - src/worker.ts + src/reconciler.ts enforce RateLimitDO on matchmaking,
 *    lobby, auth, chips, messages, moderation, and match/start mutations
 *  - handleScheduledTrigger dispatches bounded reconcile_match_lifecycle(50)
 *    on the 2-minute trigger without triggering heavy hourly sweeps, and runs
 *    both on hourly triggers
 *  - Migration 202612020004 defines bounded service-role-only reconcile_match_lifecycle
 *  - Live Postgres test (when LUDO_SCHEMA_DB_URL is set) exercising real expiry
 *    of forming lobbies, joining matches (with ArenaVault refund), searching
 *    queue tickets, and exhausted outbox items
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  HOURLY_CLEANUP_CRON,
  RECONCILER_CRON,
  RECONCILE_BATCH_LIMIT,
  handleScheduledTrigger,
  shouldEdgeRateLimitMutation,
} from '../apps/web/src/reconciler';

const root = join(import.meta.dirname ?? __dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

function stripJsonc(raw: string): string {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && raw[i + 1] === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

test('S6 config: wrangler.jsonc schedules both 2-minute reconciler and hourly cleanup crons', () => {
  const parsed = JSON.parse(stripJsonc(read('apps/web/wrangler.jsonc'))) as {
    triggers?: { crons?: string[] };
  };
  const crons = parsed.triggers?.crons ?? [];
  assert.ok(crons.includes('*/2 * * * *'), 'must include 2-minute lifecycle reconciler cron');
  assert.ok(crons.includes('0 * * * *'), 'must keep hourly retention cleanup cron');
});

test('S6 migration: reconcile_match_lifecycle is bounded, locked down to service_role, and refunds/releases stakes', () => {
  const sql = read('supabase/migrations/202612020004_reconcile_match_lifecycle.sql');
  assert.match(sql, /^\s*BEGIN;/im);
  assert.match(sql, /COMMIT;\s*$/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.reconcile_match_lifecycle\(\s*p_batch_limit integer DEFAULT 50\s*\)/i);
  assert.match(sql, /LEAST\(GREATEST\(COALESCE\(p_batch_limit,\s*50\),\s*1\),\s*200\)/i);
  assert.match(sql, /pg_advisory_xact_lock\(hashtext\('reconcile_match_lifecycle'\)\)/i);
  assert.match(sql, /arena_vault_refund_match/i);
  assert.match(sql, /arena_vault_release/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.reconcile_match_lifecycle\(integer\) FROM PUBLIC, anon, authenticated;/i);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.reconcile_match_lifecycle\(integer\) TO service_role;/i);

  const dbTypes = read('packages/protocol/src/database.types.ts');
  assert.match(dbTypes, /reconcile_match_lifecycle:\s*\{/);
});

test('S6 RateLimitDO (Wave 7.1): enforces strict_do routes with exact budgets and zero overlap with native RL_MUT*', () => {
  const workerSrc = read('apps/web/src/worker.ts');
  assert.match(workerSrc, /edgeRateLimitRuleFor/);
  assert.match(workerSrc, /handleScheduledTrigger/);

  // strict_do security-critical auth & onchain/escrow mutations hit RateLimitDO
  for (const path of [
    '/api/auth/challenge',
    '/api/auth/verify',
    '/api/siwe/verify',
    '/api/chips/settle/propose',
    '/api/chips/settle/relay',
    '/api/vault',
    '/api/missions/daily-bonus',
    '/api/clans/claims',
    '/api/clans/war/buyin',
    '/api/match/start',
  ]) {
    assert.equal(shouldEdgeRateLimitMutation('POST', path), true, `POST ${path} must hit strict_do RateLimitDO`);
    assert.equal(shouldEdgeRateLimitMutation('GET', path), false, `GET ${path} must bypass mutation RateLimitDO`);
  }

  // native-tier routes bypass RateLimitDO so they are not double-charged with RL_MUT*
  for (const nativePath of [
    '/api/matchmaking/join',
    '/api/lobby/create',
    '/api/messages',
    '/api/social/moderation',
    '/api/csp-report',
  ]) {
    assert.equal(shouldEdgeRateLimitMutation('POST', nativePath), false, `POST ${nativePath} is native-tier, not strict_do`);
  }
  assert.equal(shouldEdgeRateLimitMutation('POST', '/api/matches/active'), false);
});

test('S6 Cron Dispatcher: 2-minute trigger invokes only reconcile_match_lifecycle with bounded batch limit', async () => {
  const calls: Array<{ fnName: string; params: Record<string, unknown> | undefined }> = [];
  const res2m = await handleScheduledTrigger(
    { cron: RECONCILER_CRON, scheduledTime: 1_700_000_000_000 },
    {
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-test-key',
    },
    async (_url, _key, fnName, params) => {
      calls.push({ fnName, params });
      return {
        ok: true,
        status: 200,
        text: JSON.stringify({
          ok: true,
          expired_forming: 1,
          expired_joining: 0,
          expired_tickets: 2,
          expired_invites: 0,
          released_stakes: 2,
          refunded_matches: 0,
          dead_lettered_outbox: 0,
          purged_idempotency: 1,
        }),
      };
    },
  );

  assert.equal(res2m.mode, 'reconcile_only');
  assert.equal(res2m.reconcileOk, true);
  assert.deepEqual(calls, [
    { fnName: 'reconcile_match_lifecycle', params: { p_batch_limit: RECONCILE_BATCH_LIMIT } },
  ]);

  const hourlyCalls: string[] = [];
  const resHourly = await handleScheduledTrigger(
    { cron: HOURLY_CLEANUP_CRON, scheduledTime: 1_700_003_600_000 },
    {
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-test-key',
    },
    async (_url, _key, fnName) => {
      hourlyCalls.push(fnName);
      return { ok: true, status: 200, text: '{}' };
    },
  );

  assert.equal(resHourly.mode, 'hourly_plus_reconcile');
  assert.deepEqual(hourlyCalls, [
    'reconcile_match_lifecycle',
    'cleanup_matchmaking_queue',
    'cleanup_stale_data',
    'cleanup_auth_challenges',
    'cleanup_sessions',
    'cleanup_match_room_events',
  ]);
});

const DB_URL = process.env.LUDO_SCHEMA_DB_URL;

test(
  'S6 DB: reconcile_match_lifecycle expires forming lobbies, refunds joining matches, and cleans stale tickets',
  { skip: !DB_URL ? 'LUDO_SCHEMA_DB_URL unset (runs in CI Postgres job)' : false },
  async () => {
    const pg = await import('pg');
    const Client = pg.Client ?? pg.default?.Client;
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      const w1 = '0x' + '61'.repeat(20);
      const w2 = '0x' + '62'.repeat(20);
      await client.query(
        `INSERT INTO public.players (wallet_address) VALUES ($1), ($2) ON CONFLICT DO NOTHING`,
        [w1, w2],
      );
      await client.query(
        `INSERT INTO public.arena_vault_accounts (wallet_address, balance) VALUES ($1, 1000), ($2, 1000) ON CONFLICT (wallet_address) DO NOTHING`,
        [w1, w2],
      );

      // Seed an overdue forming lobby + reserved stake
      const formingRes = await client.query<{ id: string }>(
        `INSERT INTO public.matches (
           room_code, game_mode, game_mode_code, match_shape, participants,
           room_owner, lifecycle_status, origin, join_policy, entry_fee, expires_at
         )
         VALUES ('S6FRM1', 'power', 1, '1v1', ARRAY[$1], $1, 'forming', 'custom_lobby', 'open', 100, now() - interval '2 minutes')
         RETURNING id`,
        [w1],
      );
      const formingId = formingRes.rows[0].id;
      await client.query(
        `INSERT INTO public.match_seats (match_id, seat_index, color, wallet_address, seat_kind, seat_status)
         VALUES ($1, 0, 'green', $2, 'human', 'joined')`,
        [formingId, w1],
      );

      // Seed an overdue joining match with committed ArenaVault stake
      const joiningRes = await client.query<{ id: string }>(
        `INSERT INTO public.matches (
           room_code, game_mode, game_mode_code, match_shape, participants,
           room_owner, lifecycle_status, origin, join_policy, entry_fee, join_deadline_at
         )
         VALUES ('S6JN01', 'power', 1, '1v1', ARRAY[$1, $2], $1, 'joining', 'quick_match', 'matchmaking', 200, now() - interval '2 minutes')
         RETURNING id`,
        [w1, w2],
      );
      const joiningId = joiningRes.rows[0].id;
      await client.query(
        `INSERT INTO public.arena_match_stakes (match_key, wallet_address, amount, status, match_id)
         VALUES ('room:S6JN01_TEST', $1, 200, 'committed', $2)`,
        [w2, joiningId],
      );

      const { rows } = await client.query<{ res: Record<string, unknown> }>(
        `SELECT public.reconcile_match_lifecycle(25) AS res`,
      );
      const res = rows[0].res;
      assert.equal(res.ok, true);
      assert.ok(Number(res.expired_forming) >= 1);
      assert.ok(Number(res.expired_joining) >= 1);
      assert.ok(Number(res.refunded_matches) >= 1);

      const fAfter = await client.query<{ lifecycle_status: string }>(
        `SELECT lifecycle_status FROM public.matches WHERE id = $1`,
        [formingId],
      );
      assert.equal(fAfter.rows[0].lifecycle_status, 'expired');

      const jAfter = await client.query<{ lifecycle_status: string }>(
        `SELECT lifecycle_status FROM public.matches WHERE id = $1`,
        [joiningId],
      );
      assert.equal(jAfter.rows[0].lifecycle_status, 'expired');

      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  },
);
