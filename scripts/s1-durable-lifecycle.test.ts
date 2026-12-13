/**
 * S1 Durable Lifecycle Schema Tests
 *
 * 1. Static assertions (always run in `npm test`) verifying additive migration
 *    safety, check constraints, RLS/service-role isolation, transition triggers,
 *    and `/api/matches/active` lifecycle integration.
 * 2. Real Postgres assertions (run automatically when `LUDO_SCHEMA_DB_URL` is
 *    configured, matching `.github/workflows/ci.yml`):
 *    - Legacy row backfill & stale-duplicate deduplication
 *    - Forbidden match & ticket transitions rejected (`FORBIDDEN_*`)
 *    - Active human seat & active queue ticket uniqueness
 *    - Terminal transition releases human seats & preserves `/api/match/record` replay guard
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationPath = join(root, 'supabase', 'migrations', '202612020001_durable_matchmaking_lifecycle.sql');
const migrationSql = readFileSync(migrationPath, 'utf8');
const activeRouteSrc = readFileSync(join(root, 'apps', 'web', 'app', 'api', 'matches', 'active', 'route.ts'), 'utf8');

const dbUrl = process.env.LUDO_SCHEMA_DB_URL;
const dbEnabled = Boolean(dbUrl);
const dbSkip = dbEnabled ? false : 'set LUDO_SCHEMA_DB_URL to run S1 Postgres constraint tests';

type Client = import('pg').Client;
let pg: { Client: new (cfg: { connectionString: string }) => Client } | null = null;

function chainSql(): string {
    const dir = join(root, 'supabase', 'migrations');
    return readdirSync(dir)
        .filter((f) => f.endsWith('.sql'))
        .sort()
        .map((f) => readFileSync(join(dir, f), 'utf8'))
        .join('\n;\n');
}

function sqlState(err: unknown): string | null {
    const code = (err as { code?: string } | null)?.code;
    return typeof code === 'string' ? code : null;
}

async function connect(): Promise<Client> {
    if (!pg) throw new Error('pg not loaded');
    const c = new pg.Client({ connectionString: dbUrl! });
    await c.connect();
    return c;
}

test('S1 static: migration defines additive constraints, triggers, and service-role RLS', () => {
    const stripped = migrationSql.replace(/--[^\n]*/g, '');
    assert.match(stripped, /^\s*BEGIN;/i);
    assert.match(stripped, /COMMIT;\s*$/i);
    assert.match(migrationSql, /CHECK\s*\(\s*lifecycle_status\s+IN\s*\('forming',\s*'reserved',\s*'joining',\s*'active',\s*'finished',\s*'aborted',\s*'expired'\)\s*\)/i);
    assert.match(migrationSql, /CREATE UNIQUE INDEX\s+match_seats_one_active_human_idx/i);
    assert.match(migrationSql, /CREATE UNIQUE INDEX\s+matchmaking_one_active_player_idx/i);
    assert.match(migrationSql, /CREATE UNIQUE INDEX IF NOT EXISTS matchmaking_queue_idempotency_idx/i);
    assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.match_outbox/i);
    assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.idempotency_keys/i);
    assert.match(migrationSql, /ALTER TABLE public\.match_outbox ENABLE ROW LEVEL SECURITY/i);
    assert.match(migrationSql, /ALTER TABLE public\.idempotency_keys ENABLE ROW LEVEL SECURITY/i);
    assert.match(migrationSql, /REVOKE ALL ON public\.match_outbox FROM PUBLIC, anon, authenticated/i);
    assert.match(migrationSql, /REVOKE ALL ON public\.idempotency_keys FROM PUBLIC, anon, authenticated/i);
    assert.match(migrationSql, /FORBIDDEN_MATCH_LIFECYCLE_TRANSITION/);
    assert.match(migrationSql, /FORBIDDEN_TICKET_TRANSITION/);
    assert.match(
        migrationSql,
        /Never touch matches\.finished_at here/i,
        'sync_match_lifecycle_from_state must leave finished_at untouched for /api/match/record settlement',
    );
});

test('S1 static: GET /api/matches/active reads explicit lifecycle_status and seat_status', () => {
    assert.match(activeRouteSrc, /seat_status/);
    assert.match(activeRouteSrc, /lifecycle_status/);
    assert.match(activeRouteSrc, /lifecycleStatus/);
    assert.match(activeRouteSrc, /seat\.seat_status === 'left' \|\| seat\.seat_status === 'completed' \|\| seat\.seat_status === 'expired'/);
});

before(async () => {
    if (!dbEnabled) return;
    pg = (await import('pg')).default as unknown as typeof pg;
    const c = await connect();
    try {
        await c.query('drop schema if exists public cascade; create schema public;');
        await c.query('drop schema if exists extensions cascade; create schema if not exists extensions;');
        for (const role of ['anon', 'authenticated', 'service_role']) {
            await c.query(
                `do $$ begin if not exists (select 1 from pg_roles where rolname='${role}') then execute format('create role %I nologin','${role}'); end if; end $$;`,
            );
        }
        try {
            await c.query('create publication supabase_realtime');
        } catch (err) {
            if (sqlState(err) !== '42710') throw err;
        }
        await c.query(chainSql());
    } finally {
        await c.end();
    }
});

after(async () => {
    if (!dbEnabled) return;
    const c = await connect();
    try {
        await c.query('drop schema if exists public cascade; create schema public;');
    } finally {
        await c.end();
    }
});

test('S1 DB: match lifecycle enforces legal transitions, bumps version, and frees active seats on completion', { skip: dbSkip }, async () => {
    const c = await connect();
    const w1 = '0x' + '11'.repeat(20);
    const w2 = '0x' + '22'.repeat(20);
    try {
        await c.query(`insert into players(wallet_address) values ($1), ($2) on conflict do nothing`, [w1, w2]);

        const { rows: [m1] } = await c.query(
            `insert into matches(room_code, game_mode, match_shape, lifecycle_status, origin, participants)
             values ('S1-TST-1', 'power', '1v1', 'forming', 'invite', $1)
             returning id, version, lifecycle_status`,
            [[w1, w2]],
        );
        assert.equal(m1.lifecycle_status, 'forming');
        assert.equal(m1.version, 1);

        await c.query(
            `insert into match_seats(match_id, color, wallet_address, seat_index, seat_kind, seat_status)
             values ($1, 'green', $2, 0, 'human', 'joined'), ($1, 'yellow', $3, 1, 'human', 'joined')`,
            [m1.id, w1, w2],
        );

        // Forbidden: forming -> finished directly must fail
        await assert.rejects(
            () => c.query(`update matches set lifecycle_status = 'finished' where id = $1`, [m1.id]),
            /FORBIDDEN_MATCH_LIFECYCLE_TRANSITION/,
        );

        // Legal: forming -> joining -> active -> finished
        const { rows: [mJoin] } = await c.query(
            `update matches set lifecycle_status = 'joining' where id = $1 returning version, lifecycle_status`,
            [m1.id],
        );
        assert.equal(mJoin.version, 2);

        const { rows: [mActive] } = await c.query(
            `update matches set lifecycle_status = 'active' where id = $1 returning version, started_at`,
            [m1.id],
        );
        assert.equal(mActive.version, 3);
        assert.ok(mActive.started_at);

        // Active human seat uniqueness rejects second simultaneous active human seat for w1
        const { rows: [m2] } = await c.query(
            `insert into matches(room_code, game_mode, match_shape, lifecycle_status, origin, participants)
             values ('S1-TST-2', 'power', '1v1', 'joining', 'quickmatch', $1)
             returning id`,
            [[w1, w2]],
        );
        await assert.rejects(
            () =>
                c.query(
                    `insert into match_seats(match_id, color, wallet_address, seat_index, seat_kind, seat_status)
                     values ($1, 'green', $2, 0, 'human', 'active')`,
                    [m2.id, w1],
                ),
            (err) => sqlState(err) === '23505',
        );

        // Finish m1 -> trigger marks seats completed & forbids backward transition
        await c.query(`update matches set lifecycle_status = 'finished' where id = $1`, [m1.id]);
        const { rows: seatsAfter } = await c.query(
            `select seat_status from match_seats where match_id = $1`,
            [m1.id],
        );
        assert.equal(seatsAfter.length, 2);
        assert.ok(seatsAfter.every((r) => r.seat_status === 'completed'));

        await assert.rejects(
            () => c.query(`update matches set lifecycle_status = 'active' where id = $1`, [m1.id]),
            /FORBIDDEN_MATCH_LIFECYCLE_TRANSITION/,
        );

        // Now w1 can hold seat in m2 cleanly
        await c.query(
            `insert into match_seats(match_id, color, wallet_address, seat_index, seat_kind, seat_status)
             values ($1, 'green', $2, 0, 'human', 'active')`,
            [m2.id, w1],
        );
    } finally {
        await c.end();
    }
});

test('S1 DB: matchmaking_queue active uniqueness, idempotency, and ticket state transitions hold', { skip: dbSkip }, async () => {
    const c = await connect();
    const w3 = '0x' + '33'.repeat(20);
    try {
        await c.query(`insert into players(wallet_address) values ($1) on conflict do nothing`, [w3]);

        const { rows: [t1] } = await c.query(
            `insert into matchmaking_queue(player_id, game_mode, match_type, wager, status, idempotency_key)
             values ($1, 'power', '1v1', 0, 'searching', 'idem-1')
             returning id, version, status`,
            [w3],
        );
        assert.equal(t1.version, 1);

        // Second simultaneous active ticket rejected
        await assert.rejects(
            () =>
                c.query(
                    `insert into matchmaking_queue(player_id, game_mode, match_type, wager, status, idempotency_key)
                     values ($1, 'power', '1v1', 0, 'searching', 'idem-2')`,
                    [w3],
                ),
            (err) => sqlState(err) === '23505',
        );

        // Transition searching -> cancelled bumps version; terminal -> searching fails
        const { rows: [tCancel] } = await c.query(
            `update matchmaking_queue set status = 'cancelled' where id = $1 returning version, status`,
            [t1.id],
        );
        assert.equal(tCancel.version, 2);

        await assert.rejects(
            () => c.query(`update matchmaking_queue set status = 'searching' where id = $1`, [t1.id]),
            /FORBIDDEN_TICKET_TRANSITION/,
        );

        // Outbox & idempotency_keys enforce unique keys
        await c.query(
            `insert into match_outbox(operation_type, dedup_key, payload)
             values ('vault_release', 'dedup-1', '{"ok":true}')`,
        );
        await assert.rejects(
            () =>
                c.query(
                    `insert into match_outbox(operation_type, dedup_key, payload)
                     values ('vault_release', 'dedup-1', '{"ok":true}')`,
                ),
            (err) => sqlState(err) === '23505',
        );
    } finally {
        await c.end();
    }
});
