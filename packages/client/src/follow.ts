// Followed predictors: persisted per wallet via StorageAdapter, shared by the
// Sharpest strip (toggle) and the spectating HUD (mirror their open picks).

import { getStorageAdapter } from './platformAdapters';

const keyFor = (me: string) => `ludo_follow_${me.toLowerCase()}`;

export function getFollowed(me: string | undefined): string[] {
    if (!me) return [];
    try {
        const raw = getStorageAdapter().getItem(keyFor(me));
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

export function toggleFollow(me: string, playerId: string): string[] {
    const cur = getFollowed(me);
    const lower = playerId.toLowerCase();
    const next = cur.includes(lower) ? cur.filter((x) => x !== lower) : [...cur, lower].slice(-20);
    getStorageAdapter().setItem(keyFor(me), JSON.stringify(next));
    return next;
}
