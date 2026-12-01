# Local Development & Room WebSocket Architecture

> **Server Authority Migration — Local Dev Story (S4 MatchRoomCore Sidecar)**

In production, Ludo 3077 match rooms run as Cloudflare Durable Objects (`MatchRoom` / `MatchRoomCore`) routed through `src/worker.ts`.
However, `npm run dev` runs Next.js (Turbopack) on `http://localhost:3000`, which does not serve Cloudflare Durable Object bindings directly.

To connect online TeamUp lobbies, Quick Match, Clan Wars, and gameplay to real `MatchRoomCore` instances in local development without 404s, three modes are supported:

| Mode | Configuration | Use Case |
|---|---|---|
| **Option A: Staging DO Tunnel (Default for networked dev)** | Set `NEXT_PUBLIC_ROOM_WS_URL=wss://staging.ludobase.com/api/room` in `.env.local` | Full multiplayer room testing against deployed Cloudflare Durable Objects while running UI and Next.js locally |
| **Option B: Dev WS Sidecar (Real MatchRoomCore)** | Run `npm run dev:room` (`npx tsx scripts/dev-room-server.ts`) on port `8787` and set `NEXT_PUBLIC_ROOM_WS_URL=ws://localhost:8787/api/room` | Full local execution of real `MatchRoomCore` logic, timers, Postgres sync, and lobby frames without Cloudflare deployment |
| **Option C: Offline Bots & Pass-and-Play** | Start an Offline / Pass-and-Play match from the lobby UI | Local bot matches and couch Pass-and-Play (`matchAuthorityMode = 'offline'`); online multiplayer strictly requires a connected room |

### Environment Variable Contract

```bash
# .env.local (recommended for local multiplayer development)
NEXT_PUBLIC_ROOM_WS_URL=ws://localhost:8787/api/room
```

When `NEXT_PUBLIC_ROOM_WS_URL` is unset in browser environments, the client defaults to `window.location.origin.replace(/^http/, 'ws') + '/api/room'`.
In production on Cloudflare, `src/worker.ts` intercepts `/api/room/:matchId/ws`, `/info`, and `/lobby-sync` directly against `MATCH_ROOM`.
