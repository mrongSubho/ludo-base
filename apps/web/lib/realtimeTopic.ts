/**
 * Supabase `channel(topic)` returns the *existing* channel for a duplicate
 * topic. Adding callbacks to a channel that already subscribed throws:
 *   "cannot add `postgres_changes` callbacks for realtime:<topic> after `subscribe()`"
 *
 * Hooks that mount in more than one component at a time must therefore give
 * every `postgres_changes` subscription its own topic. The topic name is
 * client-side only for postgres_changes (delivery is driven by the table
 * filter), so suffixing is safe. NEVER use this for a broadcast topic that a
 * server or another client targets by name (e.g. `dm-inbox-<wallet>`,
 * `game-room-<code>`, `matchm-player-<wallet>`).
 */
let realtimeTopicSeq = 0;

export function uniqueRealtimeTopic(base: string): string {
    realtimeTopicSeq += 1;
    return `${base}:${realtimeTopicSeq}`;
}
