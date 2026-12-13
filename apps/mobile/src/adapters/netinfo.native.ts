/**
 * Native Connectivity & App Lifecycle Adapters (`@react-native-community/netinfo` + RN `AppState`).
 *
 * Drives `RoomClient` Wi-Fi <-> Cellular handoff pings, offline detection,
 * `SoundEngine` background suspension, and OS reduced-motion preferences.
 */

import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { AccessibilityInfo, AppState, Platform, type AppStateStatus } from 'react-native';
import { getPublicEnv } from '@3077/protocol/env';
import type {
  AppLifecycleAdapter,
  ConnectivityAdapter,
  OsPlatformId,
} from '@3077/client/platformAdapters';

export function createNativeConnectivityAdapter(): ConnectivityAdapter {
  let online = true;
  let lastNetworkType: string | null = null;

  return {
    isOnline(): boolean {
      return online;
    },

    getOriginWsBaseUrl(): string | null {
      const appUrl = getPublicEnv('APP_URL') || 'https://play.ludobase.live';
      try {
        const parsed = new URL(appUrl);
        const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${wsProto}//${parsed.host}`;
      } catch {
        return 'wss://play.ludobase.live';
      }
    },

    subscribe(handlers) {
      const unsubscribe = NetInfo.addEventListener((state: NetInfoState) => {
        const nextOnline = Boolean(state.isConnected && state.isInternetReachable !== false);
        const nextType = String(state.type || '');

        if (nextOnline !== online) {
          online = nextOnline;
          if (nextOnline) {
            handlers.onOnline?.();
          } else {
            handlers.onOffline?.();
          }
        } else if (lastNetworkType && nextType && nextType !== lastNetworkType && nextOnline) {
          handlers.onNetworkChange?.();
        }
        lastNetworkType = nextType;
      });

      return () => {
        unsubscribe();
      };
    },
  };
}

export function createNativeLifecycleAdapter(): AppLifecycleAdapter {
  let reducedMotionCached = false;
  void AccessibilityInfo.isReduceMotionEnabled()
    .then((enabled) => {
      reducedMotionCached = Boolean(enabled);
    })
    .catch(() => {});

  return {
    isHidden(): boolean {
      return AppState.currentState !== 'active';
    },

    prefersReducedMotion(): boolean {
      return reducedMotionCached;
    },

    detectOsPlatform(): OsPlatformId {
      if (Platform.OS === 'ios') return 'ios';
      if (Platform.OS === 'android') return 'android';
      return 'other';
    },

    subscribeVisibility(listener: (hidden: boolean) => void): () => void {
      const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
        listener(nextState !== 'active');
      });
      return () => {
        sub.remove();
      };
    },

    subscribeUnlockGesture(listener: () => void): () => void {
      // On native iOS/Android, AudioContext starts immediately when the app enters active state.
      const timer = setTimeout(() => {
        listener();
      }, 0);
      return () => {
        clearTimeout(timer);
      };
    },

    subscribeReducedMotion(listener: () => void): () => void {
      const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled: boolean) => {
        reducedMotionCached = Boolean(enabled);
        listener();
      });
      return () => {
        sub.remove();
      };
    },
  };
}
