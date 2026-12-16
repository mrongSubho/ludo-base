/**
 * Postgres persistence & RPC helpers for MatchRoomCore (Wave 5.1).
 * Encapsulates match_commit_action retries (M3), match_states resync, lobby fetch,
 * joining ack, and ArenaVault refund RPC calls.
 */

import type { GameState } from '@3077/engine/types';
import { getCircuitBreaker } from '@3077/web3/circuitBreaker';
import type { RoomEnv } from './roomTypes';

function getRoomPersistenceBreaker() {
  return getCircuitBreaker('supabase:room_persistence', {
    failureThreshold: 5,
    cooldownMs: 20_000,
  });
}

export function getPostgresEnv(env: RoomEnv): { supabaseUrl?: string; serviceKey?: string } {
  const supabaseUrl =
    (env as unknown as Record<string, string>).NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey =
    (env as unknown as Record<string, string>).SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { supabaseUrl, serviceKey };
}

export type CommitResult =
  | { ok: true }
  | { ok: false; kind: 'unconfigured' | 'conflict' | 'transient' | 'fatal'; currentSeq?: number; error: string };

export async function commitStateToPostgres(
  env: RoomEnv,
  matchId: string,
  state: GameState,
  expectedSeq: number,
  eventType: string,
  eventPayload: Record<string, unknown>,
): Promise<CommitResult> {
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, kind: 'unconfigured', error: 'Supabase env not configured' };
  }

  const breaker = getRoomPersistenceBreaker();
  const gate = breaker.acquire();
  if (!gate.allowed) {
    return {
      ok: false,
      kind: 'transient',
      error: `Circuit open: ${breaker.name} (retry in ${Math.ceil(gate.retryAfterMs / 1000)}s)`,
    };
  }

  const backoffs = [0, 100, 300];
  let lastErr = 'commit failed';
  for (let attempt = 0; attempt < backoffs.length; attempt++) {
    if (backoffs[attempt] > 0) {
      await new Promise((r) => setTimeout(r, backoffs[attempt] + Math.floor(Math.random() * 40)));
    }
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/rpc/match_commit_action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({
          p_match_id: matchId,
          p_expected_seq: expectedSeq,
          p_new_state: state,
          p_event_type: eventType,
          p_event_payload: eventPayload,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastErr = `HTTP ${res.status}: ${errText.slice(0, 200)}`;
        if (res.status >= 500 || res.status === 429) {
          continue;
        }
        breaker.recordSuccess();
        console.error('[MatchRoom] match_commit_action fatal HTTP:', res.status, errText);
        return { ok: false, kind: 'fatal', error: lastErr };
      }
      breaker.recordSuccess();
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; current_seq?: number } | null;
      if (body && body.ok === false) {
        console.error('[MatchRoom] match_commit_action rejected:', body.error, { expectedSeq, current_seq: body.current_seq });
        return {
          ok: false,
          kind: 'conflict',
          currentSeq: typeof body.current_seq === 'number' ? body.current_seq : undefined,
          error: body.error || 'seq conflict',
        };
      }
      return { ok: true };
    } catch (e) {
      lastErr = (e as Error)?.message || String(e);
      console.warn('[MatchRoom] match_commit_action attempt failed:', attempt + 1, lastErr);
    }
  }
  breaker.recordFailure(new Error(lastErr));
  return { ok: false, kind: 'transient', error: lastErr };
}

/**
 * Wave 8.1/8.2: Commit a batched WAL checkpoint to Postgres via
 * `match_commit_checkpoint` RPC. Falls back to `match_commit_action` if an
 * older test mock or environment returns 404 for `match_commit_checkpoint`.
 */
export async function commitCheckpointToPostgres(
  env: RoomEnv,
  matchId: string,
  expectedSeq: number,
  targetSeq: number,
  state: GameState,
  events: Array<{ seq: number; event_type: string; payload: Record<string, unknown> }>,
): Promise<CommitResult> {
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, kind: 'unconfigured', error: 'Supabase env not configured' };
  }

  const breaker = getRoomPersistenceBreaker();
  const gate = breaker.acquire();
  if (!gate.allowed) {
    return {
      ok: false,
      kind: 'transient',
      error: `Circuit open: ${breaker.name} (retry in ${Math.ceil(gate.retryAfterMs / 1000)}s)`,
    };
  }

  const backoffs = [0, 100, 300];
  let lastErr = 'checkpoint commit failed';
  for (let attempt = 0; attempt < backoffs.length; attempt++) {
    if (backoffs[attempt] > 0) {
      await new Promise((r) => setTimeout(r, backoffs[attempt] + Math.floor(Math.random() * 40)));
    }
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/rpc/match_commit_checkpoint`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({
          p_match_id: matchId,
          p_expected_seq: expectedSeq,
          p_target_seq: targetSeq,
          p_new_state: state,
          p_events: events,
        }),
      });
      if (res.status === 404) {
        breaker.recordSuccess();
        // Graceful fallback for test mocks or pre-migration environments that only expose match_commit_action
        // T2-A20: pass `expectedSeq` (actual persisted seq) instead of `targetSeq - 1` so multi-event WAL batches don't conflict.
        const lastEv = events[events.length - 1];
        return commitStateToPostgres(
          env,
          matchId,
          state,
          expectedSeq,
          lastEv?.event_type || 'move_committed',
          lastEv?.payload || {},
        );
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastErr = `HTTP ${res.status}: ${errText.slice(0, 200)}`;
        if (res.status >= 500 || res.status === 429) {
          continue;
        }
        breaker.recordSuccess();
        console.error('[MatchRoom] match_commit_checkpoint fatal HTTP:', res.status, errText);
        return { ok: false, kind: 'fatal', error: lastErr };
      }
      breaker.recordSuccess();
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; current_seq?: number } | null;
      if (body && body.ok === false) {
        console.error('[MatchRoom] match_commit_checkpoint rejected:', body.error, { expectedSeq, targetSeq, current_seq: body.current_seq });
        return {
          ok: false,
          kind: 'conflict',
          currentSeq: typeof body.current_seq === 'number' ? body.current_seq : undefined,
          error: body.error || 'seq conflict',
        };
      }
      return { ok: true };
    } catch (e) {
      lastErr = (e as Error)?.message || String(e);
      console.warn('[MatchRoom] match_commit_checkpoint attempt failed:', attempt + 1, lastErr);
    }
  }
  breaker.recordFailure(new Error(lastErr));
  return { ok: false, kind: 'transient', error: lastErr };
}

export async function fetchMatchStateFromPostgres(
  env: RoomEnv,
  matchId: string,
): Promise<{ seq: number; state: GameState } | null> {
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (!supabaseUrl || !serviceKey || !matchId) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/match_states?match_id=eq.${encodeURIComponent(matchId)}&select=seq,state`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ seq: number; state: GameState }>;
    if (rows?.[0]?.state) {
      return { seq: rows[0].seq, state: rows[0].state };
    }
  } catch (err) {
    console.warn('[MatchRoom] fetchMatchStateFromPostgres failed:', err);
  }
  return null;
}

export async function fetchLobbyStateFromPostgres(
  env: RoomEnv,
  matchId: string,
): Promise<{ lifecycleStatus: string | null; lobby: Record<string, unknown> | null }> {
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (!supabaseUrl || !serviceKey || !matchId) {
    return { lifecycleStatus: null, lobby: null };
  }
  try {
    const [matchRes, lobbyRes] = await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/matches?id=eq.${encodeURIComponent(matchId)}&select=lifecycle_status,entry_fee,metadata`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      }),
      fetch(`${supabaseUrl}/rest/v1/rpc/lobby_build_state`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ p_match_id: matchId, p_include_secret: true }),
      }),
    ]);

    let lifecycleStatus: string | null = null;
    let entryFee = 0;
    let metadata: Record<string, unknown> | null = null;
    if (matchRes.ok) {
      const rows = (await matchRes.json()) as Array<{
        lifecycle_status?: string;
        entry_fee?: number | null;
        metadata?: Record<string, unknown> | null;
      }>;
      if (Array.isArray(rows) && rows[0]) {
        if (rows[0].lifecycle_status) lifecycleStatus = rows[0].lifecycle_status;
        entryFee = Number(rows[0].entry_fee ?? 0);
        if (rows[0].metadata && typeof rows[0].metadata === 'object') {
          metadata = rows[0].metadata;
        }
      }
    }
    let lobby: Record<string, unknown> | null = null;
    if (lobbyRes.ok) {
      const data = await lobbyRes.json().catch(() => null);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const rawLobby = data as Record<string, unknown>;
        const botNames = ['Vanguard [AI]', 'Helios [AI]', 'Cipher [AI]', 'Nova [AI]'];
        const rawSlots = Array.isArray(rawLobby.slots)
          ? (rawLobby.slots as Array<Record<string, unknown>>)
          : [];
        const enrichedSlots = rawSlots.map((slot, idx) => {
          const pid = typeof slot.playerId === 'string' ? slot.playerId : '';
          if (!pid.startsWith('bot:')) return slot;
          const slotIdx = typeof slot.slotIndex === 'number' ? slot.slotIndex : idx;
          const curName = typeof slot.playerName === 'string' ? slot.playerName.trim() : '';
          return {
            ...slot,
            isBot: true,
            playerName: curName && curName !== 'Player' ? curName : botNames[slotIdx % botNames.length],
          };
        });
        const isFree = Number.isFinite(entryFee) && entryFee === 0;
        const rawTimer = Number(metadata?.turnTimerSecs);
        const turnTimerSecs = isFree && (rawTimer === 10 || rawTimer === 15 || rawTimer === 20) ? rawTimer : 15;
        const rawDiff = metadata?.botDifficulty;
        const botDifficulty =
          isFree && (rawDiff === 'rookie' || rawDiff === 'pro' || rawDiff === 'master') ? rawDiff : 'pro';
        lobby = {
          ...rawLobby,
          slots: enrichedSlots,
          ...(isFree ? { turnTimerSecs, botDifficulty } : {}),
        };
      }
    }
    return { lifecycleStatus, lobby };
  } catch (err) {
    console.warn('[MatchRoom] Failed to fetch lobby state:', err);
    return { lifecycleStatus: null, lobby: null };
  }
}

export async function ackSeatJoiningInPostgres(
  env: RoomEnv,
  matchId: string,
  wallet: string,
): Promise<boolean> {
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (!supabaseUrl || !serviceKey || !matchId || !wallet) return false;
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/mm_ack_joining`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        p_match_id: matchId,
        p_wallet: wallet.toLowerCase(),
      }),
    });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { lifecycle_status?: string; all_joined?: boolean } | null;
    return body?.lifecycle_status === 'active' || body?.all_joined === true;
  } catch {
    return false;
  }
}

export async function invokeVaultRefundInPostgres(env: RoomEnv, matchId: string): Promise<void> {
  if (!matchId) return;
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (!supabaseUrl || !serviceKey) return;
  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/arena_vault_refund_match`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({ p_match_id: matchId }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn('[MatchRoom] arena_vault_refund_match HTTP failed:', res.status, errText);
    }
  } catch (e) {
    console.warn('[MatchRoom] arena_vault_refund_match warning:', e);
  }
}

/**
 * Durable + fast-path replay archival hook called once when a MatchRoom
 * transitions into a terminal state (winner or abortReason).
 *
 * 1. Inserts an idempotent `replay_archive` row into `public.match_outbox`.
 * 2. Pushes a fast-path message to `env.OUTBOX_QUEUE` so the Cloudflare Queue
 *    consumer gzips and writes the replay to R2 (`LUDO_ASSETS`).
 *
 * Always fails open — never blocks or throws on match completion.
 */
export async function enqueueReplayArchive(
  env: RoomEnv,
  matchId: string,
  finalState: GameState,
  finalSeq: number,
  fetchFn: typeof fetch = fetch,
): Promise<{ inserted: boolean; queued: boolean }> {
  if (!matchId) return { inserted: false, queued: false };
  const dedupKey = `replay_archive:${matchId}`;
  const payload: Record<string, unknown> = {
    match_id: matchId,
    finalSeq,
    winner: finalState.winner ?? null,
    abortReason: finalState.abortReason ?? null,
    gameMode: finalState.gameMode,
    playerCount: finalState.playerCount,
    roomId: finalState.roomId ?? null,
    finishedAt: new Date().toISOString(),
    finalState,
  };

  let inserted = false;
  const { supabaseUrl, serviceKey } = getPostgresEnv(env);
  if (supabaseUrl && serviceKey) {
    try {
      const res = await fetchFn(
        `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/match_outbox?on_conflict=dedup_key`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: 'resolution=ignore-duplicates,return=minimal',
          },
          body: JSON.stringify({
            match_id: matchId,
            operation_type: 'replay_archive',
            dedup_key: dedupKey,
            payload,
            status: 'pending',
          }),
          signal: AbortSignal.timeout(5_000),
        },
      );
      inserted = res.ok;
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn('[MatchRoom] replay_archive outbox insert failed:', res.status, errText.slice(0, 160));
      }
    } catch (err) {
      console.warn('[MatchRoom] replay_archive outbox insert error:', (err as Error)?.message);
    }
  }

  let queued = false;
  if (env.OUTBOX_QUEUE) {
    try {
      await env.OUTBOX_QUEUE.send({
        dedupKey,
        operationType: 'replay_archive',
        matchId,
        payload,
        enqueuedAt: Date.now(),
      });
      queued = true;
    } catch (err) {
      console.warn('[MatchRoom] replay_archive OUTBOX_QUEUE.send failed:', (err as Error)?.message);
    }
  }

  return { inserted, queued };
}
