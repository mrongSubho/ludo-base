import {
    registerCloudflareBindingsProvider,
    type CloudflareBindingsSnapshot,
} from '@3077/server/cloudflareBindingsProvider';

let installed = false;

/**
 * Registers OpenNext's `getCloudflareContext({ async: true })` as the backing
 * Cloudflare bindings provider for `@3077/server` (`CONFIG_KV`, `OUTBOX_QUEUE`).
 */
export function ensureOpenNextCloudflareBindings(): void {
    if (installed) return;
    installed = true;
    registerCloudflareBindingsProvider(async () => {
        try {
            const mod = await import('@opennextjs/cloudflare');
            const ctx = await mod.getCloudflareContext({ async: true });
            return (ctx?.env ?? null) as unknown as CloudflareBindingsSnapshot | null;
        } catch {
            return null;
        }
    });
}

ensureOpenNextCloudflareBindings();
