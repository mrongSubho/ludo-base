# Ludo 3077 Mainnet Readiness & Architecture Hardening Plan (Waves 6–10)

> **Scope:** Implementation plan for architectural Items #2–#9 (excluding onchain key/governance rotation, which is tracked separately in [onchain-governance-key-isolation-plan.md](file:///Users/mrongsubho/Documents/Termninal/ludo-base/onchain-governance-key-isolation-plan.md)).
>
> **Locked Architecture Decisions:**
> 1. **CSP & Static Layout Caching:** Retain `'unsafe-inline'` in `script-src` alongside an inline pre-paint boot `<script>` so static edge caching works without FOUC; deploy CSP `Report-Only` + `/api/csp-report` telemetry first, then enforce.
> 2. **Worker & Solvency Alerting:** Route operational alerts and hourly solvency drift reports to **Sentry + optional Discord/Slack webhook** (`OPS_ALERT_WEBHOOK_URL`).
> 3. **Monolith Decomposition Scope:** Execute **all 4** next-tier splits (`lib/clan/clanService.ts`, `ActivityFeed.tsx`, `Board.tsx`, `GameLobby.tsx`).

---

## Wave Execution Sequence

| Wave | Focus Area | Backlog Items | Key Outcomes |
|---|---|---|---|
| **Wave 6** | CI/CD Hardening, Pinned `tsx`, & Engine Deduplication | #2, #7 | Zero unpinned `npx --yes tsx` network pulls; complete CI workflow (`build`, `type-scale`, `no-p2p`, `drift`); single engine source of truth (`lib/engine/core.ts`) |
| **Wave 7** | Edge Security Consolidation: Rate Limits, CSP Telemetry & Legacy Cleanup | #4, #5 | Eliminate duplicate DO + native throttling; fix `notifyRoomLobbySync()` bug; remove stale `ludo-edge-server.onrender.com`; launch `/api/csp-report` → enforce CSP |
| **Wave 8** | `MatchRoom` Hot-Path Decoupling (SQLite WAL + Async Postgres Checkpoints) | #3 | Non-blocking interactive turns via DO SQLite WAL; new batched `match_commit_checkpoint` RPC; synchronous barriers preserved at start/win/abort |
| **Wave 9** | Frontend Shell De-bloating, OnchainKit Removal & Env-Driven Chain Config | #6, #9 (chain) | Drop `@coinbase/onchainkit`; split global vs arena providers; remove root `cookies()` SSR lock; parameterize `NEXT_PUBLIC_CHAIN_ID` (`84532` / `8453`) across all 15+ files |
| **Wave 10** | Operational Alerting + Solvency Check, Zod Validation, `app_sessions` Sunset & Monolith Splits | #8, #9 (ops) | `src/opsAlert.ts` + hourly `src/solvencyCheck.ts`; runtime Zod schemas across 79 routes; retire legacy `app_sessions` reads; decompose all 4 remaining >1.2k LOC monoliths |

---

## Wave 6 — CI/CD Pipeline, Pinned `tsx`, & Engine Deduplication (Items #2 & #7)

### 6.1 Pin `tsx` Locally & Remove Runtime `npx --yes` Pulls
- **Files:** [package.json](file:///Users/mrongsubho/Documents/Termninal/ludo-base/package.json), `package-lock.json`, [ci.yml](file:///Users/mrongsubho/Documents/Termninal/ludo-base/.github/workflows/ci.yml)
- **Tasks:**
  1. Install pinned `tsx` into `devDependencies` (`npm install --save-dev --save-exact tsx`).
  2. Replace all `npx --yes tsx` invocations across [package.json:19-69](file:///Users/mrongsubho/Documents/Termninal/ludo-base/package.json#L19) and [ci.yml:168](file:///Users/mrongsubho/Documents/Termninal/ludo-base/.github/workflows/ci.yml#L168) with `tsx` (resolves deterministically from `node_modules/.bin/tsx` offline and in CI).

### 6.2 Harden [ci.yml](file:///Users/mrongsubho/Documents/Termninal/ludo-base/.github/workflows/ci.yml)
- **Tasks:**
  1. Remove redundant individual test steps in `engine-tests` (`test:golden`, `test:engine-diff`, `test:engine-core`, `test:netcode`, `test:protocol`, `test:hooks`) already covered by `npm test`, after verifying every script appears in `package.json`'s `"test"` list.
  2. Add missing static gates to CI:
     - `npm run check:type-scale`
     - `npm run check:no-p2p`
     - `npm run check:drift`
  3. Split Foundry contract tests (`forge test --root contracts`) into an independent `contracts` job so contract feedback runs in parallel with Postgres 17 integration tests.
  4. Add a `build` job running `npm run build` (`check-build-env.mjs` + `next build --webpack`) and `npx opennextjs-cloudflare build` / `wrangler deploy --dry-run` to ensure both Next.js and Cloudflare Worker (`MatchRoom` + `RateLimitDO`) bundles remain green on every PR.
  5. Configure GitHub branch protection on `main` requiring: `contracts`, `engine-tests`, `typecheck`, `lint`, `auth-gate`, and `build`.

### 6.3 Deduplicate `src/room/engine.ts` → Direct Import of `lib/engine/core.ts`
- **Files:**
  - Delete: [src/room/engine.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/engine.ts) and `scripts/sync-edge-engine.mjs`
  - Convert [scripts/check-edge-engine.mjs](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/check-edge-engine.mjs) into a structural gate verifying `src/room/engine.ts` does not exist and all `src/room/*` files import `lib/engine/core`.
  - Update imports (`'./engine'` → `'../../lib/engine/core'`) in [MatchRoomCore.ts:65](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/MatchRoomCore.ts#L65), [roomTimers.ts:5](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/roomTimers.ts#L5), [roomAfkPolicy.ts:8](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/roomAfkPolicy.ts#L8), [roomTypes.ts:6](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/roomTypes.ts#L6), [roomSocial.ts:8](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/roomSocial.ts#L8).
  - Update test references in [room-lifecycle.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/room-lifecycle.test.ts) and [check-drift.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/check-drift.test.ts); remove obsolete `sync:engine` script from [package.json](file:///Users/mrongsubho/Documents/Termninal/ludo-base/package.json) and update [AGENTS.md](file:///Users/mrongsubho/Documents/Termninal/ludo-base/AGENTS.md).
- **Verify:** `npm test && npm run check:engine && npm run typecheck && npm run lint && npm run build && npx opennextjs-cloudflare build`.

---

## Wave 7 — Edge Rate-Limit Consolidation, CSP Telemetry & Stale Edge Cleanup (Items #4 & #5)

### 7.1 Single Source of Truth for Rate Limiting
- **Problem verified:** [src/worker.ts:59](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/worker.ts#L59) enforces a flat `30 req / 60s` DO check using [reconciler.ts:24-38](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/reconciler.ts#L24-L38), overriding per-route budgets in [lib/rateLimitRoutes.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/rateLimitRoutes.ts) (e.g., capping `/api/messages` at 30 instead of 60 and double-charging `/api/matchmaking/join` with both a DO round-trip and `RL_MUT10`).
- **Tasks:**
  1. Add `tier: 'memory' | 'native' | 'strict_do'` to `LimitRule` in [lib/rateLimitRoutes.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/rateLimitRoutes.ts):
     - **`strict_do` (Durable Object consistency):** Security-critical auth & onchain/escrow mutations only (`auth/challenge`, `auth/verify`, `siwe/verify`, `chips/settle/propose`, `chips/settle/relay`, `vault`, `missions/daily-bonus`, `clans/claims`, `clans/war/buyin`, `match/start`).
     - **`native` (Cloudflare `RL_MUT*` bindings + in-process Map pre-filter):** `lobby/*`, `matchmaking/*`, `messages`, `live-chat`, `clans`, `clans/action`, `clans/chat`, `clans/war/board`, `clans/war/fixture`, `clans/war/notice`, `social/moderation`, `spectator-bets`, `compliance/consent`, `matches/sync-confirm`, `live-arena/power4p`.
     - **`memory` (per-isolate Map only):** Anonymous GET endpoints (`farcaster`, `activity`, `friends`, `activities`, `predictors/board`, `presence*`, `geo`, `config`, etc.).
  2. Replace `shouldEdgeRateLimitMutation` in [src/reconciler.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/reconciler.ts) with `edgeRateLimitRuleFor(method, pathname)` reading directly from `lib/rateLimitRoutes.ts` (`ruleFor` / `ruleAppliesTo`) and matching **only** `tier === 'strict_do'`.
  3. Update [src/worker.ts:41-76](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/worker.ts#L41-L76) to pass the route's exact `rule.limit` and `rule.windowMs` into `RateLimitDO.check()`.
  4. Update [middleware.ts:68-100](file:///Users/mrongsubho/Documents/Termninal/ludo-base/middleware.ts#L68-L100) to skip `checkNativeRateLimit()` when `rule.tier === 'strict_do'` (retaining only the local Map fallback if `RateLimitDO` fails open) so no route is double-counted across both `RateLimitDO` and `RL_MUT*`.
  5. Update [scripts/s6-ops-reconciler.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/s6-ops-reconciler.test.ts) and [scripts/rate-limit.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/rate-limit.test.ts) to pin zero overlap between `strict_do` and `RL_MUT*` bindings and preserve `NEVER_LIMIT` exemptions.

### 7.2 Fix `notifyRoomLobbySync()` & Remove Retired Edge Server URL
- **Bug verified:** [lib/lobby/lobbyServer.ts:48-59](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/lobby/lobbyServer.ts#L48-L59) falls back to `NEXT_PUBLIC_EDGE_SERVER_URL`, which in [wrangler.jsonc:102](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc#L102) points to the retired `wss://ludo-edge-server.onrender.com`.
- **Tasks:**
  1. Update `notifyRoomLobbySync(matchId)` in [lib/lobby/lobbyServer.ts:65-84](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/lobby/lobbyServer.ts#L65-L84) to invoke the Cloudflare `MATCH_ROOM` DO binding directly via `getCloudflareContext({ async: true }).env.MATCH_ROOM`, falling back to `NEXT_PUBLIC_ROOM_WS_URL` / local dev origin only outside Cloudflare Workers.
  2. Remove `NEXT_PUBLIC_EDGE_SERVER_URL` from [wrangler.jsonc:102](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc#L102) and regenerate [src/cloudflare-env.d.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/cloudflare-env.d.ts); prune `wss://ludo-edge-server.onrender.com` from `connect-src` in [next.config.ts:103](file:///Users/mrongsubho/Documents/Termninal/ludo-base/next.config.ts#L103) and update [scripts/wrangler-guard.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/wrangler-guard.test.ts).

### 7.3 Phased CSP Violation Telemetry → Enforcement
- **Tasks:**
  1. Create `app/api/csp-report/route.ts` accepting `application/csp-report` and `application/reports+json` (strict 8 KB body limit, strip query params/tokens from URIs, log/forward anonymized directive violations via `lib/telemetrySentry.ts`). Register in [lib/rateLimitRoutes.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/rateLimitRoutes.ts) (`30/60s` `native` `RL_MUT30`) and `scripts/check-routes.mjs`.
  2. Update [next.config.ts:94-111](file:///Users/mrongsubho/Documents/Termninal/ludo-base/next.config.ts#L94-L111):
     - Add `Reporting-Endpoints: csp-endpoint="/api/csp-report"`.
     - Append `report-uri /api/csp-report; report-to csp-endpoint` to `Content-Security-Policy-Report-Only`.
     - Keep `'unsafe-inline'` in `script-src` + `style-src` per Decision #1 so Wave 9 static layout caching remains edge-cacheable.
  3. Audit `Permissions-Policy: camera=()` vs `html5-qrcode` QR scanner usage before enforcing (change to `camera=(self)` if in-app QR scanning is active).
  4. **7-Day Bake & Cutover:** Monitor `play.ludobase.live` across Warpcast, Coinbase App, Base App, MetaMask, and WalletConnect for 7 days; once zero false-positive violations remain, switch header key from `Content-Security-Policy-Report-Only` to enforcing `Content-Security-Policy` (keeping `report-uri` / `report-to` active).
- **Verify:** `npm run check:routes && npm run check:wrangler-guard && npm test`.

---

## Wave 8 — `MatchRoom` DO Hot-Path Decoupling (Item #3)

### Core Architecture
`MatchRoom` is configured as a durable SQLite-backed DO (`new_sqlite_classes: ["MatchRoom"]` in [wrangler.jsonc:38-45](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc#L38-L45)). Instead of blocking every roll/move inside `enqueueMutation` on up to 3 PostgREST retries ([roomPersistence.ts:24-85](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/roomPersistence.ts#L24-L85)), use DO storage as the synchronous hot WAL during active turns and flush batched checkpoints asynchronously to Postgres.

### 8.1 Batched Checkpoint SQL RPC
- **New Migration:** `supabase/migrations/202612XX_match_commit_checkpoint.sql` (plus `types/database.types.ts` regeneration).
- **Contract:**
  - `public.match_commit_checkpoint(p_match_id uuid, p_expected_seq integer, p_target_seq integer, p_new_state jsonb, p_events jsonb DEFAULT '[]'::jsonb) RETURNS jsonb` (`SECURITY DEFINER`, `SET search_path = public`, `service_role` execute grant only).
  - Inside `SELECT ... FROM public.match_states WHERE match_id = p_match_id FOR UPDATE`:
    - Idempotent skip if `p_target_seq <= v_cur_seq` (`{ ok: true, seq: v_cur_seq, already_committed: true }`).
    - Compare `v_cur_seq <> p_expected_seq` → return `STALE_SEQ` with server state.
    - Update `match_states` to `(p_new_state, p_target_seq, now())`.
    - Insert all `{ seq, event_type, payload }` items from `p_events` into `match_room_events` ordered by `seq`.

### 8.2 DO Write-Ahead Log & Single-Flight Flusher (`src/room/roomWal.ts` + [MatchRoomCore.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/MatchRoomCore.ts))
- **DO Storage Schema (atomic single `ctx.storage.put` batch):**
  - `state`, `seq`, `timerHeap`, `persistedSeq`, `walQueue` (array of `{ seq, eventType, payload }`, max 100 entries).
- **Durability Classification inside `applyNewState()`:**
  1. **Hot Path (non-terminal roll, move, power, AFK step, non-terminal turn timeout):**
     - Write `{ state, seq, timerHeap, walQueue }` atomically to DO storage (`~1–3ms`).
     - Immediately broadcast `delta`/`state` frames + `lastIntentId` ack to connected sockets.
     - Enqueue coalesced background flush (`flushAfterMs = 1500` or immediately when `walQueue.length >= 6`) via `scheduleCheckpointFlush()`, backed by a `checkpoint_flush` timer entry in [roomTimers.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/roomTimers.ts) + `ctx.waitUntil` (via optional `scheduleWork` hook passed from [MatchRoom.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/MatchRoom.ts)).
  2. **Synchronous Barrier (blocking flush required before ack/next step):**
     - `server_seeded` bootstrap (`seq = 0`)
     - Terminal win (`this.isFinishedState(this.state)` — `match_states.state.winner` MUST be durable in Postgres before clients see game-over UI and call `/api/match/record` or `/api/chips/settle/propose`)
     - `match_aborted` (before `invokeVaultRefundInPostgres`)
     - Backpressure guard: if `walQueue.length >= 100` (prolonged Postgres outage), block synchronously before accepting further turns.
- **Cold Wake, Failure Recovery & Spectator Read Parity:**
  - Single-flight lock (`flushInFlight`) ensures two concurrent `match_commit_checkpoint` HTTP calls can never race on `p_expected_seq`.
  - On DO wake (`ensureInitialized()`): when `storedSeq > postgresSeq`, trust DO storage and immediately schedule WAL drain to Postgres.
  - On repeated transient flush failure: preserve `walQueue`, exponential backoff alarm (`2s → 5s → 15s → 30s`), and emit critical ops alert after ≥3 consecutive failures (wired in Wave 10).
  - Ensure `/api/match/state` ([app/api/match/state/route.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/api/match/state/route.ts)) queries active match state from the DO (`MATCH_ROOM` `/api/room/:matchId/info`) before falling back to `match_states` so hard reloads/late spectators see zero checkpoint lag.
- **Verify:**
  - New `scripts/room-wal-checkpoint.test.ts`: simulates 500ms PostgREST delay + transient 503 + crash recovery; asserts non-blocking turn ack, coalesced batched RPC call, terminal win synchronous guarantee, and `check:schema` Postgres 17 RPC invariants.

---

## Wave 9 — Frontend Shell De-bloating, OnchainKit Removal & Env-Driven Chain Config (Items #6 & #9-chain)

### 9.1 Replace `@coinbase/onchainkit` with Lightweight Viem Identity Resolution
- **Files:** New `hooks/useOnchainIdentity.ts`, [ProfileSyncer.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/components/ProfileSyncer.tsx), [Providers.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/Providers.tsx), [package.json](file:///Users/mrongsubho/Documents/Termninal/ludo-base/package.json), [wrangler.jsonc](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc), [src/cloudflare-env.d.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/cloudflare-env.d.ts)
- **Tasks:**
  1. Build `hooks/useOnchainIdentity(address, enabled)` using `viem` (`createPublicClient` + `useQuery` with `staleTime: 24h`, `retry: 0`) to resolve Basename / ENS name & avatar **only** when Farcaster SDK & Neynar lookups both yield nothing (`!fcName && !neynarName`).
  2. Switch [ProfileSyncer.tsx:6,13-14](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/components/ProfileSyncer.tsx#L6) to `useOnchainIdentity`.
  3. Remove `OnchainKitProvider` from [Providers.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/Providers.tsx), uninstall `@coinbase/onchainkit` from `package.json`, and remove `NEXT_PUBLIC_ONCHAINKIT_API_KEY` from `wrangler.jsonc`.

### 9.2 Split Global vs. Arena Provider Tree & Configure `QueryClient`
- **Files:** [Providers.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/Providers.tsx), new `app/components/ArenaProviders.tsx`, [app/page.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/page.tsx)
- **Tasks:**
  1. Move `new QueryClient(...)` into `useState` inside [Providers.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/Providers.tsx) with explicit defaults (`staleTime: 30_000`, `gcTime: 5 * 60_000`, `retry: 1`, `refetchOnWindowFocus: false`).
  2. Keep **Global Root Shell (`Providers.tsx`)** minimal: `MotionConfig` → `WagmiProvider` → `QueryClientProvider` → `CdpAuthProvider` → `ToastProvider` → `{children}` (still installs `installWagmiConnectorGuards` + `installBrowserWindowGuard` at module/mount so Universal Dual-Modal Wallet Guard never weakens).
  3. Extract `FrameProvider`, `GameDataProvider`, `TeamUpProvider`, `ProfileSyncer`, `NetworkAutoSwitcher`, `InviteNotification`, `BootLock`, `GlobalSignWaitModal` into `app/components/ArenaProviders.tsx` wrapping [app/page.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/page.tsx) (and `/wc`), keeping static/utility routes (`/about`, `/privacy`, `/terms`, `/burn`) free of realtime match & social subscriptions.

### 9.3 Remove Root `cookies()` Call to Unlock Static Edge Caching
- **Files:** [app/layout.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/layout.tsx), [next.config.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/next.config.ts)
- **Tasks:**
  1. Delete `await cookies()` from [app/layout.tsx:5,58-81](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/layout.tsx#L5).
  2. Render safe defaults (`theme-3077 token-style-orb`) on `<body>` and inject a small synchronous inline pre-paint `<script>` inside `<head>` that parses `document.cookie` (`ludo-theme`, `token-style`, `ludo-motion`, including legacy `'retro'|'dark'|'ui'` and `'light'|'porcelain'` migrations) and reconciles `document.body.className` before first paint (Decision #1: compatible with `'unsafe-inline'` `script-src`).
  3. Update [next.config.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/next.config.ts) headers so static routes (`/about`, `/privacy`, `/terms`) allow edge caching while `/` preserves `no-store` for Farcaster/Coinbase webview freshness.

### 9.4 Environment-Driven Chain Configuration (`NEXT_PUBLIC_CHAIN_ID`) (Item #9-chain)
- **Files:** [lib/chains.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/chains.ts), [lib/chips.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/chips.ts), [lib/configRegistry.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/configRegistry.ts), [app/Providers.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/Providers.tsx), `scripts/check-build-env.mjs`, [wrangler.jsonc](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc), plus all 15 hardcoded `baseSepolia` files (`LudoWalletModal.tsx`, `NetworkAutoSwitcher.tsx`, `app/api/missions/daily-bonus/route.ts`, `lib/clan/clanService.ts`, `lib/clan/clanScorer.ts`, `lib/missionSystem.ts`, `lib/missionOracle.ts`, `lib/txSimulator.ts`, `lib/onchainReceipt.ts`, `hooks/useChipsBalance.ts`, `hooks/useChipsAllowance.ts`, `hooks/useWalletActivity.ts`, `lib/rpcTransport.ts`, `lib/poolAuthority.ts`, `hooks/useCdpParentSigner.ts`).
- **Tasks:**
  1. Update [lib/chains.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/chains.ts) to read `process.env.NEXT_PUBLIC_CHAIN_ID` (defaulting to `84532`, throwing on any value other than `'8453'` or `'84532'`), exporting `ACTIVE_CHAIN_ID`, `ACTIVE_CHAIN` (`base` vs `baseSepolia`), `ACTIVE_CHAIN_NAME`, `IS_MAINNET`, `SUPPORTED_CHAIN_IDS = [ACTIVE_CHAIN_ID] as const`, and `DEFAULT_CHAIN_ID = ACTIVE_CHAIN_ID`. Keep single-chain signature isolation active per deployment.
  2. In [lib/chips.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/chips.ts): fail closed (`undefined`) when `IS_MAINNET === true` if any `NEXT_PUBLIC_*_ADDRESS` env var is missing so Mainnet builds can never fall back to Sepolia contract addresses.
  3. Replace all direct `baseSepolia` imports across the 15 consumer files with `ACTIVE_CHAIN` / `ACTIVE_CHAIN_ID` from `@/lib/chains`.
  4. Add `"NEXT_PUBLIC_CHAIN_ID": "84532"` to [wrangler.jsonc](file:///Users/mrongsubho/Documents/Termninal/ludo-base/wrangler.jsonc), extend `scripts/check-build-env.mjs` to require all contract addresses when `NEXT_PUBLIC_CHAIN_ID=8453`, and expand [scripts/chain-gate.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/chain-gate.test.ts) to verify both `84532` and `8453` isolation.
- **Verify:** Confirm `/about`, `/privacy`, `/terms` build as `○ (Static)` in `npm run build`; compare gzip/first-load JS size vs Wave 5 baseline; pass `npm run typecheck && npm run lint && npm test` and `NEXT_PUBLIC_CHAIN_ID=8453 npx tsx --test scripts/chain-gate.test.ts`.

---

## Wave 10 — Operational Alerting & Solvency, Zod Validation, `app_sessions` Sunset & Monolith Splits (Items #8 & #9-ops)

### 10.1 Worker Operational Alerting & Hourly Solvency Check (Decision #2)
- **Files:** New `src/opsAlert.ts`, new `src/solvencyCheck.ts`, new migration `supabase/migrations/202612XX_solvency_snapshot.sql`, [src/reconciler.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/reconciler.ts), [src/room/MatchRoomCore.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/src/room/MatchRoomCore.ts), [scripts/cf-secrets.mjs](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/cf-secrets.mjs), [scripts/s6-ops-reconciler.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/s6-ops-reconciler.test.ts)
- **Tasks:**
  1. **Dual-Sink Alerter (`src/opsAlert.ts`):**
     - Dispatch alerts simultaneously to **Sentry** (via [lib/telemetrySentry.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/telemetrySentry.ts) `createSentryTransport` when `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` is present) and optional **Discord/Slack webhook** (`env.OPS_ALERT_WEBHOOK_URL`, formatting clean blocks/embeds compatible with both webhook styles).
     - Cooldown deduplication (`CONFIG_KV` or isolate map, 5-minute TTL per `(scope, detailKey)`) to prevent alert storms during upstream outages.
  2. **Runtime Alert Hooks:**
     - Emit `critical` on `cron_reconcile_error` and `COMMIT_FAILED` / ≥3 consecutive DO WAL flush failures.
     - Emit `warning` on `dead_lettered_outbox > 0` or any hourly retention RPC failure.
  3. **Hourly Onchain-vs-Postgres Solvency Check (`src/solvencyCheck.ts` triggered in `0 * * * *` cron):**
     - Add read-only Postgres RPC `public.solvency_snapshot()` (`service_role` only) returning aggregated active/unclaimed liability sums for `ArenaVault`, `ClanClaim`, and `MatchPool`.
     - Query Base RPC (`ACTIVE_CHAIN_ID`) for live balances & onchain liability buckets:
       - `ArenaVault`: `CHIPS.balanceOf(ArenaVault) >= accruedRake + pgVaultLiabilities`
       - `ClanClaim`: `CHIPS.balanceOf(ClanClaim) >= totalActiveWarEscrow + totalClanTreasury + totalSettledWarClaimPool + vaultReserveBalance` AND `totalClanTreasury >= pgSumClanTreasuries`
       - `MatchPool`: `CHIPS.balanceOf(MatchPool) >= pgUnclaimedAndLockedMatchPools`
       - `MissionSystem`: `CHIPS.balanceOf(MissionSystem) >= minReserve` (plus low-reserve warning if `< lowWaterThreshold`)
     - Trigger `critical` `P0_SOLVENCY_DRIFT` alert with exact contract/Postgres deltas on any shortfall.
  4. Add optional `OPS_ALERT_WEBHOOK_URL` validation/support to [scripts/cf-secrets.mjs](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/cf-secrets.mjs) and add comprehensive unit tests in [scripts/s6-ops-reconciler.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/s6-ops-reconciler.test.ts).

### 10.2 Standardized Zod Request Validation Across All 79 API Routes
- **Files:** [package.json](file:///Users/mrongsubho/Documents/Termninal/ludo-base/package.json), new `lib/apiValidation.ts`, `app/api/**/route.ts`, `scripts/check-routes.mjs`
- **Tasks:**
  1. Promote `"zod": "^4.6.5"` from `devDependencies` to `dependencies` in [package.json](file:///Users/mrongsubho/Documents/Termninal/ludo-base/package.json).
  2. Create `lib/apiValidation.ts` with shared schemas (`walletAddressSchema`, `uuidSchema`, `roomCodeSchema`, `positiveBigIntStringSchema`, `chainIdSchema`) and `parseJsonBody(req, schema, { maxBytes })` returning consistent `400 { error, code: 'VALIDATION_ERROR' | 'INVALID_JSON', issues }`.
  3. Migrate routes in 3 ordered batches:
     - **Batch 1 (Auth & Economy):** `/api/auth/*`, `/api/siwe/verify`, `/api/chips/*`, `/api/vault`, `/api/marketplace/purchase`, `/api/missions/*`, `/api/onboarding/*`, `/api/spectator-bets`.
     - **Batch 2 (Match, Lobby, Matchmaking & Clans):** `/api/lobby/*`, `/api/matchmaking/*`, `/api/match/*`, `/api/matches/*`, `/api/clans/*`.
     - **Batch 3 (Social, Profile, Push & Ops):** `/api/messages`, `/api/live-chat`, `/api/social/*`, `/api/profile/*`, `/api/friendships`, `/api/push/*`, `/api/feedback`, `/api/compliance/consent`, `/api/wallet-links`, `/api/csp-report`.
  4. Update `scripts/check-routes.mjs` to ensure every mutating route either uses `parseJsonBody` or declares an explicit raw/empty-body exemption (`auth/logout`, `galxe/callback`).

### 10.3 Sunset Legacy `app_sessions` Dual-Read Fallback
- **Pre-Flight Check:** Confirm zero active unexpired `app_sessions` rows in production (`SELECT count(*) FROM public.app_sessions WHERE revoked_at IS NULL AND expires_at > now()` == `0`).
- **Files:** [lib/serverAuth.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/serverAuth.ts), [lib/sessionV2.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/sessionV2.ts), [app/api/siwe/verify/route.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/api/siwe/verify/route.ts), [scripts/server-authority.test.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/scripts/server-authority.test.ts), `scripts/session-v2.test.ts`
- **Tasks:** Remove `app_sessions` read/nonce/revoke paths from `requireSession`, `requireAppSession`, `issueMatchSession`, `revokeSession`, and `/api/siwe/verify`, and update tests to enforce Session v2-only verification.

### 10.4 Decompose All 4 Remaining Monolith Hotspots (Decision #3)
Execute one target per PR/commit with full static gates (`check:motion`, `check:img`, `check:type-scale`, `typecheck`, `lint`, `npm test`, `build`) verified after each:

1. **[lib/clan/clanService.ts](file:///Users/mrongsubho/Documents/Termninal/ludo-base/lib/clan/clanService.ts) (1,864 LOC):**
   - Split into domain modules under `lib/clan/`: `clanCoreService.ts`, `clanMembershipService.ts`, `clanTreasuryService.ts`, `clanMissionsService.ts`.
   - Retain `lib/clan/clanService.ts` as a thin re-export facade so API routes require zero churn.
2. **[app/components/ActivityFeed.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/components/ActivityFeed.tsx) (1,629 LOC):**
   - Extract `app/components/activity/`: `activityTypes.ts`, `ActivityRow.tsx`, `MatchHistoryTab.tsx`, `WalletActivityTab.tsx`, `ActivityFilters.tsx`.
3. **[app/components/Board.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/components/Board.tsx) (1,423 LOC):**
   - Extract into existing `app/components/board/`: `BoardHudOverlay.tsx`, `BoardPowerDock.tsx`, `BoardTurnController.tsx`, `BoardResultOverlay.tsx` (preserving GSAP FLIP refs and compositor/reduced-motion gates).
4. **[app/components/GameLobby.tsx](file:///Users/mrongsubho/Documents/Termninal/ludo-base/app/components/GameLobby.tsx) (1,295 LOC):**
   - Extract under `app/components/lobby/` and `hooks/useLobbyLaunch.ts`: mode-deck selector wrapper, entry-fee drawer/knob integration, launch coordinator, and footer navigation shell.

---

## Global Verification & Stop Conditions

- **After Every Wave:** Run `npm run check:routes && npm run check:rls && npm run check:schema && npm run check:motion && npm run check:img && npm run check:type-scale && npm run check:wrangler-guard && npm run typecheck && npm run lint && npm test && npm run build`.
- **Re-Plan Immediately If:**
  - `lib/engine/core.ts` drags Node-only dependencies into `opennextjs-cloudflare build` during Wave 6.3.
  - CSP report-only monitoring reveals third-party wallet/Farcaster scripts requiring dynamic eval/host policies not cleanly allowlistable.
  - Any Postgres trigger/consumer relies on per-seq single-row updates rather than batched `match_commit_checkpoint` commits in Wave 8.
  - Production `app_sessions` still has active sessions when Wave 10.3 is reached.
