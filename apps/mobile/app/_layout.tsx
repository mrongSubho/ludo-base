/**
 * Root Expo Router Layout (`apps/mobile/app/_layout.tsx`).
 *
 * Boots all 5 native platform adapters at module load, verifies client minimum
 * version against `/api/config` (`ConfigBuckets[1005].minClientVersion`), and
 * mounts the unified `MobileWalletProvider`.
 */

import React, { useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { isClientVersionSupported } from '@3077/protocol/roomProtocol';
import type { SignedConfigEnvelope } from '@3077/protocol/configTypes';
import {
  bootMobilePlatform,
  getMobileClientVersion,
} from '../src/adapters/bootAdapters';
import { TactileButton } from '../src/board/TactileButton';
import { resolveApiBaseUrl } from '../src/wallet/mobileSession';
import { MobileWalletProvider } from '../src/wallet/WalletContext';

bootMobilePlatform();

export default function RootLayout() {
  const [upgradeRequired, setUpgradeRequired] = useState(false);
  const [minRequiredVersion, setMinRequiredVersion] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const platform = Platform.OS === 'android' ? 'android' : 'ios';
    const currentVersion = getMobileClientVersion();
    const baseUrl = resolveApiBaseUrl();

    void fetch(`${baseUrl}/api/config`)
      .then(async (res) => {
        if (!res.ok) return;
        const envelope = (await res.json()) as SignedConfigEnvelope;
        const minMap = envelope?.buckets?.[1005]?.minClientVersion;
        if (active && minMap && !isClientVersionSupported(platform, currentVersion, minMap)) {
          setMinRequiredVersion(minMap[platform]);
          setUpgradeRequired(true);
        }
      })
      .catch(() => {
        // Offline / local play continues; MatchRoom enforces version gate on live WS join.
      });

    return () => {
      active = false;
    };
  }, []);

  if (upgradeRequired) {
    return (
      <SafeAreaProvider>
        <View style={styles.upgradeScreen}>
          <StatusBar style="light" />
          <Text style={styles.kicker}>PROTOCOL VERSION GATE</Text>
          <Text style={styles.title}>Update Required</Text>
          <Text style={styles.subtitle}>
            Ludo 3077 v{minRequiredVersion ?? 'latest'} is required to enter live Base Arenas
            (installed: v{getMobileClientVersion()}).
          </Text>
          <TactileButton
            label="OPEN STORE UPDATE"
            profile="hero"
            onPress={() => {
              void Linking.openURL('https://ludobase.live');
            }}
          />
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <MobileWalletProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: '#060E18' },
            headerTintColor: '#F8FAFC',
            headerTitleStyle: { fontWeight: '800' },
            contentStyle: { backgroundColor: '#060E18' },
          }}
        >
          <Stack.Screen name="index" options={{ title: 'LUDO 3077' }} />
          <Stack.Screen name="lobby" options={{ title: 'ARENA LOBBY' }} />
          <Stack.Screen name="match/[matchId]" options={{ title: 'LIVE MATCH' }} />
          <Stack.Screen name="spectate/[roomCode]" options={{ title: 'SPECTATE & BET' }} />
          <Stack.Screen name="clans" options={{ title: 'CLANS & WARS' }} />
          <Stack.Screen name="marketplace" options={{ title: 'MARKETPLACE' }} />
          <Stack.Screen name="wallet" options={{ title: 'WALLET & VAULT' }} />
        </Stack>
      </MobileWalletProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  upgradeScreen: {
    flex: 1,
    backgroundColor: '#060E18',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 16,
  },
  kicker: {
    color: '#F59E0B',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 28,
    fontWeight: '900',
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 22,
  },
});
