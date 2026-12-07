#!/usr/bin/env node
/**
 * Build-time environment guard AND injector.
 *
 * Two jobs:
 *
 * 1. INJECT. Load the `vars` block from wrangler.jsonc into `process.env` before
 *    `next build` runs, so a build never depends on dashboard configuration.
 *
 * 2. VALIDATE. Fail the build if any required NEXT_PUBLIC_* value is still
 *    missing.
 *
 * Why (2026-10-23): the Cloudflare Workers Builds pipeline had 18 runtime
 * production variables and 8 secrets configured, yet the build still logged
 *
 *   ⚠️ Supabase environment variables are missing. Using placeholders for build.
 *
 * ...and deployed a bundle with no CDP project id and no Supabase URL. Runtime
 * variables are visible to the Worker via `env.X` when it executes, but
 * `NEXT_PUBLIC_*` inlining happens at BUILD time from `process.env` — the two are
 * separate configuration surfaces in Cloudflare, and only one of them feeds the
 * bundle. A placeholder build is strictly worse than a failed build: one is
 * silently broken, the other is visible.
 *
 * Precedence: an existing `process.env` value always wins (dashboard build
 * variables, or a local `.env`), then wrangler.jsonc `vars`, then failure.
 *
 * Runs as part of `npm run build`, which `opennextjs-cloudflare build` invokes —
 * visible in CI logs as `> ludo-base@0.1.0 build` — so it covers local and
 * pipeline builds alike.
 *
 * Escape hatch: SKIP_ENV_CHECK=1 for deliberate local experiments.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inspectWranglerVars } from './lib-wrangler-guard.mjs';

const ROOT = new URL('..', import.meta.url).pathname;

/** Strip JSONC comments so the config parses as JSON. */
function stripJsonc(raw) {
  let out = '';
  let inStr = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const n = raw[i + 1];
    if (inLine) { if (c === '\n') { inLine = false; out += c; } continue; }
    if (inBlock) { if (c === '*' && n === '/') { inBlock = false; i++; } continue; }
    if (inStr) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; }
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && n === '/') { inLine = true; i++; continue; }
    if (c === '/' && n === '*') { inBlock = true; i++; continue; }
    out += c;
  }
  return out;
}

/**
 * Vars with safe defaults, so a missing value degrades rather than breaks.
 * Everything else the app reads must be resolvable or the build fails.
 */
const KNOWN_OPTIONAL = {
  NEXT_PUBLIC_BUILD_NUMBER: 'injected by CI when present',
  NEXT_PUBLIC_GIT_HASH: 'injected by CI when present',
  NEXT_PUBLIC_BASE_RPC_URL: 'falls back to public Base RPC endpoints',
  NEXT_PUBLIC_MISSION_RPC_URL: 'falls back to the default Base RPC',
  NEXT_PUBLIC_PAYMASTER_URL: 'paymaster is off by default',
  NEXT_PUBLIC_ROOM_WS_URL: 'unset means same-origin /api/room/:id/ws',
  NEXT_PUBLIC_PEERJS_HOST: 'falls back to the public PeerJS cloud',
  NEXT_PUBLIC_PEERJS_KEY: 'falls back to the public PeerJS cloud',
  NEXT_PUBLIC_PEERJS_PATH: 'falls back to the public PeerJS cloud',
  NEXT_PUBLIC_PEERJS_PORT: 'falls back to the public PeerJS cloud',
  NEXT_PUBLIC_PEERJS_SECURE: 'defaults to secure',
  NEXT_PUBLIC_USDC_ADDRESS: 'USDC path is not wired',
  NEXT_PUBLIC_MARKETPLACE_ADDRESS: 'falls back to CLAIM_HUB_ADDRESS',
  NEXT_PUBLIC_CLAN_CLAIM_ADDRESS: 'falls back to deterministic testnet address until deployed',
  NEXT_PUBLIC_CONFIG_PUBKEY: 'optional ECDSA P-256 public JWK for verifying signed KV config envelopes',
  NEXT_PUBLIC_ASSETS_BASE_URL: 'optional CDN base URL for R2 media; falls back to /api/media/*',
};

/** Every NEXT_PUBLIC_* var the app actually reads, scanned from source. */
function referencedVars() {
  const dirs = ['app', 'lib', 'hooks', 'src'];
  const found = new Set();
  for (const dir of dirs) {
    let files = [];
    try {
      files = readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name))
        .map((e) => join(e.parentPath ?? join(ROOT, dir), e.name));
    } catch { continue; }
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/process\.env\.(NEXT_PUBLIC_[A-Z0-9_]+)/g)) found.add(m[1]);
      for (const m of text.matchAll(/\b(NEXT_PUBLIC_[A-Z0-9_]{3,})\b/g)) found.add(m[1]);
    }
  }
  return [...found].filter((k) => !KNOWN_OPTIONAL[k]);
}

if (process.env.SKIP_ENV_CHECK === '1') {
  console.log('○ build-env check SKIPPED (SKIP_ENV_CHECK=1)');
  process.exit(0);
}

// ── 1. Inject wrangler.jsonc vars via .env.production ───────────────────────
//
// Must be a FILE, not `process.env`: `npm run build` runs this guard and
// `next build` as separate processes, so mutating process.env here never reaches
// the build. (Tried that first — the guard reported success and the bundle still
// had placeholder values.)
//
// `.env.production` is read automatically by `next build`. It outranks
// `.env.local`, so it is written ONLY when no `.env.local` exists: in CI there is
// none and this is the source of truth; locally there is one and it must win.
// `.env*` is gitignored, so the generated file is never committed.
const ENV_PROD = join(ROOT, '.env.production');
const ENV_LOCAL = join(ROOT, '.env.local');

let injected = 0;
const wranglerPath = join(ROOT, 'wrangler.jsonc');
if (existsSync(wranglerPath)) {
  let wrangler;
  try {
    wrangler = JSON.parse(stripJsonc(readFileSync(wranglerPath, 'utf8')));
  } catch (err) {
    console.error('✗ build-env check: wrangler.jsonc does not parse:', err.message);
    process.exit(1);
  }

  const guard = inspectWranglerVars(wrangler.vars);
  if (!guard.valid) {
    console.error('✗ build-env check: SECURITY VIOLATION in wrangler.jsonc `vars`:');
    for (const err of guard.errors) {
      console.error(`    - ${err}`);
    }
    console.error('\n  Secrets must NEVER be committed to wrangler.jsonc vars.');
    console.error('  Use Cloudflare Worker Secrets (scripts/cf-secrets.mjs) or .dev.vars for local dev.\n');
    process.exit(1);
  }

  const publicVars = Object.entries(wrangler.vars || {}).filter(
    ([k, v]) => k !== '_comment' && typeof v === 'string' && v,
  );

  if (existsSync(ENV_LOCAL)) {
    console.log('○ build-env: .env.local present — it takes precedence, not writing .env.production');
  } else if (publicVars.length > 0) {
    const lines = [
      '# GENERATED by scripts/check-build-env.mjs from wrangler.jsonc `vars`.',
      '# Do not edit; change wrangler.jsonc. Gitignored by design.',
      ...publicVars.map(([k, v]) => `${k}=${v}`),
      '',
    ];
    writeFileSync(ENV_PROD, lines.join('\n'));
    injected = publicVars.length;
    console.log(`○ build-env: wrote ${injected} public var(s) to .env.production from wrangler.jsonc`);
  }
}

// ── 2. Validate ─────────────────────────────────────────────────────────────
// Resolve each required var from (in order): the real environment, an existing
// .env.production, or wrangler.jsonc. What matters is that the BUILD will see a
// value — not that this process happens to have one in process.env.
function resolve(key) {
  if (process.env[key]) return process.env[key];
  if (existsSync(ENV_PROD)) {
    for (const line of readFileSync(ENV_PROD, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] === key && m[2]) return m[2].replace(/^["']|["']$/g, '');
    }
  }
  if (existsSync(wranglerPath)) {
    try {
      const w = JSON.parse(stripJsonc(readFileSync(wranglerPath, 'utf8')));
      if (w.vars && typeof w.vars[key] === 'string' && w.vars[key]) return w.vars[key];
    } catch { /* reported above */ }
  }
  return undefined;
}

const required = referencedVars();
const missing = [];
for (const key of required) {
  if (!resolve(key)) missing.push([key, 'read by the app but not resolvable at build time']);
}

if (missing.length > 0) {
  console.error('✗ build-env check: required NEXT_PUBLIC_* variables are missing\n');
  for (const [key, why] of missing) {
    console.error(`    ${key}`);
    console.error(`      ${why}`);
  }
  console.error('\n  These are inlined at build time, so a missing value is baked into the');
  console.error('  bundle and cannot be fixed without a rebuild. Deploying anyway produces a');
  console.error('  silently broken site — no wallet, no database.');
  console.error('\n  Fix: add them to the `vars` block of wrangler.jsonc (they are NEXT_PUBLIC_*,');
  console.error('  i.e. already public in the client bundle), or to the Cloudflare BUILD');
  console.error('  variables — Workers & Pages → ludo-base → Settings → Build → Variables and');
  console.error('  secrets. Runtime production variables do NOT reach the build.');
  console.error('\n  Escape hatch: SKIP_ENV_CHECK=1.');
  process.exit(1);
}

console.log(`✓ build-env check clean (${required.length} required NEXT_PUBLIC_* vars present)`);
