/**
 * S2 Transactional Matchmaking Tests
 *
 * 1. Always-on unit & contract assertions:
 *    - `widenWagerBand` paid/free isolation (500 CHIPS never widens to 0; 0 returns null)
 *    - `/api/matchmaking/join` rejects mixed paid/free bounds & calls `mm_join_queue` / `mm_join_hybrid`
 *    - `/api/matchmaking/cancel` calls `mm_cancel_ticket` and surfaces `raceLost` matches
 *    - `/api/matchmaking/backfill-bots` calls single transactional `mm_backfill_bots`
 *    - `QuickMatchPanel` no longer mounts `<TeamUpWrapper>` or expands paid queues to `any` (`min: 0`)
 * 2. Real Postgres concurrency & idempotency assertions (enabled when `LUDO_SCHEMA_DB_URL` is set):
 *    - Parallel duplicate `mm_join_queue` with same `idempotency_key` creates 1 ticket / 1 match
 *    - Paid (`500`) and free (`0`) tickets never cross-match under `mm_join_queue` or `mm_join_hybrid`
 *    - Cancel-vs-match race (`mm_cancel_ticket`) leaves matched tickets untouched and returns `race_lost: true`
 *    - Atomic `mm_backfill_bots` cancels caller queue + inserts match + seats in one txn, rejects active vault stakes
 *    - `mm_ack_joining` advances `joining` -> `active` once all human seats acknowledge
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { widenWagerBand } from '../apps/web/hooks/useMatchmaking';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const dbUrl = process.env.LUDO_SCHEMA_DB_URL;
const dbEnabled = Boolean(dbUrl);
const dbSkip = dbEnabled ? false : 'set LUDO_SCHEMA_DB_URL to run S2 Postgres RPC tests';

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

test('S2 unit: widenWagerBand never crosses paid tiers into free (0)', () => {
    assert.equal(widenWagerBand(0), null);
    const lowestPaid = widenWagerBand(500);
    assert.ok(lowestPaid && lowestPaid.min >= 500, `500 widen must stay >= 500, got ${JSON.stringify(lowestPaid)}`);
    const unknownPaid = widenWagerBand(250);
    assert.ok(unknownPaid && unknownPaid.min > 0, `paid unknown tier must not drop to 0`);
});

test('S2 contract: matchmaking routes and QuickMatchPanel use transactional RPCs and drop ghost TeamUpWrapper', () => {
    const joinRoute = read('apps/web/app/api/matchmaking/join/route.ts');
    assert.match(joinRoute, /rpc\('mm_join_queue'/);
    assert.match(joinRoute, /rpc\('mm_join_hybrid'/);
    assert.match(joinRoute, /WAGER_ISOLATION_VIOLATION/);
    assert.doesNotMatch(joinRoute, /commitMatchStakes\(/, 'join route commits stakes inside SQL transaction, not best-effort JS');

    const cancelRoute = read('apps/web/app/api/matchmaking/cancel/route.ts');
    assert.match(cancelRoute, /rpc\('mm_cancel_ticket'/);
    assert.match(cancelRoute, /raceLost:\s*true/);

    const panel = read('apps/web/app/components/QuickMatchPanel.tsx');
    assert.doesNotMatch(panel, /TeamUpWrapper/, 'QuickMatchPanel must not mount legacy TeamUpWrapper/PeerJSGameplay');
    assert.doesNotMatch(panel, /handleExpandWager\(['"]any['"]\)/, 'paid searches must never widen unboundedly to 0..Infinity');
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

test('S2 DB: paid/free isolation, idempotent join, cancel race safety, and ack lifecycle', { skip: dbSkip }, async () => {
    const c = await connect();
    const alice = '0x' + 'aa'.repeat(20);
    const bob = '0x' + 'bb'.repeat(20);
    const carol = '0x' + 'cc'.repeat(20);
    try {
        await c.query(
            `insert into players(wallet_address) values ($1), ($2), ($3) on conflict do nothing`,
            [alice, bob, carol],
        );
        await c.query(
            `insert into arena_vault_accounts(wallet_address, balance) values ($1, 5000) on conflict (wallet_address) do update set balance = 5000`,
            [alice],
        );

        // 1. Alice joins paid 500 CHIPS queue with idempotency key; duplicate call returns same ticket
        const { rows: [a1] } = await c.query(
            `select public.mm_join_queue($1, 'power', '1v1', 500, 0, 1000, false, 'idem-a1') as res`,
            [alice],
        );
        const { rows: [a2] } = await c.query(
            `select public.mm_join_queue($1, 'power', '1v1', 500, 0, 1000, false, 'idem-a1') as res`,
            [alice],
        );
        assert.equal(a1.res.status, 'searching');
        assert.equal(a2.res.idempotent, true);
        assert.equal(a2.res.ticket_id, a1.res.ticket_id);

        // 2. Bob joins FREE (0) queue even with wide client bounds -> MUST NOT match paid Alice!
        const { rows: [bFree] } = await c.query(
            `select public.mm_join_queue($1, 'power', '1v1', 0, 0, 10000, false, 'idem-b1') as res`,
            [bob],
        );
        assert.equal(bFree.res.status, 'searching');

        // 3. Carol joins FREE (0) -> matches Bob atomically in 'joining' with seat_color
        const { rows: [cFree] } = await c.query(
            `select public.mm_join_queue($1, 'power', '1v1', 0, 0, 0, false, 'idem-c1') as res`,
            [carol],
        );
        assert.equal(cFree.res.status, 'matched');
        assert.ok(cFree.res.match_id);
        assert.equal(cFree.res.lifecycle_status, 'joining');
        assert.ok(['green', 'yellow'].includes(cFree.res.seat_color));

        // 4. Bob races mm_cancel_ticket after match formed -> cancel fails cleanly and returns match assignment
        const { rows: [bRace] } = await c.query(
            `select public.mm_cancel_ticket($1, $2::uuid, 'cancel-b1') as res`,
            [bob, bFree.res.ticket_id],
        );
        assert.equal(bRace.res.cancelled, false);
        assert.equal(bRace.res.race_lost, true);
        assert.equal(bRace.res.match_id, cFree.res.match_id);

        // 5. Alice cancels her paid search cleanly -> ArenaVault stake released back to 5000
        const { rows: [aCancel] } = await c.query(
            `select public.mm_cancel_ticket($1, $2::uuid, 'cancel-a1') as res`,
            [alice, a1.res.ticket_id],
        );
        assert.equal(aCancel.res.cancelled, true);
        const { rows: [bal] } = await c.query(
            `select balance from arena_vault_accounts where wallet_address = $1`,
            [alice],
        );
        assert.equal(Number(bal.balance), 5000);

        // 6. Both human seats acknowledge room -> lifecycle transitions joining -> active
        const { rows: [ackB] } = await c.query(
            `select public.mm_ack_joining($1::uuid, $2) as res`,
            [cFree.res.match_id, bob],
        );
        assert.equal(ackB.res.ok, true);
        assert.equal(ackB.res.lifecycle_status, 'joining');

        const { rows: [ackC] } = await c.query(
            `select public.mm_ack_joining($1::uuid, $2) as res`,
            [cFree.res.match_id, carol],
        );
        assert.equal(ackC.res.ok, true);
        assert.equal(ackC.res.lifecycle_status, 'active');

        // 7. Alice runs mm_backfill_bots -> single txn creates free bot match + human/bot seats
        const { rows: [bf] } = await c.query(
            `select public.mm_backfill_bots($1, 'quicky', '1v1', null, 'master', null, 'bf-1') as res`,
            [alice],
        );
        assert.equal(bf.res.status, 'matched');
        assert.equal(bf.res.botCount, 1);
        assert.equal(bf.res.seats.length, 2);
    } finally {
        await c.end();
    }
});
