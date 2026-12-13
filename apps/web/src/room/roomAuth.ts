/**
 * Session/ticket/cookie verification against Postgres `sessions` for MatchRoomCore (Wave 5.1).
 */

import type { RoomErrorCode } from '@3077/protocol/roomCodes';
import { hashToken } from '@3077/server/sessionV2';
import { getPostgresEnv } from './roomPersistence';
import type { RoomEnv } from './roomTypes';

export interface VerifiedRoomSession {
  ok: boolean;
  wallet?: string;
  role: 'seat' | 'spectator';
  color?: string;
  code?: RoomErrorCode;
  error?: string;
}

interface SessionDbRow {
  wallet_address: string;
  scope: string;
  match_id?: string;
  expires_at?: string | null;
  seat_color?: string | null;
  idle_expires_at?: string | null;
}

export async function queryDatabaseSession(
  env: RoomEnv,
  tokenHash: string,
): Promise<{ status: 'ok'; row: SessionDbRow } | { status: 'expired' } | { status: 'missing' } | { status: 'unavailable' }> {
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (!supabaseUrl || !serviceKey) return { status: 'unavailable' };

  try {
    const url = `${supabaseUrl}/rest/v1/sessions?token_hash=eq.${encodeURIComponent(tokenHash)}&revoked_at=is.null&select=wallet_address,scope,match_id,expires_at,seat_color,idle_expires_at`;
    const res = await fetch(url, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      signal: AbortSignal.timeout(6_000),
    });
    if (res.status >= 500 || res.status === 429) return { status: 'unavailable' };
    if (!res.ok) return { status: 'missing' };
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) return { status: 'missing' };
    const row = data[0] as SessionDbRow;
    const nowMs = Date.now();
    if (row.expires_at && new Date(row.expires_at).getTime() <= nowMs) return { status: 'expired' };
    if (row.idle_expires_at && new Date(row.idle_expires_at).getTime() <= nowMs) return { status: 'expired' };
    return { status: 'ok', row };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function verifyRoomTicket(
  env: RoomEnv,
  ticket: string,
  matchId: string,
): Promise<VerifiedRoomSession> {
  const tokenHash = await hashToken(ticket);
  const lookup = await queryDatabaseSession(env, tokenHash);
  if (lookup.status === 'unavailable') {
    return { ok: false, role: 'spectator', code: 'ROOM_INTENT_FAILED', error: 'Auth backend temporarily unavailable' };
  }
  if (lookup.status === 'expired') {
    return { ok: false, role: 'spectator', code: 'SESSION_EXPIRED', error: 'Match session has expired' };
  }
  if (lookup.status === 'missing' || lookup.row.match_id !== matchId) {
    return { ok: false, role: 'spectator', code: 'TICKET_INVALID', error: 'Invalid or expired match ticket' };
  }
  return {
    ok: true,
    wallet: lookup.row.wallet_address,
    role: lookup.row.scope === 'match' ? 'seat' : 'spectator',
    color: lookup.row.seat_color || undefined,
  };
}

export async function verifyRoomCookie(
  env: RoomEnv,
  cookieHeader: string,
  matchId: string,
): Promise<VerifiedRoomSession> {
  const cookies = cookieHeader.split(';').map((c) => c.trim());
  let rawToken: string | null = null;
  for (const c of cookies) {
    if (c.startsWith('__Host-ludo_session=')) {
      rawToken = c.slice('__Host-ludo_session='.length);
      break;
    }
    if (c.startsWith('ludo_session=') && !rawToken) {
      rawToken = c.slice('ludo_session='.length);
    }
  }
  if (!rawToken) return { ok: false, role: 'spectator' };
  let decoded = rawToken;
  try {
    decoded = decodeURIComponent(rawToken);
  } catch {
    // Keep raw token if not percent-encoded
  }
  return verifyRoomSessionToken(env, decoded, matchId, 'token');
}

export async function verifyRoomSessionToken(
  env: RoomEnv,
  token: string,
  matchId: string,
  credentialKind: 'token' | 'ticket' = 'token',
): Promise<VerifiedRoomSession> {
  const tokenHash = await hashToken(token);
  const lookup = await queryDatabaseSession(env, tokenHash);
  if (lookup.status === 'unavailable') {
    return { ok: false, role: 'spectator', code: 'ROOM_INTENT_FAILED', error: 'Auth backend temporarily unavailable' };
  }
  if (lookup.status === 'expired') {
    return { ok: false, role: 'spectator', code: 'SESSION_EXPIRED', error: 'Session expired' };
  }
  if (lookup.status === 'missing') {
    return {
      ok: false,
      role: 'spectator',
      code: credentialKind === 'ticket' ? 'TICKET_INVALID' : 'NOT_AUTHORIZED',
      error: 'Session not found',
    };
  }
  const db = lookup.row;
  if (db.scope === 'match' && db.match_id === matchId) {
    return { ok: true, wallet: db.wallet_address, role: 'seat', color: db.seat_color || undefined };
  }
  if (db.scope === 'spectator' && db.match_id === matchId) {
    return { ok: true, wallet: db.wallet_address, role: 'spectator' };
  }
  if (db.scope === 'app') {
    return { ok: true, wallet: db.wallet_address, role: 'spectator' };
  }
  return { ok: false, role: 'spectator', code: 'NOT_AUTHORIZED', error: 'Insufficient session scope' };
}
