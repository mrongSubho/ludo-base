/**
 * Boot-time Platform Wiring for `@3077/mobile`.
 *
 * Injects all 5 native adapters (`MMKV`, `SecureStore` + `QuickCrypto`,
 * `ExpoHaptics`, `AudioAPI`, and `NetInfo` + `AppState`) plus Base Sepolia `84532`
 * public environment defaults into `@3077/protocol` and `@3077/client`.
 */

import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { configurePublicEnv } from '@3077/protocol/env';
import { configurePlatformAdapters } from '@3077/client/platformAdapters';
import { configureMobileClientMeta } from '../wallet/mobileApiHeaders';
import { createMmkvStorageAdapter } from './storage.mmkv';
import { createSecureIdentityKeyStoreAdapter } from './keystore.secure';
import { createNativeHapticsAdapter } from './haptics.native';
import { createNativeAudioContextFactory } from './audio.native';
import {
  createNativeConnectivityAdapter,
  createNativeLifecycleAdapter,
} from './netinfo.native';

let booted = false;

export function getMobileClientVersion(): string {
  return Constants.expoConfig?.version || '0.1.0';
}

export function bootMobilePlatform(): void {
  if (booted) return;
  booted = true;

  configureMobileClientMeta({
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    version: getMobileClientVersion(),
  });

  const extra = (Constants.expoConfig?.extra ?? {}) as {
    appUrl?: string;
    roomWsUrl?: string;
    chainId?: number;
  };

  configurePublicEnv({
    APP_URL: process.env.EXPO_PUBLIC_APP_URL ?? extra.appUrl ?? 'https://play.ludobase.live',
    ROOM_WS_URL:
      process.env.EXPO_PUBLIC_ROOM_WS_URL ??
      extra.roomWsUrl ??
      'wss://play.ludobase.live/api/room/:matchId/ws',
    CHAIN_ID: String(process.env.EXPO_PUBLIC_CHAIN_ID ?? extra.chainId ?? 84532),
    SUPABASE_URL:
      process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'https://xvwaqxqyjtlsuijgwozi.supabase.co',
    SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    CDP_PROJECT_ID: process.env.EXPO_PUBLIC_CDP_PROJECT_ID,
    WC_PROJECT_ID:
      process.env.EXPO_PUBLIC_WC_PROJECT_ID ?? process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID,
    CHIPS_ADDRESS: process.env.EXPO_PUBLIC_CHIPS_ADDRESS,
    MATCH_POOL_ADDRESS: process.env.EXPO_PUBLIC_MATCH_POOL_ADDRESS,
    ARENA_VAULT_ADDRESS: process.env.EXPO_PUBLIC_ARENA_VAULT_ADDRESS,
    CLAN_CLAIM_ADDRESS: process.env.EXPO_PUBLIC_CLAN_CLAIM_ADDRESS,
    CLAIM_HUB_ADDRESS: process.env.EXPO_PUBLIC_CLAIM_HUB_ADDRESS,
    MISSION_SYSTEM_ADDRESS: process.env.EXPO_PUBLIC_MISSION_SYSTEM_ADDRESS,
    MISSION_CLAIM_ADDRESS: process.env.EXPO_PUBLIC_MISSION_CLAIM_ADDRESS,
    SEASON_CLAIM_ADDRESS: process.env.EXPO_PUBLIC_SEASON_CLAIM_ADDRESS,
    LEGACY_CLAIM_ADDRESS: process.env.EXPO_PUBLIC_LEGACY_CLAIM_ADDRESS,
  });

  configurePlatformAdapters({
    storage: createMmkvStorageAdapter(),
    identityKeyStore: createSecureIdentityKeyStoreAdapter(),
    haptics: createNativeHapticsAdapter(),
    connectivity: createNativeConnectivityAdapter(),
    lifecycle: createNativeLifecycleAdapter(),
    createAudioContext: createNativeAudioContextFactory(),
  });
}
