/**
 * End-to-end latency tracing & percentile aggregation across:
 *   client_action -> api_received -> db_commit -> realtime_sent ->
 *   realtime_received -> ws_open -> ws_joined -> first_snapshot
 *
 * Excludes human wallet-approval time (`walletSignMs`) and opponent search wait
 * (`waitOpponentMs`) from healthy-network target validation.
 */

import { track } from './telemetry';

export type LatencyFlow =
    | 'invite_notify'
    | 'invite_accept_to_room'
    | 'quickmatch_to_board'
    | 'live_chat_announce'
    | 'live_arena_delta';

export type LatencyStage =
    | 'client_action'
    | 'api_received'
    | 'db_commit'
    | 'realtime_sent'
    | 'realtime_received'
    | 'ws_connect_start'
    | 'ws_open'
    | 'ws_joined'
    | 'first_snapshot';

/** Healthy-network targets to validate (not hard guarantees). */
export const HEALTHY_NETWORK_TARGETS_MS: Record<LatencyFlow, number> = {
    invite_notify: 1000,
    invite_accept_to_room: 2000,
    quickmatch_to_board: 2000,
    live_chat_announce: 1000,
    live_arena_delta: 1000,
};

export interface LatencyTraceRecord {
    traceId: string;
    flow: LatencyFlow;
    startedAtMs: number;
    marks: Partial<Record<LatencyStage, number>>;
    walletSignMs: number;
    waitOpponentMs: number;
    serverDbMs?: number;
    serverApiMs?: number;
    finishedAtMs?: number;
    totalMs?: number;
    effectiveMs?: number;
}

export interface PercentileSummary {
    flow: LatencyFlow;
    count: number;
    targetMs: number;
    p50: number;
    p95: number;
    p99: number;
    withinTarget: boolean;
}

const MAX_ACTIVE_TRACES = 128;
const MAX_SAMPLES_PER_FLOW = 200;

const activeTraces = new Map<string, LatencyTraceRecord>();
const samplesByFlow = new Map<LatencyFlow, number[]>();

export function createTraceId(): string {
    try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        }
    } catch {
        // Fallback below
    }
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.slice(0, 12);
}

export function extractTraceId(request: Request, bodyTraceId?: unknown): string {
    const headerVal = request.headers.get('x-trace-id')?.trim();
    if (headerVal && /^[A-Za-z0-9_-]{4,64}$/.test(headerVal)) return headerVal;
    if (typeof bodyTraceId === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(bodyTraceId.trim())) {
        return bodyTraceId.trim();
    }
    return createTraceId();
}

export function formatServerTiming(metrics: Record<string, number | undefined>): string {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(metrics)) {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
            parts.push(`${key};dur=${value.toFixed(1)}`);
        }
    }
    return parts.join(', ');
}

export function parseServerTimingHeader(header: string | null): Record<string, number> {
    const out: Record<string, number> = {};
    if (!header) return out;
    for (const entry of header.split(',')) {
        const match = /^\s*([a-zA-Z0-9_-]+)\s*;\s*dur=([0-9.]+)/.exec(entry);
        if (match) {
            const val = Number(match[2]);
            if (Number.isFinite(val)) out[match[1]] = val;
        }
    }
    return out;
}

export function computePercentile(sorted: readonly number[], p: number): number {
    if (sorted.length === 0) return 0;
    const clamped = Math.min(100, Math.max(0, p));
    const idx = Math.ceil((clamped / 100) * sorted.length) - 1;
    return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

export function computePercentiles(samples: readonly number[]): { p50: number; p95: number; p99: number } {
    if (samples.length === 0) return { p50: 0, p95: 0, p99: 0 };
    const sorted = [...samples].sort((a, b) => a - b);
    return {
        p50: Math.round(computePercentile(sorted, 50)),
        p95: Math.round(computePercentile(sorted, 95)),
        p99: Math.round(computePercentile(sorted, 99)),
    };
}

export function startLatencyTrace(flow: LatencyFlow, traceId?: string, startedAtMs = Date.now()): LatencyTraceRecord {
    const id = traceId && traceId.trim() ? traceId.trim() : createTraceId();
    if (activeTraces.size >= MAX_ACTIVE_TRACES) {
        const oldestKey = activeTraces.keys().next().value;
        if (oldestKey) activeTraces.delete(oldestKey);
    }
    const rec: LatencyTraceRecord = {
        traceId: id,
        flow,
        startedAtMs,
        marks: { client_action: startedAtMs },
        walletSignMs: 0,
        waitOpponentMs: 0,
    };
    activeTraces.set(id, rec);
    return rec;
}

export function markLatencyStage(
    traceId: string | null | undefined,
    stage: LatencyStage,
    atMs = Date.now(),
): void {
    if (!traceId) return;
    const rec = activeTraces.get(traceId);
    if (!rec) return;
    if (rec.marks[stage] === undefined) {
        rec.marks[stage] = atMs;
    }
}

export function recordExcludedDelay(
    traceId: string | null | undefined,
    kind: 'walletSignMs' | 'waitOpponentMs',
    durationMs: number,
): void {
    if (!traceId || !Number.isFinite(durationMs) || durationMs <= 0) return;
    const rec = activeTraces.get(traceId);
    if (!rec) return;
    rec[kind] += durationMs;
}

export function recordServerTiming(
    traceId: string | null | undefined,
    timing: { db?: number; api?: number },
): void {
    if (!traceId) return;
    const rec = activeTraces.get(traceId);
    if (!rec) return;
    if (typeof timing.db === 'number' && Number.isFinite(timing.db)) rec.serverDbMs = timing.db;
    if (typeof timing.api === 'number' && Number.isFinite(timing.api)) rec.serverApiMs = timing.api;
}

export function finishLatencyTrace(
    traceId: string | null | undefined,
    endStage: LatencyStage = 'first_snapshot',
    atMs = Date.now(),
): LatencyTraceRecord | null {
    if (!traceId) return null;
    const rec = activeTraces.get(traceId);
    if (!rec) return null;
    rec.marks[endStage] = atMs;
    rec.finishedAtMs = atMs;
    const totalMs = Math.max(0, atMs - rec.startedAtMs);
    const effectiveMs = Math.max(0, totalMs - rec.walletSignMs - rec.waitOpponentMs);
    rec.totalMs = Math.round(totalMs);
    rec.effectiveMs = Math.round(effectiveMs);

    const list = samplesByFlow.get(rec.flow) ?? [];
    list.push(rec.effectiveMs);
    if (list.length > MAX_SAMPLES_PER_FLOW) list.shift();
    samplesByFlow.set(rec.flow, list);

    activeTraces.delete(traceId);

    track('latency_span', {
        flow: rec.flow,
        traceId: rec.traceId,
        totalMs: rec.totalMs,
        effectiveMs: rec.effectiveMs,
        targetMs: HEALTHY_NETWORK_TARGETS_MS[rec.flow],
        withinTarget: rec.effectiveMs <= HEALTHY_NETWORK_TARGETS_MS[rec.flow],
        walletSignMs: Math.round(rec.walletSignMs),
        waitOpponentMs: Math.round(rec.waitOpponentMs),
        serverDbMs: rec.serverDbMs !== undefined ? Math.round(rec.serverDbMs) : undefined,
        serverApiMs: rec.serverApiMs !== undefined ? Math.round(rec.serverApiMs) : undefined,
        wsOpenMs:
            rec.marks.ws_open !== undefined && rec.marks.ws_connect_start !== undefined
                ? Math.max(0, Math.round(rec.marks.ws_open - rec.marks.ws_connect_start))
                : undefined,
        wsJoinedMs:
            rec.marks.ws_joined !== undefined && rec.marks.ws_connect_start !== undefined
                ? Math.max(0, Math.round(rec.marks.ws_joined - rec.marks.ws_connect_start))
                : undefined,
    });

    return rec;
}

/** Record an externally timed observation (e.g. peer Realtime receipt from `sentAt`). */
export function recordLatencyObservation(
    flow: LatencyFlow,
    effectiveMs: number,
    meta?: { traceId?: string; walletSignMs?: number; waitOpponentMs?: number; serverDbMs?: number },
): void {
    if (!Number.isFinite(effectiveMs) || effectiveMs < 0 || effectiveMs > 120_000) return;
    const rounded = Math.round(effectiveMs);
    const list = samplesByFlow.get(flow) ?? [];
    list.push(rounded);
    if (list.length > MAX_SAMPLES_PER_FLOW) list.shift();
    samplesByFlow.set(flow, list);

    track('latency_span', {
        flow,
        traceId: meta?.traceId,
        effectiveMs: rounded,
        targetMs: HEALTHY_NETWORK_TARGETS_MS[flow],
        withinTarget: rounded <= HEALTHY_NETWORK_TARGETS_MS[flow],
        walletSignMs: meta?.walletSignMs !== undefined ? Math.round(meta.walletSignMs) : undefined,
        waitOpponentMs: meta?.waitOpponentMs !== undefined ? Math.round(meta.waitOpponentMs) : undefined,
        serverDbMs: meta?.serverDbMs !== undefined ? Math.round(meta.serverDbMs) : undefined,
    });
}

export function getLatencySummary(): Record<LatencyFlow, PercentileSummary> {
    const flows: LatencyFlow[] = [
        'invite_notify',
        'invite_accept_to_room',
        'quickmatch_to_board',
        'live_chat_announce',
        'live_arena_delta',
    ];
    const out = {} as Record<LatencyFlow, PercentileSummary>;
    for (const flow of flows) {
        const samples = samplesByFlow.get(flow) ?? [];
        const { p50, p95, p99 } = computePercentiles(samples);
        const targetMs = HEALTHY_NETWORK_TARGETS_MS[flow];
        out[flow] = {
            flow,
            count: samples.length,
            targetMs,
            p50,
            p95,
            p99,
            withinTarget: samples.length === 0 ? true : p95 <= targetMs,
        };
    }
    return out;
}

export function resetLatencyMetricsForTests(): void {
    activeTraces.clear();
    samplesByFlow.clear();
}

const maybeBrowserWindow = (globalThis as unknown as { window?: Record<string, unknown> }).window;
if (maybeBrowserWindow) {
    maybeBrowserWindow.__ludoLatencySummary = getLatencySummary;
}
