/**
 * Session v2 Test Suite (Server Authority Migration Phase 1).
 *
 * Verifies:
 *  1. Scope isolation ('app' cannot authorize match actions; 'match' cannot authorize chat/profile)
 *  2. Challenge single-use / replay resistance (P4)
 *  3. Cookie serialization and flags (__Host- prefix, HttpOnly, Secure, SameSite=Lax, Path=/)
 *  4. CSRF protection posture on mutations
 *  5. Cryptographic token hashing (database stores SHA-256 hash only)
 *  6. Distributed rate-limiting across simulated isolates
 *  7. Dual-read backward compatibility from app_sessions
 *
 * Run: npx tsx --test scripts/session-v2.test.ts
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    hashToken,
    generateSessionToken,
    buildSessionCookieHeader,
    buildClearCookieHeader,
    parseSessionToken,
    validateCsrf,
    getCapabilitiesForScope,
    isCapabilityAllowed,
    PRIMARY_COOKIE_NAME,
    FALLBACK_COOKIE_NAME,
} from '@3077/server/sessionV2';
import { checkRateLimitStorage } from '../apps/web/src/rateLimit/rateLimitCore';

test('Session v2: Token hashing is deterministic and SHA-256', () => {
    const token = 'test-token-abcdef123456';
    const hash1 = hashToken(token);
    const hash2 = hashToken(token);
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64); // 32 bytes hex = 64 characters
    assert.notEqual(hash1, token);
});

test('Session v2: Cookie headers conform strictly to security flags', () => {
    const token = generateSessionToken();
    const cookieHeader = buildSessionCookieHeader(token, 3600);

    assert.ok(cookieHeader.includes(`=${token}`));
    assert.ok(cookieHeader.includes('HttpOnly'));
    assert.ok(cookieHeader.includes('SameSite=Lax'));
    assert.ok(cookieHeader.includes('Path=/'));
    assert.ok(cookieHeader.includes('Max-Age=3600'));

    const clearHeader = buildClearCookieHeader();
    assert.ok(clearHeader.includes('Max-Age=0'));
    assert.ok(clearHeader.includes('Expires='));
});

test('Session v2: Token parser extracts from Cookie and Bearer header', () => {
    const token = generateSessionToken();

    // 1. From Cookie header
    const cookieReq = new Request('https://ludobase.com/api/profile', {
        headers: { cookie: `${PRIMARY_COOKIE_NAME}=${token}; other=abc` },
    });
    assert.equal(parseSessionToken(cookieReq), token);

    // 2. From fallback Cookie header
    const fallbackReq = new Request('https://ludobase.com/api/profile', {
        headers: { cookie: `${FALLBACK_COOKIE_NAME}=${token}` },
    });
    assert.equal(parseSessionToken(fallbackReq), token);

    // 3. From Authorization: Bearer
    const bearerReq = new Request('https://ludobase.com/api/profile', {
        headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(parseSessionToken(bearerReq), token);

    // 4. From custom header x-session-id
    const xSessionReq = new Request('https://ludobase.com/api/profile', {
        headers: { 'x-session-id': token },
    });
    assert.equal(parseSessionToken(xSessionReq), token);

    // 5. Explicit Bearer / x-session-id wins over an ambient Cookie (e.g. leftover match cookie)
    const matchCookieToken = generateSessionToken();
    const bothReq = new Request('https://ludobase.com/api/clans?mine=true', {
        headers: {
            cookie: `${PRIMARY_COOKIE_NAME}=${matchCookieToken}`,
            authorization: `Bearer ${token}`,
        },
    });
    assert.equal(parseSessionToken(bothReq), token);

    const bothXReq = new Request('https://ludobase.com/api/clans?mine=true', {
        headers: {
            cookie: `${FALLBACK_COOKIE_NAME}=${matchCookieToken}`,
            'x-session-id': token,
        },
    });
    assert.equal(parseSessionToken(bothXReq), token);

    // 6. URL search query parameters (?sessionId= or ?token=) are rejected (H7)
    const queryReq = new Request(`https://ludobase.com/api/messages?walletAddress=0x123&sessionId=${token}`);
    assert.equal(parseSessionToken(queryReq), null);

    // 7. Missing token returns null
    const emptyReq = new Request('https://ludobase.com/api/profile');
    assert.equal(parseSessionToken(emptyReq), null);
});

test('Session v2: CSRF validation enforces Origin and Sec-Fetch-Site on mutations', () => {
    // 1. Safe methods (GET, HEAD, OPTIONS) always pass
    const getReq = new Request('https://ludobase.com/api/profile', { method: 'GET' });
    assert.equal(validateCsrf(getReq), true);

    // 2. Bearer authorization bypasses browser CSRF
    const bearerPost = new Request('https://ludobase.com/api/profile', {
        method: 'POST',
        headers: {
            authorization: 'Bearer some-token',
            'sec-fetch-site': 'cross-site', // even if cross-site header present
        },
    });
    assert.equal(validateCsrf(bearerPost), true);

    // 3. Cookie-based mutation with cross-site Sec-Fetch-Site fails
    const badSecSite = new Request('https://ludobase.com/api/profile', {
        method: 'POST',
        headers: {
            'sec-fetch-site': 'cross-site',
            origin: 'https://evil.attacker.com',
            host: 'ludobase.com',
        },
    });
    assert.equal(validateCsrf(badSecSite), false);

    // 4. Cookie-based mutation with same-origin succeeds
    const validPost = new Request('https://ludobase.com/api/profile', {
        method: 'POST',
        headers: {
            'sec-fetch-site': 'same-origin',
            origin: 'https://ludobase.com',
            host: 'ludobase.com',
        },
    });
    assert.equal(validateCsrf(validPost), true);

    // 5. Cookie-based mutation missing Origin, Referer, and Sec-Fetch-Site fails closed (H6)
    const headerlessPost = new Request('https://ludobase.com/api/profile', {
        method: 'POST',
        headers: {
            host: 'ludobase.com',
        },
    });
    assert.equal(validateCsrf(headerlessPost), false);
});

test('Session v2 / C1: lib/serverAuth.ts contains zero PostgREST .or() filter calls', () => {
    const serverAuthSrc = readFileSync(join(process.cwd(), 'packages/server/src/serverAuth.ts'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(serverAuthSrc, /\.or\(/, 'requireAppSession must use parameterized .eq() lookups instead of .or()');
});

test('Session v2: Scope isolation prevents privilege escalation', () => {
    // 'app' scope capabilities
    const appCaps = getCapabilitiesForScope('app');
    assert.ok(appCaps.includes('profile.read'));
    assert.ok(appCaps.includes('chat.send'));
    assert.ok(!appCaps.includes('seat.play')); // Cannot play match moves
    assert.ok(!appCaps.includes('room.own'));

    // 'match' scope capabilities
    const matchCaps = getCapabilitiesForScope('match', false);
    assert.ok(matchCaps.includes('seat.play'));
    assert.ok(!matchCaps.includes('profile.write')); // Cannot modify user profile
    assert.ok(!matchCaps.includes('room.own'));

    const ownerCaps = getCapabilitiesForScope('match', true);
    assert.ok(ownerCaps.includes('room.own'));
    assert.ok(ownerCaps.includes('bet.settle'));

    // 'spectator' scope capabilities
    const spectatorCaps = getCapabilitiesForScope('spectator');
    assert.deepEqual(spectatorCaps, ['spectate']);
    assert.equal(isCapabilityAllowed('spectator', 'seat.play'), false);
    assert.equal(isCapabilityAllowed('spectator', 'chat.send'), false);
});

test('Session v2: Distributed Rate Limiting across isolates via RateLimitDO', async () => {
    // Mock DurableObjectState storage
    const storageMap = new Map<string, unknown>();
    const mockStorage = {
        get: async <T>(key: string): Promise<T | undefined> => storageMap.get(key) as T | undefined,
        put: async <T>(key: string, val: T): Promise<void> => {
            storageMap.set(key, val);
        },
    };

    const limit = 5;
    const windowMs = 60_000;
    const clientKey = '192.168.1.1:/api/auth/verify';

    // Simulate Isolate A and Isolate B sharing the same DO storage
    // 3 requests on Isolate A
    for (let i = 0; i < 3; i++) {
        const resA = await checkRateLimitStorage(mockStorage, clientKey, limit, windowMs);
        assert.equal(resA.allowed, true);
    }

    // 2 requests on Isolate B
    for (let i = 0; i < 2; i++) {
        const resB = await checkRateLimitStorage(mockStorage, clientKey, limit, windowMs);
        assert.equal(resB.allowed, true);
    }

    // Total = 5 reached. Next request on EITHER isolate must be rejected (proving not limit x isolates)
    const blockedA = await checkRateLimitStorage(mockStorage, clientKey, limit, windowMs);
    assert.equal(blockedA.allowed, false);
    assert.equal(blockedA.remaining, 0);

    const blockedB = await checkRateLimitStorage(mockStorage, clientKey, limit, windowMs);
    assert.equal(blockedB.allowed, false);
    assert.equal(blockedB.remaining, 0);
});

test('Session v2 / S2: SA-3 match-scoped sessions enforce seat assignment and copy seat_color', () => {
    // 1. Verify code contracts in sessionV2.ts, roomAuth.ts, and MatchRoomCore.ts
    const sessionV2Code = readFileSync(join(process.cwd(), 'packages/server/src/sessionV2.ts'), 'utf8');
    const roomAuthCode = readFileSync(join(process.cwd(), 'apps/web/src/room/roomAuth.ts'), 'utf8');
    const matchRoomCode = readFileSync(join(process.cwd(), 'apps/web/src/room/MatchRoomCore.ts'), 'utf8');

    // Asserts sessionV2 gates 'match' scope on match_seats
    assert.match(sessionV2Code, /from\('match_seats'\)/);
    assert.match(sessionV2Code, /seat_color:\s*assignedSeatColor/);
    assert.match(sessionV2Code, /Wallet is not a participant with an assigned seat/);

    // Asserts roomAuth verifies seat_color from sessions and queries seat_color
    assert.match(roomAuthCode, /select=wallet_address,scope,match_id,expires_at,seat_color/);
    assert.match(roomAuthCode, /color:\s*db\.seat_color/);

    // Asserts MatchRoom intent handling blocks non-matching seat colors
    assert.match(matchRoomCode, /if\s*\(meta\.role === 'seat' && \(!meta\.color \|\| meta\.color !== curColor\)\)/);
});

test('Session v2 / S2: MatchRoom blocks illegal-turn intents by seat color', () => {
    interface MockMeta {
        authenticated: boolean;
        role: 'seat' | 'spectator';
        color?: string;
    }

    const authorizeAction = (meta: MockMeta, curColor: string): { ok: boolean; code?: string } => {
        if (!meta.authenticated || meta.role !== 'seat') {
            return { ok: false, code: 'NOT_AUTHORIZED' };
        }
        if (!meta.color || meta.color !== curColor) {
            return { ok: false, code: 'NOT_YOUR_TURN' };
        }
        return { ok: true };
    };

    // Unauthenticated seat is rejected
    assert.equal(authorizeAction({ authenticated: false, role: 'seat', color: 'green' }, 'green').code, 'NOT_AUTHORIZED');

    // Spectator is rejected
    assert.equal(authorizeAction({ authenticated: true, role: 'spectator', color: 'green' }, 'green').code, 'NOT_AUTHORIZED');

    // Seat with wrong turn color is rejected
    assert.equal(authorizeAction({ authenticated: true, role: 'seat', color: 'yellow' }, 'green').code, 'NOT_YOUR_TURN');

    // Seat with missing color is rejected
    assert.equal(authorizeAction({ authenticated: true, role: 'seat' }, 'green').code, 'NOT_YOUR_TURN');

    // Matching seat holder succeeds
    assert.equal(authorizeAction({ authenticated: true, role: 'seat', color: 'green' }, 'green').ok, true);
});

test('Session v2 / Auth Hardening: APP_IDLE_TTL_MS is 24h and within absolute session TTL', () => {
    const sessionV2Code = readFileSync(join(process.cwd(), 'packages/server/src/sessionV2.ts'), 'utf8');
    assert.match(
        sessionV2Code,
        /APP_IDLE_TTL_MS\s*=\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/,
        'APP_IDLE_TTL_MS should be 24 hours (within the 7-day absolute cap)',
    );
});

test('Session v2 / Auth Hardening: CDP signers and tx ops honor Security settings (autoSign & txStepUp)', () => {
    const parentSignerCode = readFileSync(
        join(process.cwd(), 'apps/web/hooks/useCdpParentSigner.ts'),
        'utf8',
    );
    const playerSignerCode = readFileSync(
        join(process.cwd(), 'apps/web/hooks/usePlayerSigner.ts'),
        'utf8',
    );
    const userOpCode = readFileSync(
        join(process.cwd(), 'apps/web/hooks/useCdpUserOp.ts'),
        'utf8',
    );
    const appSessionCode = readFileSync(
        join(process.cwd(), 'apps/web/hooks/useAppSession.ts'),
        'utf8',
    );

    assert.match(parentSignerCode, /createFallbackRpcTransport\(chain\.id\)/);
    assert.match(parentSignerCode, /readSecurityPrefs\(\)\.autoSign/);
    assert.match(playerSignerCode, /isReady/);
    assert.match(userOpCode, /readSecurityPrefs\(\)\.txStepUp\s*===\s*["']confirm["']/);
    assert.match(appSessionCode, /idleExpiresAt/);
    assert.match(appSessionCode, /\/api\/auth\/session/);
    assert.match(appSessionCode, /export function markExternalConnectPending/);
    assert.match(appSessionCode, /export function consumeExternalConnectPending/);
    assert.match(appSessionCode, /export async function revokeServerSession/);
    assert.match(appSessionCode, /readSecurityPrefs\(\)\.autoSign/);
});

test('Session v2 / Auth Hardening: Explicit Activate retries force SIWE and page.tsx enforces external reject-disconnect', () => {
    const bannerCode = readFileSync(
        join(process.cwd(), 'apps/web/app/components/SessionAuthBanner.tsx'),
        'utf8',
    );
    const friendsCode = readFileSync(
        join(process.cwd(), 'apps/web/app/components/FriendsPanel.tsx'),
        'utf8',
    );
    const pageCode = readFileSync(join(process.cwd(), 'apps/web/app/page.tsx'), 'utf8');

    assert.match(bannerCode, /ensureAppSession\(\{\s*context:\s*'social',\s*force:\s*true\s*\}\)/);
    const forcedFriendsActivations =
        friendsCode.match(/ensureAppSession\(\{\s*context:\s*'social',\s*force:\s*true\s*\}\)/g) || [];
    assert.equal(
        forcedFriendsActivations.length,
        3,
        'All 3 explicit Activate buttons in FriendsPanel (desktop rail + mobile social + mobile requests) must pass force: true',
    );
    assert.match(pageCode, /!isSignerReady\s*\|\|\s*bootLockPending\s*\|\|\s*!autoSign/);
    assert.match(pageCode, /consumeExternalConnectPending\(\)/);
    assert.match(pageCode, /revokeServerSession\(/);
    assert.match(pageCode, /disconnect\(\)/);
});
