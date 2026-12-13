/**
 * Synchronous Native Storage Adapter (`react-native-mmkv`).
 *
 * Backs `@3077/client` local persistence (`activeMatchStorage`, `messageOutbox`,
 * `walletMode`, `guest`, `follow`, `inventory`, `onboarding`, `showcase`,
 * `complianceClient`) with JSI zero-bridge MMKV reads/writes.
 */

import { MMKV } from 'react-native-mmkv';
import type { StorageAdapter } from '@3077/client/platformAdapters';

export interface KeyValueBackend {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  addOnValueChangedListener?(
    listener: (changedKey: string) => void,
  ): { remove(): void };
}

function createMemoryFallbackBackend(): KeyValueBackend {
  const map = new Map<string, string>();
  const listeners = new Set<(changedKey: string) => void>();
  return {
    getString: (k) => map.get(k),
    set: (k, v) => {
      map.set(k, v);
      for (const fn of listeners) fn(k);
    },
    delete: (k) => {
      map.delete(k);
      for (const fn of listeners) fn(k);
    },
    addOnValueChangedListener: (fn) => {
      listeners.add(fn);
      return {
        remove: () => {
          listeners.delete(fn);
        },
      };
    },
  };
}

let sharedBackend: KeyValueBackend | null = null;

function resolveMmkvBackend(): KeyValueBackend {
  if (sharedBackend) return sharedBackend;
  try {
    sharedBackend = new MMKV({ id: 'ludo-3077-storage' }) as unknown as KeyValueBackend;
  } catch {
    // Headless Node smoke test fallback when JSI runtime is not mounted
    sharedBackend = createMemoryFallbackBackend();
  }
  return sharedBackend;
}

export function createMmkvStorageAdapter(backendOverride?: KeyValueBackend): StorageAdapter {
  const backend = backendOverride ?? resolveMmkvBackend();

  return {
    getItem(key: string): string | null {
      const value = backend.getString(key);
      return value === undefined ? null : value;
    },
    setItem(key: string, value: string): void {
      backend.set(key, String(value));
    },
    removeItem(key: string): void {
      backend.delete(key);
    },
    getPreference(key: string): string | null {
      const value = backend.getString(key);
      return value === undefined ? null : value;
    },
    subscribeKey(key: string, listener: (newValue: string | null) => void): () => void {
      if (typeof backend.addOnValueChangedListener !== 'function') {
        return () => {};
      }
      const sub = backend.addOnValueChangedListener((changedKey: string) => {
        if (changedKey === key) {
          const next = backend.getString(key);
          listener(next === undefined ? null : next);
        }
      });
      return () => {
        sub.remove();
      };
    },
  };
}
