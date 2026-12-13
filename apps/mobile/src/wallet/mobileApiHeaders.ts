/**
 * Pure Mobile API Header & URL Helpers (`apps/mobile/src/wallet/mobileApiHeaders.ts`).
 *
 * Kept free of `react-native` / `expo-*` native-module imports so both React Native
 * screens and Node `tsx --test` suites can import `onchainActions.ts` directly.
 */

import { getPublicEnv } from '@3077/protocol/env';

let configuredPlatform: 'ios' | 'android' = 'ios';
let configuredVersion = '0.1.0';

export function configureMobileClientMeta(meta: {
  platform?: 'ios' | 'android';
  version?: string;
}): void {
  if (meta.platform) configuredPlatform = meta.platform;
  if (meta.version) configuredVersion = meta.version;
}

export function getConfiguredMobilePlatform(): 'ios' | 'android' {
  return configuredPlatform;
}

export function getConfiguredMobileVersion(): string {
  return configuredVersion;
}

export function resolveApiBaseUrl(): string {
  const raw = getPublicEnv('APP_URL') || 'https://play.ludobase.live';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

export function buildMobileApiHeaders(
  bearerToken?: string | null,
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Ludo-Client-Platform': configuredPlatform,
    'X-Ludo-Client-Version': configuredVersion,
    ...(bearerToken
      ? { Authorization: `Bearer ${bearerToken}`, 'x-session-id': bearerToken }
      : {}),
    ...(extra ?? {}),
  };
}
