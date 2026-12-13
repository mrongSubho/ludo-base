/**
 * Shared types and runtime shims for MatchRoom Durable Object subsystems (Wave 5.1).
 * Kept free of `cloudflare:workers` imports so Node tests can import directly.
 */

import type { PlayerColor } from '@3077/engine/core';
import type { ClientPlatform } from '@3077/protocol/roomProtocol';
import type { KvLike } from '@3077/server/configRegistry';
import type { QueueProducerLike } from '@3077/server/outboxEnqueue';

export interface RoomCtx {
  id?: { toString(): string };
  storage: {
    get<T = unknown>(key: string): Promise<T | undefined>;
    put<T = unknown>(key: string, value: T): Promise<void>;
    setAlarm?(scheduledTime: number): Promise<void>;
    deleteAlarm?(): Promise<void>;
  };
  waitUntil?(promise: Promise<unknown>): void;
  acceptWebSocket(ws: WebSocket): void;
  getWebSockets(): WebSocket[];
}

type WebSocketPairCtor = new () => { 0: WebSocket; 1: WebSocket };

export function newWebSocketPair(): { 0: WebSocket; 1: WebSocket } {
  const Ctor = (globalThis as unknown as { WebSocketPair?: WebSocketPairCtor }).WebSocketPair;
  if (!Ctor) throw new Error('WebSocketPair is not available in this runtime');
  return new Ctor();
}

export interface RoomEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
  NEXT_PUBLIC_CONFIG_PUBKEY?: string;
  CONFIG_KV?: KvLike;
  OUTBOX_QUEUE?: QueueProducerLike;
}

export type IntentKind =
  | 'REQUEST_ROLL'
  | 'REQUEST_MOVE'
  | 'REQUEST_POWER'
  | 'CMD_REQUEST_TRUST'
  | 'CMD_PRESENCE'
  | 'CMD_LEAVE_MATCH';

export type RoomLifecyclePhase = 'forming' | 'joining' | 'active' | 'terminal';

export interface RoomSocketMeta {
  authenticated: boolean;
  wallet?: string;
  role: 'seat' | 'spectator';
  color?: string;
  connectedAt: number;
  clientPlatform?: ClientPlatform;
  clientVersion?: string;
  initialStateSentSeq?: number;
  supportsDelta?: boolean;
  seatEpoch?: number;
  superseded?: boolean;
}

export interface ScheduledTimer {
  id: string;
  kind:
    | 'turn'
    | 'cast'
    | 'move'
    | 'ai_roll'
    | 'ai_move'
    | 'ai_turn'
    | 'afk_expire'
    | 'disconnect_grace'
    | 'bet_window'
    | 'afk_strike'
    | 'reconnect_grace'
    | 'TURN_TIMEOUT'
    | 'BET_TIMEOUT'
    | 'dead_match'
    | 'checkpoint_flush';
  deadlineAt: number;
  durationMs?: number;
  color?: PlayerColor;
}
