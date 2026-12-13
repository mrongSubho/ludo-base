/**
 * Universal Dual-Modal Wallet Guard Policy (`apps/mobile/src/wallet/dualModalPolicy.ts`).
 *
 * Enforces the locked repository invariant (`AGENTS.md`):
 *   - `ingame` (CDP Embedded Smart Account): Ludo owns the biometric unlock prompt
 *     (`expo-local-authentication` FaceID / TouchID / BiometricPrompt).
 *   - `external` (Base Mobile Wallet / WalletConnect Universal Provider): the external
 *     wallet app owns unlock and signing; Ludo MUST NEVER display an in-game biometric
 *     or PIN lock screen in `external` mode.
 */

import type { WalletMode } from '@3077/client/walletMode';

export interface BiometricGateDecision {
  requiresLocalBiometric: boolean;
  signingSurface: 'cdp-embedded-smart-account' | 'external-wallet-app' | 'disconnected';
  promptLabel: string | null;
}

export function shouldRequireBiometricUnlock(mode: WalletMode | null): boolean {
  return mode === 'ingame';
}

export function evaluateDualModalGuard(
  mode: WalletMode | null,
  actionSummary: string = 'Authorize Ludo 3077 Action',
): BiometricGateDecision {
  if (mode === 'ingame') {
    return {
      requiresLocalBiometric: true,
      signingSurface: 'cdp-embedded-smart-account',
      promptLabel: actionSummary,
    };
  }
  if (mode === 'external') {
    return {
      requiresLocalBiometric: false,
      signingSurface: 'external-wallet-app',
      promptLabel: null,
    };
  }
  return {
    requiresLocalBiometric: false,
    signingSurface: 'disconnected',
    promptLabel: null,
  };
}
