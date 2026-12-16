/**
 * MatchRoomCore — Durable Object authority for match transport, ordering, and fan-out.
 *
 * Wave 5.1 decomposed coordinator delegating to focused subsystems:
 * - `./roomTypes`       (shared interfaces & WebSocketPair shim)
 * - `./roomAuth`        (session/ticket/cookie verification against Postgres `sessions`)
 * - `./roomTimers`      (min-heap timer IDs, deadline queries, DO alarm sync)
 * - `./roomSocial`      (CHAT/EMOTE/PROJECTILE/REMATCH validation + 2v2 team chat)
 * - `./roomPersistence` (Postgres `match_commit_action` retries, resync, lobby fetch, refunds)
 * - `./roomAfkPolicy`   (AFK clear/kick state builders & timeout events)
 */

import type { GameState, BoardPlayer, PowerType, KickReason, AfkPlayerStats } from '@3077/engine/types';
import type { RoomErrorCode } from '@3077/protocol/roomCodes';
import {
  ROOM_PROTOCOL_VERSION,
  MAX_ROOM_FRAME_BYTES,
  ROOM_INTENT_RATE_LIMIT,
  isSupportedProtocolVersion,
  isClientVersionSupported,
  parseClientPlatform,
  formatRoomInstance,
  utf8ByteLength,
} from '@3077/protocol/roomProtocol';
import {
  DEFAULT_CONFIG_BUCKETS,
  type MinClientVersionMap,
} from '@3077/protocol/configTypes';
import { getServerConfig } from '@3077/server/configRegistry';
import {
  buildMoveEvents,
  buildPowerTriggerEvents,
  buildRollEvents,
  computeStatePatch,
  sanitizeDeltaForWire,
  type MatchEvent,
} from '@3077/engine/matchEvents';
import { INITIAL_GAME_STATE } from '@3077/engine/gameLogic';
import { BOT_TEMPLATES, CORNER_TO_POSITION, assignCornersForShape } from '@3077/engine/boardLayout';
import { BASE_INDEX, POWER_TILES_COUNT, TEAM_ID, TURN_TIMERS } from '@3077/engine/constants';
import {
  AFK_MAX_TRIGGERS,
  AFK_TURN_RECONNECT_GRACE_FIRST_MS,
  AFK_TURN_RECONNECT_GRACE_NEXT_MS,
  getAfkReclaimWindowMs,
  isSeatInTier1Afk,
  isSeatPermanentlyLocked,
  normalizeSeatAfkStats,
  pickTier1RandomMove,
  pickTier1RandomPower,
  sampleHumanizedBotDelayMs,
} from '@3077/engine/afkPolicy';
import { getBestMove, getBestPowerUsage } from '@3077/engine/aiEngine';
import {
  getNextPlayer,
  getTeammateColor,
  getLegalTokenIndices,
  isHomeGateLocked,
  isTop2PodiumMode,
  resolveNetworkedMove,
  resolveRollWithBoost,
  resolveControllableColor,
  clearShieldsOnTurnChange,
  applyPower,
  lcg32,
  rollUnbiasedDie,
  spawnReplacementTile,
  stripPowerTypesForWire,
  activeColorsForTurns,
  seatedColorsFor,
  createInitialPositions,
  createInitialCtfState,
  getBoardProfile,
  resolveBoardVariant,
  type PlayerColor,
  type EngineGameState,
  type EngineGameMode,
} from '@3077/engine/core';
import {
  newWebSocketPair,
  type RoomCtx,
  type RoomEnv,
  type IntentKind,
  type RoomLifecyclePhase,
  type RoomSocketMeta,
  type ScheduledTimer,
} from './roomTypes';
import {
  turnTimerId,
  deadMatchTimerId,
  afkExpireTimerId,
  disconnectGraceTimerId,
  hasActiveTurnTimer,
  getTurnDeadline,
  upsertSortedTimer,
  partitionExpiredTimers,
  syncAlarmToHeap,
} from './roomTimers';
import { validateAndSanitizeSocialFrame } from './roomSocial';
import {
  getPostgresEnv,
  commitStateToPostgres,
  commitCheckpointToPostgres,
  fetchMatchStateFromPostgres,
  fetchLobbyStateFromPostgres,
  ackSeatJoiningInPostgres,
  invokeVaultRefundInPostgres,
  enqueueReplayArchive,
  type CommitResult,
} from './roomPersistence';
import {
  WAL_FLUSH_BATCH_SIZE,
  WAL_FLUSH_DEBOUNCE_MS,
  isSyncBarrierEvent,
  nextWalRetryDelayMs,
  type WalEntry,
} from './roomWal';
import { emitOpsAlert } from '../opsAlert';
import {
  clearAfkActiveStats,
  recordCleanHumanTurn,
  buildPermanentlyKickedState,
  buildTimeoutEvents,
} from './roomAfkPolicy';
import {
  verifyRoomTicket,
  verifyRoomCookie,
  verifyRoomSessionToken,
} from './roomAuth';

export type {
  RoomCtx,
  RoomEnv,
  IntentKind,
  RoomLifecyclePhase,
  RoomSocketMeta,
  ScheduledTimer,
};

export class MatchRoomCore {
  private matchId: string = '';
  private seq: number = 0;
  private persistedSeq: number = -1;
  private walQueue: WalEntry[] = [];
  private walFlushAt: number | null = null;
  private walFailureCount: number = 0;
  private flushInFlight: Promise<CommitResult> | null = null;
  private state: GameState | null = null;
  private roomPhase: RoomLifecyclePhase = 'joining';
  private lobbyState: Record<string, unknown> | null = null;
  private roomVersion: number = 1;
  private timerHeap: ScheduledTimer[] = [];
  private actionQueue: Promise<void> = Promise.resolve();

  private socketMeta: Map<WebSocket, RoomSocketMeta> = new Map();
  private seatEpochCounters: Map<string, number> = new Map();
  private intentWindows: Map<WebSocket, number[]> = new Map();
  private presenceCooldowns: Map<WebSocket, number> = new Map();
  private lobbyRefreshCooldowns: Map<WebSocket, number> = new Map();
  private socialWindows: Map<string, number[]> = new Map();
  private socialCooldowns: Map<string, number> = new Map();
  private recentIntentIds: Map<string, number> = new Map();
  private readonly bootId: string = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  private initialized: boolean = false;
  private initPromise: Promise<void> | null = null;
  private cachedVersionPolicy: { minRoomProtocolVersion: number; minClientVersion: MinClientVersionMap } | null = null;
  private cachedVersionPolicyAt: number = 0;

  constructor(
    protected readonly ctx: RoomCtx,
    protected readonly env: RoomEnv,
  ) {}

  private async resolveVersionPolicy(): Promise<{
    minRoomProtocolVersion: number;
    minClientVersion: MinClientVersionMap;
  }> {
    if (!this.env.CONFIG_KV) {
      return {
        minRoomProtocolVersion: DEFAULT_CONFIG_BUCKETS[1005].minRoomProtocolVersion,
        minClientVersion: DEFAULT_CONFIG_BUCKETS[1005].minClientVersion,
      };
    }
    const now = Date.now();
    if (this.cachedVersionPolicy && now - this.cachedVersionPolicyAt < 30_000) {
      return this.cachedVersionPolicy;
    }
    const cfg = await getServerConfig({
      kv: this.env.CONFIG_KV,
      pubKeyRaw: this.env.NEXT_PUBLIC_CONFIG_PUBKEY,
    });
    const policy = {
      minRoomProtocolVersion: cfg[1005]?.minRoomProtocolVersion ?? DEFAULT_CONFIG_BUCKETS[1005].minRoomProtocolVersion,
      minClientVersion: cfg[1005]?.minClientVersion ?? DEFAULT_CONFIG_BUCKETS[1005].minClientVersion,
    };
    this.cachedVersionPolicy = policy;
    this.cachedVersionPolicyAt = now;
    return policy;
  }

  /**
   * Fault-tolerant FIFO mutation serializer (M1). Every mutating path
   * (intents, alarms, seat connect/disconnect, lobby sync) runs through this
   * queue so async storage/Postgres awaits can never interleave or corrupt seq.
   */
  private enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.actionQueue.then(fn);
    this.actionQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  public getRoomInstance(): string {
    return formatRoomInstance(this.ctx.id?.toString(), this.bootId);
  }

  private sendFrame(ws: WebSocket, payload: Record<string, unknown>): void {
    ws.send(
      JSON.stringify({
        v: ROOM_PROTOCOL_VERSION,
        roomInstance: this.getRoomInstance(),
        serverNow: Date.now(),
        ...payload,
      })
    );
  }

  private sendRejected(
    ws: WebSocket,
    code: RoomErrorCode,
    error: string,
    opts?: { intentId?: string; seq?: number; scope?: 'social'; upgradeRequired?: boolean },
  ): void {
    this.sendFrame(ws, {
      t: 'rejected',
      code,
      error,
      ...(opts?.intentId ? { intentId: opts.intentId } : {}),
      ...(opts?.seq !== undefined ? { seq: opts.seq } : {}),
      ...(opts?.scope ? { scope: opts.scope } : {}),
      ...(opts?.upgradeRequired ? { upgradeRequired: true } : {}),
    });
  }

  private setSocketMeta(ws: WebSocket, meta: RoomSocketMeta): void {
    this.socketMeta.set(ws, meta);
    const hibernatable = ws as WebSocket & { serializeAttachment?: (attachment: unknown) => void };
    if (typeof hibernatable.serializeAttachment === 'function') {
      try {
        hibernatable.serializeAttachment(meta);
      } catch {
        // Non-hibernatable socket mock
      }
    }
  }

  private getSocketMeta(ws: WebSocket): RoomSocketMeta | undefined {
    const cached = this.socketMeta.get(ws);
    if (cached) return cached;
    const hibernatable = ws as WebSocket & { deserializeAttachment?: () => unknown };
    if (typeof hibernatable.deserializeAttachment === 'function') {
      try {
        const restored = hibernatable.deserializeAttachment() as RoomSocketMeta | null | undefined;
        if (restored && typeof restored === 'object') {
          this.socketMeta.set(ws, restored);
          return restored;
        }
      } catch {
        // Ignore attachment deserialization failure
      }
    }
    return undefined;
  }

  private resolveVerifiedSeatColor(meta: RoomSocketMeta | undefined): PlayerColor | null {
    if (!meta?.authenticated || meta.role !== 'seat') return null;
    const walletLower = meta.wallet?.toLowerCase();
    if (walletLower && Array.isArray(this.state?.initialBoardConfig?.players) && this.state.initialBoardConfig.players.length > 0) {
      const activePlayer = this.state.initialBoardConfig.players.find(
        (p) => p?.walletAddress && p.walletAddress.toLowerCase() === walletLower,
      );
      return activePlayer?.color ?? null;
    }
    if (walletLower && Array.isArray(this.lobbyState?.slots) && this.lobbyState.slots.length > 0) {
      const lobbySlots = this.lobbyState.slots as Array<{ playerId?: string; color?: string; status?: string }>;
      const liveSlot = lobbySlots.find(
        (s) => s?.status === 'joined' && s.playerId && s.playerId.toLowerCase() === walletLower && s.color,
      );
      return (liveSlot?.color as PlayerColor) ?? null;
    }
    return (meta.color as PlayerColor) || null;
  }

  private sanitizeForSocket(state: GameState, ws: WebSocket): GameState {
    const meta = this.getSocketMeta(ws);
    const viewerColor = this.resolveVerifiedSeatColor(meta) ?? undefined;
    return stripPowerTypesForWire(state, viewerColor, this.state?.currentPlayer);
  }

  private isFinishedState(state: GameState | null): boolean {
    return Boolean(state && (Boolean(state.winner) || Boolean(state.abortReason)));
  }

  private isOriginalAiSeat(color: PlayerColor): boolean {
    if (!this.state) return false;
    const player = this.state.initialBoardConfig?.players?.find((p) => p.color === color);
    return Boolean(player?.isAi);
  }

  private hasConnectedSocketForSeat(color: PlayerColor, excludeWs?: WebSocket): boolean {
    for (const sock of this.ctx.getWebSockets()) {
      if (excludeWs && sock === excludeWs) continue;
      if (typeof sock.readyState === 'number' && sock.readyState !== 1) continue;
      const meta = this.getSocketMeta(sock);
      if (meta?.authenticated && meta.role === 'seat' && meta.color === color) {
        return true;
      }
    }
    return false;
  }

  private getSeatAfk(color: PlayerColor): AfkPlayerStats {
    return normalizeSeatAfkStats(this.state?.afkStats?.[color]);
  }

  private getSeatBotTier(color: PlayerColor): 'tier1_random' | 'tier2_smart' {
    if (this.isOriginalAiSeat(color)) return 'tier2_smart';
    if (isSeatPermanentlyLocked(this.getSeatAfk(color))) return 'tier2_smart';
    return 'tier1_random';
  }

  private getSeatWallet(color: PlayerColor): string | undefined {
    const raw = this.state?.initialBoardConfig?.players?.find((p) => p.color === color)?.walletAddress;
    if (!raw) return undefined;
    const lower = String(raw).toLowerCase();
    return /^0x[0-9a-f]{40}$/.test(lower) ? lower : undefined;
  }

  private async permanentlyKickSeatState(
    baseState: GameState,
    color: PlayerColor,
    reason: KickReason,
    opts?: { nextTriggers?: number; explicitLeave?: boolean },
  ): Promise<GameState> {
    if (this.matchId) {
      await this.cancelTimer(afkExpireTimerId(this.matchId, color));
      await this.cancelTimer(disconnectGraceTimerId(this.matchId, color));
    }
    return buildPermanentlyKickedState(baseState, color, reason, this.getSeatWallet(color), opts);
  }

  private async enterTier1AfkState(
    baseState: GameState,
    color: PlayerColor,
    triggerSource: 'turn_timeout' | 'disconnect',
  ): Promise<{ nextState: GameState; promotedToKick: boolean; nextTriggers: number }> {
    const cur = normalizeSeatAfkStats(baseState.afkStats?.[color]);
    const now = Date.now();

    if (this.isOriginalAiSeat(color) || isSeatPermanentlyLocked(cur)) {
      return { nextState: baseState, promotedToKick: isSeatPermanentlyLocked(cur), nextTriggers: cur.afkTriggers ?? 0 };
    }

    if (isSeatInTier1Afk(cur)) {
      if (triggerSource === 'disconnect' && cur.presence !== 'disconnected') {
        return {
          nextState: {
            ...baseState,
            afkStats: {
              ...baseState.afkStats,
              [color]: { ...cur, presence: 'disconnected', presenceUpdatedAt: now },
            },
          },
          promotedToKick: false,
          nextTriggers: cur.afkTriggers ?? 0,
        };
      }
      return { nextState: baseState, promotedToKick: false, nextTriggers: cur.afkTriggers ?? 0 };
    }

    const nextTriggers = (cur.afkTriggers ?? cur.totalTriggers ?? 0) + 1;
    const nextLifetime = (cur.lifetimeAfkEvents ?? cur.totalTriggers ?? 0) + 1;
    if (nextTriggers >= AFK_MAX_TRIGGERS) {
      const kickedState = await this.permanentlyKickSeatState(baseState, color, 'afk_limit_5', { nextTriggers });
      kickedState.afkStats[color] = {
        ...kickedState.afkStats[color],
        lifetimeAfkEvents: nextLifetime,
        cleanTurnsSinceLastAfk: 0,
        warnedLastTurn: false,
      };
      return { nextState: kickedState, promotedToKick: true, nextTriggers };
    }

    const startedAt = baseState.matchStartedAt ?? now;
    const windowMs = getAfkReclaimWindowMs(Math.max(0, now - startedAt));
    const deadlineAt = now + windowMs;

    if (this.matchId) {
      await this.cancelTimer(disconnectGraceTimerId(this.matchId, color));
      await this.scheduleTimer(afkExpireTimerId(this.matchId, color), 'afk_expire', windowMs, color);
    }

    const nextState: GameState = {
      ...baseState,
      matchStartedAt: startedAt,
      afkStats: {
        ...baseState.afkStats,
        [color]: {
          ...cur,
          mode: 'afk_random_bot',
          isAutoPlaying: true,
          isKicked: false,
          consecutiveTurns: 0,
          afkTriggers: nextTriggers,
          totalTriggers: nextTriggers,
          lifetimeAfkEvents: nextLifetime,
          cleanTurnsSinceLastAfk: 0,
          warnedLastTurn: false,
          afkSinceAt: now,
          afkDeadlineAt: deadlineAt,
          afkWindowMs: windowMs,
          ...(triggerSource === 'disconnect'
            ? { presence: 'disconnected' as const, presenceUpdatedAt: now }
            : {}),
        },
      },
      lastUpdate: now,
    };
    return { nextState, promotedToKick: false, nextTriggers };
  }

  private countConnectedSeats(excludeWs?: WebSocket): number {
    let count = 0;
    for (const sock of this.ctx.getWebSockets()) {
      if (excludeWs && sock === excludeWs) continue;
      if (typeof sock.readyState === 'number' && sock.readyState !== 1) continue;
      const meta = this.getSocketMeta(sock);
      if (meta?.authenticated && meta.role === 'seat') {
        count += 1;
      }
    }
    return count;
  }

  private async scheduleWalFlushTimer(delayMs: number): Promise<void> {
    const { supabaseUrl, serviceKey } = getPostgresEnv(this.env);
    if (!supabaseUrl || !serviceKey || !this.matchId) return;
    this.walFlushAt = Date.now() + delayMs;
    await this.ctx.storage.put('walFlushAt', this.walFlushAt);
    await syncAlarmToHeap(this.ctx, this.timerHeap, this.walFlushAt);
  }

  private async clearWalFlushTimer(): Promise<void> {
    if (this.walFlushAt === null) return;
    this.walFlushAt = null;
    await this.ctx.storage.put('walFlushAt', null);
    await syncAlarmToHeap(this.ctx, this.timerHeap, null);
  }

  private async cancelTimer(id: string): Promise<void> {
    const before = this.timerHeap.length;
    this.timerHeap = this.timerHeap.filter((t) => t.id !== id);
    if (this.timerHeap.length !== before) {
      await this.ctx.storage.put('timerHeap', this.timerHeap);
      await syncAlarmToHeap(this.ctx, this.timerHeap, this.walFlushAt);
    }
  }

  private async clearGameplayTimers(): Promise<void> {
    this.timerHeap = [];
    await this.ctx.storage.put('timerHeap', this.timerHeap);
    await syncAlarmToHeap(this.ctx, this.timerHeap, this.walFlushAt);
  }

  private async clearAllTimers(): Promise<void> {
    this.timerHeap = [];
    this.walFlushAt = null;
    await this.ctx.storage.put('timerHeap', this.timerHeap);
    await this.ctx.storage.put('walFlushAt', null);
    if (typeof this.ctx.storage.deleteAlarm === 'function') {
      await this.ctx.storage.deleteAlarm();
    }
  }

  private async armTurnDisconnectGrace(matchId: string, color: PlayerColor): Promise<void> {
    if (!this.state || !matchId) return;
    const timerId = disconnectGraceTimerId(matchId, color);
    if (this.timerHeap.some((t) => t.id === timerId)) return;
    const curAfk = this.getSeatAfk(color);
    const graceCount = curAfk.disconnectGraceCount ?? 0;
    const graceMs = graceCount === 0 ? AFK_TURN_RECONNECT_GRACE_FIRST_MS : AFK_TURN_RECONNECT_GRACE_NEXT_MS;
    this.state = {
      ...this.state,
      afkStats: {
        ...this.state.afkStats,
        [color]: { ...curAfk, disconnectGraceCount: graceCount + 1 },
      },
    };
    await this.scheduleTimer(timerId, 'disconnect_grace', graceMs, color);
  }

  private async scheduleTurnTimerForState(
    matchId: string,
    opts?: { animPaddingMs?: number; skipBootGrace?: boolean },
  ): Promise<void> {
    if (!this.state || this.isFinishedState(this.state) || !matchId) return;
    const curColor = this.state.currentPlayer as PlayerColor;

    // Pillar 1: Turn-gated reconnect grace (never 0ms instant-strike on turn handover).
    if (
      !this.isBotOrAutoPlaying(curColor) &&
      !this.isOriginalAiSeat(curColor) &&
      this.getSeatAfk(curColor).presence === 'disconnected' &&
      !this.hasConnectedSocketForSeat(curColor) &&
      this.countConnectedSeats() > 0
    ) {
      await this.armTurnDisconnectGrace(matchId, curColor);
    }

    const isAiTurn = this.isBotOrAutoPlaying(curColor);
    const inMovingPhase = this.state.gamePhase === 'moving' && typeof this.state.diceValue === 'number';
    const kind: ScheduledTimer['kind'] = isAiTurn
      ? inMovingPhase
        ? 'ai_move'
        : 'ai_roll'
      : inMovingPhase
        ? 'move'
        : 'cast';
    const phaseKind: 'cast' | 'move' | 'ai_roll' | 'ai_move' = kind;
    const customSecs = this.state.turnTimerSecs;
    const hasCustomSecs = customSecs === 10 || customSecs === 15 || customSecs === 20;
    const customMoveMs = hasCustomSecs ? customSecs * 1000 : TURN_TIMERS.moveMs;
    const customCastMs = hasCustomSecs
      ? Math.max(8_000, Math.round(customSecs * 1000 * 0.8))
      : TURN_TIMERS.castMs;

    let delayMs = isAiTurn
      ? sampleHumanizedBotDelayMs(phaseKind === 'ai_move' ? 'move' : 'roll')
      : phaseKind === 'move'
        ? customMoveMs
        : customCastMs;

    // Pillar 1: Turn-1 boot grace while room is still in 'joining' at seq 0.
    if (!isAiTurn && !opts?.skipBootGrace && this.roomPhase === 'joining' && this.seq === 0 && phaseKind === 'cast') {
      delayMs += TURN_TIMERS.bootGraceMs;
    }

    // Pillar 2: Server-side animation padding so clients don't pay animation tax out of their turn clock.
    if (!isAiTurn && opts?.animPaddingMs && opts.animPaddingMs > 0) {
      delayMs += opts.animPaddingMs;
    }

    await this.scheduleTimer(turnTimerId(matchId), kind, delayMs, curColor);
    this.state.deadlineAt = getTurnDeadline(this.timerHeap);
    this.state.turnDurationMs = delayMs;
    this.state.turnPhaseKind = phaseKind;
  }

  private async handleSeatDisconnect(ws: WebSocket): Promise<void> {
    await this.ensureInitialized();
    return this.enqueueMutation(() => this.doHandleSeatDisconnect(ws));
  }

  private async doHandleSeatDisconnect(ws: WebSocket): Promise<void> {
    const meta = this.getSocketMeta(ws);
    const wasSeat = Boolean(meta?.authenticated && meta.role === 'seat');
    const wasSuperseded = Boolean(meta?.superseded);
    const seatColor = meta?.color as PlayerColor | undefined;
    this.socketMeta.delete(ws);
    this.intentWindows.delete(ws);
    this.presenceCooldowns.delete(ws);

    if (wasSuperseded || this.roomPhase === 'forming' || this.roomPhase === 'terminal') {
      return;
    }

    const seatAlreadyPlaced =
      Boolean(seatColor && this.state) &&
      isTop2PodiumMode(this.state!.playerCount, this.state!.gameMode, this.state!.boardVariant) &&
      Array.isArray(this.state!.winners) &&
      this.state!.winners.includes(seatColor!);
    if (
      wasSeat &&
      seatColor &&
      !seatAlreadyPlaced &&
      this.state &&
      !this.isFinishedState(this.state) &&
      !this.isOriginalAiSeat(seatColor) &&
      !this.hasConnectedSocketForSeat(seatColor, ws)
    ) {
      const curAfk = normalizeSeatAfkStats(this.state.afkStats?.[seatColor]);
      const now = Date.now();
      this.state = {
        ...this.state,
        afkStats: {
          ...this.state.afkStats,
          [seatColor]: { ...curAfk, presence: 'disconnected', presenceUpdatedAt: now },
        },
      };
      await this.ctx.storage.put('state', this.state);

      // Pillar 1: Only arm disconnect grace when it is actually this seat's turn.
      // Off-turn disconnects incur 0 strikes and arm no strike timer.
      if (
        this.matchId &&
        this.state.currentPlayer === seatColor &&
        this.countConnectedSeats(ws) > 0 &&
        !isSeatPermanentlyLocked(curAfk) &&
        !isSeatInTier1Afk(curAfk)
      ) {
        await this.armTurnDisconnectGrace(this.matchId, seatColor);
        await this.ctx.storage.put('state', this.state);
      }
    }

    // Only allow 30s dead_match full-refund abort during pre-play (seq === 0 and no forfeits).
    if (
      wasSeat &&
      this.state &&
      !this.isFinishedState(this.state) &&
      this.matchId &&
      this.seq === 0 &&
      (!this.state.forfeitedWallets || this.state.forfeitedWallets.length === 0) &&
      this.countConnectedSeats(ws) === 0 &&
      !this.timerHeap.some((t) => t.kind === 'dead_match')
    ) {
      await this.scheduleTimer(deadMatchTimerId(this.matchId), 'dead_match', TURN_TIMERS.maxDullMs);
    }
  }

  private async handleSeatConnect(seatColor?: string, seatWallet?: string): Promise<void> {
    return this.enqueueMutation(() => this.doHandleSeatConnect(seatColor, seatWallet));
  }

  private async doHandleSeatConnect(seatColor?: string, seatWallet?: string): Promise<void> {
    if (!this.matchId) return;
    await this.cancelTimer(deadMatchTimerId(this.matchId));
    const wasJoining = this.roomPhase === 'joining';
    if (seatWallet && this.roomPhase === 'joining') {
      const becameActive = await ackSeatJoiningInPostgres(this.env, this.matchId, seatWallet);
      if (becameActive) {
        this.roomPhase = 'active';
        await this.ctx.storage.put('roomPhase', 'active');
      }
    }
    if (!seatColor) return;
    const color = seatColor as PlayerColor;
    await this.cancelTimer(disconnectGraceTimerId(this.matchId, color));

    if (!this.state || this.isFinishedState(this.state) || this.isOriginalAiSeat(color)) return;
    const now = Date.now();
    const afk = this.getSeatAfk(color);

    if (isSeatInTier1Afk(afk) && typeof afk.afkDeadlineAt === 'number' && now >= afk.afkDeadlineAt) {
      const reason: KickReason = afk.presence === 'disconnected' ? 'disconnect_timeout' : 'afk_timeout';
      const kickedState = await this.permanentlyKickSeatState(this.state, color, reason);
      kickedState.afkStats[color] = {
        ...kickedState.afkStats[color],
        presence: 'active',
        presenceUpdatedAt: now,
      };
      await this.applyNewState(
        kickedState,
        this.seq + 1,
        'afk_permanent_kick',
        { seatColor: color, reason },
        { preserveTimer: true },
      );
      return;
    }

    // Pillar 5: Auto-reclaim Tier-1 AFK immediately when the human socket reconnects before afkDeadlineAt.
    if (isSeatInTier1Afk(afk)) {
      await this.cancelSeatAfkTimers(color);
      const reclaimedState: GameState = {
        ...this.state,
        afkStats: {
          ...this.state.afkStats,
          [color]: clearAfkActiveStats(afk, now),
        },
        lastUpdate: now,
      };
      await this.applyNewState(
        reclaimedState,
        this.seq + 1,
        'afk_reclaimed',
        { seatColor: color, trust: false, autoReclaimed: true },
        { preserveTimer: color !== this.state.currentPlayer },
      );
      return;
    }

    if (afk.presence !== 'active') {
      this.state = {
        ...this.state,
        afkStats: {
          ...this.state.afkStats,
          [color]: { ...afk, presence: 'active', presenceUpdatedAt: now },
        },
      };
      await this.ctx.storage.put('state', this.state);
    }

    // Pillar 1: Refresh Seat 0's Turn-1 cast clock when they finish connecting during initial join.
    if (
      wasJoining &&
      this.seq === 0 &&
      this.state.currentPlayer === color &&
      this.state.gamePhase === 'rolling' &&
      !this.isBotOrAutoPlaying(color)
    ) {
      await this.scheduleTurnTimerForState(this.matchId, { skipBootGrace: true });
      await this.ctx.storage.put('state', this.state);
    }
  }

  private sanitizeLobbyForSocket(lobby: Record<string, unknown>, ws: WebSocket): Record<string, unknown> {
    const meta = this.getSocketMeta(ws);
    const verifiedColor = this.resolveVerifiedSeatColor(meta);
    const hostWallet = typeof lobby.hostWallet === 'string' ? lobby.hostWallet.toLowerCase() : null;
    const isHost = Boolean(verifiedColor && meta?.wallet && hostWallet && meta.wallet.toLowerCase() === hostWallet);
    if (isHost) {
      return lobby;
    }
    const { roomSecret: _stripped, ...rest } = lobby;
    return rest;
  }

  private evictSupersededSeatSockets(newWs: WebSocket, meta: RoomSocketMeta): void {
    if (!meta.authenticated || meta.role !== 'seat') return;
    const verifiedColor = this.resolveVerifiedSeatColor(meta);
    if (verifiedColor) {
      meta.color = verifiedColor;
    }
    const seatKey = (meta.wallet || meta.color || '').toLowerCase();
    if (!seatKey) return;
    const nextEpoch = (this.seatEpochCounters.get(seatKey) ?? 0) + 1;
    this.seatEpochCounters.set(seatKey, nextEpoch);
    meta.seatEpoch = nextEpoch;
    this.setSocketMeta(newWs, meta);

    for (const sock of this.ctx.getWebSockets()) {
      if (sock === newWs) continue;
      const other = this.getSocketMeta(sock);
      if (!other?.authenticated || other.role !== 'seat') continue;
      // Match strictly on wallet when wallets are present so a revoked/stale token
      // can never evict a different wallet that took over the same seat color.
      const sameWallet = Boolean(meta.wallet && other.wallet && other.wallet.toLowerCase() === meta.wallet.toLowerCase());
      const sameSyntheticColor = !meta.wallet && !other.wallet && Boolean(meta.color && other.color && other.color === meta.color);
      if (!sameWallet && !sameSyntheticColor) continue;

      other.superseded = true;
      this.setSocketMeta(sock, other);
      try {
        this.sendRejected(sock, 'SESSION_SUPERSEDED', 'Connected from a newer session');
      } catch {
        // Socket may already be closing
      }
      try {
        sock.close(4001, 'SESSION_SUPERSEDED');
      } catch {
        // Ignore close error on already-closed sockets
      }
    }
  }

  private async syncLobbyAndLifecycleFromPostgres(): Promise<void> {
    return this.enqueueMutation(() => this.doSyncLobbyAndLifecycleFromPostgres());
  }

  private async doSyncLobbyAndLifecycleFromPostgres(): Promise<void> {
    if (!this.matchId) return;
    const { lifecycleStatus, lobby } = await fetchLobbyStateFromPostgres(this.env, this.matchId);
    if (lobby) {
      this.lobbyState = lobby;
      await this.ctx.storage.put('lobbyState', this.lobbyState);
    }

    const wasSeeded = Boolean(this.state);
    if (lifecycleStatus === 'forming') {
      this.roomPhase = 'forming';
      await this.ctx.storage.put('roomPhase', 'forming');
      await this.clearAllTimers();
    } else if (lifecycleStatus === 'finished' || lifecycleStatus === 'aborted' || lifecycleStatus === 'expired') {
      this.roomPhase = 'terminal';
      await this.ctx.storage.put('roomPhase', 'terminal');
      await this.clearAllTimers();
    } else if (lifecycleStatus === 'reserved' || lifecycleStatus === 'joining' || lifecycleStatus === 'active') {
      this.roomPhase = lifecycleStatus === 'active' ? 'active' : 'joining';
      await this.ctx.storage.put('roomPhase', this.roomPhase);
      if (!this.state) {
        this.initialized = false;
        await this.ensureInitialized(this.matchId);
      }
    }

    for (const sock of this.ctx.getWebSockets()) {
      try {
        const meta = this.getSocketMeta(sock);
        if (meta?.authenticated && meta.role === 'seat' && meta.wallet) {
          const liveColor = this.resolveVerifiedSeatColor(meta);
          if (!liveColor) {
            meta.superseded = true;
            this.setSocketMeta(sock, meta);
            this.sendRejected(sock, 'NOT_AUTHORIZED', 'Seat membership revoked');
            sock.close(4003, 'SEAT_REVOKED');
            continue;
          }
          if (meta.color !== liveColor) {
            meta.color = liveColor;
            this.setSocketMeta(sock, meta);
          }
        }
        if (this.lobbyState) {
          this.sendFrame(sock, {
            t: 'lobby',
            roomPhase: this.roomPhase,
            lobby: this.sanitizeLobbyForSocket(this.lobbyState, sock),
          });
        }
        if (!wasSeeded && this.state && (this.roomPhase === 'joining' || this.roomPhase === 'active')) {
          this.sendFrame(sock, {
            t: 'state',
            seq: this.seq,
            state: this.sanitizeForSocket(this.state, sock),
            source: 'room_seed',
            deadlineAt: getTurnDeadline(this.timerHeap),
          });
        }
      } catch {
        // Socket closed mid-fanout
      }
    }
  }

  private async ensureInitialized(matchId?: string): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInitialize(matchId).finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  private async doInitialize(matchId?: string): Promise<void> {
    if (matchId) {
      this.matchId = matchId;
      await this.ctx.storage.put('matchId', matchId);
    } else if (!this.matchId) {
      const storedMatchId = await this.ctx.storage.get<string>('matchId');
      if (storedMatchId) this.matchId = storedMatchId;
    }
    const effectiveMatchId = this.matchId;

    const storedSeq = await this.ctx.storage.get<number>('seq');
    const storedPersistedSeq = await this.ctx.storage.get<number>('persistedSeq');
    const storedWal = await this.ctx.storage.get<WalEntry[]>('walQueue');
    const storedWalFlushAt = await this.ctx.storage.get<number | null>('walFlushAt');
    const storedState = await this.ctx.storage.get<GameState>('state');
    const storedVersion = await this.ctx.storage.get<number>('roomVersion');
    const storedTimers = await this.ctx.storage.get<ScheduledTimer[]>('timerHeap');
    const storedPhase = await this.ctx.storage.get<RoomLifecyclePhase>('roomPhase');
    const storedLobby = await this.ctx.storage.get<Record<string, unknown>>('lobbyState');

    if (storedSeq !== undefined) this.seq = storedSeq;
    if (storedPersistedSeq !== undefined) this.persistedSeq = storedPersistedSeq;
    if (Array.isArray(storedWal)) this.walQueue = storedWal;
    if (storedWalFlushAt !== undefined) this.walFlushAt = storedWalFlushAt;
    if (storedState) this.state = storedState;
    if (storedVersion !== undefined) this.roomVersion = storedVersion;
    if (storedTimers) this.timerHeap = storedTimers;
    if (storedPhase) this.roomPhase = storedPhase;
    if (storedLobby) this.lobbyState = storedLobby;

    const { supabaseUrl, serviceKey } = getPostgresEnv(this.env);

    // S0: If state not cached in DO SQLite, restore from Postgres match_states
    if (!this.state && effectiveMatchId) {
      if (!supabaseUrl || !serviceKey) {
        console.error(
          '[MatchRoom] cannot reach Postgres — missing NEXT_PUBLIC_SUPABASE_URL' +
          ' and/or SUPABASE_SERVICE_ROLE_KEY in the Worker env. Add a `vars` block to' +
          ' wrangler.jsonc (public config) and `wrangler secret put SUPABASE_SERVICE_ROLE_KEY`,' +
          ' then redeploy.',
        );
      } else {
        const fetched = await fetchMatchStateFromPostgres(this.env, effectiveMatchId);
        if (fetched) {
          this.state = fetched.state;
          this.seq = fetched.seq;
          this.persistedSeq = fetched.seq;
          await this.ctx.storage.put('state', this.state);
          await this.ctx.storage.put('seq', this.seq);
          await this.ctx.storage.put('persistedSeq', this.persistedSeq);
        }
      }
    } else if (this.state && this.walQueue.length > 0 && effectiveMatchId) {
      // Cold wake with unpersisted WAL entries: schedule immediate background drain
      await this.scheduleWalFlushTimer(250);
    }

    // S3: If still no state, seed itself from matches + match_seats
    if (!this.state && effectiveMatchId) {
      if (!supabaseUrl || !serviceKey) {
        console.error(
          '[MatchRoom] cannot self-seed — NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY' +
          ' is missing from the Worker env. The room has no seats to build a roster from, so it' +
          ' will never fan out a state frame.',
        );
      } else {
        let dbLookupFailed = false;
        try {
          const [matchRes, seatsRes] = await Promise.all([
            fetch(`${supabaseUrl}/rest/v1/matches?id=eq.${encodeURIComponent(effectiveMatchId)}&select=room_code,lifecycle_status,match_shape,game_mode,entry_fee,metadata`, {
              headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
            }),
            fetch(`${supabaseUrl}/rest/v1/match_seats?match_id=eq.${encodeURIComponent(effectiveMatchId)}&seat_status=neq.left&select=color,wallet_address,seat_index,seat_kind&order=seat_index.asc`, {
              headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
            }),
          ]);

          if (!matchRes.ok || !seatsRes.ok) {
            dbLookupFailed = true;
          } else {
            const matchRows = (await matchRes.json()) as Array<{
              room_code?: string | null;
              lifecycle_status?: string;
              match_shape: string;
              game_mode: string;
              entry_fee?: number | null;
              metadata?: { botDifficulty?: string; unranked?: boolean; botBackfill?: boolean; turnTimerSecs?: number } | null;
            }>;
            const seatsRows = (await seatsRes.json()) as Array<{
              color: string;
              wallet_address: string;
              seat_index: number;
              seat_kind?: 'human' | 'bot';
            }>;

            const lc = matchRows[0]?.lifecycle_status;
            if (lc === 'forming') {
              this.roomPhase = 'forming';
              await this.ctx.storage.put('roomPhase', 'forming');
              const { lobby } = await fetchLobbyStateFromPostgres(this.env, effectiveMatchId);
              if (lobby) {
                this.lobbyState = lobby;
                await this.ctx.storage.put('lobbyState', this.lobbyState);
              }
              await this.clearAllTimers();
            } else if (lc === 'finished' || lc === 'aborted' || lc === 'expired') {
              this.roomPhase = 'terminal';
              await this.ctx.storage.put('roomPhase', 'terminal');
              await this.clearAllTimers();
            } else if (matchRows.length > 0 && seatsRows.length > 0) {
              this.roomPhase = lc === 'active' ? 'active' : 'joining';
              await this.ctx.storage.put('roomPhase', this.roomPhase);
              const matchShape = (matchRows[0].match_shape || '4P') as '1v1' | '2v2' | '4P';
              const rawMode = matchRows[0].game_mode;
              const gameMode: EngineGameMode =
                rawMode === 'power'
                  ? 'power'
                  : (rawMode === 'quicky' || rawMode === 'quick')
                    ? 'quicky'
                    : rawMode === 'snakes'
                      ? 'snakes'
                      : rawMode === 'ctf'
                        ? 'ctf'
                        : 'classic';
              const boardVariant = resolveBoardVariant(gameMode, matchShape);
              const defaultCorners = assignCornersForShape(matchShape, gameMode);

              const boardPlayers: BoardPlayer[] = seatsRows.map((s, idx) => {
                const color = s.color as PlayerColor;
                const corner = defaultCorners[color] || 'BL';
                const isAi = s.seat_kind === 'bot' || String(s.wallet_address || '').startsWith('bot:');
                const tpl = isAi ? BOT_TEMPLATES[idx % BOT_TEMPLATES.length] : null;
                return {
                  name: tpl
                    ? tpl.name
                    : s.wallet_address
                      ? `Player ${s.wallet_address.slice(0, 6)}`
                      : `Player ${color}`,
                  level: tpl ? tpl.level : 1,
                  avatar: tpl ? tpl.avatar : '',
                  color,
                  position: CORNER_TO_POSITION[corner],
                  isAi,
                  walletAddress: s.wallet_address,
                };
              });

              let powerTileSeed: number | undefined;
              const powerTiles: GameState['powerTiles'] = [];
              if (gameMode === 'power' || gameMode === 'ctf') {
                const seedArr = new Uint32Array(1);
                crypto.getRandomValues(seedArr);
                powerTileSeed = (seedArr[0] >>> 0) || 1;
                if (gameMode === 'power') {
                  const rand = lcg32(powerTileSeed);
                  const taken = new Set<string>();
                  for (let i = 0; i < POWER_TILES_COUNT; i++) {
                    const tile = spawnReplacementTile(taken, rand, defaultCorners, boardVariant);
                    if (tile) {
                      taken.add(`${tile.r},${tile.c}`);
                      powerTiles.push(tile);
                    }
                  }
                }
              }
              const ctfState =
                gameMode === 'ctf'
                  ? createInitialCtfState(
                      defaultCorners,
                      seatedColorsFor(matchShape),
                      getBoardProfile(boardVariant),
                      powerTileSeed ?? 1,
                    )
                  : null;

              const metaDiff = matchRows[0].metadata?.botDifficulty;
              const botDifficulty =
                metaDiff === 'rookie' || metaDiff === 'master' ? metaDiff : 'pro';
              const isFreeEntry = Number(matchRows[0].entry_fee ?? 0) === 0;
              const rawTurnTimer = matchRows[0].metadata?.turnTimerSecs;
              const turnTimerSecs =
                isFreeEntry && (rawTurnTimer === 10 || rawTurnTimer === 15 || rawTurnTimer === 20)
                  ? rawTurnTimer
                  : null;

              const now = Date.now();
              const seededState: GameState = {
                ...INITIAL_GAME_STATE,
                matchId: effectiveMatchId,
                ...(matchRows[0].room_code ? { roomId: matchRows[0].room_code } : {}),
                playerCount: matchShape,
                gameMode,
                boardVariant,
                positions: createInitialPositions(defaultCorners, gameMode, boardVariant),
                currentPlayer: (seatsRows[0]?.color as PlayerColor) || 'green',
                status: 'playing',
                isStarted: true,
                isBotMatch: false,
                botDifficulty,
                ...(turnTimerSecs ? { turnTimerSecs } : {}),
                powerTiles,
                ...(powerTileSeed !== undefined ? { powerTileSeed } : {}),
                ...(ctfState ? { ctfState } : {}),
                matchStartedAt: now,
                lastUpdate: now,
                initialBoardConfig: {
                  players: boardPlayers,
                  colorCorner: defaultCorners,
                },
              };

              this.state = seededState;
              this.seq = 0;
              await this.scheduleTurnTimerForState(effectiveMatchId);
              await this.ctx.storage.put('state', this.state);
              await this.ctx.storage.put('seq', this.seq);
              await commitStateToPostgres(this.env, effectiveMatchId, this.state, 0, 'server_seeded', {
                deadlineAt: this.state.deadlineAt ?? null,
                turnDurationMs: this.state.turnDurationMs ?? null,
                turnPhaseKind: this.state.turnPhaseKind ?? null,
                roomInstance: this.getRoomInstance(),
              });
            }
          }
        } catch (err) {
          dbLookupFailed = true;
          console.warn('[MatchRoom] Failed to self-seed from match_seats:', err);
        }
        if (dbLookupFailed && !this.state) {
          return;
        }
      }
    }

    if (this.state && !this.isFinishedState(this.state) && effectiveMatchId) {
      if (!this.state.matchStartedAt) {
        this.state.matchStartedAt = this.state.lastUpdate || Date.now();
      }
      if (!hasActiveTurnTimer(this.timerHeap)) {
        await this.scheduleTurnTimerForState(effectiveMatchId);
        await this.ctx.storage.put('state', this.state);
      }
      if (
        this.roomPhase !== 'forming' &&
        this.roomPhase !== 'terminal' &&
        this.seq === 0 &&
        (!this.state.forfeitedWallets || this.state.forfeitedWallets.length === 0) &&
        this.countConnectedSeats() === 0 &&
        !this.timerHeap.some((t) => t.kind === 'dead_match')
      ) {
        await this.scheduleTimer(deadMatchTimerId(effectiveMatchId), 'dead_match', TURN_TIMERS.maxDullMs);
      }
    }

    this.initialized = true;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const matchId = parts[2] || '';
    if (matchId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(matchId) && !/^[a-zA-Z0-9_-]{4,64}$/.test(matchId)) {
      return new Response('Invalid matchId', { status: 400 });
    }

    await this.ensureInitialized(matchId);
    const roomInstance = this.getRoomInstance();

    if (url.pathname.endsWith('/ws')) {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', {
          status: 426,
          headers: { 'X-Room-Instance': roomInstance },
        });
      }

      const ticket = url.searchParams.get('ticket');
      const cookieHeader = request.headers.get('Cookie') || '';
      let initialWallet: string | undefined;
      let initialRole: 'seat' | 'spectator' = 'spectator';
      let initialColor: string | undefined;
      let authenticated = false;

      if (ticket) {
        const verified = await verifyRoomTicket(this.env, ticket, matchId);
        if (verified.ok) {
          initialWallet = verified.wallet;
          initialRole = verified.role;
          initialColor = verified.color;
          authenticated = true;
        }
      } else if (cookieHeader) {
        const verified = await verifyRoomCookie(this.env, cookieHeader, matchId);
        if (verified.ok) {
          initialWallet = verified.wallet;
          initialRole = verified.role;
          initialColor = verified.color;
          authenticated = true;
        }
      }

      const pair = newWebSocketPair();
      const [client, server] = Object.values(pair);

      this.ctx.acceptWebSocket(server);

      const usedUpgradeTicket = Boolean(ticket);
      const meta: RoomSocketMeta = {
        authenticated,
        wallet: initialWallet,
        role: initialRole,
        color: initialColor,
        connectedAt: Date.now(),
      };
      this.setSocketMeta(server, meta);

      if (authenticated && initialRole === 'seat' && matchId) {
        this.evictSupersededSeatSockets(server, meta);
        await this.handleSeatConnect(initialColor, initialWallet);
      }

      if (usedUpgradeTicket && authenticated && this.state) {
        this.sendFrame(server, {
          t: 'state',
          seq: this.seq,
          state: this.sanitizeForSocket(this.state, server),
          source: 'match_states',
          deadlineAt: getTurnDeadline(this.timerHeap),
        });
        meta.initialStateSentSeq = this.seq;
        this.setSocketMeta(server, meta);
      }

      try {
        return new Response(null, {
          status: 101,
          headers: { 'X-Room-Instance': roomInstance },
          webSocket: client,
        } as ResponseInit & { webSocket?: unknown });
      } catch {
        return new Response(null, {
          status: 200,
          headers: { 'X-Room-Instance': roomInstance },
          webSocket: client,
        } as ResponseInit & { webSocket?: unknown });
      }
    }

    if (url.pathname.endsWith('/lobby-sync') && request.method === 'POST') {
      const { serviceKey } = getPostgresEnv(this.env);
      const auth = request.headers.get('authorization') || '';
      const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
      if (!serviceKey || token !== serviceKey) {
        return new Response('Unauthorized', { status: 401 });
      }
      await this.syncLobbyAndLifecycleFromPostgres();
      return Response.json(
        {
          ok: true,
          matchId: this.matchId,
          roomPhase: this.roomPhase,
          hasState: !!this.state,
          roomInstance,
        },
        { headers: { 'X-Room-Instance': roomInstance } }
      );
    }

    if (url.pathname.endsWith('/snapshot')) {
      const { serviceKey } = getPostgresEnv(this.env);
      const auth = request.headers.get('authorization') || '';
      const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
      if (!serviceKey || token !== serviceKey) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (!this.state) {
        return Response.json({ ok: false, error: 'NO_STATE' }, { status: 404 });
      }
      return Response.json(
        {
          ok: true,
          matchId: this.matchId,
          seq: this.seq,
          persistedSeq: this.persistedSeq,
          state: this.state,
          roomInstance,
        },
        { headers: { 'X-Room-Instance': roomInstance } }
      );
    }

    if (url.pathname.endsWith('/info')) {
      return Response.json(
        {
          ok: true,
          matchId: this.matchId,
          seq: this.seq,
          roomPhase: this.roomPhase,
          roomVersion: this.roomVersion,
          protocolVersion: ROOM_PROTOCOL_VERSION,
          roomInstance,
          activeSockets: this.ctx.getWebSockets().length,
          hasState: !!this.state,
        },
        { headers: { 'X-Room-Instance': roomInstance } }
      );
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.ensureInitialized();
    if (utf8ByteLength(message) > MAX_ROOM_FRAME_BYTES) {
      this.sendRejected(ws, 'FRAME_TOO_LARGE', 'Frame exceeds 32 KB limit');
      return;
    }

    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.sendRejected(ws, 'MALFORMED_FRAME', 'Invalid JSON');
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.sendRejected(ws, 'MALFORMED_FRAME', 'Expected JSON object frame');
      return;
    }
    const frame = parsed as Record<string, unknown>;
    const rawIntentId = typeof frame.intentId === 'string' && frame.intentId.length > 0 ? frame.intentId : undefined;

    const versionPolicy = await this.resolveVersionPolicy();
    if (!isSupportedProtocolVersion(frame.v, versionPolicy.minRoomProtocolVersion)) {
      this.sendRejected(
        ws,
        'PROTOCOL_MISMATCH',
        `Unsupported protocol version: ${String(frame.v)}`,
        { intentId: rawIntentId, upgradeRequired: true }
      );
      return;
    }

    const t = frame.t;

    if (t === 'pong') return;

    if (t === 'ping') {
      this.sendFrame(ws, {
        t: 'pong',
        ts: Date.now(),
        ...(typeof frame.ts === 'number' ? { clientTs: frame.ts } : {}),
      });
      return;
    }

    if (t === 'join') {
      await this.handleJoinFrame(ws, frame);
      return;
    }

    if (t === 'lobby_refresh') {
      const meta = this.getSocketMeta(ws);
      if (!meta?.authenticated || meta.role !== 'seat') {
        this.sendRejected(ws, 'NOT_AUTHORIZED', 'Only seated players may refresh lobby state');
        return;
      }
      const nowMs = Date.now();
      const lastRefresh = this.lobbyRefreshCooldowns.get(ws) ?? 0;
      if (nowMs - lastRefresh < 1000) {
        return;
      }
      this.lobbyRefreshCooldowns.set(ws, nowMs);
      await this.syncLobbyAndLifecycleFromPostgres();
      return;
    }

    // H5: Client-driven room seeding is permanently disabled — MatchRoom DO
    // self-seeds exclusively from authoritative Postgres `matches` + `match_seats`.
    if (t === 'seed') {
      this.sendRejected(ws, 'NOT_AUTHORIZED', 'Client-driven room seeding is disabled');
      return;
    }

    if (t === 'intent') {
      await this.enqueueMutation(async () => {
        try {
          await this.handleIntentFrame(ws, frame);
        } catch (err) {
          console.error('[MatchRoom] Intent execution error:', err);
          const code = (err as { code?: RoomErrorCode })?.code === 'COMMIT_FAILED' ? 'COMMIT_FAILED' : 'INTERNAL_ERROR';
          this.sendRejected(ws, code, (err as Error).message, {
            intentId: rawIntentId,
            seq: this.seq,
          });
        }
      });
      return;
    }

    if (t === 'social') {
      await this.handleSocialFrame(ws, frame);
      return;
    }

    this.sendRejected(ws, 'UNKNOWN_FRAME_TYPE', 'Unknown frame type');
  }

  private resolveLiveSeatColor(meta: RoomSocketMeta): PlayerColor {
    const walletLower = meta.wallet?.toLowerCase();
    if (walletLower && Array.isArray(this.state?.initialBoardConfig?.players)) {
      const activePlayer = this.state.initialBoardConfig.players.find(
        (p) => p?.walletAddress && p.walletAddress.toLowerCase() === walletLower,
      );
      if (activePlayer?.color) return activePlayer.color;
    }
    if (walletLower && Array.isArray(this.lobbyState?.slots)) {
      const lobbySlots = this.lobbyState.slots as Array<{ playerId?: string; color?: string; status?: string }>;
      const liveSlot = lobbySlots.find(
        (s) => s?.status === 'joined' && s.playerId && s.playerId.toLowerCase() === walletLower && s.color,
      );
      if (liveSlot?.color) return liveSlot.color as PlayerColor;
    }
    return (meta.color as PlayerColor) || 'green';
  }

  private async handleSocialFrame(ws: WebSocket, frame: Record<string, unknown>): Promise<void> {
    const meta = this.getSocketMeta(ws);
    if (!meta || !meta.authenticated || meta.role !== 'seat') {
      this.sendRejected(ws, 'NOT_AUTHORIZED', 'Only authenticated seats may send social reactions', {
        scope: 'social',
      });
      return;
    }

    const nowMs = Date.now();
    const rateKey = (meta.wallet || meta.color || 'seat').toLowerCase();
    const prev = this.socialWindows.get(rateKey) || [];
    const recent = prev.filter((ts) => ts > nowMs - 10_000);
    if (recent.length >= 10) {
      this.socialWindows.set(rateKey, recent);
      this.sendRejected(ws, 'RATE_LIMITED', 'Too many social reactions — slow down', { scope: 'social' });
      return;
    }

    if (frame.socialType === 'EMOTE' || frame.socialType === 'PROJECTILE') {
      const lastActionAt = this.socialCooldowns.get(rateKey) ?? 0;
      if (nowMs - lastActionAt < 800) {
        this.sendRejected(ws, 'RATE_LIMITED', 'Reaction cooldown active', { scope: 'social' });
        return;
      }
      this.socialCooldowns.set(rateKey, nowMs);
    }

    recent.push(nowMs);
    this.socialWindows.set(rateKey, recent);

    const seatColor = this.resolveLiveSeatColor(meta);
    if (meta.color !== seatColor) {
      meta.color = seatColor;
      this.setSocketMeta(ws, meta);
    }
    const is2v2 = this.state?.playerCount === '2v2' || this.lobbyState?.matchShape === '2v2';
    const result = validateAndSanitizeSocialFrame({
      frame,
      seatColor,
      seatWallet: meta.wallet,
      is2v2,
      nowMs,
    });
    if (!result.ok) {
      if (!result.skip && result.code) {
        this.sendRejected(ws, result.code, result.error || 'Invalid social frame', { scope: 'social' });
      }
      return;
    }

    for (const sock of this.ctx.getWebSockets()) {
      if (sock === ws) continue;
      if (result.isTeamChat) {
        const recipMeta = this.getSocketMeta(sock);
        if (!recipMeta?.authenticated || recipMeta.role !== 'seat') continue;
        const recipColor = this.resolveLiveSeatColor(recipMeta);
        if (TEAM_ID[recipColor] !== TEAM_ID[seatColor]) continue;
      }
      try {
        this.sendFrame(sock, {
          t: 'social',
          socialType: result.socialType,
          payload: result.payload,
          fromColor: seatColor,
          ...(meta.wallet ? { wallet: meta.wallet } : {}),
        });
      } catch {
        // Socket closed mid-fanout.
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    await this.handleSeatDisconnect(ws);
    try {
      ws.close(code, reason);
    } catch {
      // Already closed
    }
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error('[MatchRoom] WebSocket error:', error);
    await this.handleSeatDisconnect(ws);
    try {
      ws.close(1011, 'Internal error');
    } catch {
      // Already closed
    }
  }

  private async handleJoinFrame(ws: WebSocket, frame: Record<string, unknown>): Promise<void> {
    const rawPlatform = frame.clientPlatform;
    if (rawPlatform !== undefined && !parseClientPlatform(rawPlatform)) {
      this.sendRejected(ws, 'PROTOCOL_MISMATCH', 'Unsupported client platform', { upgradeRequired: true });
      return;
    }
    const clientPlatform = parseClientPlatform(rawPlatform);
    const clientVersion = typeof frame.clientVersion === 'string' ? frame.clientVersion.trim() : undefined;
    const versionPolicy = await this.resolveVersionPolicy();
    if (!isClientVersionSupported(clientPlatform, clientVersion, versionPolicy.minClientVersion)) {
      this.sendRejected(ws, 'PROTOCOL_MISMATCH', 'Client upgrade required', { upgradeRequired: true });
      return;
    }

    const token =
      typeof frame.token === 'string'
        ? frame.token
        : typeof frame.ticket === 'string'
          ? frame.ticket
          : undefined;
    const usedTicket = typeof frame.token !== 'string' && typeof frame.ticket === 'string';
    const asRole = frame.as === 'seat' ? 'seat' : 'spectator';
    const lastSeq = typeof frame.lastSeq === 'number' ? frame.lastSeq : undefined;
    const wantsDelta = Array.isArray(frame.caps) && frame.caps.includes('delta');

    let meta = this.getSocketMeta(ws);
    if (!meta) {
      meta = {
        authenticated: false,
        role: asRole,
        connectedAt: Date.now(),
        supportsDelta: wantsDelta,
        ...(clientPlatform ? { clientPlatform } : {}),
        ...(clientVersion ? { clientVersion } : {}),
      };
      this.setSocketMeta(ws, meta);
    } else {
      if (wantsDelta && !meta.supportsDelta) {
        meta.supportsDelta = true;
      }
      if (clientPlatform) {
        meta.clientPlatform = clientPlatform;
      }
      if (clientVersion) {
        meta.clientVersion = clientVersion;
      }
      this.setSocketMeta(ws, meta);
    }

    if (token && (!meta.authenticated || (asRole === 'seat' && meta.role !== 'seat'))) {
      const verified = await verifyRoomSessionToken(this.env, token, this.matchId, usedTicket ? 'ticket' : 'token');
      if (verified.ok) {
        meta.authenticated = true;
        meta.wallet = verified.wallet;
        meta.role = verified.role;
        meta.color = verified.color;
        this.setSocketMeta(ws, meta);
      } else {
        this.sendRejected(ws, verified.code || 'NOT_AUTHORIZED', verified.error || 'Authentication failed');
        return;
      }
    }

    if (!meta.authenticated && asRole === 'seat') {
      this.sendRejected(ws, 'NOT_AUTHORIZED', 'Authentication credential required for seat role');
      return;
    }

    if (meta.authenticated && meta.role === 'seat' && this.matchId) {
      this.evictSupersededSeatSockets(ws, meta);
      await this.handleSeatConnect(meta.color, meta.wallet);
    }

    this.sendFrame(ws, {
      t: 'joined',
      role: meta.role,
      seat: meta.color ?? null,
      wallet: meta.wallet ?? null,
      seq: this.seq,
      roomPhase: this.roomPhase,
      hasState: !!this.state,
      ...(this.roomPhase === 'forming' && this.lobbyState
        ? { lobby: this.sanitizeLobbyForSocket(this.lobbyState, ws) }
        : {}),
    });

    if (this.roomPhase === 'forming' && this.lobbyState) {
      this.sendFrame(ws, {
        t: 'lobby',
        roomPhase: this.roomPhase,
        lobby: this.sanitizeLobbyForSocket(this.lobbyState, ws),
      });
    }

    if (this.state) {
      const alreadySentAtUpgrade = meta.initialStateSentSeq === this.seq && lastSeq === this.seq;
      if (meta.initialStateSentSeq !== undefined) {
        meta.initialStateSentSeq = undefined;
        this.setSocketMeta(ws, meta);
      }
      if (!alreadySentAtUpgrade) {
        this.sendFrame(ws, {
          t: 'state',
          seq: this.seq,
          state: this.sanitizeForSocket(this.state, ws),
          source: 'match_states',
          deadlineAt: getTurnDeadline(this.timerHeap),
          resync: lastSeq !== undefined && lastSeq < this.seq,
        });
      }
    }
  }

  private async cancelSeatAfkTimers(color: PlayerColor): Promise<void> {
    if (!this.matchId) return;
    await this.cancelTimer(afkExpireTimerId(this.matchId, color));
    await this.cancelTimer(disconnectGraceTimerId(this.matchId, color));
  }

  private async handleIntentFrame(ws: WebSocket, frame: Record<string, unknown>): Promise<void> {
    const meta = this.getSocketMeta(ws);
    const intentId = String(frame.intentId || '');
    const kind = frame.kind as IntentKind;
    const payload = (frame.payload || {}) as Record<string, unknown>;

    const nowMs = Date.now();
    if (!meta || !meta.authenticated || meta.role !== 'seat') {
      this.sendRejected(ws, 'NOT_AUTHORIZED', 'Only authenticated seat holders may submit intents', { intentId });
      return;
    }

    // T2-A1: Re-verify live seat membership and sync swapped colors on every intent.
    if (meta.wallet) {
      const liveSeatColor = this.resolveVerifiedSeatColor(meta);
      if (!liveSeatColor) {
        meta.superseded = true;
        this.setSocketMeta(ws, meta);
        this.sendRejected(ws, 'NOT_AUTHORIZED', 'Seat membership revoked', { intentId });
        try { ws.close(4003, 'SEAT_REVOKED'); } catch { /* ignore */ }
        return;
      }
      if (meta.color !== liveSeatColor) {
        meta.color = liveSeatColor;
        this.setSocketMeta(ws, meta);
      }
    }

    // T2-A15: Deduplicate retried gameplay intents by intentId.
    if (intentId && kind !== 'CMD_PRESENCE') {
      const dedupKey = `${meta.color ?? 'seat'}:${intentId}`;
      if (this.recentIntentIds.has(dedupKey)) {
        this.sendFrame(ws, {
          t: 'intent_ack',
          intentId,
          ok: true,
          data: { seq: this.seq, roomInstance: this.getRoomInstance(), duplicate: true },
        });
        return;
      }
      this.recentIntentIds.set(dedupKey, nowMs);
      if (this.recentIntentIds.size > 64) {
        const oldest = this.recentIntentIds.keys().next().value;
        if (oldest) this.recentIntentIds.delete(oldest);
      }
    }

    // Pillar 5: Exempt CMD_PRESENCE from the 8/2s gameplay rate-limit bucket;
    // apply a lightweight 400ms per-socket throttle returning silent noop ack.
    if (kind === 'CMD_PRESENCE') {
      const lastPresenceAt = this.presenceCooldowns.get(ws) ?? 0;
      if (nowMs - lastPresenceAt < 400) {
        this.sendFrame(ws, {
          t: 'intent_ack',
          intentId,
          ok: true,
          data: { seq: this.seq, roomInstance: this.getRoomInstance(), noop: true },
        });
        return;
      }
      this.presenceCooldowns.set(ws, nowMs);
    } else {
      const prevTimestamps = this.intentWindows.get(ws) || [];
      const recentTimestamps = prevTimestamps.filter((ts) => ts > nowMs - ROOM_INTENT_RATE_LIMIT.windowMs);
      if (recentTimestamps.length >= ROOM_INTENT_RATE_LIMIT.maxIntents) {
        this.intentWindows.set(ws, recentTimestamps);
        this.sendRejected(ws, 'RATE_LIMITED', 'Too many intents — slow down', { intentId, seq: this.seq });
        return;
      }
      recentTimestamps.push(nowMs);
      this.intentWindows.set(ws, recentTimestamps);
    }

    if (this.roomPhase === 'forming' && kind !== 'CMD_LEAVE_MATCH' && kind !== 'CMD_PRESENCE') {
      this.sendRejected(ws, 'FORMING_NO_PLAY', 'Match is still in forming lobby — wait for host to start', {
        intentId,
        seq: this.seq,
      });
      return;
    }

    if (typeof frame.seq === 'number' && Number.isFinite(frame.seq) && frame.seq < this.seq && this.state) {
      this.sendFrame(ws, { t: 'sync_needed', serverSeq: this.seq, clientSeq: frame.seq });
    }

    if (
      this.state &&
      !this.isFinishedState(this.state) &&
      meta.color &&
      kind !== 'CMD_LEAVE_MATCH' &&
      kind !== 'CMD_PRESENCE'
    ) {
      const seatColor = meta.color as PlayerColor;
      const seatAfk = this.getSeatAfk(seatColor);
      if (isSeatPermanentlyLocked(seatAfk)) {
        this.sendRejected(ws, 'SEAT_KICKED', 'Seat permanently replaced by smart bot', { intentId, seq: this.seq });
        return;
      }
      if (isSeatInTier1Afk(seatAfk) && typeof seatAfk.afkDeadlineAt === 'number' && nowMs >= seatAfk.afkDeadlineAt) {
        const reason: KickReason = seatAfk.presence === 'disconnected' ? 'disconnect_timeout' : 'afk_timeout';
        const kickedState = await this.permanentlyKickSeatState(this.state, seatColor, reason);
        await this.applyNewState(kickedState, this.seq + 1, 'afk_permanent_kick', { seatColor, reason }, { preserveTimer: true });
        this.sendRejected(ws, 'SEAT_KICKED', 'Seat permanently replaced by smart bot', { intentId, seq: this.seq });
        return;
      }
    }

    if (kind === 'REQUEST_ROLL') {
      await this.handleRollIntent(ws, meta, intentId);
      return;
    }
    if (kind === 'REQUEST_MOVE') {
      await this.handleMoveIntent(ws, meta, intentId, payload);
      return;
    }
    if (kind === 'REQUEST_POWER') {
      await this.handlePowerIntent(ws, meta, intentId, payload);
      return;
    }
    if (kind === 'CMD_REQUEST_TRUST') {
      await this.handleTrustIntent(ws, meta, intentId, payload);
      return;
    }
    if (kind === 'CMD_PRESENCE') {
      await this.handlePresenceIntent(ws, meta, intentId, payload);
      return;
    }
    if (kind === 'CMD_LEAVE_MATCH') {
      await this.handleLeaveMatchIntent(ws, meta, intentId);
      return;
    }

    this.sendRejected(ws, 'UNKNOWN_INTENT', 'Unknown intent kind', { intentId });
  }

  private async handleRollIntent(ws: WebSocket, meta: RoomSocketMeta, intentId: string): Promise<void> {
    if (!this.state) {
      this.sendRejected(ws, 'ROOM_NOT_READY', 'No live match state in this room', { intentId });
      return;
    }
    if (this.isFinishedState(this.state)) {
      this.sendRejected(ws, 'MATCH_FINISHED', 'Match has already finished', { intentId, seq: this.seq });
      return;
    }
    const curColor = this.state.currentPlayer as PlayerColor;
    if (meta.role === 'seat' && (!meta.color || meta.color !== curColor)) {
      this.sendRejected(ws, 'NOT_YOUR_TURN', 'Not your turn to roll', { intentId });
      return;
    }
    if (this.state.gamePhase !== 'rolling' || this.state.diceValue !== null) {
      this.sendRejected(ws, 'ALREADY_ROLLED', 'Already rolled this turn', { intentId, seq: this.seq });
      return;
    }

    const rollValue = rollUnbiasedDie();
    const cc = this.state.initialBoardConfig?.colorCorner || { green: 'BL', yellow: 'BR', blue: 'TR', red: 'TL' };
    const resolvedRoll = resolveRollWithBoost({
      state: this.state as unknown as EngineGameState,
      color: curColor,
      rollValue,
      cc,
      playerCount: this.state.playerCount,
      activeColors: this.getActiveColors(),
      now: Date.now(),
    });

    const rollEventMeta = {
      rollValue,
      seatColor: curColor,
      walletAddress: meta.wallet ?? null,
      outcome: resolvedRoll.outcome,
    };
    const rollEvents = buildRollEvents({
      color: curColor,
      rollValue,
      outcome: resolvedRoll.outcome,
      activeDice: resolvedRoll.activeDice,
      boostSplitActive: resolvedRoll.boostSplitActive,
    });

    await this.cancelSeatAfkTimers(curColor);
    const now = Date.now();
    const curAfk = this.getSeatAfk(curColor);
    const nextAfk = { ...this.state.afkStats };
    const turnEndedOnRoll = resolvedRoll.outcome === 'no_moves' || resolvedRoll.outcome === 'forfeit_three_sixes';
    if (turnEndedOnRoll) {
      nextAfk[curColor] = recordCleanHumanTurn(curAfk, now);
    } else if (isSeatInTier1Afk(curAfk) || curAfk.presence !== 'active' || curAfk.consecutiveTurns > 0 || curAfk.warnedLastTurn) {
      nextAfk[curColor] = clearAfkActiveStats(curAfk, now);
    }

    if (resolvedRoll.outcome === 'forfeit_three_sixes') {
      const nextState: GameState = {
        ...(resolvedRoll.state as unknown as GameState),
        afkStats: nextAfk,
        lastUpdate: now,
      };
      await this.applyNewState(nextState, this.seq + 1, 'turn_passed', rollEventMeta, {
        lastIntentId: intentId,
        events: rollEvents,
      });
    } else {
      const nextState: GameState = {
        ...(resolvedRoll.state as unknown as GameState),
        strikes: { ...this.state.strikes, [curColor]: 0 },
        afkStats: nextAfk,
        lastUpdate: now,
      };
      const eventType = resolvedRoll.outcome === 'no_moves' ? 'turn_passed' : 'roll_minted';
      await this.applyNewState(nextState, this.seq + 1, eventType, rollEventMeta, {
        lastIntentId: intentId,
        events: rollEvents,
      });
    }
    this.sendFrame(ws, {
      t: 'intent_ack',
      intentId,
      ok: true,
      data: { seq: this.seq, roomInstance: this.getRoomInstance() },
    });
  }

  private async handleMoveIntent(
    ws: WebSocket,
    meta: RoomSocketMeta,
    intentId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (!this.state) {
      this.sendRejected(ws, 'ROOM_NOT_READY', 'No live match state in this room', { intentId });
      return;
    }
    if (this.isFinishedState(this.state)) {
      this.sendRejected(ws, 'MATCH_FINISHED', 'Match has already finished', { intentId, seq: this.seq });
      return;
    }
    const curColor = this.state.currentPlayer as PlayerColor;
    if (meta.role === 'seat' && (!meta.color || meta.color !== curColor)) {
      this.sendRejected(ws, 'NOT_YOUR_TURN', 'Not your turn to move', { intentId });
      return;
    }

    const cc = this.state.initialBoardConfig?.colorCorner || { green: 'BL', yellow: 'BR', blue: 'TR', red: 'TL' };

    if (this.state.gamePhase !== 'moving' || typeof this.state.diceValue !== 'number') {
      this.sendRejected(ws, 'NOT_ROLLED', 'Roll the dice before moving', { intentId, seq: this.seq });
      return;
    }

    // T2-A5: Only permit client pass when the server confirms 0 legal moves exist.
    if (payload.action === 'pass') {
      const isSnakes = this.state.gameMode === 'snakes' || this.state.boardVariant === 'snakes10';
      const effectiveVariant = isSnakes ? 'snakes10' : this.state.boardVariant;
      const targetColor = isSnakes
        ? curColor
        : resolveControllableColor(this.state.positions, curColor, this.state.playerCount, this.state.boardVariant);
      const gateLocked = isSnakes ? false : isHomeGateLocked(this.state as unknown as EngineGameState, targetColor);
      const legal = getLegalTokenIndices(this.state.positions, targetColor, this.state.diceValue, cc, effectiveVariant, gateLocked);
      if (legal.length > 0) {
        this.sendRejected(ws, 'ILLEGAL_MOVE', 'Cannot pass while legal moves exist', { intentId, seq: this.seq });
        return;
      }
      const nextPlayer = getNextPlayer(curColor, this.state.playerCount, this.getActiveColors(), cc);
      const nextState: GameState = {
        ...this.state,
        currentPlayer: nextPlayer,
        activeShields: clearShieldsOnTurnChange(this.state.activeShields, curColor, nextPlayer),
        diceValue: null,
        isRolling: false,
        gamePhase: 'rolling',
        consecutiveSixes: 0,
        activeBoost: null,
        boostPendingDice: null,
        boostSubMoveBonus: false,
        powerSpentThisTurn: false,
        lastUpdate: Date.now(),
      };
      await this.applyNewState(nextState, this.seq + 1, 'turn_passed', undefined, { lastIntentId: intentId });
      this.sendFrame(ws, {
        t: 'intent_ack',
        intentId,
        ok: true,
        data: { seq: this.seq, roomInstance: this.getRoomInstance() },
      });
      return;
    }

    if (typeof payload.tokenIndex !== 'number' || !Number.isInteger(payload.tokenIndex)) {
      this.sendRejected(ws, 'ILLEGAL_MOVE', 'Invalid token index', { intentId, seq: this.seq });
      return;
    }
    const tokenIndex = payload.tokenIndex;
    const diceVal = this.state.diceValue;
    const prevStateForEvents = this.state;
    const targetColorForMove = resolveControllableColor(this.state.positions, curColor, this.state.playerCount, this.state.boardVariant);

    const resolved = resolveNetworkedMove({
      state: this.state as unknown as EngineGameState,
      color: curColor,
      tokenIndex,
      dice: diceVal,
      cc,
      playerCount: this.state.playerCount,
      activeColors: this.getActiveColors(),
      now: Date.now(),
    });

    if (!resolved.ok || !resolved.state) {
      this.sendRejected(
        ws,
        (resolved.code || 'ILLEGAL_MOVE') as RoomErrorCode,
        resolved.error || 'Token move is illegal',
        { intentId, seq: this.seq }
      );
      return;
    }

    await this.cancelSeatAfkTimers(curColor);
    const curAfk = this.getSeatAfk(curColor);
    const nextAfk = { ...this.state.afkStats };
    nextAfk[curColor] = resolved.splitStepRemaining == null
      ? recordCleanHumanTurn(curAfk, Date.now())
      : clearAfkActiveStats(curAfk, Date.now());

    let nextState: GameState = {
      ...(resolved.state as unknown as GameState),
      strikes: { ...this.state.strikes, [curColor]: 0 },
      afkStats: nextAfk,
    };

    if (resolved.bonusRoll && !nextState.winner && resolved.splitStepRemaining == null) {
      nextState = {
        ...nextState,
        currentPlayer: curColor,
        diceValue: null,
        isRolling: false,
        gamePhase: 'rolling',
      };
    }

    const moveEvents = buildMoveEvents({
      prevState: prevStateForEvents,
      nextState,
      color: curColor,
      targetColor: targetColorForMove,
      tokenIndex,
      steps: diceVal,
      fromPos: resolved.fromPos ?? BASE_INDEX,
      toPos: resolved.toPos ?? BASE_INDEX,
      captured: resolved.captured,
      finishedToken: resolved.finishedToken,
      cc,
    });

    await this.applyNewState(nextState, this.seq + 1, 'move_committed', undefined, {
      lastIntentId: intentId,
      events: moveEvents,
    });
    this.sendFrame(ws, {
      t: 'intent_ack',
      intentId,
      ok: true,
      data: { seq: this.seq, roomInstance: this.getRoomInstance() },
    });
  }

  private async handlePowerIntent(
    ws: WebSocket,
    meta: RoomSocketMeta,
    intentId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (!this.state) {
      this.sendRejected(ws, 'ROOM_NOT_READY', 'No live match state in this room', { intentId });
      return;
    }
    if (this.isFinishedState(this.state)) {
      this.sendRejected(ws, 'MATCH_FINISHED', 'Match has already finished', { intentId, seq: this.seq });
      return;
    }

    const curColor = this.state.currentPlayer as PlayerColor;
    if (meta.role === 'seat' && (!meta.color || meta.color !== curColor)) {
      this.sendRejected(ws, 'NOT_YOUR_TURN', 'Not your turn to use a power', { intentId });
      return;
    }

    const cc = this.state.initialBoardConfig?.colorCorner || { green: 'BL', yellow: 'BR', blue: 'TR', red: 'TL' };
    const powerType = typeof payload.power === 'string' ? payload.power : '';
    if (payload.tokenIndex !== undefined && (typeof payload.tokenIndex !== 'number' || !Number.isInteger(payload.tokenIndex))) {
      this.sendRejected(ws, 'POWER_REFUSED', 'Invalid token index', { intentId, seq: this.seq });
      return;
    }
    const tokenIndex = typeof payload.tokenIndex === 'number' ? payload.tokenIndex : undefined;

    const prevStateForEvents = this.state;
    const result = applyPower(
      this.state as unknown as EngineGameState,
      curColor,
      powerType as Parameters<typeof applyPower>[2],
      tokenIndex,
      cc,
      this.state.playerCount,
      Date.now()
    );

    if (!result.ok) {
      this.sendRejected(ws, result.armed ? 'POWER_ARMED' : 'POWER_REFUSED', result.error, { intentId, seq: this.seq });
      return;
    }

    await this.cancelSeatAfkTimers(curColor);
    const curAfk = this.getSeatAfk(curColor);
    const nextAfk = { ...this.state.afkStats };
    if (isSeatInTier1Afk(curAfk) || curAfk.presence !== 'active' || curAfk.consecutiveTurns > 0 || curAfk.warnedLastTurn) {
      nextAfk[curColor] = clearAfkActiveStats(curAfk, Date.now());
    }
    const nextState: GameState = {
      ...(result.state as unknown as GameState),
      strikes: { ...this.state.strikes, [curColor]: 0 },
      afkStats: nextAfk,
    };

    const powerEvents = buildPowerTriggerEvents({
      prevState: prevStateForEvents,
      nextState,
      color: curColor,
      powerType: powerType as PowerType,
      tokenIndex,
    });

    await this.applyNewState(nextState, this.seq + 1, 'power_committed', undefined, {
      lastIntentId: intentId,
      events: powerEvents,
    });
    this.sendFrame(ws, {
      t: 'intent_ack',
      intentId,
      ok: true,
      data: { seq: this.seq, roomInstance: this.getRoomInstance() },
    });
  }

  private async handleTrustIntent(
    ws: WebSocket,
    meta: RoomSocketMeta,
    intentId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (!this.state) {
      this.sendRejected(ws, 'ROOM_NOT_READY', 'No live match state in this room', { intentId });
      return;
    }
    if (this.isFinishedState(this.state)) {
      this.sendRejected(ws, 'MATCH_FINISHED', 'Match has already finished', { intentId, seq: this.seq });
      return;
    }
    if (!meta.color) {
      this.sendRejected(ws, 'NOT_AUTHORIZED', 'Only seated players may manage reclaim', { intentId });
      return;
    }

    const seatColor = meta.color as PlayerColor;
    if (payload.trust === true) {
      this.sendRejected(ws, 'AUTOPILOT_MANUAL_DISABLED', 'Manual autopilot is disabled', { intentId, seq: this.seq });
      return;
    }

    const currentAfk = this.getSeatAfk(seatColor);
    if (isSeatPermanentlyLocked(currentAfk)) {
      this.sendRejected(ws, 'SEAT_KICKED', 'Seat permanently replaced by smart bot', { intentId, seq: this.seq });
      return;
    }

    if (!isSeatInTier1Afk(currentAfk)) {
      this.sendFrame(ws, {
        t: 'intent_ack',
        intentId,
        ok: true,
        data: { seq: this.seq, roomInstance: this.getRoomInstance(), noop: true },
      });
      return;
    }

    await this.cancelSeatAfkTimers(seatColor);
    const nextState: GameState = {
      ...this.state,
      afkStats: {
        ...this.state.afkStats,
        [seatColor]: clearAfkActiveStats(currentAfk, Date.now()),
      },
      lastUpdate: Date.now(),
    };
    await this.applyNewState(
      nextState,
      this.seq + 1,
      'afk_reclaimed',
      { seatColor, trust: false },
      { preserveTimer: seatColor !== this.state.currentPlayer, lastIntentId: intentId },
    );
    this.sendFrame(ws, {
      t: 'intent_ack',
      intentId,
      ok: true,
      data: { seq: this.seq, roomInstance: this.getRoomInstance() },
    });
  }

  private async handlePresenceIntent(
    ws: WebSocket,
    meta: RoomSocketMeta,
    intentId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const nextPresence = payload.presence;
    const isValidPresence =
      nextPresence === 'active' ||
      nextPresence === 'window_blurred' ||
      nextPresence === 'tab_hidden' ||
      nextPresence === 'disconnected';
    if (!isValidPresence) {
      this.sendRejected(ws, 'MALFORMED_FRAME', 'Invalid presence state', { intentId, seq: this.seq });
      return;
    }
    if (!this.state || this.isFinishedState(this.state) || !meta.color) {
      this.sendFrame(ws, {
        t: 'intent_ack',
        intentId,
        ok: true,
        data: { seq: this.seq, roomInstance: this.getRoomInstance(), noop: true },
      });
      return;
    }

    const seatColor = meta.color as PlayerColor;
    const curAfk = this.getSeatAfk(seatColor);
    if (curAfk.presence !== nextPresence) {
      this.state = {
        ...this.state,
        afkStats: {
          ...this.state.afkStats,
          [seatColor]: { ...curAfk, presence: nextPresence, presenceUpdatedAt: Date.now() },
        },
      };
      await this.ctx.storage.put('state', this.state);
    }

    this.sendFrame(ws, {
      t: 'intent_ack',
      intentId,
      ok: true,
      data: { seq: this.seq, roomInstance: this.getRoomInstance() },
    });
  }

  private async handleLeaveMatchIntent(ws: WebSocket, meta: RoomSocketMeta, intentId: string): Promise<void> {
    if (!this.state) {
      this.sendRejected(ws, 'ROOM_NOT_READY', 'No live match state in this room', { intentId });
      return;
    }
    if (this.isFinishedState(this.state)) {
      this.sendFrame(ws, {
        t: 'intent_ack',
        intentId,
        ok: true,
        data: { seq: this.seq, roomInstance: this.getRoomInstance(), noop: true },
      });
      return;
    }
    if (!meta.color) {
      this.sendRejected(ws, 'NOT_AUTHORIZED', 'Only seated players may forfeit', { intentId });
      return;
    }

    const seatColor = meta.color as PlayerColor;
    const alreadyPlacedWinner =
      isTop2PodiumMode(this.state.playerCount, this.state.gameMode, this.state.boardVariant) &&
      Array.isArray(this.state.winners) &&
      this.state.winners.includes(seatColor);
    if (alreadyPlacedWinner) {
      await this.cancelSeatAfkTimers(seatColor);
      const cur = this.getSeatAfk(seatColor);
      const nextState: GameState = {
        ...this.state,
        afkStats: {
          ...this.state.afkStats,
          [seatColor]: {
            ...cur,
            isAutoPlaying: false,
            presence: 'disconnected',
            presenceUpdatedAt: Date.now(),
          },
        },
        lastUpdate: Date.now(),
      };
      await this.applyNewState(
        nextState,
        this.seq + 1,
        'podium_winner_left',
        { seatColor },
        { preserveTimer: nextState.currentPlayer !== seatColor, lastIntentId: intentId },
      );
      this.sendFrame(ws, {
        t: 'intent_ack',
        intentId,
        ok: true,
        data: { seq: this.seq, roomInstance: this.getRoomInstance(), podiumPlaced: true },
      });
      return;
    }
    const curAfk = this.getSeatAfk(seatColor);
    if (isSeatPermanentlyLocked(curAfk)) {
      this.sendFrame(ws, {
        t: 'intent_ack',
        intentId,
        ok: true,
        data: { seq: this.seq, roomInstance: this.getRoomInstance(), noop: true },
      });
      return;
    }

    let nextState = await this.permanentlyKickSeatState(this.state, seatColor, 'explicit_leave', {
      explicitLeave: true,
    });
    const shape = nextState.playerCount || '4P';
    let eventType = 'seat_forfeited';
    let eventExtra: Record<string, unknown> = { forfeitedColor: seatColor };

    if (shape === '1v1') {
      const oppColor = seatedColorsFor('1v1').find((c) => c !== seatColor) ?? null;
      if (oppColor) {
        nextState = {
          ...nextState,
          status: 'finished',
          winner: oppColor,
          winners: [oppColor],
          captureMessage: 'Opponent forfeited — Victory!',
        };
        eventType = 'match_forfeit_win';
        eventExtra = { forfeitedColor: seatColor, winner: oppColor };
      }
    } else if (shape === '2v2') {
      const mate = getTeammateColor(seatColor, '2v2');
      const mateOut =
        !mate ||
        this.isOriginalAiSeat(mate) ||
        isSeatPermanentlyLocked(normalizeSeatAfkStats(nextState.afkStats?.[mate]));
      if (mateOut) {
        const winTeamNum = TEAM_ID[seatColor] === 1 ? 2 : 1;
        const winTeamLabel = winTeamNum === 1 ? 'Team 1' : 'Team 2';
        const winColors = (['green', 'red', 'yellow', 'blue'] as PlayerColor[]).filter(
          (c) => TEAM_ID[c] === winTeamNum,
        );
        nextState = {
          ...nextState,
          status: 'finished',
          winner: winTeamLabel,
          winners: winColors,
          captureMessage: `${winTeamLabel} wins by forfeit!`,
        };
        eventType = 'match_forfeit_win';
        eventExtra = { forfeitedColor: seatColor, winner: winTeamLabel };
      }
    }

    await this.applyNewState(
      nextState,
      this.seq + 1,
      eventType,
      eventExtra,
      { preserveTimer: !this.isFinishedState(nextState) && nextState.currentPlayer !== seatColor, lastIntentId: intentId },
    );
    this.sendFrame(ws, {
      t: 'intent_ack',
      intentId,
      ok: true,
      data: { seq: this.seq, roomInstance: this.getRoomInstance() },
    });
  }

  private async resyncFromPostgres(): Promise<void> {
    const fetched = await fetchMatchStateFromPostgres(this.env, this.matchId);
    if (!fetched) return;
    this.state = fetched.state;
    this.seq = fetched.seq;
    this.persistedSeq = fetched.seq;
    await this.ctx.storage.put('state', this.state);
    await this.ctx.storage.put('seq', this.seq);
    await this.ctx.storage.put('persistedSeq', this.persistedSeq);
    if (!this.isFinishedState(this.state) && this.matchId && !hasActiveTurnTimer(this.timerHeap)) {
      await this.scheduleTurnTimerForState(this.matchId);
      await this.ctx.storage.put('state', this.state);
    }
    const deadlineAt = getTurnDeadline(this.timerHeap);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        this.sendFrame(ws, {
          t: 'state',
          seq: this.seq,
          state: this.sanitizeForSocket(this.state, ws),
          source: 'match_states',
          deadlineAt,
          resync: true,
        });
      } catch {
        // Socket closed
      }
    }
  }

  /**
   * Single-flight WAL checkpoint flusher (Wave 8.2, hardened in T2-A2).
   * Loops until `requiredSeq` is persisted so a terminal sync-barrier move
   * arriving during an in-flight background flush is never silently dropped.
   */
  private async flushWalToPostgres(requiredSeq?: number, fromBackground: boolean = false): Promise<CommitResult> {
    if (this.flushInFlight) {
      const prevRes = await this.flushInFlight;
      if (requiredSeq === undefined || this.persistedSeq >= requiredSeq || this.walQueue.length === 0) {
        return prevRes;
      }
    }
    if (!this.state || !this.matchId || this.walQueue.length === 0) {
      return { ok: true };
    }

    const run = async (): Promise<CommitResult> => {
      let lastRes: CommitResult = { ok: true };
      while (this.walQueue.length > 0 && this.state) {
        const batch = [...this.walQueue];
        const snapshotState = { ...this.state };
        const targetSeq = batch[batch.length - 1].seq;
        const expectedSeq = this.persistedSeq >= 0 ? this.persistedSeq : Math.max(0, batch[0].seq - 1);

        const res = await commitCheckpointToPostgres(
          this.env,
          this.matchId,
          expectedSeq,
          targetSeq,
          snapshotState,
          batch,
        );
        lastRes = res;

        if (res.ok) {
          this.persistedSeq = Math.max(this.persistedSeq, targetSeq);
          this.walQueue = this.walQueue.filter((e) => e.seq > targetSeq);
          this.walFailureCount = 0;
          await this.ctx.storage.put('persistedSeq', this.persistedSeq);
          await this.ctx.storage.put('walQueue', this.walQueue);
          if (this.walQueue.length === 0) {
            await this.clearWalFlushTimer();
            break;
          }
          if (requiredSeq === undefined || this.persistedSeq >= requiredSeq) {
            await this.scheduleWalFlushTimer(WAL_FLUSH_DEBOUNCE_MS);
            break;
          }
          continue;
        }

        if (res.kind === 'conflict') {
          const recover = async () => {
            this.walQueue = [];
            this.walFailureCount = 0;
            await this.ctx.storage.put('walQueue', this.walQueue);
            await this.resyncFromPostgres();
          };
          if (fromBackground) {
            await this.enqueueMutation(recover);
          } else {
            await recover();
          }
          return res;
        }

        if (res.kind !== 'unconfigured') {
          this.walFailureCount += 1;
          const retryMs = nextWalRetryDelayMs(this.walFailureCount);
          await this.scheduleWalFlushTimer(retryMs);
          if (this.walFailureCount >= 3) {
            void emitOpsAlert(this.env as unknown as Record<string, string | undefined>, {
              severity: 'critical',
              scope: 'do_wal_flush_degraded',
              detailKey: this.matchId,
              title: 'MatchRoom WAL checkpoint flush degraded',
              message: `${this.walFailureCount} consecutive Postgres checkpoint failures for match ${this.matchId}`,
              metadata: { matchId: this.matchId, walLength: this.walQueue.length, error: res.error },
            });
          }
        }
        return res;
      }
      return lastRes;
    };

    this.flushInFlight = run().finally(() => {
      this.flushInFlight = null;
    });
    return this.flushInFlight;
  }

  private async applyNewState(
    newState: GameState,
    newSeq: number,
    eventType: string = 'move_committed',
    eventExtra?: Record<string, unknown>,
    opts?: { preserveTimer?: boolean; lastIntentId?: string; events?: MatchEvent[]; forceFullState?: boolean },
  ): Promise<void> {
    const prevState = this.state;
    const prevSeq = this.seq;
    const wasFinished = this.isFinishedState(prevState);
    const prevDurationMs = this.state?.turnDurationMs ?? null;
    const prevPhaseKind = this.state?.turnPhaseKind ?? null;
    this.state = { ...newState };
    this.seq = newSeq;

    const finished = this.isFinishedState(this.state);
    if (finished) {
      // Keep WAL retry alarm alive until terminal sync-barrier commit succeeds.
      await this.clearGameplayTimers();
      this.state.deadlineAt = null;
      this.state.turnDurationMs = null;
      this.state.turnPhaseKind = null;
    } else if (!opts?.preserveTimer) {
      const animPaddingMs =
        eventType === 'move_committed' || eventType === 'power_committed'
          ? TURN_TIMERS.moveAnimPaddingMs
          : eventType === 'roll_minted'
            ? TURN_TIMERS.rollAnimPaddingMs
            : 0;
      await this.scheduleTurnTimerForState(this.matchId, { animPaddingMs });
    } else {
      this.state.deadlineAt = getTurnDeadline(this.timerHeap);
      this.state.turnDurationMs = this.state.turnDurationMs ?? prevDurationMs;
      this.state.turnPhaseKind = this.state.turnPhaseKind ?? prevPhaseKind;
    }

    const deadlineAt = this.state.deadlineAt ?? getTurnDeadline(this.timerHeap);
    const eventPayload: Record<string, unknown> = {
      seq: newSeq,
      currentPlayer: this.state.currentPlayer,
      winner: this.state.winner,
      deadlineAt,
      turnDurationMs: this.state.turnDurationMs ?? null,
      turnPhaseKind: this.state.turnPhaseKind ?? null,
      roomInstance: this.getRoomInstance(),
      ...(eventExtra || {}),
    };

    // Wave 8.2: Append to durable DO SQLite WAL first
    this.walQueue.push({ seq: newSeq, event_type: eventType, payload: eventPayload });
    await this.ctx.storage.put('state', this.state);
    await this.ctx.storage.put('seq', this.seq);
    await this.ctx.storage.put('walQueue', this.walQueue);

    const syncBarrier = isSyncBarrierEvent(eventType, finished, this.walQueue.length);

    if (syncBarrier) {
      const commitRes = await this.flushWalToPostgres(newSeq, false);
      if (!commitRes.ok && commitRes.kind !== 'unconfigured') {
        if (commitRes.kind === 'conflict') {
          if (opts?.lastIntentId) {
            const err = new Error(`Commit seq conflict: ${commitRes.error}`) as Error & { code?: RoomErrorCode };
            err.code = 'COMMIT_FAILED';
            throw err;
          }
          return;
        }
        if (opts?.lastIntentId && prevState) {
          this.state = prevState;
          this.seq = prevSeq;
          this.walQueue = this.walQueue.filter((e) => e.seq <= prevSeq);
          await this.ctx.storage.put('state', this.state);
          await this.ctx.storage.put('seq', this.seq);
          await this.ctx.storage.put('walQueue', this.walQueue);
          if (!this.isFinishedState(this.state)) {
            await this.scheduleTurnTimerForState(this.matchId);
          }
          const err = new Error(`Failed to persist match state: ${commitRes.error}`) as Error & { code?: RoomErrorCode };
          err.code = 'COMMIT_FAILED';
          throw err;
        }
      } else if (finished && this.walQueue.length === 0) {
        this.roomPhase = 'terminal';
        await this.ctx.storage.put('roomPhase', 'terminal');
        await this.clearAllTimers();
      }
    } else if (this.matchId) {
      // Hot path: schedule coalesced background flush without blocking client fan-out
      if (this.walQueue.length >= WAL_FLUSH_BATCH_SIZE) {
        const bgFlush = this.flushWalToPostgres(undefined, true);
        if (typeof this.ctx.waitUntil === 'function') {
          this.ctx.waitUntil(bgFlush);
        } else {
          void bgFlush;
        }
      } else {
        await this.scheduleWalFlushTimer(WAL_FLUSH_DEBOUNCE_MS);
      }
    }

    if (finished && !wasFinished && this.matchId) {
      const sanitizedForArchive = stripPowerTypesForWire(this.state);
      const archiveTask = enqueueReplayArchive(this.env, this.matchId, sanitizedForArchive, this.seq);
      if (typeof this.ctx.waitUntil === 'function') {
        this.ctx.waitUntil(archiveTask);
      } else {
        void archiveTask;
      }
    }

    const rawPatch = prevState && !opts?.forceFullState ? computeStatePatch(prevState, this.state) : null;
    const events = opts?.events ?? [];

    for (const ws of this.ctx.getWebSockets()) {
      try {
        const meta = this.getSocketMeta(ws);
        if (meta?.supportsDelta && rawPatch !== null) {
          const viewerColor = meta.role === 'seat' ? meta.color : undefined;
          const sanitized = sanitizeDeltaForWire(rawPatch, events, viewerColor, this.state.currentPlayer);
          this.sendFrame(ws, {
            t: 'delta',
            seq: this.seq,
            prevSeq,
            patch: sanitized.patch,
            events: sanitized.events,
            deadlineAt,
            ...(opts?.lastIntentId ? { lastIntentId: opts.lastIntentId } : {}),
          });
        } else {
          this.sendFrame(ws, {
            t: 'state',
            seq: this.seq,
            state: this.sanitizeForSocket(this.state, ws),
            source: 'match_states',
            deadlineAt,
            ...(opts?.lastIntentId ? { lastIntentId: opts.lastIntentId } : {}),
          });
        }
      } catch {
        // Socket closed
      }
    }
  }

  private getActiveColors(): PlayerColor[] {
    return this.state ? activeColorsForTurns(this.state as unknown as EngineGameState) : [];
  }

  private isBotOrAutoPlaying(color: PlayerColor): boolean {
    if (!this.state) return false;
    if (this.isOriginalAiSeat(color)) return true;
    const afk = this.getSeatAfk(color);
    return isSeatInTier1Afk(afk) || isSeatPermanentlyLocked(afk);
  }

  private async executeServerBotRoll(
    color: PlayerColor,
    tier: 'tier1_random' | 'tier2_smart',
    opts?: {
      stateOverride?: GameState;
      skipPowers?: boolean;
      eventTypeOverride?: string;
      eventExtra?: Record<string, unknown>;
    },
  ): Promise<void> {
    const workingState = opts?.stateOverride ?? this.state;
    if (
      !workingState ||
      this.isFinishedState(workingState) ||
      workingState.currentPlayer !== color ||
      workingState.gamePhase !== 'rolling' ||
      workingState.diceValue !== null
    ) {
      return;
    }

    const cc = workingState.initialBoardConfig?.colorCorner || { green: 'BL', yellow: 'BR', blue: 'TR', red: 'TL' };
    const timeoutEvents = buildTimeoutEvents(color, workingState, opts);

    if (!opts?.skipPowers && !workingState.powerSpentThisTurn) {
      const powerPick =
        tier === 'tier1_random'
          ? pickTier1RandomPower(workingState, color, cc, workingState.playerCount)
          : getBestPowerUsage(workingState, color, cc, workingState.playerCount, workingState.botDifficulty || 'pro');
      if (powerPick) {
        const powerApplied = applyPower(
          workingState as unknown as EngineGameState,
          color,
          powerPick.type,
          powerPick.tokenIdx,
          cc,
          workingState.playerCount,
          Date.now(),
        );
        if (powerApplied.ok) {
          const nextPowerState: GameState = {
            ...(powerApplied.state as unknown as GameState),
            lastUpdate: Date.now(),
          };
          const powerEvents = buildPowerTriggerEvents({
            prevState: workingState,
            nextState: nextPowerState,
            color,
            powerType: powerPick.type,
            tokenIndex: powerPick.tokenIdx,
          });
          await this.applyNewState(
            nextPowerState,
            this.seq + 1,
            'power_committed',
            { seatColor: color, walletAddress: null, source: tier, ...(opts?.eventExtra || {}) },
            { events: powerEvents },
          );
          return;
        }
      }
    }

    const rollValue = rollUnbiasedDie();
    const resolvedRoll = resolveRollWithBoost({
      state: workingState as unknown as EngineGameState,
      color,
      rollValue,
      cc,
      playerCount: workingState.playerCount,
      activeColors: activeColorsForTurns(workingState as unknown as EngineGameState),
      now: Date.now(),
    });

    const botRollMeta = {
      rollValue,
      seatColor: color,
      walletAddress: null,
      source: tier,
      ...(opts?.eventExtra || {}),
    };

    const rollEvents: MatchEvent[] = [
      ...timeoutEvents,
      ...buildRollEvents({
        color,
        rollValue,
        outcome: resolvedRoll.outcome,
        activeDice: resolvedRoll.activeDice,
        boostSplitActive: resolvedRoll.boostSplitActive,
        source: opts?.eventTypeOverride === 'turn_timeout' ? 'timeout' : 'bot',
      }),
    ];

    if (resolvedRoll.outcome !== 'moving' || resolvedRoll.activeDice == null || resolvedRoll.legalMoves.length === 0) {
      await this.applyNewState(
        resolvedRoll.state as unknown as GameState,
        this.seq + 1,
        opts?.eventTypeOverride || 'turn_passed',
        botRollMeta,
        { events: rollEvents },
      );
      return;
    }

    await this.applyNewState(
      { ...(resolvedRoll.state as unknown as GameState), lastUpdate: Date.now() },
      this.seq + 1,
      opts?.eventTypeOverride === 'turn_timeout' ? 'turn_timeout' : 'roll_minted',
      botRollMeta,
      { events: rollEvents },
    );
  }

  private async executeServerBotMove(
    color: PlayerColor,
    tier: 'tier1_random' | 'tier2_smart',
    opts?: {
      stateOverride?: GameState;
      eventTypeOverride?: string;
      eventExtra?: Record<string, unknown>;
    },
  ): Promise<void> {
    const workingState = opts?.stateOverride ?? this.state;
    if (
      !workingState ||
      this.isFinishedState(workingState) ||
      workingState.currentPlayer !== color ||
      workingState.gamePhase !== 'moving' ||
      typeof workingState.diceValue !== 'number'
    ) {
      return;
    }

    const cc = workingState.initialBoardConfig?.colorCorner || { green: 'BL', yellow: 'BR', blue: 'TR', red: 'TL' };
    const activeColors = activeColorsForTurns(workingState as unknown as EngineGameState);
    const timeoutEvents = buildTimeoutEvents(color, workingState, opts);
    const targetColor = resolveControllableColor(workingState.positions, color, workingState.playerCount, workingState.boardVariant);
    const stepVal = workingState.diceValue;
    const gateLocked = isHomeGateLocked(workingState as unknown as EngineGameState, targetColor);
    const legalMoves = getLegalTokenIndices(workingState.positions, targetColor, stepVal, cc, workingState.boardVariant, gateLocked);

    if (legalMoves.length === 0) {
      const nextPlayer = getNextPlayer(color, workingState.playerCount, activeColors, cc);
      await this.applyNewState(
        {
          ...workingState,
          diceValue: null,
          currentPlayer: nextPlayer,
          activeShields: clearShieldsOnTurnChange(workingState.activeShields, color, nextPlayer),
          isRolling: false,
          gamePhase: 'rolling',
          consecutiveSixes: 0,
          activeBoost: null,
          boostPendingDice: null,
          boostSubMoveBonus: false,
          powerSpentThisTurn: false,
          lastUpdate: Date.now(),
        },
        this.seq + 1,
        opts?.eventTypeOverride || 'turn_passed',
        opts?.eventExtra,
        { events: timeoutEvents },
      );
      return;
    }

    const chosenMove =
      tier === 'tier1_random'
        ? pickTier1RandomMove(workingState.positions, color, stepVal, cc, workingState.playerCount, Math.random, workingState.boardVariant, gateLocked)
        : getBestMove(
            workingState.positions,
            color,
            stepVal,
            cc,
            workingState.playerCount,
            (workingState.powerTiles || []) as { r: number; c: number }[],
            workingState,
            workingState.botDifficulty || 'pro',
          );
    const chosenToken =
      chosenMove && chosenMove.color === targetColor && legalMoves.includes(chosenMove.tokenIndex)
        ? chosenMove.tokenIndex
        : legalMoves[0];

    const resolved = resolveNetworkedMove({
      state: workingState as unknown as EngineGameState,
      color,
      tokenIndex: chosenToken,
      dice: stepVal,
      cc,
      playerCount: workingState.playerCount,
      activeColors,
      now: Date.now(),
    });

    if (resolved.ok && resolved.state) {
      let nextState = resolved.state as unknown as GameState;
      if (resolved.bonusRoll && !nextState.winner && resolved.splitStepRemaining == null) {
        nextState = {
          ...nextState,
          currentPlayer: color,
          diceValue: null,
          isRolling: false,
          gamePhase: 'rolling',
        };
      }
      const moveEvents = [
        ...timeoutEvents,
        ...buildMoveEvents({
          prevState: workingState,
          nextState,
          color,
          targetColor,
          tokenIndex: chosenToken,
          steps: stepVal,
          fromPos: resolved.fromPos ?? BASE_INDEX,
          toPos: resolved.toPos ?? BASE_INDEX,
          captured: resolved.captured,
          finishedToken: resolved.finishedToken,
          cc,
        }),
      ];
      await this.applyNewState(
        nextState,
        this.seq + 1,
        opts?.eventTypeOverride || 'move_committed',
        opts?.eventExtra,
        { events: moveEvents },
      );
      return;
    }

    const nextPlayer = getNextPlayer(color, workingState.playerCount, activeColors, cc);
    await this.applyNewState(
      {
        ...workingState,
        diceValue: null,
        currentPlayer: nextPlayer,
        activeShields: clearShieldsOnTurnChange(workingState.activeShields, color, nextPlayer),
        isRolling: false,
        gamePhase: 'rolling',
        consecutiveSixes: 0,
        activeBoost: null,
        boostPendingDice: null,
        boostSubMoveBonus: false,
        powerSpentThisTurn: false,
        lastUpdate: Date.now(),
      },
      this.seq + 1,
      opts?.eventTypeOverride || 'turn_passed',
      opts?.eventExtra,
      { events: timeoutEvents },
    );
  }

  public async scheduleTimer(
    id: string,
    kind: ScheduledTimer['kind'],
    delayMs: number,
    color?: PlayerColor,
  ): Promise<void> {
    this.timerHeap = upsertSortedTimer(this.timerHeap, {
      id,
      kind,
      deadlineAt: Date.now() + delayMs,
      durationMs: delayMs,
      ...(color ? { color } : {}),
    });
    await this.ctx.storage.put('timerHeap', this.timerHeap);
    await syncAlarmToHeap(this.ctx, this.timerHeap, this.walFlushAt);
  }

  async alarm(): Promise<void> {
    await this.ensureInitialized();
    return this.enqueueMutation(() => this.doAlarm());
  }

  private async doAlarm(): Promise<void> {
    if (this.roomPhase === 'forming' || this.roomPhase === 'terminal') {
      await this.clearAllTimers();
      return;
    }
    if (this.walFlushAt !== null && this.walFlushAt <= Date.now()) {
      this.walFlushAt = null;
      await this.ctx.storage.put('walFlushAt', null);
      if (this.walQueue.length > 0) {
        await this.flushWalToPostgres();
      }
    }
    const { expired, remaining } = partitionExpiredTimers(this.timerHeap, Date.now());
    this.timerHeap = remaining;
    await this.ctx.storage.put('timerHeap', this.timerHeap);

    const deadTimer = expired.find((t) => t.kind === 'dead_match');
    if (deadTimer && this.state && !this.isFinishedState(this.state) && this.countConnectedSeats() === 0) {
      await this.clearAllTimers();
      const abortedState: GameState = {
        ...this.state,
        winner: 'aborted',
        abortReason: 'no_connected_seats_30s',
        isRolling: false,
        diceValue: null,
        deadlineAt: null,
        turnDurationMs: null,
        turnPhaseKind: null,
        lastUpdate: Date.now(),
      };
      await this.applyNewState(
        abortedState,
        this.seq + 1,
        'match_aborted',
        { reason: 'no_connected_seats_30s', matchId: this.matchId },
        { forceFullState: true },
      );
      await invokeVaultRefundInPostgres(this.env, this.matchId);
      return;
    }

    for (const timer of expired) {
      if (timer.kind === 'checkpoint_flush') {
        await this.flushWalToPostgres();
        continue;
      }
      if (this.isFinishedState(this.state)) break;

      if (timer.kind === 'disconnect_grace' && timer.color && this.state) {
        const c = timer.color;
        if (!this.isOriginalAiSeat(c) && !this.hasConnectedSocketForSeat(c)) {
          const afk = this.getSeatAfk(c);
          if (afk.mode === 'human' && !isSeatPermanentlyLocked(afk)) {
            const res = await this.enterTier1AfkState(this.state, c, 'disconnect');
            await this.applyNewState(
              res.nextState,
              this.seq + 1,
              res.promotedToKick ? 'afk_permanent_kick' : 'afk_disconnect_engaged',
              { seatColor: c, afkTriggers: res.nextTriggers, isKicked: res.promotedToKick },
              { preserveTimer: this.state.currentPlayer !== c },
            );
          }
        }
      } else if (timer.kind === 'afk_expire' && timer.color && this.state) {
        const c = timer.color;
        const afk = this.getSeatAfk(c);
        if (isSeatInTier1Afk(afk)) {
          const reason: KickReason = afk.presence === 'disconnected' ? 'disconnect_timeout' : 'afk_timeout';
          const kickedState = await this.permanentlyKickSeatState(this.state, c, reason);
          await this.applyNewState(
            kickedState,
            this.seq + 1,
            'afk_permanent_kick',
            { seatColor: c, reason },
            { preserveTimer: true },
          );
        }
      } else if (timer.kind === 'ai_roll' && this.state) {
        const cur = this.state.currentPlayer as PlayerColor;
        if (this.isBotOrAutoPlaying(cur)) {
          await this.executeServerBotRoll(cur, this.getSeatBotTier(cur));
        }
      } else if (timer.kind === 'ai_move' && this.state) {
        const cur = this.state.currentPlayer as PlayerColor;
        if (this.isBotOrAutoPlaying(cur)) {
          await this.executeServerBotMove(cur, this.getSeatBotTier(cur));
        }
      } else if (timer.kind === 'ai_turn' && this.state) {
        const cur = this.state.currentPlayer as PlayerColor;
        if (this.isBotOrAutoPlaying(cur)) {
          if (this.state.gamePhase === 'moving' && typeof this.state.diceValue === 'number') {
            await this.executeServerBotMove(cur, this.getSeatBotTier(cur));
          } else {
            await this.executeServerBotRoll(cur, this.getSeatBotTier(cur));
          }
        }
      } else if (
        (timer.kind === 'cast' || timer.kind === 'move' || timer.kind === 'turn' || timer.kind === 'TURN_TIMEOUT') &&
        this.state
      ) {
        const cur = this.state.currentPlayer as PlayerColor;
        const curAfk = this.getSeatAfk(cur);
        const inMovingPhase = this.state.gamePhase === 'moving' && typeof this.state.diceValue === 'number';

        // Pillar 2: Forced single-legal-move auto-resolution (0 strikes, stay human).
        if (inMovingPhase && !this.isOriginalAiSeat(cur) && !this.isBotOrAutoPlaying(cur)) {
          const cc = this.state.initialBoardConfig?.colorCorner || { green: 'BL', yellow: 'BR', blue: 'TR', red: 'TL' };
          const targetColor = resolveControllableColor(this.state.positions, cur, this.state.playerCount, this.state.boardVariant);
          const gateLocked = isHomeGateLocked(this.state as unknown as EngineGameState, targetColor);
          const legalMoves = getLegalTokenIndices(
            this.state.positions,
            targetColor,
            this.state.diceValue as number,
            cc,
            this.state.boardVariant,
            gateLocked,
          );
          if (legalMoves.length === 1) {
            await this.executeServerBotMove(cur, 'tier1_random', {
              stateOverride: this.state,
              eventTypeOverride: 'move_committed',
              eventExtra: { forcedAutoMove: true, seatColor: cur },
            });
            continue;
          }
        }

        // Pillar 3: Presence-aware Soft Nudge for active/blurred connected humans on first miss.
        const eligibleForSoftNudge =
          !this.isOriginalAiSeat(cur) &&
          curAfk.mode === 'human' &&
          !isSeatPermanentlyLocked(curAfk) &&
          !curAfk.warnedLastTurn &&
          this.hasConnectedSocketForSeat(cur) &&
          (curAfk.presence === 'active' || curAfk.presence === 'window_blurred');

        if (eligibleForSoftNudge) {
          const nudgedState: GameState = {
            ...this.state,
            captureMessage: 'Turn auto-played — stay active to avoid AFK strikes',
            afkStats: {
              ...this.state.afkStats,
              [cur]: { ...curAfk, warnedLastTurn: true },
            },
            lastUpdate: Date.now(),
          };
          if (inMovingPhase) {
            await this.executeServerBotMove(cur, 'tier1_random', {
              stateOverride: nudgedState,
              eventTypeOverride: 'move_committed',
              eventExtra: { softNudge: true, seatColor: cur },
            });
          } else {
            await this.executeServerBotRoll(cur, 'tier1_random', {
              stateOverride: nudgedState,
              skipPowers: true,
              eventExtra: { softNudge: true, seatColor: cur },
            });
          }
          continue;
        }

        const res = await this.enterTier1AfkState(this.state, cur, 'turn_timeout');
        const tier: 'tier1_random' | 'tier2_smart' =
          this.isOriginalAiSeat(cur) || res.promotedToKick ? 'tier2_smart' : 'tier1_random';
        const extra = {
          timedOutColor: cur,
          afkTriggers: res.nextTriggers,
          strikeCount: res.nextTriggers,
          isKicked: res.promotedToKick,
        };
        if (res.nextState.gamePhase === 'moving' && typeof res.nextState.diceValue === 'number') {
          await this.executeServerBotMove(cur, tier, {
            stateOverride: res.nextState,
            eventTypeOverride: 'turn_timeout',
            eventExtra: extra,
          });
        } else {
          await this.executeServerBotRoll(cur, tier, {
            stateOverride: res.nextState,
            skipPowers: true,
            eventTypeOverride: 'turn_timeout',
            eventExtra: extra,
          });
        }
      }

      // T2-C5: Never leak internal AFK/AI timer kinds to non-owner sockets.
      const isInternalTimer =
        timer.kind === 'disconnect_grace' ||
        timer.kind === 'afk_expire' ||
        timer.kind === 'ai_roll' ||
        timer.kind === 'ai_move' ||
        timer.kind === 'ai_turn';
      if (!isInternalTimer) {
        for (const ws of this.ctx.getWebSockets()) {
          try {
            this.sendFrame(ws, {
              t: 'timer',
              timerId: timer.id,
              kind: timer.kind,
              deadlineAt: timer.deadlineAt,
              remainingMs: Math.max(0, timer.deadlineAt - Date.now()),
            });
          } catch {
            // Socket closed
          }
        }
      }
    }

    await syncAlarmToHeap(this.ctx, this.timerHeap, this.walFlushAt);
  }
}
