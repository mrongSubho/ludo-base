'use client';

// ─── Guest Pass ─────────────────────────────────────────────────────────────
// Wallet-free trial identity persisted via StorageAdapter with an in-memory
// Set<() => void> listener registry for Web + React Native parity.

import { dispatchBrowserCompatEvent, getStorageAdapter } from './platformAdapters';

const GUEST_ID_KEY = 'ludo-guest-id';
const GUEST_ACTIVE_KEY = 'ludo-guest-active';

/** Broadcast event name (preserved for legacy DOM compatibility). */
export const GUEST_EVENT = 'ludo-guest-change';

const guestListeners = new Set<() => void>();

export function subscribeGuest(fn: () => void): () => void {
    guestListeners.add(fn);
    return () => {
        guestListeners.delete(fn);
    };
}

function notify(): void {
    for (const fn of guestListeners) {
        try {
            fn();
        } catch {
            /* ignore listener error */
        }
    }
    dispatchBrowserCompatEvent(GUEST_EVENT);
}

function randomId(): string {
    try {
        const bytes = new Uint8Array(3);
        globalThis.crypto.getRandomValues(bytes);
        return `guest_${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    } catch {
        return `guest_${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')}`;
    }
}

/** Pending guest id (kept after exit so the stash can migrate on connect). */
export function getGuestId(): string | null {
    return getStorageAdapter().getItem(GUEST_ID_KEY);
}

export function isGuestActive(): boolean {
    const store = getStorageAdapter();
    return store.getItem(GUEST_ACTIVE_KEY) === '1' && !!store.getItem(GUEST_ID_KEY);
}

/** Start (or resume) a guest session. Returns the guest id. */
export function enterGuest(): string {
    const store = getStorageAdapter();
    let id = store.getItem(GUEST_ID_KEY);
    if (!id) {
        id = randomId();
        store.setItem(GUEST_ID_KEY, id);
    }
    store.setItem(GUEST_ACTIVE_KEY, '1');
    notify();
    return id;
}

/** Leave guest mode (keeps the id so the stash can migrate on wallet connect). */
export function exitGuest(): void {
    getStorageAdapter().removeItem(GUEST_ACTIVE_KEY);
    notify();
}

/** Drop all guest state (after a successful stash migration). */
export function clearGuest(): void {
    const store = getStorageAdapter();
    store.removeItem(GUEST_ACTIVE_KEY);
    store.removeItem(GUEST_ID_KEY);
    notify();
}

// ─── Walled actions ─────────────────────────────────────────────────────────

export type WallAction =
    | 'online-play'
    | 'teamup'
    | 'market-buy'
    | 'arena-claim'
    | 'friend-add'
    | 'poke'
    | 'dm'
    | 'profile-edit';

export const WALL_COPY: Record<WallAction, { title: string; body: string; unlock: string }> = {
    'online-play': {
        title: 'Online arenas need a wallet',
        body: 'Guest passes cover practice matches against bots. Real opponents, live tables, and ranked play need an onchain identity.',
        unlock: 'Matchmaking, live tables & ranked play',
    },
    teamup: {
        title: 'Team Up needs a wallet',
        body: 'Private lobbies, room codes, and invites are tied to your onchain identity so friends can find you.',
        unlock: 'Private lobbies, room codes & invites',
    },
    'market-buy': {
        title: 'The vault needs a wallet',
        body: 'You can browse and inspect everything, but trial coins aren\'t real. Connect to buy for keeps.',
        unlock: 'Real coins, purchases & tradable vault',
    },
    'arena-claim': {
        title: 'Rewards need a wallet',
        body: 'Missions track while you play, but claiming rewards pays to an onchain identity.',
        unlock: 'Mission rewards & tournament entry',
    },
    'friend-add': {
        title: 'Friends need a wallet',
        body: 'Friend lists are spam-proofed onchain. Connect so other players can find and trust you.',
        unlock: 'Friends, requests & trust graph',
    },
    poke: {
        title: 'Pokes need a wallet',
        body: 'Pokes pay coin rewards, so they only flow between onchain identities.',
        unlock: 'Pokes, coin rewards & social play',
    },
    dm: {
        title: 'Messages need a wallet',
        body: 'DMs are encrypted between onchain identities. Connect to start conversations.',
        unlock: 'Encrypted DMs & P2P chat',
    },
    'profile-edit': {
        title: 'Identity needs a wallet',
        body: 'Names and avatars live on your onchain profile so friends recognize you everywhere.',
        unlock: 'Custom name, avatar library & trust',
    },
};

const migratedKeyFor = (guestId: string) => `ludo-guest-migrated-${guestId.toLowerCase()}`;

export function migrateGuestStash(guestId: string, wallet: string): boolean {
    try {
        const store = getStorageAdapter();
        const g = guestId.toLowerCase();
        const w = wallet.toLowerCase();
        if (!g || !w || g === w) return false;
        if (store.getItem(migratedKeyFor(g)) === '1') return false;

        const invSrc = store.getItem(`ludo-inventory-${g}`);
        if (invSrc) {
            const dstKey = `ludo-inventory-${w}`;
            const merge = (a: string | null, b: string | null): string => {
                const out = new Set<string>();
                for (const raw of [a, b]) {
                    if (!raw) continue;
                    try {
                        const arr = JSON.parse(raw);
                        if (Array.isArray(arr)) arr.forEach((s) => { if (typeof s === 'string') out.add(s); });
                    } catch {
                        /* keep what parses */
                    }
                }
                return JSON.stringify([...out]);
            };
            store.setItem(dstKey, merge(store.getItem(dstKey), invSrc));
        }

        const showcaseSrc = store.getItem(`ludo-showcase-${g}`);
        if (showcaseSrc && !store.getItem(`ludo-showcase-${w}`)) {
            store.setItem(`ludo-showcase-${w}`, showcaseSrc);
        }

        store.setItem(migratedKeyFor(g), '1');
        clearGuest();
        return true;
    } catch {
        return false;
    }
}
