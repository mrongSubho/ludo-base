/**
 * Local outbox persistence for pending & failed direct messages.
 *
 * Routed through `StorageAdapter` (`localStorage` on Web, `MMKV` on Mobile).
 */

import { getStorageAdapter } from './platformAdapters';

export interface OutboxMessage {
    id: string;
    sender_id: string;
    receiver_id: string;
    content: string;
    is_read: boolean;
    created_at: string;
    deleted_by_sender: boolean | null;
    deleted_by_receiver: boolean | null;
    send_status?: 'sending' | 'failed' | 'sent';
    send_error?: string;
}

const OUTBOX_KEY_PREFIX = 'ludo-outbox-messages-';

function getOutboxKey(walletAddress: string): string {
    return `${OUTBOX_KEY_PREFIX}${walletAddress.toLowerCase()}`;
}

export function loadOutbox(walletAddress: string): OutboxMessage[] {
    if (!walletAddress) return [];
    try {
        const raw = getStorageAdapter().getItem(getOutboxKey(walletAddress));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as OutboxMessage[]) : [];
    } catch {
        return [];
    }
}

export function saveOutboxMessage(walletAddress: string, msg: OutboxMessage): void {
    if (!walletAddress) return;
    const current = loadOutbox(walletAddress);
    const filtered = current.filter((m) => m.id !== msg.id);
    filtered.push(msg);
    getStorageAdapter().setItem(getOutboxKey(walletAddress), JSON.stringify(filtered));
}

export function removeOutboxMessage(walletAddress: string, msgId: string): void {
    if (!walletAddress) return;
    const store = getStorageAdapter();
    const current = loadOutbox(walletAddress);
    const filtered = current.filter((m) => m.id !== msgId);
    if (filtered.length === 0) {
        store.removeItem(getOutboxKey(walletAddress));
    } else {
        store.setItem(getOutboxKey(walletAddress), JSON.stringify(filtered));
    }
}

export function clearOutboxForPeer(walletAddress: string, peerId: string): void {
    if (!walletAddress || !peerId) return;
    const store = getStorageAdapter();
    const peerLower = peerId.toLowerCase();
    const current = loadOutbox(walletAddress);
    const filtered = current.filter(
        (m) => m.receiver_id?.toLowerCase() !== peerLower && m.sender_id?.toLowerCase() !== peerLower,
    );
    if (filtered.length === 0) {
        store.removeItem(getOutboxKey(walletAddress));
    } else {
        store.setItem(getOutboxKey(walletAddress), JSON.stringify(filtered));
    }
}

const SENT_CACHE_PREFIX = 'ludo-sent-plaintext-';

export function saveSentPlaintext(walletAddress: string, messageId: string, plaintext: string, ciphertext?: string): void {
    if (!walletAddress || !messageId) return;
    try {
        const store = getStorageAdapter();
        const key = `${SENT_CACHE_PREFIX}${walletAddress.toLowerCase()}`;
        const raw = store.getItem(key);
        const map: Record<string, string> = raw ? JSON.parse(raw) : {};
        map[messageId] = plaintext;
        if (ciphertext) {
            map[ciphertext] = plaintext;
        }
        const keys = Object.keys(map);
        if (keys.length > 400) {
            for (let i = 0; i < keys.length - 400; i++) {
                delete map[keys[i]];
            }
        }
        store.setItem(key, JSON.stringify(map));
    } catch {
        /* best-effort */
    }
}

export function getSentPlaintext(walletAddress: string, keyOrId: string): string | null {
    if (!walletAddress || !keyOrId) return null;
    try {
        const key = `${SENT_CACHE_PREFIX}${walletAddress.toLowerCase()}`;
        const raw = getStorageAdapter().getItem(key);
        if (!raw) return null;
        const map: Record<string, string> = JSON.parse(raw);
        return typeof map[keyOrId] === 'string' ? map[keyOrId] : null;
    } catch {
        return null;
    }
}
