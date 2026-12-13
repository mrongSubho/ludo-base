/**
 * Native CoreHaptics / Android Haptics Adapter (`expo-haptics`).
 *
 * Maps `@3077/client/haptics.ts` seat-gated vibration patterns onto crisp
 * tactile impact & notification feedback on iOS and Android.
 */

import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import type { HapticsAdapter } from '@3077/client/platformAdapters';

function firePulse(durationMs: number): void {
  if (durationMs <= 10) {
    void Haptics.selectionAsync().catch(() => {});
    return;
  }
  if (durationMs <= 20) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    return;
  }
  if (durationMs <= 35) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    return;
  }
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
}

export function createNativeHapticsAdapter(): HapticsAdapter {
  return {
    isSupported(): boolean {
      return Platform.OS === 'ios' || Platform.OS === 'android';
    },
    vibrate(pattern: number | number[]): boolean {
      if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
        return false;
      }
      if (typeof pattern === 'number') {
        if (pattern <= 0) return true;
        firePulse(pattern);
        return true;
      }

      if (!Array.isArray(pattern) || pattern.length === 0) {
        return false;
      }

      // Multi-pulse patterns (capture burst, victory fanfare, turn nudge):
      if (pattern.length >= 5) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        return true;
      }

      let elapsedMs = 0;
      for (let i = 0; i < pattern.length; i++) {
        const segment = Math.max(0, Math.trunc(pattern[i] ?? 0));
        if (i % 2 === 0 && segment > 0) {
          const delay = elapsedMs;
          if (delay === 0) {
            firePulse(segment);
          } else {
            setTimeout(() => firePulse(segment), delay);
          }
        }
        elapsedMs += segment;
      }
      return true;
    },
  };
}
