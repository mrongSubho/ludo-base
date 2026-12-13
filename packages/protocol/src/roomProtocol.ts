/**
 * MatchRoom Wire Protocol v1 — versioning, frame size cap, rate limit, reconnect constants,
 * and Durable Object instance identity formatting.
 */
import type { GameState } from '@3077/engine/types';
import type { MinClientVersionMap } from './configTypes';
import type { RoomErrorCode } from './roomCodes';

export type ClientPlatform = 'web' | 'ios' | 'android';

export const CLIENT_PLATFORMS: readonly ClientPlatform[] = ['web', 'ios', 'android'] as const;

export function parseClientPlatform(input: unknown): ClientPlatform | undefined {
  if (input === 'web' || input === 'ios' || input === 'android') {
    return input;
  }
  return undefined;
}

export const ROOM_PROTOCOL_VERSION = 1 as const;
export const MAX_ROOM_FRAME_BYTES = 32 * 1024;

export const ROOM_INTENT_RATE_LIMIT = {
  maxIntents: 8,
  windowMs: 2_000,
} as const;

export const ROOM_RECONNECT_CONFIG = {
  baseDelayMs: 750,
  maxAttempts: 10,
  maxDelayMs: 12_000,
  pingIntervalMs: 25_000,
  pongTimeoutMs: 60_000,
} as const;

export function isSupportedProtocolVersion(
  v: unknown,
  minProtocolVersion: number = ROOM_PROTOCOL_VERSION,
): boolean {
  if (v === undefined) {
    return minProtocolVersion <= ROOM_PROTOCOL_VERSION;
  }
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    return false;
  }
  return v >= minProtocolVersion && v <= ROOM_PROTOCOL_VERSION;
}

function parseSemverTuple(raw: string): [number, number, number] | null {
  const cleaned = String(raw || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  if (!/^\d+(?:\.\d+){0,2}$/.test(cleaned)) {
    return null;
  }
  const parts = cleaned.split('.').map((p) => Number.parseInt(p, 10));
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function compareSemver(a: string, b: string): number {
  const va = parseSemverTuple(a);
  const vb = parseSemverTuple(b);
  if (!va || !vb) return va ? 1 : vb ? -1 : 0;
  for (let i = 0; i < 3; i++) {
    if (va[i] > vb[i]) return 1;
    if (va[i] < vb[i]) return -1;
  }
  return 0;
}

export function isClientVersionSupported(
  platform: ClientPlatform | undefined,
  clientVersion: string | undefined,
  minClientVersion?: MinClientVersionMap,
): boolean {
  if (!platform || !minClientVersion) {
    return true;
  }
  const required = minClientVersion[platform];
  if (!required) {
    return true;
  }
  if (!clientVersion) {
    // Unversioned web frames remain backward-compatible; native mobile clients must declare a version.
    return platform === 'web';
  }
  const parsed = parseSemverTuple(clientVersion);
  if (!parsed) {
    return false;
  }
  return compareSemver(clientVersion, required) >= 0;
}

export function formatRoomInstance(doId: string | undefined, bootId: string): string {
  return `${(doId || 'local').slice(0, 12)}:${bootId.slice(0, 8)}`;
}

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(input: string | ArrayBuffer): number {
  if (input instanceof ArrayBuffer) return input.byteLength;
  return utf8Encoder.encode(input).byteLength;
}

export interface RoomTimerFrame {
  v: number;
  roomInstance: string;
  t: 'timer';
  timerId: string;
  kind: string;
  deadlineAt: number;
  remainingMs: number;
}

export interface RoomJoinedFrame {
  v: number;
  roomInstance: string;
  t: 'joined';
  role: 'seat' | 'spectator';
  seat: string | null;
  wallet: string | null;
  seq: number;
  roomPhase?: 'forming' | 'joining' | 'active' | 'terminal';
  hasState: boolean;
  state?: GameState;
  lobby?: Record<string, unknown> | null;
}

export interface RoomLobbyFrame {
  v: number;
  roomInstance: string;
  t: 'lobby';
  roomPhase: 'forming' | 'joining' | 'active' | 'terminal';
  lobby: Record<string, unknown>;
}

export interface RoomStateFrame {
  v: number;
  roomInstance: string;
  t: 'state';
  seq: number;
  state: GameState;
  source: string;
  deadlineAt: number | null;
  lastIntentId?: string;
  resync?: boolean;
}

export interface RoomIntentAckFrame {
  v: number;
  roomInstance: string;
  t: 'intent_ack';
  intentId: string;
  ok?: boolean;
  data: {
    seq: number;
    roomInstance: string;
    noop?: boolean;
  };
}

export interface RoomRejectedFrame {
  v: number;
  roomInstance: string;
  t: 'rejected';
  intentId?: string;
  code: RoomErrorCode;
  error: string;
  seq?: number;
  upgradeRequired?: boolean;
}

export interface RoomSyncNeededFrame {
  v: number;
  roomInstance: string;
  t: 'sync_needed';
  serverSeq: number;
  clientSeq: number;
}
