/**
 * N4 — TTL + LRU-bounded dedup store with eviction counter.
 * Replaces unbounded Set for processedIntentIds / processedActionIds.
 */

import { bumpNet } from './counters';

export type DedupOptions = {
    /** Max entries before LRU eviction. */
    max?: number;
    /** Entry TTL in ms (default 10 min). */
    ttlMs?: number;
    /** Called when an entry is evicted (TTL or LRU). */
    onEvict?: (id: string, reason: 'ttl' | 'lru') => void;
    /** Minimum ms between full TTL sweeps (default 30s). Head-only expiry
     * runs every call; the full sweep only reclaims entries stranded behind
     * a fresh head. */
    sweepIntervalMs?: number;
};

/**
 * Ids in this repo are either a monotonic timestamp prefix
 * (`${Date.now()}-${rand}`) or a plain integer. The leading number is the
 * order; ids with none (uuid) are order-less and only the resident check
 * applies, which fails closed (an unknown uuid cannot be proven older).
 */
function idToSeq(id: string): number | null {
    const m = /^(\d+)/.exec(id);
    return m ? Number(m[1]) : null;
}

export type DedupStore = {
    /** True if id was already present (duplicate). */
    has: (id: string, now?: number) => boolean;
    /** Record id; returns true if it was already present (dup). */
    add: (id: string, now?: number) => boolean;
    size: () => number;
    evictions: () => number;
    /** Highest id sequence ever seen (NET-08 replay guard). */
    highWaterSeq: () => number;
    clear: () => void;
};

export function createDedupStore(opts: DedupOptions = {}): DedupStore {
    /**
     * NET-08: an id older than the high-water mark is refused even after LRU
     * eviction. `max` only bounds memory — replay must depend on ORDER, not on
     * whether an entry still happens to be resident. Without this, a long
     * match's early ids (evicted at max:512) read as NEW and double-apply.
     */
    const highWater = { value: 0 };
    const evictedHighWater = { value: 0 };
    const max = Math.max(1, opts.max ?? 512);
    const ttlMs = Math.max(0, opts.ttlMs ?? 10 * 60 * 1000);
    const sweepIntervalMs = Math.max(0, opts.sweepIntervalMs ?? 30_000);
    /** Map preserves insertion order — used as LRU (re-insert on touch). */
    const map = new Map<string, number>();
    let evicted = 0;
    let lastSweep = -Infinity;

    function isSaneSeq(n: number | null, now: number): n is number {
        return n !== null && Number.isFinite(n) && n >= 0 && n <= now + 60_000;
    }

    function drop(id: string, reason: 'ttl' | 'lru', now: number): void {
        map.delete(id);
        evicted += 1;
        if (reason === 'lru') {
            const seq = idToSeq(id);
            if (isSaneSeq(seq, now) && seq > evictedHighWater.value) {
                evictedHighWater.value = seq;
            }
        }
        opts.onEvict?.(id, reason);
    }

    function purgeExpired(now: number): void {
        // NET-23: amortized expiry. A full O(n) scan on every has()/add() is
        // O(n²) under an intent flood (20.5ms for 5,000 calls at n=512).
        // The head of the insertion-ordered map is the oldest untouched entry,
        // so expired heads are collected every call in amortized O(1) — each
        // entry is removed once. Entries stranded behind a refreshed head are
        // reclaimed by a throttled full sweep. Presence (not absence) is what
        // has() reports, so lazy reclaim never flips a dup to new early:
        // worst case an expired id reads dup a little longer, the safe side.
        while (true) {
            const head = map.keys().next();
            if (head.done) break;
            const t = map.get(head.value);
            if (t === undefined || now - t <= ttlMs) break;
            drop(head.value, 'ttl', now);
        }
        if (now - lastSweep >= sweepIntervalMs) {
            lastSweep = now;
            for (const [id, t] of map) {
                if (now - t > ttlMs) drop(id, 'ttl', now);
            }
        }
    }

    function evictLru(now: number): void {
        const oldest = map.keys().next();
        if (!oldest.done) {
            drop(oldest.value, 'lru', now);
        }
    }

    return {
        has(id, now = Date.now()) {
            purgeExpired(now);
            if (map.has(id)) return true;
            // Not resident: an id at or below the LRU-evicted watermark cannot be replayed.
            const n = idToSeq(id);
            return n !== null && evictedHighWater.value > 0 && n <= evictedHighWater.value;
        },
        add(id, now = Date.now()) {
            purgeExpired(now);
            if (map.has(id)) {
                // refresh LRU position
                map.delete(id);
                map.set(id, now);
                return true;
            }
            const n = idToSeq(id);
            if (n !== null && evictedHighWater.value > 0 && n <= evictedHighWater.value) {
                return true;
            }
            if (isSaneSeq(n, now) && n > highWater.value) highWater.value = n;
            map.set(id, now);
            while (map.size > max) evictLru(now);
            return false;
        },
        size() {
            return map.size;
        },
        evictions() {
            return evicted;
        },
        highWaterSeq() {
            return highWater.value;
        },
        clear() {
            map.clear();
            highWater.value = 0;
            evictedHighWater.value = 0;
        },
    };
}

/** Wire helper — meter dup/drop consistently. */
export function rememberIntent(store: DedupStore, id: string | undefined): 'new' | 'dup' | 'skip' {
    if (!id) return 'skip';
    const dup = store.add(id);
    if (dup) {
        bumpNet('net_intent_dup');
        return 'dup';
    }
    bumpNet('net_intent_ok');
    return 'new';
}
