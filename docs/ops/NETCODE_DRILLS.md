# Netcode drills

Recurring reliability drills for Ludo 3077 multiplayer. These are **not** a substitute for live smoke tests — they lock the contract of resync, intent dedup, abandon grace, and FSM authority so regressions fail in CI.

**Explicit links:** live D1–D4 results → [`UNPARK_DECISION.md` §1.2](./UNPARK_DECISION.md) · phone hop companion → [`DEVICE_PASS.md`](./DEVICE_PASS.md) · status → [`UNPARK_CHECKLIST.md`](./UNPARK_CHECKLIST.md) · signaling notes → [`SIGNALING.md`](./SIGNALING.md)

## Run

```bash
npm run test:chaos    # scripts/net.chaos.ts
npm run drill:live    # scripts/drill.runner.ts — automated rows + sign-off sheet
npm test              # includes chaos + properties + foundation + checklist
```

## Drill matrix

| Drill | Script case | Pass criteria |
| --- | --- | --- |
| Intent flood + duplicates | `intent flood + duplicates are metered` | 10 unique applies, 90 `net_intent_dup` |
| Schema garbage | `schema drops reject garbage envelopes` | malformed envelopes increment `net_schema_drop` |
| Seq gap + stale reject | `seq gap then resync applies only forward` | gap metered; stale snapshot does not regress `appliedSeq` |
| Host election churn | `host election churn stays legal on FSM` | 20× `HOST_ELECT` in `live`, `illegalTransitions === 0` |
| Reconnect backoff | `reconnect backoff stays within cap` | delays ∈ [500, ~10s] with jitter |
| Abandon grace | `abandon grace rejects early…` | &lt;60s rejected; Edge-only = full refund; dual burn flag-gated |
| Replay under noise | `replay survives a noisy reconnect drill` | JSONL round-trip after whitespace noise |

## Manual / staging drills (do before stable-build gate)

Paste results into `docs/ops/UNPARK_DECISION.md` §1.2 when done.

1. **Drop MatchRoom WebSocket 10s** mid-match — expect `reconnecting` badge → `resync_ok` → timers resume only after authoritative server snapshot (PeerJS fallback is retired in S5).
2. **Partition Supabase Realtime** — gameplay continues unaffected over `/api/room/:matchId/ws` (`MatchRoom` DO sole authority); only ephemeral in-match chat/emotes degrade cleanly.
3. **Kill host / elect compute-host** — `net_authority_switch` increments; a real `HOST_ELECT` crosses the match FSM (phase-gated to `live`/`resyncing`); no illegal transition; no double-apply (`intentId` dedup). **Counters are production-bumped now (NET-21, 2026-10-11)** — the presence election calls the same `bumpNet` names, so a drill's graph and the app's agree.
4. **Airplane mode 30s** — abandon grace countdown visible (G3); no abandon accepted before `ABANDON_GRACE_MS`; classification meters no intents (NET-22 — `net_intent_ok` stays flat through A6).
5. **Duplicate join** (same guest twice) — one seat; second `JOIN_REQUEST` is a no-op. *(covered by `npm run drill:live` D5)*

## Counters to graph during drills

`net_heartbeat_ok` · `net_heartbeat_timeout` · `net_reconnect_attempt` · `net_reconnect_success` · `net_seq_gap` · `net_authority_switch` · `net_resync_applied` · `net_schema_drop` · `net_intent_dup` · `net_intent_ok`

All ten are bumped by **production code paths** as well as the drills (2026-10-11): `net_heartbeat_ok` / `net_authority_switch` from the match presence election (`hooks/useGamePresence.ts`), the reconnect ladder from `lib/netcode/resync.ts` + `reconnectDelayMs`, and the intent pair from `rememberIntent` — so D3/A4 rows can now fail on real behaviour rather than only on the drill scripts.

**Per-match reset (NET-27):** `resetNetCounters()` runs on networked `START_GAME` and on rematch, so a receipt's `net` section describes one match, not the session.

See `lib/netcode/counters.ts` and `docs/ops/IMPLEMENTATION_RECORD.md` Part I.2.

## Un-park note

Voice / i18n / ads stay parked until the stable-build checklist is green. These drills are on the critical path for that gate.
