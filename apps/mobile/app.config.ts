import type { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Ludo 3077',
  slug: 'ludo-3077',
  version: '0.1.0',
  orientation: 'portrait',
  scheme: 'ludo3077',
  userInterfaceStyle: 'dark',
  newArchEnabled: true,
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'live.ludobase.app',
    infoPlist: {
      NSFaceIDUsageDescription:
        'Unlock your in-game Ludo 3077 Smart Account to sign match sessions and CHIPS actions.',
    },
  },
  android: {
    package: 'live.ludobase.app',
    edgeToEdgeEnabled: true,
    permissions: [
      'USE_BIOMETRIC',
      'USE_FINGERPRINT',
      'VIBRATE',
      'POST_NOTIFICATIONS',
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-local-authentication',
    [
      'expo-notifications',
      {
        color: '#22C55E',
      },
    ],
  ],
  experiments: {
    typedRoutes: false,
  },
  extra: {
    appUrl: process.env.EXPO_PUBLIC_APP_URL ?? 'https://play.ludobase.live',
    roomWsUrl:
      process.env.EXPO_PUBLIC_ROOM_WS_URL ??
      'wss://play.ludobase.live/api/room/:matchId/ws',
    chainId: Number(process.env.EXPO_PUBLIC_CHAIN_ID ?? 84532),
  },
});
