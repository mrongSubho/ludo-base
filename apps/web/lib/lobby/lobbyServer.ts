import { NextResponse } from 'next/server';
import { serviceDb } from '@3077/server/serverAuth';

const ERROR_STATUS_MAP: Record<string, number> = {
    LOBBY_NOT_FOUND: 404,
    FIXTURE_NOT_FOUND: 404,
    SEAT_EMPTY: 404,
    LOBBY_EXPIRED: 410,
    LOBBY_CLOSED: 410,
    PLAYER_ALREADY_IN_MATCH: 409,
    LOBBY_ALREADY_STARTED: 409,
    LOBBY_FULL: 409,
    LOBBY_INCOMPLETE: 409,
    CANNOT_RAISE_FEE_WITH_GUESTS: 409,
    INSUFFICIENT_SEAT_STAKES: 409,
    FIXTURE_ALREADY_RESOLVED: 409,
    ONLY_HOST_CAN_KICK: 403,
    ONLY_HOST_CAN_EDIT: 403,
    ONLY_HOST_CAN_START: 403,
    HOST_ONLY: 403,
    LOBBY_NOT_FORMING: 409,
    INVALID_JOIN_POLICY: 400,
    INVITE_REQUIRED: 403,
    LOBBY_KICKED: 403,
    NOT_AUTHORIZED_CLAN_WAR: 403,
    NOT_IN_LOBBY: 403,
    NOT_FIXTURE_PLAYER: 403,
    CANNOT_KICK_HOST: 403,
    MATCHMAKING_ONLY: 403,
    INVALID_HOST: 400,
    INVALID_PLAYER: 400,
    INVALID_LOBBY_CONFIG: 400,
    INVALID_INPUT: 400,
    INVALID_SWAP_SLOT: 400,
    FREE_MODE_ONLY: 403,
    BOT_FILL_FREE_ONLY: 403,
};

export const LOBBY_SHAPE_COLORS: Record<'1v1' | '2v2' | '4P', readonly string[]> = {
    '1v1': ['green', 'yellow'],
    '2v2': ['green', 'blue', 'red', 'yellow'],
    '4P': ['green', 'red', 'yellow', 'blue'],
};

const BOT_CALLSIGNS = ['Vanguard [AI]', 'Helios [AI]', 'Cipher [AI]', 'Nova [AI]'] as const;

export function parseFreeTurnTimerSecs(value: unknown): 10 | 15 | 20 | null {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const n = Number(value);
    return n === 10 || n === 15 || n === 20 ? n : null;
}

export function enrichLobbyState(
    lobby: Record<string, unknown> | null | undefined,
    metadata?: Record<string, unknown> | null,
    entryFeeOverride?: number | null,
): Record<string, unknown> | null {
    if (!lobby || typeof lobby !== 'object') return null;
    const effectiveFee = Number(entryFeeOverride ?? lobby.entryFee ?? 0);
    const isFree = Number.isFinite(effectiveFee) && effectiveFee === 0;
    const rawSlots = Array.isArray(lobby.slots) ? (lobby.slots as Array<Record<string, unknown>>) : [];
    const enrichedSlots = rawSlots.map((slot, idx) => {
        const pid = typeof slot.playerId === 'string' ? slot.playerId : '';
        const isBot = Boolean(slot.isBot) || pid.startsWith('bot:');
        if (!isBot) return slot;
        const slotIdx = typeof slot.slotIndex === 'number' ? slot.slotIndex : idx;
        const rawName = typeof slot.playerName === 'string' ? slot.playerName.trim() : '';
        return {
            ...slot,
            isBot: true,
            playerName:
                rawName && rawName !== 'Player'
                    ? rawName
                    : BOT_CALLSIGNS[slotIdx % BOT_CALLSIGNS.length],
        };
    });

    const timerFromMeta = isFree ? parseFreeTurnTimerSecs(metadata?.turnTimerSecs) : null;
    const rawDiff = metadata?.botDifficulty;
    const botDifficulty =
        isFree && (rawDiff === 'rookie' || rawDiff === 'pro' || rawDiff === 'master')
            ? rawDiff
            : isFree
              ? 'pro'
              : undefined;

    return {
        ...lobby,
        slots: enrichedSlots,
        ...(isFree ? { turnTimerSecs: timerFromMeta ?? 15, botDifficulty } : {}),
    };
}

export interface LobbyRpcPayload extends Record<string, unknown> {
    ok?: boolean;
    error?: string;
    matchId?: string;
}

export function mapLobbyErrorStatus(code?: string): number {
    if (!code) return 400;
    return ERROR_STATUS_MAP[code] ?? 400;
}

export function resolveEdgeHttpOrigin(): string | null {
    const raw = process.env.NEXT_PUBLIC_ROOM_WS_URL || '';
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('wss://')) return `https://${trimmed.slice('wss://'.length)}`.replace(/\/+$/, '');
    if (trimmed.startsWith('ws://')) return `http://${trimmed.slice('ws://'.length)}`.replace(/\/+$/, '');
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed.replace(/\/+$/, '');
    return null;
}

/**
 * Wave 7.2: Notify the MatchRoom Durable Object directly via Cloudflare's
 * `MATCH_ROOM` binding when running in Workers, falling back to
 * `NEXT_PUBLIC_ROOM_WS_URL` (local dev sidecar) outside Cloudflare Workers.
 */
export async function notifyRoomLobbySync(matchId: string | undefined | null): Promise<void> {
    if (!matchId || typeof matchId !== 'string') return;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceKey) return;

    const reqInit: RequestInit = {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ matchId }),
    };

    try {
        const { getCloudflareContext } = await import('@opennextjs/cloudflare');
        const cfEnv = (await getCloudflareContext({ async: true })).env as unknown as {
            MATCH_ROOM?: {
                idFromName(name: string): unknown;
                get(id: unknown): { fetch(req: Request): Promise<Response> };
            };
        };
        if (cfEnv?.MATCH_ROOM) {
            const stub = cfEnv.MATCH_ROOM.get(cfEnv.MATCH_ROOM.idFromName(matchId));
            await stub.fetch(
                new Request(`https://room.internal/api/room/${encodeURIComponent(matchId)}/lobby-sync`, reqInit),
            );
            return;
        }
    } catch {
        // Outside Cloudflare Workers runtime (local dev / tests) — fall through to HTTP origin
    }

    const origin = resolveEdgeHttpOrigin();
    if (!origin) return;
    try {
        await fetch(`${origin}/api/room/${encodeURIComponent(matchId)}/lobby-sync`, {
            ...reqInit,
            signal: AbortSignal.timeout(800),
        });
    } catch {
        // Non-fatal: peers also pull on WS connect or `lobby_refresh`.
    }
}

export function lobbyRpcResponse(data: LobbyRpcPayload) {
    if (!data || data.ok === false) {
        return NextResponse.json(
            {
                ok: false,
                error: data?.error || 'LOBBY_ACTION_FAILED',
                code: data?.error || 'LOBBY_ACTION_FAILED',
                ...data,
            },
            { status: mapLobbyErrorStatus(typeof data?.error === 'string' ? data.error : undefined) },
        );
    }
    return NextResponse.json(data);
}

export async function runLobbyRpc(fnName: string, args: Record<string, unknown>): Promise<LobbyRpcPayload> {
    const db = serviceDb();
    const { data, error } = await (db as unknown as {
        rpc: (name: string, params: Record<string, unknown>) => Promise<{ data: LobbyRpcPayload | null; error: { message?: string } | null }>;
    }).rpc(fnName, args);

    if (error) {
        const msg = String(error.message || 'Lobby RPC failed');
        if (msg.includes('INSUFFICIENT_VAULT_BALANCE') || msg.includes('VAULT_')) {
            return { ok: false, error: 'INSUFFICIENT_VAULT_BALANCE', details: msg };
        }
        throw new Error(msg);
    }
    return (data || { ok: false, error: 'EMPTY_RPC_RESPONSE' }) as LobbyRpcPayload;
}
