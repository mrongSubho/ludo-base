'use client';

// Player inventory: owned shop SKUs per wallet, persisted via StorageAdapter
// and hydrated from `/api/marketplace/inventory`.

import { getStorageAdapter } from './platformAdapters';

const BASE_OWNED = [
    'theme-3077',
    'theme-retro',
    'dice-classic',
    'tokens-orb',
    'tokens-pawn',
    'avatar-pilot-aegis',
    'avatar-pilot-aria',
];

const keyFor = (wallet: string | null | undefined) =>
    `ludo-inventory-${(wallet || 'guest').toLowerCase()}`;

function readRaw(wallet: string | null | undefined): string[] {
    try {
        const raw = getStorageAdapter().getItem(keyFor(wallet));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
    } catch {
        return [];
    }
}

export function getOwned(wallet: string | null | undefined): string[] {
    return [...new Set([...BASE_OWNED, ...readRaw(wallet)])];
}

export function isOwned(wallet: string | null | undefined, sku: string): boolean {
    return getOwned(wallet).includes(sku);
}

export function addOwned(wallet: string | null | undefined, sku: string): string[] {
    const next = [...new Set([...getOwned(wallet), sku])];
    getStorageAdapter().setItem(keyFor(wallet), JSON.stringify(next));
    return next;
}

export function hydrateOwned(wallet: string | null | undefined, serverIds: readonly string[]): string[] {
    const cleanServer = serverIds.filter((s): s is string => typeof s === 'string' && s.length > 0);
    const next = [...new Set([...getOwned(wallet), ...cleanServer])];
    getStorageAdapter().setItem(keyFor(wallet), JSON.stringify(next));
    return next;
}
