/**
 * Per-isolate stateful Circuit Breaker for external RPC, Supabase, and API calls.
 *
 * State machine:
 *   CLOSED    — normal operation; counts consecutive failures.
 *               Trips to OPEN once consecutiveFailures >= failureThreshold.
 *   OPEN      — fails fast (0ms) with CircuitOpenError until cooldownMs elapses.
 *   HALF_OPEN — admits up to halfOpenMaxProbes concurrent probe request(s).
 *               Success resets to CLOSED; failure re-opens for another cooldownMs.
 *
 * Designed for Cloudflare Workers & Node with zero external dependencies and
 * zero extra network hops on the hot path.
 */

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
    /** Consecutive failures required to trip CLOSED -> OPEN. Default: 5. */
    failureThreshold?: number;
    /** Milliseconds to remain OPEN before allowing a HALF_OPEN probe. Default: 30_000. */
    cooldownMs?: number;
    /** Max concurrent probes allowed in HALF_OPEN state. Default: 1. */
    halfOpenMaxProbes?: number;
    /** Injectable clock for deterministic unit tests. */
    now?: () => number;
    /** Optional hook fired once on CLOSED/HALF_OPEN -> OPEN transition. */
    onTrip?: (snapshot: CircuitBreakerSnapshot, error?: unknown) => void;
}

export interface CircuitBreakerSnapshot {
    name: string;
    state: CircuitState;
    consecutiveFailures: number;
    openedAt: number | null;
    retryAfterMs: number;
}

export class CircuitOpenError extends Error {
    readonly code = 'CIRCUIT_OPEN';
    readonly breakerName: string;
    readonly retryAfterMs: number;

    constructor(name: string, retryAfterMs: number) {
        super(`Circuit breaker "${name}" is OPEN (retry in ${Math.ceil(retryAfterMs / 1000)}s)`);
        this.name = 'CircuitOpenError';
        this.breakerName = name;
        this.retryAfterMs = Math.max(0, retryAfterMs);
    }
}

export class CircuitBreaker {
    readonly name: string;
    private readonly failureThreshold: number;
    private readonly cooldownMs: number;
    private readonly halfOpenMaxProbes: number;
    private readonly nowFn: () => number;
    private readonly onTrip?: (snapshot: CircuitBreakerSnapshot, error?: unknown) => void;

    private state: CircuitState = 'CLOSED';
    private consecutiveFailures = 0;
    private openedAt: number | null = null;
    private activeProbes = 0;

    constructor(name: string, config: CircuitBreakerConfig = {}) {
        this.name = name;
        this.failureThreshold = Math.max(1, config.failureThreshold ?? 5);
        this.cooldownMs = Math.max(100, config.cooldownMs ?? 30_000);
        this.halfOpenMaxProbes = Math.max(1, config.halfOpenMaxProbes ?? 1);
        this.nowFn = config.now ?? (() => Date.now());
        this.onTrip = config.onTrip;
    }

    private refreshState(): void {
        if (this.state === 'OPEN' && this.openedAt !== null) {
            if (this.nowFn() - this.openedAt >= this.cooldownMs) {
                this.state = 'HALF_OPEN';
                this.activeProbes = 0;
            }
        }
    }

    snapshot(): CircuitBreakerSnapshot {
        this.refreshState();
        const retryAfterMs =
            this.state === 'OPEN' && this.openedAt !== null
                ? Math.max(0, this.cooldownMs - (this.nowFn() - this.openedAt))
                : 0;
        return {
            name: this.name,
            state: this.state,
            consecutiveFailures: this.consecutiveFailures,
            openedAt: this.openedAt,
            retryAfterMs,
        };
    }

    /**
     * Check whether a call is currently permitted. If in HALF_OPEN, reserves a
     * probe slot (caller MUST call recordSuccess or recordFailure afterward).
     */
    acquire(): { allowed: true } | { allowed: false; retryAfterMs: number } {
        this.refreshState();
        if (this.state === 'CLOSED') {
            return { allowed: true };
        }
        if (this.state === 'OPEN') {
            const retryAfterMs =
                this.openedAt !== null
                    ? Math.max(0, this.cooldownMs - (this.nowFn() - this.openedAt))
                    : this.cooldownMs;
            return { allowed: false, retryAfterMs };
        }
        // HALF_OPEN
        if (this.activeProbes >= this.halfOpenMaxProbes) {
            return { allowed: false, retryAfterMs: 1_000 };
        }
        this.activeProbes += 1;
        return { allowed: true };
    }

    recordSuccess(): void {
        this.state = 'CLOSED';
        this.consecutiveFailures = 0;
        this.openedAt = null;
        this.activeProbes = 0;
    }

    recordFailure(error?: unknown): void {
        const prevState = this.state;
        this.consecutiveFailures += 1;
        if (this.state === 'HALF_OPEN') {
            this.activeProbes = Math.max(0, this.activeProbes - 1);
            this.state = 'OPEN';
            this.openedAt = this.nowFn();
            this.onTrip?.(this.snapshot(), error);
            return;
        }
        if (this.consecutiveFailures >= this.failureThreshold) {
            this.state = 'OPEN';
            this.openedAt = this.nowFn();
            if (prevState !== 'OPEN') {
                this.onTrip?.(this.snapshot(), error);
            }
        }
    }

    async execute<T>(fn: () => Promise<T>): Promise<T> {
        const gate = this.acquire();
        if (!gate.allowed) {
            throw new CircuitOpenError(this.name, gate.retryAfterMs);
        }
        try {
            const result = await fn();
            this.recordSuccess();
            return result;
        } catch (err) {
            this.recordFailure(err);
            throw err;
        }
    }

    reset(): void {
        this.state = 'CLOSED';
        this.consecutiveFailures = 0;
        this.openedAt = null;
        this.activeProbes = 0;
    }
}

const registry = new Map<string, CircuitBreaker>();
const MAX_REGISTRY_SIZE = 100;

export function getCircuitBreaker(name: string, config?: CircuitBreakerConfig): CircuitBreaker {
    let breaker = registry.get(name);
    if (!breaker) {
        if (registry.size >= MAX_REGISTRY_SIZE) {
            const oldestKey = registry.keys().next().value;
            if (oldestKey) registry.delete(oldestKey);
        }
        breaker = new CircuitBreaker(name, config);
        registry.set(name, breaker);
    }
    return breaker;
}

export function resetCircuitBreakersForTest(): void {
    registry.clear();
}

export function listCircuitBreakerSnapshots(): CircuitBreakerSnapshot[] {
    return Array.from(registry.values()).map((b) => b.snapshot());
}
