# ADR-003: Server-Owned Matchmaking, Unified Lobby Formation, and P2P Removal (Phase S0)

## Status
**S0 Complete (Architecture & Truth Audit)** — ready for S1–S6 staged implementation.  
Canonical plan: `docs/planning/MATCHMAKING_SYSTEM_README.md` (currently staged on worktree `mrongsubho-matchmaking-system-research`).

---

## 1. Truth Audit: Implementation Record vs. Runtime Reality

`docs/ops/IMPLEMENTATION_RECORD.md` records **Server-Owned Lobby Migration (S0–S5)** as `PASS` and states that PeerJS formation is retired (`2026-10-22`), while also listing open items (`TU-3`, `TU-4`, `TU-5`, `SA-1`, `SA-3`, `SA-4`, `SA-5`). Inspection of current source shows that gameplay authority has migrated to `MatchRoomCore` when the WebSocket is connected, **but formation, fallback gameplay, and auxiliary PeerJS surfaces remain live and load-bearing**:

| Claimed Retired / Migrated | Observed Runtime Reality | Evidence |
|---|---|---|
| PeerJS lobby formation retired | Active `hostGame`, `joinGame`, `initQuickLobby`, `hostQuickLobby`, and `LOBBY_SYNC`/`SYNC_PROFILE` flows still create PeerJS peers and host-owned `LobbyState` slots. | `hooks/TeamUpContext.tsx`, `hooks/useLobbyManager.ts`, `app/components/GameLobby.tsx`, `app/components/InviteNotification.tsx`, `app/components/ClanPanel.tsx`, `app/page.tsx` |
| Static gate prevents P2P formation | `scripts/check-no-p2p-formation.mjs` bans only 3 identifiers (`seatGuestPlayer`, `JOIN_REQUEST`, `resolveRoomHost` in client files) while `app/api/lobby/join/route.ts` still defines `resolveRoomHost` and 20+ modules import `peerjs` or invoke `hostGame`/`joinGame`. | `scripts/check-no-p2p-formation.mjs`, `app/api/lobby/join/route.ts` |
| Room-only online gameplay | `lib/netcode/authorityGate.ts` (`resolveMatchAuthorityMode`) returns `'p2p'` whenever `matchId` is set and `roomAuthority` is false; `hooks/useGameActions.ts` dispatches `sendIntent(...)` under `matchAuthorityMode === 'p2p'`. | `lib/netcode/authorityGate.ts:87-105`, `hooks/useGameActions.ts:465-466,847-848` |
| Edge legacy search removed (MM-5) | `QuickMatchPanel.tsx` wraps paid searches in `<TeamUpWrapper>`, whose `useCompetitiveConnection()` hook dials `NEXT_PUBLIC_EDGE_SERVER_URL`, degrades to fake `fallback_${Date.now()}` (`validation_token: 'fallback_token'`), and initializes `new PeerJSGameplay()`. | `app/components/QuickMatchPanel.tsx:472`, `app/components/TeamUp/TeamUpWrapper.tsx:56-61`, `hooks/useCompetitiveConnection.ts`, `lib/teamup/fallback-connection.ts`, `lib/teamup/peerjs-gameplay.ts` |
| Single atomic match/seat writer | `app/api/match/start/route.ts` ignores `assignAndPersistSeats` and `commitMatchStakes` errors (`try/catch` + `console.warn`); `app/api/matchmaking/backfill-bots/route.ts` executes 3 separate DB writes (`matches`, `match_seats`, `matchmaking_queue`). | `app/api/match/start/route.ts:178-250`, `app/api/matchmaking/backfill-bots/route.ts:123-170` |
| Paid/free matchmaking isolation | `widenWagerBand(500)` in `hooks/useMatchmaking.ts` steps to `min: 0`; `QuickMatchPanel.handleExpandWager('any')` expands to `{ min: 0, max: undefined }` without releasing `qm:<wallet>`; and `join_matchmaking_hybrid` (`202611270001`) checks only `p_wager_min`/`p_wager_max` without isolating `wager = 0` from `wager > 0` or checking candidate bounds. | `hooks/useMatchmaking.ts:25-32`, `app/components/QuickMatchPanel.tsx:356-360`, `supabase/migrations/202611270001_wave4_matchmaking_and_seat_kind.sql:217-218` |

---

## 2. Locked Architecture & Key Decisions (Closing S0 Ambiguities)

### 2.1 Primary Lifecycle Aggregate: Extend `matches` (Do Not Create `match_lobbies`)
- **Decision:** Represent **all** online matches and forming TeamUp/Clan-War lobbies as rows in `public.matches` (plus child rows in `public.match_seats` and `public.match_states`), rather than introducing a parallel `public.match_lobbies` table.
- **Rationale:**
  1. `matches.id` (`uuid`) is already the Cloudflare Durable Object key (`env.MATCH_ROOM.idFromName(matchId)` in `src/worker.ts`), the FK target of `match_seats`, `match_states`, `match_room_events`, `sessions.match_id`, `arena_match_stakes.match_id`, and `GET /api/matches/active`.
  2. Avoiding a second mutable roster/lifecycle table guarantees **one canonical `match_id`, one seat table (`match_seats`), and zero lobby→match promotion split-brain**.
  3. Additive columns on `matches` (`lifecycle_status`, `version`, `origin`, `join_policy`, `entry_fee`, `room_owner`, `join_deadline_at`, `expires_at`) and on `match_seats` (`seat_status`, `joined_at`, `ready_at`, `invite_id`) give full state-machine control.

### 2.2 Locked Decision: Direct Message (DM) Transport (Retire `usePeerChat` & `peerjs`)
- **Decision:** Keep ECDH P-256 non-extractable Identity Keys and sealed AES-GCM boxes (`lib/encryption.ts`) as the cryptographic layer, and standardize 100% of DM transport on **`POST /api/messages` (Postgres persistence) + non-authoritative `dm-inbox-${wallet}` Supabase Realtime wake-up nudges (`GET /api/messages`)**.
- **Retire in S5:** `hooks/usePeerChat.ts`, the `p2pSent` / PeerJS branch in `hooks/useDataActions.ts` (and its 1s dial delay + bug where `error && !p2pSent` hides Postgres rejection), `isP2PActive` in `hooks/GameDataContext.tsx`, and `players.peer_id` writes in `app/api/presence/route.ts`.
- **Justification:** Payloads are already E2EE before leaving the browser, so P2P adds zero confidentiality while exposing user IP addresses via WebRTC ICE, bypassing friend-gating/blocklists (`app/api/messages/route.ts`), and failing when recipients are offline. Removing `usePeerChat` eliminates the last non-gameplay `peerjs` consumer so the `peerjs` npm package can be removed cleanly in S5.

### 2.3 Locked Decision: Paid Match Rail (`ArenaVault` Sole Active Rail)
- **Decision:** Lock **`ArenaVault`** (`arena_vault_accounts`, `arena_match_stakes`, `arena_vault_claims`, `arena_vault_ledger`, `lib/arenaVaultService.ts`) as the sole active escrow/settlement rail for matchmaking and TeamUp paid matches.
- **Disposition of `MatchPool`:** Keep read/claim support inside `ClaimHubSheet` (`hooks/useChipsPool.ts`) strictly for historical claimable balances; deprecate and remove unused `MatchPool` lobby-creation scaffolding (`app/api/chips/lobby-ticket/route.ts`, `app/components/PaidPoolJoinButton.tsx`, `app/components/SettlePoolButton.tsx`) from the matchmaking/TeamUp critical path. (Note: `app/api/chips/lobby-ticket/route.ts` itself documents that no live UI calls `createPool`.)
- **Outbox model:** Every `reserved -> committed -> settled | released -> refund_pending -> refunded` state transition must be durable in Postgres and reconciled via `arena_vault_commit_match` / `arena_vault_release` / `arena_vault_refund_match`.

### 2.4 Locked Decision: Reload / Browser-Reopen Recovery Reuse
- **Decision:** Reuse `GET /api/matches/active` (`app/api/matches/active/route.ts`), `lib/activeMatchStorage.ts`, and `app/components/RejoinMatchModal.tsx` across forming lobbies (S3), joining/admission countdowns, and active/Tier-1-AFK/kicked matches (S4).
- **Contract update:** Replace the current `winner_address IS NULL` + `match_states` liveliness heuristic in `/api/matches/active` with S1's explicit `matches.lifecycle_status` + `match_seats.seat_status`, while keeping `OFFLINE_MATCH_STORAGE_KEY` isolated for local/bot games.

### 2.5 Locked Decision: `MatchRoomCore` Pre-Game Phase & Operations
- **Pre-game phase (`roomPhase`):** Add explicit `roomPhase: 'forming' | 'joining' | 'active' | 'terminal'` inside `src/room/MatchRoomCore.ts`. During `forming`, gameplay intents (`REQUEST_ROLL`, `REQUEST_MOVE`, `REQUEST_POWER`) reject with `ROOM_NOT_STARTED`, gameplay/AFK/dead-match alarms (`dead_match`, `disconnect_grace`, `afk_expire`, `ai_roll`) stay disarmed, and `match_commit_action` is not called.
- **Duplicate socket policy:** **Last-authenticated-socket-wins per `(matchId, seatColor)`** with a monotonic per-seat connection epoch stored in DO storage: opening a replacement socket supersedes the prior socket (closing it with explicit `SESSION_SUPERSEDED` code/frame), preventing stale sockets from sending intents.
- **Worker Cron reconciler (`src/worker.ts`):** Keep hourly retention RPCs (`cleanup_auth_challenges`, `cleanup_sessions`, `cleanup_match_room_events`) and add a bounded `*/2 * * * *` (or `*/1 * * * *`) Cron sweep in `wrangler.jsonc` / `src/worker.ts` `scheduled()` to process due outbox jobs (e.g., `LIMIT 50` per tick), expire lapsed `searching`/`forming`/`joining` deadlines, and execute stuck `ArenaVault` release/refund compensations.
- **Edge rate limiting (`src/worker.ts`):** Expand `RATE_LIMITER` (`RateLimitDO`) mutation interception to cover `/api/matchmaking/` and `/api/lobby/` mutations alongside `/api/auth/`, `/api/match/start`, and `/api/chips/`.
- **Local dev sidecar:** Replace the stateless echo stub in `scripts/dev-room-server.ts` with an in-memory `RoomCtx` host running real `MatchRoomCore` (`src/room/MatchRoomCore.ts`), and remove legacy PeerJS references from `docs/dev/LOCAL_DEVELOPMENT.md`.

### 2.6 Remaining Product Policies Closed with Recommended S0 Defaults
1. **Explicit acceptance vs. bounded join acknowledgement:** Default to **auto-admit on match formation + bounded room join acknowledgement** (`joining` window = `20s` casual / `30s` paid). If any human fails to authenticate in `MatchRoom` before `join_deadline_at`:
   - Free tables: terminate/abort cleanly (or replace unjoined seats with server bots only if opted in by remaining humans under the free/unranked rule) and requeue connected humans on opt-in.
   - Paid (`wager > 0`) tables: **abort match, execute `arena_vault_refund_match` / `arena_vault_release` for all participants, never bot-fill**, and clear tickets so humans can re-queue cleanly.
2. **Party policy (`1v1`, `2v2`, `4P`) & deterministic seating:** Preserve `TEAM_PAIRINGS` (`Green+Blue` vs `Red+Yellow`), `seatedColorsFor(playerCount)`, and `assignCornersForShape` in `lib/engine/core.ts` / `lib/boardLayout.ts`. Parties in `2v2` (`size = 2`) always occupy teamed seats (`green` + `blue` or `red` + `yellow`) — never split across opposing teams; hybrid parties keep owner + invited teammates together in Postgres before opening opponent slots.
3. **Server bot backfill policy:** Strictly restricted to **free (`wager === 0`), unranked, non-Clan-War** queues/lobbies (enforced by server RPC + `arena_match_stakes` active-reserve check), with explicit `seat_kind = 'bot'` in `match_seats` and `host_proven = false`.
4. **Skill / region / latency matching:** Keep disabled (`null` / default bucket) in S1/S2 until telemetry captures match volume, wait distributions, and trusted latency probes; never block matchmaking on unpopulated skill fields.

---

## 3. Exhaustive System Inventory & Dispositions

### 3.1 API Routes (`app/api/**`) — Focus on Matchmaking, Lobby, Match, Room, Auth, Vault, Comms

*(All routes verified against `scripts/check-routes.mjs`, total 73 routes; non-matchmaking routes such as clans CRUD, missions, marketplace, leaderboard, onboarding keep their existing contracts unless noted.)*

| Route | Methods | Current Auth & Role | Current Responsibility | S1–S5 Disposition |
|---|---|---|---|---|
| `app/api/auth/challenge` | `POST` | Public | Issues single-use SIWE challenge (`auth_challenges`). | **KEEP** |
| `app/api/auth/verify` | `POST` | Public (sig) | Verifies EIP-6492/personal_sign, issues `__Host-ludo_session` (`app` scope). | **KEEP** |
| `app/api/auth/session` | `GET` | Session (`app`) | Validates/reads current session. | **KEEP** |
| `app/api/auth/logout` | `POST` | Session (`app`) | Revokes session cookie/token. | **KEEP** |
| `app/api/auth/match` | `POST` | Session (`app`+CSRF) | Exchanges `app` session for match/spectator WS ticket bound to `match_seats.color`. | **KEEP / REFACTOR (S1–S4)**: Also allow `forming` matches/lobbies for pre-game WS admission; rotate/revoke on terminal/leave/kick. |
| `app/api/matchmaking/join` | `POST` | Session (`app`) | Calls `join_matchmaking` / `join_matchmaking_hybrid`, mints `validation_token` (`withCallerToken`), best-effort `commitMatchStakes`, public `matchm-player-*` broadcast. | **REFACTOR (S2)**: Idempotency key, paid/free isolation, server-controlled widening, remove `validation_token` minting, enqueue/execute durable `ArenaVault` commit, reduce `matchm-player-*` payload to `{ matchId }` hint only. |
| `app/api/matchmaking/status` | `GET` | Session (`app`) | Polls caller ticket or `?matchId=` roster (`players[]`) for client `resolveIsHost`. | **REFACTOR (S2/S5)**: Return caller-scoped assignment (`matchId`, `seatColor`, `lifecycleStatus`, `joinDeadlineAt`, `roomVersion`); remove `validation_token` and client-side `resolveIsHost` roster mode. |
| `app/api/matchmaking/cancel` | `POST` | Session (`app`) | Updates caller tickets `searching`/`expanding` -> `cancelled`. | **REFACTOR (S2)**: Transactional RPC conditional cancel that returns actual `matched` assignment if match formation won the race; releases `ArenaVault` reserve atomically/via outbox. |
| `app/api/matchmaking/pools` | `GET` | Public | Aggregates waiting pool counts from `matchmaking_queue`. | **KEEP**: Ensure aggregate excludes expired leases and keeps PII redacted. |
| `app/api/matchmaking/backfill-bots` | `POST` | Session (`app`) | Inserts `matches`, inserts `match_seats`, updates `matchmaking_queue` across 3 non-atomic queries. | **REFACTOR (S2)**: Single Postgres RPC enforcing `wager = 0`, unranked, no active stakes, atomic ticket cancel + match/seat creation. |
| `app/api/match/start` | `POST` | Conditional | Creates/updates `matches` row; logs & swallows `assignAndPersistSeats` / `commitMatchStakes` errors; supports offline anonymous recordability. | **SPLIT / REFACTOR (S3–S5)**: Online path replaced by server lobby start + atomic RPCs (`create_lobby`, `start_lobby_match`); keep explicit offline/bot non-settleable provenance (`host_proven = false`) or retire client-created online `matches` once S3 ships. |
| `app/api/match/state` | `GET` | Public | Reads `match_states`, redacts power tile types (`wireSanitize`), returns `viewerColor` + `seats`. | **KEEP / HARDEN**: Keep read-only snapshot fallback when WS is recovering; read `matches.lifecycle_status` cleanly. |
| `app/api/match/record` | `POST` | Sig (`match.record` / `match_states`) | Derives winner from `match_states`, records XP/stats/Clan War scoring/ArenaVault settlement/spectator bets. | **REFACTOR (S1–S4)**: Also allow `MatchRoom` service/worker completion path + idempotent outbox trigger for `ArenaVault` settlement & `matches.lifecycle_status = 'finished'` atomically. |
| `app/api/match/stream` | `POST` | Sig (`owner`) | Toggles `matches.streaming_enabled` + `live_matches`. | **KEEP / REFACTOR (S3)**: Gate on `room_owner` / participant without client P2P `isHost`. |
| `app/api/matches/active` | `GET` | Session (`app`) | Infers active/AFK/kicked online match from `match_seats` + `match_states` + `winner_address IS NULL`. | **KEEP & EXTEND (S1/S3/S4)**: Drive directly off `matches.lifecycle_status` + `match_seats.seat_status` (covering `forming`, `joining`, `active`, `tier1_afk`, `kicked`). |
| `app/api/matches/history`, `unsynced`, `sync-confirm` | `GET`/`POST` | Session (`app`) | Player match history & free-match sync vouchers. | **KEEP** |
| `app/api/lobby/policy` | `POST` | Session (`app`) | Writes `lobby_join_policies` (`host_address`, `join_policy`, `credential_hash`) for P2P door checks. | **RETIRE (S3/S5)**: Superseded by server-owned `POST /api/lobby/create` + `matches.join_policy`. |
| `app/api/lobby/join` | `POST`/`GET`/`DELETE` | Session (`app`) | Queues/reads/deletes `lobby_join_requests` for P2P host polling; contains server-side `resolveRoomHost`. | **RETIRE / REPLACE (S3/S5)**: Replace with server transactional `POST /api/lobby/join` (directly claiming a `match_seats` row under lock) + `POST /api/lobby/leave`, `POST /api/lobby/start`, `POST /api/lobby/options`, `POST /api/lobby/kick`. Delete `resolveRoomHost` & polling GET/DELETE. |
| `app/api/lobby/invite` | `POST` | Session (`app`) | Inserts `game_invites` with `validation_token`. | **REFACTOR (S3)**: Bind `game_invites.match_id` to an existing server `matches` (`forming`) lobby row; stop trusting client-supplied `validationToken` / `entryFee`. |
| `app/api/lobby/invites` | `GET` | Session (`app`) | Reads pending `game_invites` for caller wallet. | **REFACTOR (S3)**: Return `match_id`, `room_code`, lobby config, and accept endpoint contract instead of PeerJS `validation_token`. |
| `app/api/vault` | `GET`/`POST` | Session (`app`) | Deposits, reserve (`matchKey`), release, withdraw, issue vouchers, roll prize (`ArenaVault`). | **KEEP / EXTEND (S2)**: Keep player deposit/withdraw/voucher UI; internalize match stake reserve/commit/refund into transactional matchmaking/lobby RPCs + outbox so UI never desyncs stake state from ticket/seat state. |
| `app/api/chips/lobby-ticket` | `POST` | Session (`app`) | Signs `MatchPool.createPool` ticket (explicitly unused in UI). | **DEPRECATE / RETIRE (S5)** from online matchmaking path (`ArenaVault` is locked rail). |
| `app/api/chips/settle/{propose,relay}` | `POST` | Session (`app`) | Legacy `MatchPool` settlement signing/relay. | **KEEP LEGACY CLAIMS ONLY / GATE OFF NEW POOLS**. |
| `app/api/chips/escrow-balance`, `spectator-bets`, `live-matches/window`, `live-arena/*`, `live-chat` | `GET`/`POST`/`PATCH` | Mixed | Spectator betting/escrow, marketplace balance, live directory. | **KEEP**: Note `live-matches/window` will bind to `matches.room_owner`/DO in S3/S4 rather than `participants[0]`-only assumption. |
| `app/api/clans/war/fixture` | `POST` | Session (`app`) | Clan war fixture coordination / scoring bridge. | **EXTEND (S3)**: Provision/return server `match_id` (`origin: 'clan_war'`) instead of `ClanPanel.tsx` calling `hostGame`/`joinGame`. |
| `app/api/messages` | `GET`/`POST` | Session (`app`) | Friend-gated, blocklist-checked ECDH sealed-box DM API. | **KEEP (LOCKED)** as sole DM write/history authority. |
| `app/api/presence`, `presence/online` | `POST`/`GET` | Session / Public | Updates `players.status`, `current_room_code`, `peer_id`. | **REFACTOR (S5)**: Drop `peer_id` field updates once `usePeerChat` is removed. |

---

### 3.2 Database Tables & RPCs (`supabase/migrations/*`)

| Table / RPC | Current Role & Constraints | Gaps Found in Audit | S1–S5 Disposition |
|---|---|---|---|
| `public.matches` | `id`, `room_code (unique)`, `game_mode`, `game_mode_code`, `match_shape`, `winner_address`, `participants text[]`, `host_proven`, `room_owner`, `metadata`. | Lacks explicit `lifecycle_status`, `version`, `origin`, `join_policy`, `entry_fee`, `join_deadline_at`, `expires_at`, `aborted_at`. No DB-level exclusion preventing simultaneous active non-terminal matches for one wallet. | **KEEP & EXTEND (S1)**: Add explicit lifecycle columns, check constraints, indexes for active/expiry sweeps; treat `matches` as canonical lobby+match aggregate. |
| `public.matchmaking_queue` | `status IN ('searching','matched','cancelled','expired')`, partial unique `matchmaking_one_active_player_idx` only on `status = 'searching'`, stores `validation_token`. | Partial unique index covers `'searching'` only (not `'matched'`/`'joining'`), lacks `idempotency_key`, `search_criteria_version`, `ranked` flag; `expires_at` relies on lazy filtering or hourly cron; `validation_token` will become obsolete. | **KEEP & EXTEND (S1/S2)**: Add `reserved` / `joining` / `joined` / `failed` lifecycle states (or clean state mapping), `version`, `idempotency_key`, `ranked`, expand active uniqueness guard; stop relying on `validation_token`. |
| `public.match_seats` | `(match_id, color)` PK, `unique(match_id, wallet_address)`, `seat_index`, `seat_kind IN ('human','bot')`. | No seat readiness/admission state (`seat_status`: `reserved`/`invited`/`joined`/`kicked`/`left`) and no cross-match active seat uniqueness. | **KEEP & EXTEND (S1)**: Add `seat_status`, `ready`, `joined_at`, `left_at`; enforce partial unique active human seat constraint (after safe backfill of historical stale rows). |
| `public.match_states`, `public.match_room_events`, `public.match_rolls` | Canonical state (`seq`), audit log, dice receipt. (`match_commit_action` commits state+seq+events+rolls atomically.) | `match_commit_action` expects game start/seed; must remain untouched during `forming` phase. | **KEEP (LOCKED)** |
| `public.sessions`, `public.auth_challenges` | Session v2 (`app`, `match`, `spectator`, `seat_color`, SHA-256 `token_hash`). | `issueMatchSession` binds `match_id` + `seat_color` cleanly; add explicit revocation on lobby kick/leave/expiry. | **KEEP & EXTEND (S3/S4)** |
| `public.arena_vault_accounts`, `arena_match_stakes`, `arena_vault_claims`, `arena_vault_ledger` | Reusable CHIPS vault + per-match stake status (`reserved`, `committed`, `settled`, `released`, `forfeited`) + RPCs (`arena_vault_reserve`, `arena_vault_release`, `arena_vault_commit_match`, `arena_vault_settle_match`, `arena_vault_refund_match`). | Stakes are keyed on ad-hoc `qm:<wallet>` / `room:<code>` keys in best-effort JS wrappers outside matchmaking/match transactions. | **KEEP & INTEGRATE (S1/S2)**: Link via durable outbox + key by canonical `match_id` once matched/formed, with transactional compensating release/refund. |
| `public.game_invites` | `room_code`, `host_address`, `guest_address`, `entry_fee`, `status`, `validation_token`. | Not FK-linked to `matches(id)`; carries `validation_token` secret. | **EXTEND (S1/S3)**: Add `match_id uuid references public.matches(id)`, `seat_color`; remove dependency on `validation_token`. |
| `public.lobby_join_policies`, `public.lobby_join_requests` | Secret-door credential hash + P2P polling inbox for join requests. | Exists only to support P2P host admission. | **DEPRECATE / RETIRE (S3/S5)**: Stop writes/reads in S3; archive/drop cleanly after drain in S5+. |
| New: `public.match_outbox` (or `lifecycle_outbox`), `public.idempotency_keys` | — | Needed for durable side effects (`ArenaVault` reserve/commit/refund, room seed/cancel signals, push/realtime hints) and HTTP/RPC retry safety. | **ADD IN S1** |
| RPCs `join_matchmaking`, `join_matchmaking_hybrid`, `assign_match_seats` | Latest definitions in `202611270001_wave4_matchmaking_and_seat_kind.sql`. | Live bugs: `join_matchmaking_hybrid` omits `(p_wager = 0) = (wager = 0)` and bidirectional `wager_min`/`wager_max` checks; `join_matchmaking` accepts arbitrary client `p_wager_min/max`; neither handles idempotency keys, `ArenaVault` reservation handoff, nor active-match uniqueness across concurrent calls. | **REPLACE / HARDEN IN S2**: Version new transactional RPCs (respecting `check:fn-signatures` / `check:schema` rules: explicit `DROP` if signature changes). |

---

### 3.3 Client Entry Points, Hooks & Modules

| Module | Current Usage / Role | P2P / Split-Authority Exposure | S1–S5 Disposition |
|---|---|---|---|
| `hooks/TeamUpContext.tsx` | Holds PeerJS `Peer`, `DataConnection` map, `hostGame`, `joinGame`, `initQuickLobby`, `hostQuickLobby`, `useLobbyManager`, `useSupabaseRelay`, `START_GAME`/`LOBBY_SYNC` P2P dispatch, **AND** `RoomClient` (`connectRoom`, `sendRoomIntent`, `roomAuthority`). | Monolithic coupling of legacy P2P host/guest formation with live `RoomClient`. | **DECOMPOSE & STRIP P2P (S3–S5)**: Split cleanly into server-lobby controller + `RoomClient` match controller; remove PeerJS, `hostGame`, `joinGame`, `LOBBY_SYNC`, `STATE_VERBS` peer path. |
| `hooks/useLobbyManager.ts` | Client-side `lobbyState.slots` swaps/kicks/invites over `broadcastToAll` + `/api/lobby/invite`. | Host client owns slot array and sends PeerJS disconnects on kick. | **RETIRE / REPLACE (S3)**: Replace with server lobby actions + DO room snapshot state. |
| `hooks/useCompetitiveConnection.ts`, `TeamUpWrapper.tsx`, `lib/teamup/{edge-server-client,edge-server-singleton,fallback-connection,peerjs-gameplay}.ts` | Mounted in `QuickMatchPanel.tsx:472`; dials `NEXT_PUBLIC_EDGE_SERVER_URL`, returns fake `fallback_token`, initializes `PeerJSGameplay`. | Active hidden PeerJS + fake fallback match path on every paid quick-match open! | **DELETE IN S0/S3–S5** (safe to remove early once audited in S0/S3 as zero real gameplay relies on it). |
| `hooks/useGameActions.ts`, `lib/netcode/authorityGate.ts` | Routes moves/rolls/powers to `sendRoomIntent` when `roomAuthority`, or `sendIntent` / local mutation when `matchAuthorityMode === 'p2p'`. | `resolveMatchAuthorityMode` falls back to `'p2p'`; `useGameActions` dispatches P2P `REQUEST_ROLL`/`REQUEST_MOVE`. | **HARDEN IN S4/S5**: Remove `'p2p'` from `MatchAuthorityMode` (`'room' \| 'offline'`); fail closed in UI on room disconnect; preserve offline `'offline'` branch. |
| `hooks/useMatchmaking.ts` | Polls `/api/matchmaking/{join,status,cancel}`, widens preset fees, runs `resolveIsHost`, connects into `onMatchFound(..., isHost, validationToken)`. | Owns client host election (`resolveIsHost`) and `widenWagerBand(500) -> 0` free-table crossover bug. | **REFACTOR IN S2/S4**: Remove `resolveIsHost`, remove `validation_token`, send idempotency keys, move expansion policy server-side (`>0` cannot cross to `0`), consume durable assignment. |
| `hooks/useSupabaseRelay.ts`, `hooks/useSpectatorSync.ts` | Subscribes to `game-room-<roomCode>` broadcast (`useSupabaseRelay` relays intents/acks/lobby; `useSpectatorSync` listens to state). | Relay was fallback intent bus + legacy spectator feed. | **SCOPED REFACTOR (S3–S5)**: Remove lobby/gameplay intent & `LOBBY_SYNC` relay; spectator state uses `RoomClient` (role `'spectator'`) + `/api/match/state`; keep ephemeral chat/emotes non-authoritative only. |
| `hooks/usePeerChat.ts`, `hooks/useDataActions.ts`, `hooks/GameDataContext.tsx` | `usePeerChat` runs `new Peer(...)` globally on login; `useDataActions` dual-sends DM over PeerJS + `POST /api/messages`. | Leaks `peer_id`/WebRTC IPs, 1s DM send stall, bypasses Postgres rejection on `p2pSent`. | **RETIRE IN S5**: Remove `usePeerChat` and `p2pSent`; keep `POST /api/messages` (ECDH P-256) + `dm-inbox-*` nudge. |
| `app/components/QuickMatchPanel.tsx` | Paid dial (`ArenaVault`), search UI, `'any'` expand button (`min: 0, max: undefined`), `handleServerBotBackfill`, `<TeamUpWrapper>`. | Contains `handleExpandWager('any')` stake/isolation bug + `<TeamUpWrapper>` legacy hook. | **REFACTOR IN S2/S3**: Fix `'any'` expansion; remove `<TeamUpWrapper>`; launch room directly from server assignment/backfill. |
| `app/components/GameLobby.tsx`, `InviteNotification.tsx`, `ClanPanel.tsx`, `app/page.tsx` | Invite link/room code TeamUp UI, Toast invite join, Clan War fixture deploy (`hostGame`/`joinGame`), root SPA orchestrator & `handlePlayNow`. | All 4 invoke `hostGame`/`joinGame`/`allowOpenJoins` or reactive guest `useEffect` vault reservation. | **MIGRATE IN S3/S4**: Migrate TeamUp, invites, and Clan War fixtures to unified server lobby endpoints + `MatchRoomCore` (`forming` -> `active`), reserving `ArenaVault` atomically on join/create; keep offline bot / Pass & Play path in `app/page.tsx` isolated. |
| `lib/peerFactory.ts`, `lib/types.ts` (`LOBBY_SYNC`, `validationToken` payload props), `lib/matchFsm.ts`, `lib/protocol/schemas.ts` | Pinned PeerJS loader, legacy action/intent unions, client FSM with `'lobby'`/`HOST` comments. | Legacy PeerJS symbols & `JOIN_REQUEST`/`START_GAME` host types. | **DELETE / CLEAN IN S5**: Remove `peerFactory.ts`, PeerJS schemas/types, and uninstall `peerjs` from `package.json`. |
| `src/room/MatchRoomCore.ts`, `src/worker.ts`, `lib/netcode/roomClient.ts`, `wrangler.jsonc` | Authoritative game room DO, Worker WS router + Cron + `RateLimitDO`, WebSocket client with `seq` resync. | Needs `roomPhase: 'forming' \| 'joining' \| 'active' \| 'terminal'`, duplicate-socket epoch fencing, `RATE_LIMITER` coverage on `/api/matchmaking/*` + `/api/lobby/*`, sub-2m Cron outbox/deadline reconciler. | **EXTEND IN S3/S4/S6** (Keep core engine + `match_commit_action`). |
| `scripts/dev-room-server.ts`, `docs/dev/LOCAL_DEVELOPMENT.md` | Dev WS sidecar (stateless echo stub) & local dev guide (Option C references legacy PeerJS). | Without P2P fallback, Option B stub cannot run real local online matches (`noMatchRoomCore`). | **UPGRADE IN S4/S5**: Wrap real `MatchRoomCore` inside `scripts/dev-room-server.ts` + scrub PeerJS from `LOCAL_DEVELOPMENT.md`. |

---

### 3.4 Realtime Channels & Transports

| Channel / Transport | Publisher → Consumer | Current Classification | Target S1–S5 Policy |
|---|---|---|---|
| WebSocket `/api/room/:matchId/ws` (`MatchRoom`) | Client ↔ `MatchRoomCore` | Gameplay authority | **Sole authority** for lobby live state (`forming`), seat admission (`joining`), turns, clocks, AFK bots, and snapshots (`active`/`terminal`). |
| `matchm-player-<wallet>` (Supabase Broadcast) | Matchmaking API → Searching player | Hint + partial match notice | **Hint-only (`{ matchId }`)**: triggers caller-authenticated `GET /api/matchmaking/status` / `GET /api/matches/active`. Zero secrets or membership truth. |
| `public:matchmaking_queue` / `ticketTopic` | Postgres CDC → Hook | Ticket wait notification | Ensure RLS stays service-role locked; client polls/subscribes safely without exposing opponent PII or `validation_token`. |
| `game-room-<roomCode>` (Supabase Broadcast) | Peers / Relay | Mixed relay (`JOIN_REQUEST`, `GAME_INTENT`, `LOBBY_SYNC`, `CHAT`, `EMOTE`) | **Strip all state, lobby, join, and intent routing** in S3–S5. Optionally keep only non-authoritative ephemeral room chat/emotes or route them via `MatchRoom`. |
| `dm-inbox-<wallet>` (Supabase Broadcast) | Sender / Friendships API → Inbox | Wake-up nudge (`{ from, at }`) | **Keep as sole DM realtime wake-up hint**, backing `GET /api/messages` + `POST /api/messages` (ECDH P-256). |
| `global-invites`, `live-arena-*`, `chat-<roomCode>` | Lobby UI / Broadcast | Non-authoritative notifications / spectator chat | Migrate lobby invite wake-up to prompt `GET /api/lobby/invites`; zero room credentials or admission authority in broadcasts. |
| PeerJS (`0.peerjs.com` / `peerjs` DataConnection) | Peer ↔ Peer | Lobby host, P2P fallback, duplicate DM channel | **Delete 100% across the entire app in S5.** |

---

### 3.5 Gates & Test Harness Inventory

- `scripts/check-routes.mjs`: Keeps tracking every API route's auth & method contract (73 routes today). Any S2/S3 new or removed routes (`lobby/create`, `lobby/leave`, etc., and retiring `lobby/policy`, `lobby/join` polling, `chips/lobby-ticket`) update the matrix in the same PR.
- `scripts/check-schema.mjs`: Enforces `CREATE OR REPLACE` parameter preservation (A1), `.rpc()` named-arg contract (A2), and transaction-wrapped migrations (A4). New S1/S2 RPC signature changes must explicitly `DROP FUNCTION IF EXISTS` old overloads inside transaction blocks.
- `scripts/check-edge-engine.mjs`: Keeps `lib/engine/core.ts` ↔ `src/room/engine.ts` byte-for-byte synced (currently clean).
- `scripts/check-no-p2p-formation.mjs` & `scripts/host-retirement-gate.test.ts`: Expand in S4/S5 from 3 symbols (`seatGuestPlayer`, `JOIN_REQUEST`, `resolveRoomHost`) into a full **no-P2P/no-PeerJS static gate** asserting:
  - zero `peerjs` imports anywhere in `app/`, `hooks/`, `lib/`, `src/`, and `package.json`,
  - zero `'p2p'` mode in `MatchAuthorityMode` / `useGameActions`,
  - zero `hostGame` / `joinGame` / `LOBBY_SYNC` / `usePeerChat` / `PeerJSGameplay` / `FallbackConnectionManager`.
- `scripts/n0.test.ts` & `scripts/hooks-harness.test.ts`: Update/retire PeerJS source pins (`npm:peerjs`, `peerServerConfig`) in S5 when `peerjs` and `lib/peerFactory.ts` are removed.

---

## 4. Architecture & State-Machine Contracts for S1–S5

### 4.1 Match & Lobby Lifecycle (`public.matches.lifecycle_status`)

```text
forming  ---> joining  ---> active  ---> finished
   |             |             |
   +--> expired  +--> aborted  +--> aborted
```

- **Queue / Quick Match / Bot Backfill:** Creates `matches` directly in `joining` (or `active` on initial bot/host confirm once seats exist), bypassing `forming`.
- **TeamUp / Direct Invite / Open Lobby / Clan War:** Creates `matches` in `forming` with `room_owner = caller_wallet`, `join_policy`, `origin`, and `MatchRoom` connected in `roomPhase = 'forming'`. Only `POST /api/lobby/start` (checking min seats, capacity, owner, and committed stakes) atomically transitions `forming -> joining` / `active`.

### 4.2 Ticket Lifecycle (`public.matchmaking_queue.status`)

```text
searching ---> reserved ---> matched ---> joining ---> joined
    |              |            |            |
 cancelled      expired      failed       expired / aborted
```

Every transition requires `status = ANY(allowed_from)`, optimistic `version = expected_version`, and idempotent replay by `(player_id, action, idempotency_key)`. Active constraint guarantees at most **one** active non-terminal ticket/match participation per human wallet.

### 4.3 Target `MatchRoomCore` Phase Separation (`roomPhase`)

| `roomPhase` | Turn / AI / AFK / `dead_match` Alarms | `match_commit_action` Calls | Allowed Client Commands | Admission / Timeout Guard |
|---|---|---|---|---|
| `'forming'` | **OFF** | **OFF** | Lobby config / readiness / leave (authenticated seat or owner) | `lobby_expire` deadline (`matches.expires_at`) |
| `'joining'` | **OFF** (waiting human join acks) | State initialization allowed (`seq = 0`) | Join ack + disconnect/leave | `join_deadline` (`20s`–`30s`) -> abort+refund (`paid`) or abort/bot-fill (`free` if opted in) |
| `'active'` | **ON** (`turn`, `ai_roll`, `disconnect_grace`, `afk_expire`, `dead_match`) | **ON** (`expectedSeq -> seq + 1`) | `REQUEST_ROLL`, `REQUEST_MOVE`, `REQUEST_POWER`, `CMD_PRESENCE`, `CMD_LEAVE_MATCH` | Normal match win / abort / inactivity SLOs |
| `'terminal'` | **OFF** (all timers cleared) | Final outcome committed | Read-only snapshot catch-up only | Trigger `ArenaVault` settle/refund outbox |

---

## 5. S1 Rollback, Forward-Recovery, and Schema Notes

- **Migration:** `supabase/migrations/202612020001_durable_matchmaking_lifecycle.sql` (additive columns, backfill + stale deduplication before creating partial unique indexes, strict `service_role`-only `match_outbox` & `idempotency_keys`, trigger-enforced state machines).
- **Zero-downtime forward recovery:** All columns on `matches`, `match_seats`, `matchmaking_queue`, and `game_invites` carry backward-compatible defaults (`matches.lifecycle_status DEFAULT 'active'`, `match_seats.seat_status DEFAULT 'active'`), and `sync_match_lifecycle_from_state` deliberately does **not** set `matches.finished_at` so `/api/match/record` retains full settlement replay protection during rollout.
- **Safe rollback without data loss:**
  1. Never drop newly added columns in a hot rollback if in-flight matches are reading them; instead drop enforcement triggers (`DROP TRIGGER IF EXISTS trg_matches_enforce_lifecycle ...; DROP TRIGGER IF EXISTS trg_matchmaking_queue_enforce_transition ...;`) and relax `match_seats_one_active_human_idx` / `matchmaking_one_active_player_idx` only if an unexpected duplicate-row edge case stalls live queues.
  2. Roll back application code first (server-only code revert, never P2P), then run targeted forward-repair `UPDATE` statements (`lifecycle_status = 'expired'`) for any stuck rows before re-enabling constraints.
