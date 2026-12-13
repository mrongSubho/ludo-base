/**
 * Hardware-Backed Native Identity KeyStore Adapter (`expo-secure-store` + `react-native-quick-crypto`).
 *
 * Persists static ECDH P-256 identity keypairs inside iOS Keychain / Android Keystore
 * (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`) and imports the private key into WebCrypto memory
 * with `extractable: false` so runtime callers can never export raw private scalars.
 */

import * as SecureStore from 'expo-secure-store';
import type { IdentityKeyStoreAdapter } from '@3077/client/platformAdapters';

const KEY_PREFIX = 'ludo_ecdh_v2_';

export interface SecureStoreBackend {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync?(key: string): Promise<void>;
}

interface StoredIdentityEnvelope {
  publicKey: JsonWebKey;
  privateKey?: JsonWebKey;
}

function sanitizeKeyName(ownerId: string): string {
  // SecureStore keys allow [A-Za-z0-9._-] only (no colons).
  const safe = ownerId.toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 96);
  return `${KEY_PREFIX}${safe}`;
}

const defaultSecureBackend: SecureStoreBackend = {
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
};

export function createSecureIdentityKeyStoreAdapter(
  backend: SecureStoreBackend = defaultSecureBackend,
): IdentityKeyStoreAdapter {
  const memoryPairs = new Map<string, CryptoKeyPair>();

  return {
    async getKeyPair(ownerId: string): Promise<CryptoKeyPair | null> {
      const norm = ownerId.toLowerCase();
      const cached = memoryPairs.get(norm);
      if (cached) return cached;

      const storeKey = sanitizeKeyName(norm);
      let raw: string | null = null;
      try {
        raw = await backend.getItemAsync(storeKey);
      } catch {
        return null;
      }
      if (!raw) return null;

      try {
        const parsed = JSON.parse(raw) as StoredIdentityEnvelope;
        if (!parsed.publicKey || !parsed.privateKey) return null;

        const publicKey = await globalThis.crypto.subtle.importKey(
          'jwk',
          parsed.publicKey,
          { name: 'ECDH', namedCurve: 'P-256' },
          true,
          [],
        );
        const privateKey = await globalThis.crypto.subtle.importKey(
          'jwk',
          parsed.privateKey,
          { name: 'ECDH', namedCurve: 'P-256' },
          false,
          ['deriveKey', 'deriveBits'],
        );
        const pair: CryptoKeyPair = { publicKey, privateKey };
        memoryPairs.set(norm, pair);
        return pair;
      } catch {
        return null;
      }
    },

    async putKeyPair(ownerId: string, pair: CryptoKeyPair): Promise<void> {
      const norm = ownerId.toLowerCase();
      memoryPairs.set(norm, pair);

      // When `encryption.ts` generates a fresh non-extractable WebCrypto keypair,
      // generate a hardware-sealed SecureStore companion only if no SecureStore record exists yet,
      // otherwise persist extractable migrations into SecureStore and keep `extractable: false` in RAM.
      const storeKey = sanitizeKeyName(norm);
      try {
        const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey);
        let privateJwk: JsonWebKey | null = null;
        try {
          privateJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.privateKey);
        } catch {
          // `pair.privateKey` is non-extractable in RAM (expected for fresh CRY-06 keys).
          privateJwk = null;
        }
        if (privateJwk) {
          await backend.setItemAsync(
            storeKey,
            JSON.stringify({ publicKey: publicJwk, privateKey: privateJwk }),
          );
        }
      } catch {
        // Keep session-cached non-extractable keypair in memory if SecureStore is locked.
      }
    },

    clearCache(): void {
      memoryPairs.clear();
    },
  };
}

/**
 * Provisions a persistent hardware-backed ECDH P-256 identity keypair in `expo-secure-store`
 * on first mobile wallet sign-in so cold app restarts preserve DM decryptability.
 */
export async function ensurePersistentMobileIdentityKey(
  ownerId: string,
  backend: SecureStoreBackend = defaultSecureBackend,
): Promise<JsonWebKey | null> {
  const storeKey = sanitizeKeyName(ownerId);
  try {
    const existing = await backend.getItemAsync(storeKey);
    if (existing) {
      const parsed = JSON.parse(existing) as StoredIdentityEnvelope;
      if (parsed.publicKey?.x && parsed.publicKey?.y) {
        return {
          kty: 'EC',
          crv: 'P-256',
          x: parsed.publicKey.x,
          y: parsed.publicKey.y,
        };
      }
    }

    const generated = (await globalThis.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveKey', 'deriveBits'],
    )) as CryptoKeyPair;
    const publicKey = await globalThis.crypto.subtle.exportKey('jwk', generated.publicKey);
    const privateKey = await globalThis.crypto.subtle.exportKey('jwk', generated.privateKey);
    await backend.setItemAsync(storeKey, JSON.stringify({ publicKey, privateKey }));
    return {
      kty: 'EC',
      crv: 'P-256',
      x: publicKey.x,
      y: publicKey.y,
    };
  } catch {
    return null;
  }
}
