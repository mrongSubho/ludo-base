'use client';

// Showcased vault relic: exactly one per wallet, persisted via StorageAdapter.

import { getStorageAdapter } from './platformAdapters';

const keyFor = (wallet: string | null | undefined) =>
    `ludo-showcase-${(wallet || 'guest').toLowerCase()}`;

export function getShowcased(wallet: string | null | undefined): string | null {
    const raw = getStorageAdapter().getItem(keyFor(wallet));
    return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

export function setShowcased(wallet: string | null | undefined, sku: string | null): string | null {
    const store = getStorageAdapter();
    if (sku) store.setItem(keyFor(wallet), sku);
    else store.removeItem(keyFor(wallet));
    return sku;
}
