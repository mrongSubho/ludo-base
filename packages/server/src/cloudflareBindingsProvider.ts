/**
 * Runtime-agnostic Cloudflare Worker bindings provider registry (`@3077/server`).
 *
 * Allows `configRegistry.ts` (`CONFIG_KV`) and `outboxEnqueue.ts` (`OUTBOX_QUEUE`)
 * to access Cloudflare bindings without `@3077/server` importing `@opennextjs/cloudflare`.
 * `apps/web` registers the OpenNext / Worker bindings provider at server boot.
 */

export interface CloudflareKvBindingLike {
    get(key: string, type?: string): Promise<string | null>;
}

export interface CloudflareQueueBindingLike<T = unknown> {
    send(body: T, options?: { delaySeconds?: number }): Promise<void>;
    sendBatch?(messages: Array<{ body: T; delaySeconds?: number }>): Promise<void>;
}

export interface CloudflareBindingsSnapshot {
    CONFIG_KV?: CloudflareKvBindingLike | null;
    OUTBOX_QUEUE?: CloudflareQueueBindingLike<any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export type CloudflareBindingsProvider = () =>
    | CloudflareBindingsSnapshot
    | null
    | Promise<CloudflareBindingsSnapshot | null>;

let activeProvider: CloudflareBindingsProvider | null = null;

export function registerCloudflareBindingsProvider(
    provider: CloudflareBindingsProvider | null,
): void {
    activeProvider = provider;
}

export async function resolveCloudflareBindings(): Promise<CloudflareBindingsSnapshot | null> {
    if (!activeProvider) return null;
    try {
        return await activeProvider();
    } catch {
        return null;
    }
}
