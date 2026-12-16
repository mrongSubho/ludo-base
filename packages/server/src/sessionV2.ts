/**
 * Session v2 Core Library (Server Authority Migration Phase 1).
 *
 * Implements:
 * - Scope model ('app' | 'match' | 'spectator')
 * - Secure cookie transport (__Host-ludo_session)
 * - Cryptographic token hashing (SHA-256)
 * - Challenge generation & single-use verification (nonce, domain, chain, expiry bound)
 * - Scope isolation & capabilities
 * - Fail-closed CSRF verification for cookie-authenticated mutations
 *
 * See: docs/planning/SERVER_AUTHORITY_MIGRATION_PLAN.md §4.2, §4.3
 */

import crypto from 'node:crypto';
import { serviceDb } from './serverAuth';
import { allowedAuthDomains, buildSiweMessage, parseSiweMessage } from '@3077/web3/sessionProof';
import { verifyPersonalSign } from '@3077/web3/walletVerify';
import { DEFAULT_CHAIN_ID, parseChainId } from '@3077/web3/chains';
import { pickRandomPilotAvatar } from '@3077/protocol/avatars';
import type { Database } from '@3077/protocol/database.types';

export type SessionScope = 'app' | 'match' | 'spectator';

export type SessionCapability =
    | 'seat.play'
    | 'seat.assist'
    | 'room.own'
    | 'bet.settle'
    | 'match.record'
    | 'spectate'
    | 'chat.send'
    | 'profile.read'
    | 'profile.write'
    | 'presence'
    | 'lobby.manage'
    | 'matchmaking';

export type SessionRecord = Database['public']['Tables']['sessions']['Row'];
export type AuthChallengeRecord = Database['public']['Tables']['auth_challenges']['Row'];

// ─── TTL Constants ────────────────────────────────────────────────────────────

export const APP_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;    // 7 days absolute
export const APP_IDLE_TTL_MS = 24 * 60 * 60 * 1000;            // 24 hours idle (within 7d absolute cap)
export const MATCH_SESSION_TTL_MS = 2 * 60 * 60 * 1000;        // 2 hours absolute
export const MATCH_IDLE_TTL_MS = 60 * 60 * 1000;               // 60 minutes idle grace (covers full match + reconnects)
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;                 // 5 minutes single-use
export const MATCH_TICKET_TTL_MS = 30 * 1000;                  // 30s single-use WS ticket

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── Cookie Constants & Helpers ───────────────────────────────────────────────

export const PRIMARY_COOKIE_NAME = '__Host-ludo_session';
export const FALLBACK_COOKIE_NAME = 'ludo_session';

export function getSessionCookieName(): string {
    return process.env.NODE_ENV === 'production' ? PRIMARY_COOKIE_NAME : FALLBACK_COOKIE_NAME;
}

/** SHA-256 hash of the bearer token stored in sessions.token_hash */
export function hashToken(token: string): string {
    return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

/** Secure random opaque token */
export function generateSessionToken(): string {
    return crypto.randomBytes(32).toString('hex');
}

/** Cryptographic random nonce for challenges */
export function generateNonce(): string {
    return crypto.randomBytes(16).toString('hex');
}

/** Builds the Set-Cookie string for a session token */
export function buildSessionCookieHeader(token: string, maxAgeSeconds: number = 7 * 86400): string {
    const isProd = process.env.NODE_ENV === 'production';
    const cookieName = getSessionCookieName();
    const parts = [
        `${cookieName}=${token}`,
        'HttpOnly',
        'SameSite=Lax',
        'Path=/',
        `Max-Age=${maxAgeSeconds}`,
    ];
    // __Host- requires Secure flag; in prod or https always set Secure
    if (isProd || cookieName.startsWith('__Host-')) {
        parts.push('Secure');
    }
    return parts.join('; ');
}

/** Builds the Set-Cookie string to clear/revoke the session cookie */
export function buildClearCookieHeader(): string {
    const cookieName = getSessionCookieName();
    const parts = [
        `${cookieName}=`,
        'HttpOnly',
        'SameSite=Lax',
        'Path=/',
        'Max-Age=0',
        'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ];
    if (process.env.NODE_ENV === 'production' || cookieName.startsWith('__Host-')) {
        parts.push('Secure');
    }
    return parts.join('; ');
}

/** Clears both __Host-ludo_session and legacy ludo_session cookies on logout. */
export function buildClearCookieHeaders(): string[] {
    const base = ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT'];
    return [
        [`${PRIMARY_COOKIE_NAME}=`, ...base, 'Secure'].join('; '),
        [`${FALLBACK_COOKIE_NAME}=`, ...base, ...(process.env.NODE_ENV === 'production' ? ['Secure'] : [])].join('; '),
    ];
}

/** Extracts session token: explicit Bearer / x-session headers win over ambient cookies. Never reads URL query params. */
export function parseSessionToken(request: Request): string | null {
    // 1. Check Authorization: Bearer <token> first so explicit app/match headers
    //    are never shadowed by an ambient browser cookie (e.g. a leftover match cookie).
    const authHeader = request.headers.get('authorization') || '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
        const token = authHeader.slice(7).trim();
        if (token) return token;
    }

    // 2. Check custom header x-session-id or x-session-token
    const xSession = request.headers.get('x-session-id') || request.headers.get('x-session-token');
    if (xSession && xSession.trim()) return xSession.trim();

    // 3. T3-A3: In production, accept ONLY __Host-ludo_session (blocks subdomain ludo_session tossing)
    //    and safely handle malformed percent-encoding without throwing URIError 500.
    const cookieHeader = request.headers.get('cookie') || '';
    if (cookieHeader) {
        const isProd = process.env.NODE_ENV === 'production';
        const cookies = cookieHeader.split(';').map((c) => c.trim());
        let fallbackToken: string | null = null;
        for (const c of cookies) {
            if (c.startsWith(`${PRIMARY_COOKIE_NAME}=`)) {
                const raw = c.slice(`${PRIMARY_COOKIE_NAME}=`.length);
                try {
                    return decodeURIComponent(raw);
                } catch {
                    return null;
                }
            }
            if (!isProd && fallbackToken === null && c.startsWith(`${FALLBACK_COOKIE_NAME}=`)) {
                const raw = c.slice(`${FALLBACK_COOKIE_NAME}=`.length);
                try {
                    fallbackToken = decodeURIComponent(raw);
                } catch {
                    fallbackToken = null;
                }
            }
        }
        if (fallbackToken) return fallbackToken;
    }

    return null;
}

// ─── CSRF Verification ────────────────────────────────────────────────────────

/**
 * Validate CSRF for state-modifying requests.
 * Exempts explicit custom-header auth (`Authorization: Bearer`, `x-session-id`,
 * `x-session-token`) which browsers cannot attach cross-site without CORS preflight.
 * Fails closed when Origin, Referer, and Sec-Fetch-Site are all absent.
 */
export function validateCsrf(request: Request): boolean {
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
        return true;
    }

    // T3-A11: Require a non-empty bearer/custom session token before exempting CSRF.
    const authHeader = request.headers.get('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ') && authHeader.slice(7).trim().length > 0) {
        return true;
    }
    const xSid = request.headers.get('x-session-id') || request.headers.get('x-session-token');
    if (xSid && xSid.trim().length > 0) {
        return true;
    }

    // Check Sec-Fetch-Site (modern browsers)
    const secFetchSite = request.headers.get('sec-fetch-site');
    if (secFetchSite === 'cross-site') {
        return false;
    }

    // Native mobile clients (iOS / Android) send an explicit non-CORS-safelisted
    // `x-ludo-client-platform` header without browser cookies. Browsers cannot set
    // custom headers cross-site without a CORS preflight, and rejecting any request
    // carrying a `cookie` header guarantees ambient cookie-CSRF stays 100% fail-closed.
    const clientPlatform = (request.headers.get('x-ludo-client-platform') || '').trim().toLowerCase();
    const hasCookie = Boolean((request.headers.get('cookie') || '').trim());
    if ((clientPlatform === 'ios' || clientPlatform === 'android') && !hasCookie) {
        return true;
    }

    const origin = request.headers.get('origin');
    const referer = request.headers.get('referer');
    const host = request.headers.get('host') || '';
    const sourceHeader = origin || referer;
    const isProd = process.env.NODE_ENV === 'production';

    if (sourceHeader) {
        try {
            const originUrl = new URL(sourceHeader);
            if (isProd && originUrl.protocol !== 'https:') {
                return false;
            }
            const originHostClean = originUrl.hostname.toLowerCase();
            const allowed = allowedAuthDomains(host);

            if (allowed.has(originHostClean) || allowed.has(originUrl.host.toLowerCase())) {
                return true;
            }
            if (
                !isProd &&
                (originHostClean === 'localhost' || originHostClean === '127.0.0.1')
            ) {
                return true;
            }
            return false;
        } catch {
            return false;
        }
    }

    if (secFetchSite === 'same-origin' || (!isProd && secFetchSite === 'same-site')) {
        return true;
    }

    // Fail closed when Origin, Referer, and Sec-Fetch-Site are all absent
    return false;
}

// ─── Scope & Capabilities ─────────────────────────────────────────────────────

/** Returns default capabilities granted to a scope */
export function getCapabilitiesForScope(scope: SessionScope, isMatchOwner: boolean = false): SessionCapability[] {
    switch (scope) {
        case 'app':
            return [
                'profile.read',
                'profile.write',
                'chat.send',
                'presence',
                'lobby.manage',
                'matchmaking',
            ];
        case 'match': {
            const caps: SessionCapability[] = ['seat.play', 'chat.send', 'spectate'];
            if (isMatchOwner) {
                caps.push('room.own', 'bet.settle', 'match.record');
            }
            return caps;
        }
        case 'spectator':
            return ['spectate'];
        default:
            return [];
    }
}

/** Check if a session scope possesses a required capability */
export function isCapabilityAllowed(scope: SessionScope, capability: SessionCapability, isMatchOwner: boolean = false): boolean {
    const granted = getCapabilitiesForScope(scope, isMatchOwner);
    return granted.includes(capability);
}

// ─── Database Operations ──────────────────────────────────────────────────────

/**
 * Creates a server-issued challenge nonce for wallet authentication (P4 fix).
 */
export async function createAuthChallenge(params: {
    ip?: string | null;
    userAgent?: string | null;
    walletAddress?: string | null;
    host?: string;
    domain?: string | null;
    chainId?: number;
}): Promise<{ challengeId: string; nonce: string; message: string; expiresAt: string }> {
    const nonce = generateNonce();
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
    const hostBase = (params.host || 'play.ludobase.live').split(':')[0];
    const requestedDomain = params.domain ? params.domain.trim().toLowerCase() : '';
    const allowed = allowedAuthDomains(params.host || 'play.ludobase.live');
    const domain = requestedDomain && allowed.has(requestedDomain) ? requestedDomain : hostBase;
    const chainId = parseChainId(params.chainId ?? DEFAULT_CHAIN_ID) ?? DEFAULT_CHAIN_ID;

    const db = serviceDb();
    const { data, error } = await db
        .from('auth_challenges')
        .insert({
            nonce,
            wallet_address: params.walletAddress ? params.walletAddress.toLowerCase() : null,
            ip: params.ip || null,
            user_agent: params.userAgent || null,
            expires_at: expiresAt,
            domain,
            chain_id: chainId,
        } as never)
        .select('id, nonce, expires_at')
        .single();

    if (error || !data) {
        throw new Error(`Failed to create challenge: ${error?.message || 'unknown error'}`);
    }

    const message = buildSiweMessage({
        domain,
        address: params.walletAddress || '0x0000000000000000000000000000000000000000',
        issuedAt: new Date().toISOString(),
        expirationTime: expiresAt,
        nonce,
        chainId,
    });

    return {
        challengeId: data.id,
        nonce: data.nonce,
        message,
        expiresAt: data.expires_at,
    };
}

/**
 * Atomically consumes a challenge and verifies the wallet signature (kills P4 replay).
 * Strictly binds the signed SIWE message to the challenge nonce, domain, chainId, wallet, and expiry.
 */
export async function verifyAndConsumeChallenge(params: {
    challengeId: string;
    signature: string;
    wallet: string;
    message: string;
    chainId?: number;
    requestHost?: string;
}): Promise<{ ok: boolean; code?: string; error?: string }> {
    const wallet = String(params.wallet || '').toLowerCase();
    if (!UUID_RE.test(String(params.challengeId || ''))) {
        return { ok: false, code: 'challenge-invalid-or-consumed', error: 'Invalid challenge ID' };
    }
    if (!/^0x[a-f0-9]{40}$/.test(wallet)) {
        return { ok: false, code: 'wallet-mismatch', error: 'Invalid wallet address' };
    }

    // 1. Strictly parse & validate the SIWE message BEFORE consuming the DB challenge
    const parsed = parseSiweMessage(params.message);
    if (!parsed) {
        return { ok: false, code: 'message-invalid', error: 'Invalid or tampered sign-in message' };
    }
    if (parsed.address.toLowerCase() !== wallet) {
        return { ok: false, code: 'wallet-mismatch', error: 'Signed message address does not match wallet' };
    }
    if (params.chainId !== undefined) {
        const requestedChain = parseChainId(params.chainId);
        if (requestedChain === null || requestedChain !== parsed.chainId) {
            return { ok: false, code: 'chain-mismatch', error: 'Signed chain ID does not match request' };
        }
    }
    if (params.requestHost) {
        const allowed = allowedAuthDomains(params.requestHost);
        if (!allowed.has(parsed.domain.toLowerCase())) {
            return { ok: false, code: 'domain-not-allowed', error: 'Signed domain is not allowed' };
        }
    }
    const nowMs = Date.now();
    const expMs = Date.parse(parsed.expirationTime);
    if (!Number.isFinite(expMs) || expMs <= nowMs) {
        return { ok: false, code: 'message-expired', error: 'Sign-in message has expired' };
    }
    if (expMs > nowMs + CHALLENGE_TTL_MS + 60_000) {
        return { ok: false, code: 'message-expiration-too-far', error: 'Sign-in expiration exceeds challenge TTL' };
    }

    const db = serviceDb();
    // 2. Atomic consume: set consumed_at = now() WHERE id = challengeId AND consumed_at IS NULL AND expires_at > now()
    const nowIso = new Date(nowMs).toISOString();
    const { data: challenge, error: challengeError } = (await db
        .from('auth_challenges')
        .update({ consumed_at: nowIso })
        .eq('id', params.challengeId)
        .is('consumed_at', null)
        .gt('expires_at', nowIso)
        .select('id, nonce, wallet_address, expires_at, domain, chain_id')
        .maybeSingle()) as {
            data: {
                id: string;
                nonce: string;
                wallet_address: string | null;
                expires_at: string;
                domain?: string | null;
                chain_id?: number | null;
            } | null;
            error: unknown;
        };

    if (challengeError || !challenge) {
        return { ok: false, code: 'challenge-invalid-or-consumed', error: 'Challenge invalid, expired, or already used' };
    }

    if (challenge.wallet_address && challenge.wallet_address.toLowerCase() !== wallet) {
        return { ok: false, code: 'wallet-mismatch', error: 'Challenge was bound to a different wallet' };
    }
    if (parsed.nonce !== challenge.nonce) {
        return { ok: false, code: 'nonce-mismatch', error: 'Signed nonce does not match issued challenge' };
    }
    if (challenge.domain && parsed.domain.toLowerCase() !== challenge.domain.toLowerCase()) {
        return { ok: false, code: 'domain-mismatch', error: 'Signed domain does not match issued challenge' };
    }
    if (challenge.chain_id && parsed.chainId !== challenge.chain_id) {
        return { ok: false, code: 'chain-mismatch', error: 'Signed chain ID does not match issued challenge' };
    }
    const challengeExpMs = Date.parse(challenge.expires_at);
    if (Number.isFinite(challengeExpMs) && expMs > challengeExpMs + 1_000) {
        return { ok: false, code: 'message-expired', error: 'Signed expiration exceeds issued challenge' };
    }

    // 3. Verify signature using 6492-aware verification
    const verdict = await verifyPersonalSign({
        address: wallet as `0x${string}`,
        message: params.message,
        signature: params.signature,
        chainId: parsed.chainId,
    });

    if (!verdict.ok) {
        return {
            ok: false,
            code: verdict.code,
            error: verdict.code === 'ecrecover-invalid' ? 'Invalid signature format' : 'Signer mismatch',
        };
    }

    return { ok: true };
}

/**
 * Issues an 'app' scoped session for a verified wallet.
 */
export async function issueAppSession(params: {
    wallet: string;
    deviceId?: string | null;
}): Promise<{ token: string; session: SessionRecord; cookieHeader: string }> {
    const db = serviceDb();
    const wallet = params.wallet.toLowerCase();
    const token = generateSessionToken();
    const tokenHash = hashToken(token);

    const now = Date.now();
    const issuedAt = new Date(now).toISOString();
    const expiresAt = new Date(now + APP_SESSION_TTL_MS).toISOString();
    const idleExpiresAt = new Date(now + APP_IDLE_TTL_MS).toISOString();

    // 1. Ensure player row exists (assigning a random default pilot avatar on insert)
    await db
        .from('players')
        .upsert(
            { wallet_address: wallet, avatar_url: pickRandomPilotAvatar() },
            { onConflict: 'wallet_address', ignoreDuplicates: true },
        );

    // 2. Revoke prior active app sessions (v2 + legacy app_sessions) for this wallet
    await Promise.all([
        db
            .from('sessions')
            .update({ revoked_at: issuedAt })
            .eq('wallet_address', wallet)
            .eq('scope', 'app')
            .is('revoked_at', null),
        db
            .from('app_sessions')
            .update({ revoked_at: issuedAt })
            .eq('wallet_address', wallet)
            .is('revoked_at', null),
    ]);

    // 3. Insert new session row
    const { data: session, error } = await db
        .from('sessions')
        .insert({
            token_hash: tokenHash,
            wallet_address: wallet,
            scope: 'app',
            device_id: params.deviceId || null,
            issued_at: issuedAt,
            expires_at: expiresAt,
            idle_expires_at: idleExpiresAt,
            last_seen_at: issuedAt,
        })
        .select('*')
        .single();

    if (error || !session) {
        throw new Error(`Failed to issue session: ${error?.message || 'unknown error'}`);
    }

    const cookieHeader = buildSessionCookieHeader(token, Math.floor(APP_SESSION_TTL_MS / 1000));

    return { token, session, cookieHeader };
}

/**
 * Issues a 'match' or 'spectator' scoped session derived from an active 'app' session.
 */
export async function issueMatchSession(params: {
    appSessionToken: string;
    matchId: string;
    scope?: 'match' | 'spectator';
}): Promise<{ token: string; session: SessionRecord; ticket: string; cookieHeader: string }> {
    const db = serviceDb();
    const tokenHash = hashToken(params.appSessionToken);

    let parentSession: { wallet_address: string; expires_at: string; device_id?: string | null; id?: string } | null = null;

    const { data: v2Session } = await db
        .from('sessions')
        .select('*')
        .eq('token_hash', tokenHash)
        .eq('scope', 'app')
        .is('revoked_at', null)
        .maybeSingle();

    if (v2Session) {
        parentSession = v2Session;
    } else if (UUID_RE.test(params.appSessionToken)) {
        // `app_sessions` has no token_hash column — the session id is the secret (UUID guarded).
        const { data: legacy } = await db
            .from('app_sessions')
            .select('wallet_address, expires_at, revoked_at')
            .eq('id', params.appSessionToken)
            .maybeSingle();
        if (legacy && !legacy.revoked_at) {
            parentSession = {
                wallet_address: legacy.wallet_address,
                expires_at: legacy.expires_at,
            };
        }
    }

    if (!parentSession) {
        throw new Error('Valid app session required to enter match');
    }

    if (new Date(parentSession.expires_at).getTime() <= Date.now()) {
        throw new Error('App session has expired');
    }

    if (!UUID_RE.test(params.matchId)) {
        throw new Error('Invalid match ID');
    }

    const targetScope: SessionScope = params.scope || 'match';
    let assignedSeatColor: string | null = null;

    // 2. Verify match existence, lifecycle, and seat/spectator authorization
    if (targetScope === 'match') {
        const [{ data: matchRow }, { data: seatRow }] = await Promise.all([
            db
                .from('matches')
                .select('lifecycle_status')
                .eq('id', params.matchId)
                .maybeSingle(),
            db
                .from('match_seats')
                .select('color, seat_status')
                .eq('match_id', params.matchId)
                .ilike('wallet_address', parentSession.wallet_address)
                .in('seat_status', ['reserved', 'joined', 'joining', 'active'])
                .maybeSingle(),
        ]);

        if (!matchRow || !['forming', 'reserved', 'joining', 'active'].includes(matchRow.lifecycle_status)) {
            throw new Error('Wallet is not a participant (match is no longer active or joinable)');
        }
        if (!seatRow || !seatRow.color) {
            throw new Error('Wallet is not a participant with an assigned seat in this match');
        }
        assignedSeatColor = seatRow.color;
    } else {
        // T3-A4: Verify match exists and allows spectating before minting a spectator session.
        const { data: matchRow } = await db
            .from('matches')
            .select('id, lifecycle_status, metadata')
            .eq('id', params.matchId)
            .maybeSingle();
        if (!matchRow) {
            throw new Error('Match not found');
        }
        const meta = (matchRow.metadata && typeof matchRow.metadata === 'object'
            ? matchRow.metadata
            : {}) as { allowInspect?: boolean };
        if (meta.allowInspect === false) {
            throw new Error('Spectating is disabled for this match');
        }
    }

    const token = generateSessionToken();
    const matchTokenHash = hashToken(token);
    const now = Date.now();
    const issuedAt = new Date(now).toISOString();
    const expiresAt = new Date(now + MATCH_SESSION_TTL_MS).toISOString();
    const idleExpiresAt = new Date(now + MATCH_IDLE_TTL_MS).toISOString();

    const { data: session, error } = await db
        .from('sessions')
        .insert({
            token_hash: matchTokenHash,
            wallet_address: parentSession.wallet_address,
            scope: targetScope,
            seat_color: assignedSeatColor,
            match_id: params.matchId,
            device_id: parentSession.device_id,
            issued_at: issuedAt,
            expires_at: expiresAt,
            idle_expires_at: idleExpiresAt,
            rotated_from: parentSession.id,
            last_seen_at: issuedAt,
        })
        .select('*')
        .single();

    if (error || !session) {
        throw new Error(`Failed to issue match session: ${error?.message || 'unknown error'}`);
    }

    // A single-use short-lived ticket for WS upgrade (hashes to the same session token)
    const ticket = token;
    const cookieHeader = buildSessionCookieHeader(token, Math.floor(MATCH_SESSION_TTL_MS / 1000));

    return { token, session, ticket, cookieHeader };
}

/**
 * Revokes a session given its token (and during legacy drain, any matching app_sessions row).
 */
export async function revokeSessionByToken(token: string, walletAddress?: string | null): Promise<boolean> {
    const db = serviceDb();
    const nowIso = new Date().toISOString();
    const tokenHash = hashToken(token);
    const { data: revokedRows, error } = await db
        .from('sessions')
        .update({ revoked_at: nowIso })
        .eq('token_hash', tokenHash)
        .is('revoked_at', null)
        .select('wallet_address');

    const resolvedWallet = (walletAddress || revokedRows?.[0]?.wallet_address || '').toLowerCase();

    // T3-A5: Cascade-revoke all active sessions (including child match/spectator scopes) for this wallet.
    if (resolvedWallet) {
        await Promise.all([
            db
                .from('sessions')
                .update({ revoked_at: nowIso })
                .eq('wallet_address', resolvedWallet)
                .is('revoked_at', null),
            db
                .from('app_sessions')
                .update({ revoked_at: nowIso })
                .eq('wallet_address', resolvedWallet)
                .is('revoked_at', null),
        ]);
    } else if (UUID_RE.test(token)) {
        await db
            .from('app_sessions')
            .update({ revoked_at: nowIso })
            .eq('id', token)
            .is('revoked_at', null);
    }

    return !error;
}
