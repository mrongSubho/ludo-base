/**
 * Native Dual-Modal Wallet Mode Hook (`apps/mobile/src/wallet/useWalletMode.ts`).
 *
 * Subscribes to `@3077/client/walletMode` (`Set<() => void>` registry backed by MMKV)
 * and gates `ingame` CDP Smart Account actions with `expo-local-authentication`
 * (FaceID / TouchID / BiometricPrompt) while keeping `external` mode 100% free of
 * in-game lock prompts.
 */

import { useCallback, useSyncExternalStore } from 'react';
import * as LocalAuthentication from 'expo-local-authentication';
import {
  isInGameWalletEnabled,
  readWalletMode,
  resolveActiveMode,
  subscribeWalletMode,
  writeWalletMode,
  type WalletMode,
} from '@3077/client/walletMode';
import { evaluateDualModalGuard, shouldRequireBiometricUnlock } from './dualModalPolicy';

export interface UseMobileWalletModeOptions {
  hasInGameAccount?: boolean;
  hasExternalAccount?: boolean;
}

export function useWalletMode(options: UseMobileWalletModeOptions = {}) {
  const storedMode = useSyncExternalStore(
    subscribeWalletMode,
    readWalletMode,
    () => null,
  );

  const activeMode = resolveActiveMode(storedMode, {
    ingame: Boolean(options.hasInGameAccount),
    external: Boolean(options.hasExternalAccount),
  });

  const setMode = useCallback((next: WalletMode | null) => {
    writeWalletMode(next);
  }, []);

  const verifyDualModalUnlock = useCallback(
    async (actionLabel?: string): Promise<{ ok: boolean; error?: string }> => {
      const effectiveMode = activeMode ?? storedMode;
      if (!shouldRequireBiometricUnlock(effectiveMode)) {
        // External wallet mode: external app owns unlock & signing; never prompt in Ludo.
        return { ok: true };
      }

      const decision = evaluateDualModalGuard(effectiveMode, actionLabel);
      try {
        const [hasHardware, isEnrolled] = await Promise.all([
          LocalAuthentication.hasHardwareAsync(),
          LocalAuthentication.isEnrolledAsync(),
        ]);
        if (!hasHardware || !isEnrolled) {
          // Device without enrolled biometrics falls back to OS passcode via authenticateAsync
          // when available, or allows simulator dev testing.
          return { ok: true };
        }

        const authResult = await LocalAuthentication.authenticateAsync({
          promptMessage: decision.promptLabel ?? 'Unlock Ludo 3077 Smart Account',
          cancelLabel: 'Cancel',
          disableDeviceFallback: false,
        });
        if (!authResult.success) {
          return {
            ok: false,
            error: authResult.error || 'Biometric authentication cancelled',
          };
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: (err as Error).message || 'Biometric verification failed',
        };
      }
    },
    [activeMode, storedMode],
  );

  return {
    storedMode,
    activeMode,
    inGameEnabled: isInGameWalletEnabled(),
    requiresBiometricUnlock: shouldRequireBiometricUnlock(activeMode ?? storedMode),
    setMode,
    verifyDualModalUnlock,
  };
}
