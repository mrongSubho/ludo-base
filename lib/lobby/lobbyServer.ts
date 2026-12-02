import { NextResponse } from 'next/server';
import { serviceDb } from '@/lib/serverAuth';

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
};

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
    const raw =
        process.env.NEXT_PUBLIC_ROOM_WS_URL ||
        process.env.NEXT_PUBLIC_EDGE_SERVER_URL ||
        '';
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('wss://')) return `https://${trimmed.slice('wss://'.length)}`.replace(/\/+$/, '');
    if (trimmed.startsWith('ws://')) return `http://${trimmed.slice('ws://'.length)}`.replace(/\/+$/, '');
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed.replace(/\/+$/, '');
    return null;
}

/**
 * Best-effort notification to the MatchRoom Durable Object (or local dev room server)
 * to refresh Postgres `lobby_build_state` / `matches` and fan out to connected peers.
 */
export async function notifyRoomLobbySync(matchId: string | undefined | null): Promise<void> {
    if (!matchId || typeof matchId !== 'string') return;
    const origin = resolveEdgeHttpOrigin();
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!origin || !serviceKey) return;

    try {
        await fetch(`${origin}/api/room/${encodeURIComponent(matchId)}/lobby-sync`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${serviceKey}`,
            },
            body: JSON.stringify({ matchId }),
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
