import { install } from 'react-native-quick-crypto';

// Install JSI-accelerated WebCrypto (`globalThis.crypto.subtle`, `getRandomValues`, `randomUUID`)
// before loading `@3077/*` packages or Expo Router screens.
install();

import 'react-native-gesture-handler';
import 'expo-router/entry';
