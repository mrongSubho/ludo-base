/**
 * Local Dev WebSocket Room Sidecar — Real MatchRoomCore Host (S4)
 *
 * Hosts real `MatchRoomCore` Durable Object instances locally over Node HTTP + `ws`
 * so Next.js dev mode (`npm run dev`) can exercise the exact production DO engine,
 * AFK timers, turn clocks, delta framing, and Postgres commits/lobby-syncs without
 * Cloudflare Wrangler or staging deploys.
 *
 * Run with: `npm run dev:room` (or `npx tsx scripts/dev-room-server.ts`)
 * Set `NEXT_PUBLIC_ROOM_WS_URL=ws://localhost:8787/api/room` in `.env.local`.
 *
 * See docs/dev/LOCAL_DEVELOPMENT.md.
 */

import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import WsLib from 'ws';
import { MatchRoomCore, type RoomEnv } from '../apps/web/src/room/MatchRoomCore';

type WsSocket = WsLib;
type WsServerType = typeof WsLib.Server;
type DomWebSocket = globalThis.WebSocket;

function loadLocalEnv(): void {
    const cwd = process.cwd();
    for (const file of ['.env', '.env.local']) {
        const p = join(cwd, file);
        if (!existsSync(p)) continue;
        const lines = readFileSync(p, 'utf8').split(/\r?\n/);
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const eq = line.indexOf('=');
            if (eq <= 0) continue;
            const key = line.slice(0, eq).trim();
            let val = line.slice(eq + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            }
            if (!(key in process.env)) {
                process.env[key] = val;
            }
        }
    }
}

class DevSocketBridge {
    readyState = 1;
    private attachment: unknown = null;
    private rawSocket: WsSocket | null = null;
    private pendingSends: string[] = [];

    attachRawSocket(ws: WsSocket): void {
        this.rawSocket = ws;
        this.readyState = ws.readyState;
        while (this.pendingSends.length > 0 && ws.readyState === WsLib.OPEN) {
            const msg = this.pendingSends.shift()!;
            ws.send(msg);
        }
    }

    send(data: string): void {
        if (this.rawSocket && this.rawSocket.readyState === WsLib.OPEN) {
            this.rawSocket.send(data);
        } else if (this.readyState === 1) {
            this.pendingSends.push(data);
        }
    }

    close(code?: number, reason?: string): void {
        this.readyState = 3;
        if (this.rawSocket && this.rawSocket.readyState === WsLib.OPEN) {
            this.rawSocket.close(code, reason);
        }
    }

    serializeAttachment(att: unknown): void {
        this.attachment = att;
    }

    deserializeAttachment(): unknown {
        return this.attachment;
    }
}

interface RoomHostEntry {
    matchId: string;
    room: MatchRoomCore;
    storageMap: Map<string, unknown>;
    sockets: Set<DevSocketBridge>;
    alarmTimer: NodeJS.Timeout | null;
}

export function createDevRoomServer(port = Number(process.env.ROOM_DEV_PORT || 8787)) {
    loadLocalEnv();

    const env: RoomEnv = {
        NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };

    const rooms = new Map<string, RoomHostEntry>();

    function getOrCreateRoom(matchId: string): RoomHostEntry {
        const existing = rooms.get(matchId);
        if (existing) return existing;

        const storageMap = new Map<string, unknown>();
        const sockets = new Set<DevSocketBridge>();
        const entry: RoomHostEntry = {
            matchId,
            room: null as unknown as MatchRoomCore,
            storageMap,
            sockets,
            alarmTimer: null,
        };

        const ctx = {
            id: { toString: () => `dev-${matchId.slice(0, 8)}` },
            storage: {
                get: async <T = unknown>(k: string): Promise<T | undefined> => storageMap.get(k) as T | undefined,
                put: async (k: string, v: unknown): Promise<void> => {
                    storageMap.set(k, v);
                },
                setAlarm: async (scheduledAt: number | Date): Promise<void> => {
                    if (entry.alarmTimer) {
                        clearTimeout(entry.alarmTimer);
                        entry.alarmTimer = null;
                    }
                    const targetMs = typeof scheduledAt === 'number' ? scheduledAt : scheduledAt.getTime();
                    const delay = Math.max(0, targetMs - Date.now());
                    entry.alarmTimer = setTimeout(() => {
                        entry.alarmTimer = null;
                        void entry.room.alarm().catch((err) => {
                            console.error(`[DevRoom ${matchId}] alarm error:`, err);
                        });
                    }, delay);
                    entry.alarmTimer.unref?.();
                },
            },
            acceptWebSocket: (ws: unknown) => {
                sockets.add(ws as DevSocketBridge);
            },
            getWebSockets: () => {
                return Array.from(sockets).filter((s) => s.readyState === 1) as unknown as DomWebSocket[];
            },
        };

        entry.room = new MatchRoomCore(ctx as never, env);
        rooms.set(matchId, entry);
        return entry;
    }

    const readBody = (req: http.IncomingMessage): Promise<string> =>
        new Promise((resolve) => {
            const chunks: Buffer[] = [];
            req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
            req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            req.on('error', () => resolve(''));
        });

    const server = http.createServer(async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }

        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        const match = url.pathname.match(/^\/api\/room\/([^/]+)\/(ws|info|lobby-sync)$/);
        if (!match) {
            if (url.pathname === '/health') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true, mode: 'MatchRoomCore', activeRooms: rooms.size }));
                return;
            }
            res.writeHead(404);
            res.end('Not found');
            return;
        }

        const matchId = decodeURIComponent(match[1]);
        const entry = getOrCreateRoom(matchId);

        const bodyText = req.method === 'POST' ? await readBody(req) : undefined;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
        }

        const roomRes = await entry.room.fetch(
            new Request(`http://localhost:${port}${url.pathname}${url.search}`, {
                method: req.method || 'GET',
                headers,
                ...(bodyText !== undefined ? { body: bodyText } : {}),
            }),
        );

        const outHeaders: Record<string, string> = {};
        roomRes.headers.forEach((v, k) => {
            outHeaders[k] = v;
        });
        outHeaders['Access-Control-Allow-Origin'] = '*';
        const outBody = await roomRes.text();
        res.writeHead(roomRes.status, outHeaders);
        res.end(outBody);
    });

    const wsExports = WsLib as unknown as {
        WebSocketServer?: WsServerType;
        Server?: WsServerType;
    };
    const WsServerClass = wsExports.WebSocketServer ?? wsExports.Server;
    if (!WsServerClass) {
        throw new Error('ws WebSocketServer export unavailable');
    }
    const wss = new WsServerClass({ noServer: true });
    let pairLock: Promise<void> = Promise.resolve();

    server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        const match = url.pathname.match(/^\/api\/room\/([^/]+)\/ws$/);
        if (!match) {
            socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
            socket.destroy();
            return;
        }

        const matchId = decodeURIComponent(match[1]);
        const entry = getOrCreateRoom(matchId);

        wss.handleUpgrade(req, socket as import('node:net').Socket, head, (ws: WsSocket) => {
            const serverBridge = new DevSocketBridge();
            const clientPlaceholder = new DevSocketBridge();

            const headers = new Headers();
            for (const [k, v] of Object.entries(req.headers)) {
                if (typeof v === 'string') headers.set(k, v);
            }
            headers.set('Upgrade', 'websocket');

            pairLock = pairLock
                .then(async () => {
                    (globalThis as unknown as Record<string, unknown>).WebSocketPair = class {
                        0 = clientPlaceholder;
                        1 = serverBridge;
                    };
                    const upgradeRes = await entry.room.fetch(
                        new Request(`http://localhost:${port}${url.pathname}${url.search}`, {
                            method: 'GET',
                            headers,
                        }),
                    );
                    if (upgradeRes.status >= 400) {
                        const errText = await upgradeRes.text().catch(() => 'Room upgrade rejected');
                        ws.close(1008, errText.slice(0, 100));
                        return;
                    }
                    serverBridge.attachRawSocket(ws);
                })
                .catch((err) => {
                    console.error(`[DevRoom ${matchId}] upgrade error:`, err);
                    ws.close(1011, 'Room upgrade failed');
                });

            ws.on('message', async (data: WsLib.Data) => {
                await pairLock;
                if (serverBridge.readyState !== 1) return;
                const payload = typeof data === 'string' ? data : data.toString('utf8');
                await entry.room.webSocketMessage(serverBridge as unknown as DomWebSocket, payload);
            });

            ws.on('close', async (code: number, reasonBuf: Buffer) => {
                serverBridge.readyState = 3;
                entry.sockets.delete(serverBridge);
                await entry.room.webSocketClose(
                    serverBridge as unknown as DomWebSocket,
                    code || 1000,
                    reasonBuf ? reasonBuf.toString('utf8') : '',
                );
            });

            ws.on('error', async (err: Error) => {
                serverBridge.readyState = 3;
                entry.sockets.delete(serverBridge);
                await entry.room.webSocketError(serverBridge as unknown as DomWebSocket, err);
            });
        });
    });

    const shutdown = async () => {
        for (const entry of rooms.values()) {
            if (entry.alarmTimer) clearTimeout(entry.alarmTimer);
            for (const sock of entry.sockets) sock.close(1001, 'Server shutdown');
        }
        rooms.clear();
        await new Promise<void>((resolve) => wss.close(() => resolve()));
        await new Promise<void>((resolve) => server.close(() => resolve()));
    };

    return {
        server,
        wss,
        rooms,
        start: () =>
            new Promise<number>((resolve) => {
                server.listen(port, () => {
                    const addr = server.address();
                    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
                    console.log(`[Dev Room Server] Real MatchRoomCore listening at ws://localhost:${actualPort}/api/room/:matchId/ws`);
                    resolve(actualPort);
                });
            }),
        shutdown,
    };
}

const isEntrypoint =
    typeof process !== 'undefined' &&
    process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
    const devRoom = createDevRoomServer();
    void devRoom.start();
    process.on('SIGINT', () => {
        void devRoom.shutdown().then(() => process.exit(0));
    });
}
