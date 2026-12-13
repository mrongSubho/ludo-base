/**
 * Mobile Session v2 & MatchRoom Transport Client (`apps/mobile/src/wallet/mobileSession.ts`).
 *
 * Implements:
 *  - `/api/auth/challenge` + `/api/auth/verify` challenge-response SIWE sign-in
 *  - Hardware-encrypted `{ token, expiresAt, wallet }` storage in `expo-secure-store`
 *  - `X-Ludo-Client-Platform: ios | android` + `Authorization: Bearer <token>` headers
 *  - `/api/auth/match` single-use ticket / match-token exchange
 *  - Versioned `RoomClient` construction (`clientPlatform`, `clientVersion`)
 */

import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { ClientPlatform } from '@3077/protocol/roomProtocol';
import { ACTIVE_CHAIN_ID } from '@3077/web3/chains';
import { RoomClient, type RoomClientConfig } from '@3077/client/netcode/roomClient';
import { getMobileClientVersion } from '../adapters/bootAdapters';
import {
  buildMobileApiHeaders,
  resolveApiBaseUrl,
} from './mobileApiHeaders';

export { buildMobileApiHeaders, resolveApiBaseUrl };

const SESSION_STORE_KEY = 'ludo_session_v2_record';

export interface StoredMobileSession {
  token: string;
  wallet: `0x${string}`;
  expiresAt: string;
  sessionId?: string;
}

export function resolveMobilePlatformHeader(): 'ios' | 'android' {
  return Platform.OS === 'android' ? 'android' : 'ios';
}

export async function loadStoredAppSession(): Promise<StoredMobileSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(SESSION_STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredMobileSession;
    if (!parsed?.token || !parsed?.wallet || !parsed?.expiresAt) return null;
    const expMs = Date.parse(parsed.expiresAt);
    if (!Number.isFinite(expMs) || expMs <= Date.now() + 15_000) {
      await SecureStore.deleteItemAsync(SESSION_STORE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveStoredAppSession(record: StoredMobileSession): Promise<void> {
  await SecureStore.setItemAsync(SESSION_STORE_KEY, JSON.stringify(record), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function clearStoredAppSession(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SESSION_STORE_KEY);
  } catch {
    // Ignore when already cleared
  }
}

export async function signInWithMobileChallenge(params: {
  wallet: `0x${string}`;
  signMessage: (message: string) => Promise<`0x${string}`>;
  deviceId?: string;
}): Promise<StoredMobileSession> {
  const baseUrl = resolveApiBaseUrl();
  const challengeRes = await fetch(`${baseUrl}/api/auth/challenge`, {
    method: 'POST',
    headers: buildMobileApiHeaders(),
    body: JSON.stringify({
      walletAddress: params.wallet,
      chainId: ACTIVE_CHAIN_ID,
    }),
  });
  if (!challengeRes.ok) {
    const errBody = (await challengeRes.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || `Challenge request failed (${challengeRes.status})`);
  }

  const challenge = (await challengeRes.json()) as {
    challengeId: string;
    nonce: string;
    message: string;
    expiresAt: string;
  };

  const signature = await params.signMessage(challenge.message);

  const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
    method: 'POST',
    headers: buildMobileApiHeaders(),
    body: JSON.stringify({
      challengeId: challenge.challengeId,
      signature,
      wallet: params.wallet,
      message: challenge.message,
      chainId: ACTIVE_CHAIN_ID,
      deviceId: params.deviceId ?? null,
    }),
  });
  if (!verifyRes.ok) {
    const errBody = (await verifyRes.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || `Session verification failed (${verifyRes.status})`);
  }

  const verified = (await verifyRes.json()) as {
    token: string;
    sessionId: string;
    wallet: string;
    expiresAt: string;
  };

  const sessionRecord: StoredMobileSession = {
    token: verified.token,
    sessionId: verified.sessionId,
    wallet: verified.wallet.toLowerCase() as `0x${string}`,
    expiresAt: verified.expiresAt,
  };
  await saveStoredAppSession(sessionRecord);
  return sessionRecord;
}

export interface MatchTicketCredentials {
  matchId: string;
  scope: 'match' | 'spectator';
  seatColor: string | null;
  token: string;
  ticket: string;
  expiresAt: string;
}

export async function exchangeMatchTicket(params: {
  appToken: string;
  matchId: string;
  as?: 'match' | 'spectator';
}): Promise<MatchTicketCredentials> {
  const baseUrl = resolveApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/auth/match`, {
    method: 'POST',
    headers: buildMobileApiHeaders(params.appToken),
    body: JSON.stringify({
      matchId: params.matchId,
      as: params.as ?? 'match',
    }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || `Match ticket exchange failed (${res.status})`);
  }
  return (await res.json()) as MatchTicketCredentials;
}

export function createMobileRoomClient(
  config: Omit<RoomClientConfig, 'clientPlatform' | 'clientVersion'> & {
    clientPlatform?: ClientPlatform;
    clientVersion?: string;
  },
): RoomClient {
  const platform: ClientPlatform = config.clientPlatform ?? resolveMobilePlatformHeader();
  const version = config.clientVersion ?? getMobileClientVersion();
  return new RoomClient({
    ...config,
    clientPlatform: platform,
    clientVersion: version,
  });
}
