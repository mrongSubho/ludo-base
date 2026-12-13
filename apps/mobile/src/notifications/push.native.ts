/**
 * Native Push Notification Client (`apps/mobile/src/notifications/push.native.ts`).
 *
 * Registers / revokes iOS APNs & Android FCM tokens via `expo-notifications`
 * against `/api/push/subscribe` (`platform: 'ios' | 'android'`, `expoPushToken`).
 */

import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { buildMobileApiHeaders, resolveApiBaseUrl } from '../wallet/mobileSession';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function acquireExpoPushToken(): Promise<string | null> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return null;
  }

  const existing = await Notifications.getPermissionsAsync();
  let finalStatus = existing.status;
  if (finalStatus !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    finalStatus = requested.status;
  }
  if (finalStatus !== 'granted') {
    return null;
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('match-turns', {
      name: 'Match Turn Alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 120, 60, 120],
      lightColor: '#22C55E',
    });
  }

  const easExtra = (Constants.expoConfig?.extra ?? {}) as { eas?: { projectId?: string } };
  const projectId =
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? easExtra.eas?.projectId;

  const tokenResult = await Notifications.getExpoPushTokenAsync(
    projectId ? { projectId } : undefined,
  );
  return tokenResult.data || null;
}

export async function registerNativePushSubscription(
  appSessionToken: string,
  walletAddress: string,
): Promise<{ ok: boolean; expoPushToken?: string; error?: string }> {
  const platform = Platform.OS === 'android' ? 'android' : 'ios';
  const expoPushToken = await acquireExpoPushToken();
  if (!expoPushToken) {
    return { ok: false, error: 'Push permission not granted or token unavailable' };
  }

  const baseUrl = resolveApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/push/subscribe`, {
    method: 'POST',
    headers: buildMobileApiHeaders(appSessionToken),
    body: JSON.stringify({
      action: 'subscribe',
      walletAddress: walletAddress.toLowerCase(),
      platform,
      expoPushToken,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: err.error || `Push subscribe failed (${res.status})` };
  }
  return { ok: true, expoPushToken };
}

export async function unregisterNativePushSubscription(
  appSessionToken: string,
  walletAddress: string,
  expoPushToken: string,
): Promise<boolean> {
  const platform = Platform.OS === 'android' ? 'android' : 'ios';
  const baseUrl = resolveApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/push/subscribe`, {
    method: 'POST',
    headers: buildMobileApiHeaders(appSessionToken),
    body: JSON.stringify({
      action: 'unsubscribe',
      walletAddress: walletAddress.toLowerCase(),
      platform,
      expoPushToken,
    }),
  });
  return res.ok;
}
