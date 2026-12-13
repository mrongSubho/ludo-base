/**
 * Phase 3 Cross-Client Readiness Hardening Test Suite.
 *
 * Verifies:
 *  1. ConfigBuckets[1005] minClientVersion ({ web, ios, android }) & minRoomProtocolVersion
 *  2. Semver comparison & client platform/version gate (isClientVersionSupported, isSupportedProtocolVersion)
 *  3. RoomClient.sendJoinFrame() emits clientPlatform & clientVersion and halts reconnect on
 *     { t: 'rejected', code: 'PROTOCOL_MISMATCH', upgradeRequired: true }
 *  4. MatchRoomCore join & message handlers reject outdated protocol or native client versions
 *     with { t: 'rejected', code: 'PROTOCOL_MISMATCH', upgradeRequired: true }
 *  5. Mobile SIWE domain/scheme allowlist (SIWE_ALLOWED_DOMAINS + ludo3077:// URI round-trip)
 *     and /api/auth/challenge, /api/auth/verify, /api/siwe/verify, /api/auth/match bearer contract
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_CONFIG_BUCKETS } from '@3077/protocol/configTypes';
import {
  compareSemver,
  isClientVersionSupported,
  isSupportedProtocolVersion,
  ROOM_PROTOCOL_VERSION,
} from '@3077/protocol/roomProtocol';
import { RoomError, isRoomError } from '@3077/protocol/roomCodes';
import { RoomClient } from '@3077/client/netcode/roomClient';
import { configurePlatformAdapters } from '@3077/client/platformAdapters';
import {
  allowedAuthDomains,
  buildSiweMessage,
  parseSiweMessage,
} from '@3077/web3/sessionProof';
import { signConfigEnvelope } from '@3077/server/configRegistry';
import { MatchRoomCore } from '../apps/web/src/room/MatchRoomCore';

const root = join(import.meta.dirname ?? __dirname, '..');

class MockClientSocket {
  public readyState = 0;
  public sent: Array<Record<string, unknown>> = [];
  public closed = false;
  public onopen: (() => void) | null = null;
  public onmessage: ((ev: { data: string }) => void) | null = null;
  public onerror: ((ev: unknown) => void) | null = null;
  public onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;

  constructor(public readonly url: string) {}

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close() {
    this.closed = true;
    this.readyState = 3;
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(payload: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

describe('Phase 3 — Cross-Client Readiness Hardening', () => {
  it('ConfigBuckets[1005] defines minClientVersion for web/ios/android and minRoomProtocolVersion', () => {
    const bucket1005 = DEFAULT_CONFIG_BUCKETS[1005];
    assert.deepEqual(bucket1005.minClientVersion, {
      web: '0.1.0',
      ios: '0.1.0',
      android: '0.1.0',
    });
    assert.equal(bucket1005.minRoomProtocolVersion, ROOM_PROTOCOL_VERSION);
  });

  it('compareSemver and isClientVersionSupported enforce platform minimum versions', () => {
    assert.equal(compareSemver('1.0.0', '0.9.9'), 1);
    assert.equal(compareSemver('1.2.3', '1.2.3'), 0);
    assert.equal(compareSemver('0.1.0', '0.2.0'), -1);
    assert.equal(compareSemver('v2.0.0-rc.1', '1.9.9'), 1);

    const minMap = { web: '0.1.0', ios: '1.2.0', android: '1.1.5' };
    assert.equal(isClientVersionSupported(undefined, undefined, minMap), true);
    assert.equal(isClientVersionSupported('web', undefined, minMap), true);
    assert.equal(isClientVersionSupported('ios', undefined, minMap), false);
    assert.equal(isClientVersionSupported('ios', '1.1.9', minMap), false);
    assert.equal(isClientVersionSupported('ios', '1.2.0', minMap), true);
    assert.equal(isClientVersionSupported('android', '1.1.4', minMap), false);
    assert.equal(isClientVersionSupported('android', '1.2.0', minMap), true);

    assert.equal(isSupportedProtocolVersion(1, 1), true);
    assert.equal(isSupportedProtocolVersion(0, 1), false);
    assert.equal(isSupportedProtocolVersion(2, 1), false);
    assert.equal(isSupportedProtocolVersion(1, 2), false);
  });

  it('RoomClient sends clientPlatform + clientVersion on join and surfaces upgradeRequired on PROTOCOL_MISMATCH', () => {
    const sockets: MockClientSocket[] = [];
    configurePlatformAdapters({
      createWebSocket: (url) => {
        const sock = new MockClientSocket(url);
        sockets.push(sock);
        return sock;
      },
    });

    const rejectedErrors: RoomError[] = [];
    const fatalErrors: unknown[] = [];
    let reconnectCount = 0;

    const client = new RoomClient({
      matchId: 'match-mobile-v-gate',
      inBandToken: 'bearer-match-token',
      as: 'seat',
      clientPlatform: 'ios',
      clientVersion: '0.0.9',
      onState: () => {},
      onRejected: (err) => rejectedErrors.push(err),
      onError: (err) => fatalErrors.push(err),
      onReconnectAttempt: () => {
        reconnectCount++;
      },
    });

    try {
      client.connect();
      assert.equal(sockets.length, 1);
      sockets[0].open();

      const joinFrame = sockets[0].sent[0];
      assert.equal(joinFrame.t, 'join');
      assert.equal(joinFrame.v, ROOM_PROTOCOL_VERSION);
      assert.equal(joinFrame.clientPlatform, 'ios');
      assert.equal(joinFrame.clientVersion, '0.0.9');
      assert.equal(joinFrame.token, 'bearer-match-token');

      sockets[0].receive({
        v: 1,
        roomInstance: 'do-test:1234',
        t: 'rejected',
        code: 'PROTOCOL_MISMATCH',
        error: 'Client upgrade required',
        upgradeRequired: true,
      });

      assert.equal(rejectedErrors.length, 1);
      assert.equal(isRoomError(rejectedErrors[0]), true);
      assert.equal(rejectedErrors[0].code, 'PROTOCOL_MISMATCH');
      assert.equal(rejectedErrors[0].upgradeRequired, true);
      assert.equal(fatalErrors.length, 1);
      assert.equal((fatalErrors[0] as RoomError).upgradeRequired, true);
      assert.equal(sockets[0].closed, true);
      assert.equal(reconnectCount, 0);
    } finally {
      client.disconnect();
      configurePlatformAdapters({ createWebSocket: undefined });
    }
  });

  it('MatchRoomCore rejects outdated clientVersion and outdated protocol frames with upgradeRequired: true', async () => {
    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    );
    const privJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
    const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);

    const customBuckets = structuredClone(DEFAULT_CONFIG_BUCKETS);
    customBuckets[1005].minClientVersion = {
      web: '0.1.0',
      ios: '1.2.0',
      android: '1.2.0',
    };
    const signedEnvelope = await signConfigEnvelope(customBuckets, privJwk);

    const storageMap = new Map<string, unknown>();
    const activeSockets: WebSocket[] = [];
    const room = new MatchRoomCore(
      {
        id: { toString: () => 'do-phase3-0001' },
        storage: {
          get: async <T>(k: string) => storageMap.get(k) as T | undefined,
          put: async <T>(k: string, v: T) => {
            storageMap.set(k, v);
          },
        },
        acceptWebSocket: (ws) => activeSockets.push(ws),
        getWebSockets: () => activeSockets,
      },
      {
        NEXT_PUBLIC_CONFIG_PUBKEY: JSON.stringify(pubJwk),
        CONFIG_KV: {
          get: async (k: string) => (k === 'config:v1' ? JSON.stringify(signedEnvelope) : null),
        },
      },
    );

    const makeMockServerWs = () => {
      const frames: Array<Record<string, unknown>> = [];
      const ws = {
        readyState: 1,
        send: (raw: string) => frames.push(JSON.parse(raw) as Record<string, unknown>),
        close: () => {},
      } as unknown as WebSocket;
      return { ws, frames };
    };

    // 1. Outdated iOS client (1.0.0 < 1.2.0) -> rejected with PROTOCOL_MISMATCH + upgradeRequired: true
    const s1 = makeMockServerWs();
    await room.webSocketMessage(
      s1.ws,
      JSON.stringify({
        v: 1,
        t: 'join',
        as: 'spectator',
        clientPlatform: 'ios',
        clientVersion: '1.0.0',
      }),
    );
    assert.equal(s1.frames.length, 1);
    assert.equal(s1.frames[0].t, 'rejected');
    assert.equal(s1.frames[0].code, 'PROTOCOL_MISMATCH');
    assert.equal(s1.frames[0].upgradeRequired, true);

    // 2. Current iOS client (1.2.0 >= 1.2.0) -> joined cleanly
    const s2 = makeMockServerWs();
    await room.webSocketMessage(
      s2.ws,
      JSON.stringify({
        v: 1,
        t: 'join',
        as: 'spectator',
        clientPlatform: 'ios',
        clientVersion: '1.2.0',
      }),
    );
    assert.equal(s2.frames[0]?.t, 'joined');

    // 3. Unsupported protocol frame version (v: 99) -> rejected with PROTOCOL_MISMATCH + upgradeRequired: true
    const s3 = makeMockServerWs();
    await room.webSocketMessage(
      s3.ws,
      JSON.stringify({
        v: 99,
        t: 'join',
        as: 'spectator',
      }),
    );
    assert.equal(s3.frames.length, 1);
    assert.equal(s3.frames[0].t, 'rejected');
    assert.equal(s3.frames[0].code, 'PROTOCOL_MISMATCH');
    assert.equal(s3.frames[0].upgradeRequired, true);
  });

  it('SIWE mobile domain/scheme round-trips cleanly and auth routes expose bearer tokens', () => {
    const prevAllowed = process.env.SIWE_ALLOWED_DOMAINS;
    process.env.SIWE_ALLOWED_DOMAINS = 'play.ludobase.live,live.ludobase.app,ludo3077://auth';
    try {
      const domains = allowedAuthDomains('play.ludobase.live');
      assert.equal(domains.has('play.ludobase.live'), true);
      assert.equal(domains.has('live.ludobase.app'), true);
      assert.equal(domains.has('ludo3077://auth'), true);
      assert.equal(domains.has('evil.example.com'), false);

      const issuedAt = new Date().toISOString();
      const expirationTime = new Date(Date.now() + 300_000).toISOString();
      const mobileMsg = buildSiweMessage({
        domain: 'ludo3077://auth',
        address: '0x1111111111111111111111111111111111111111',
        issuedAt,
        expirationTime,
        nonce: 'abcd1234efgh5678',
        chainId: 84532,
      });
      const parsed = parseSiweMessage(mobileMsg);
      assert.ok(parsed);
      assert.equal(parsed.domain, 'ludo3077://auth');
      assert.equal(parsed.chainId, 84532);
    } finally {
      if (prevAllowed === undefined) {
        delete process.env.SIWE_ALLOWED_DOMAINS;
      } else {
        process.env.SIWE_ALLOWED_DOMAINS = prevAllowed;
      }
    }

    // Verify /api/auth/verify, /api/siwe/verify, and /api/auth/match JSON response contracts
    const authVerifySrc = readFileSync(join(root, 'apps/web/app/api/auth/verify/route.ts'), 'utf8');
    const siweVerifySrc = readFileSync(join(root, 'apps/web/app/api/siwe/verify/route.ts'), 'utf8');
    const authMatchSrc = readFileSync(join(root, 'apps/web/app/api/auth/match/route.ts'), 'utf8');
    const sessionV2Src = readFileSync(join(root, 'packages/server/src/sessionV2.ts'), 'utf8');

    assert.match(authVerifySrc, /token,\s*\/\/.*|token,/);
    assert.match(authVerifySrc, /expiresAt:\s*session\.expires_at/);
    assert.match(siweVerifySrc, /token,/);
    assert.match(siweVerifySrc, /expiresAt:\s*session\.expires_at/);
    assert.match(authMatchSrc, /token,/);
    assert.match(authMatchSrc, /ticket,/);
    assert.match(sessionV2Src, /x-ludo-client-platform/);
  });
});
