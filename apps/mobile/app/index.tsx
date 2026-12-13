/**
 * Mobile Boot & Command Hub (`apps/mobile/app/index.tsx`).
 *
 * Uses `@3077/tokens` (`DEPLOY_THEMES`, `DEPLOY_MODE_STORAGE_KEY`) and
 * `@3077/web3/chips` (`shortHex`) to route into Arena Lobby, Spectate,
 * Clans, Marketplace, and Dual-Modal Wallet screens.
 */

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  DEPLOY_MODE_STORAGE_KEY,
  DEPLOY_THEMES,
  isDeployModeId,
  type DeployModeId,
} from '@3077/tokens/deployThemeTokens';
import { getStorageAdapter } from '@3077/client/platformAdapters';
import { shortHex } from '@3077/web3/chips';
import { TactileButton } from '../src/board/TactileButton';
import { useMobileWallet } from '../src/wallet/WalletContext';

export default function HomeScreen() {
  const router = useRouter();
  const { address, walletMode, chainId } = useMobileWallet();
  const [spectateCode, setSpectateCode] = useState('');

  const initialModeRaw = getStorageAdapter().getItem(DEPLOY_MODE_STORAGE_KEY);
  const [deployMode, setDeployMode] = useState<DeployModeId>(
    isDeployModeId(initialModeRaw) ? initialModeRaw : 'arena',
  );

  const palette = DEPLOY_THEMES[deployMode];

  const selectDeployMode = (next: DeployModeId) => {
    setDeployMode(next);
    getStorageAdapter().setItem(DEPLOY_MODE_STORAGE_KEY, next);
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={[styles.heroCard, { borderColor: palette.edge }]}>
        <Text style={[styles.kicker, { color: palette.hex }]}>
          BASE SEPOLIA ({chainId}) · {palette.label}
        </Text>
        <Text style={styles.title}>LUDO 3077 MOBILE</Text>
        <Text style={styles.subtitle}>
          {address
            ? `Pilot ${shortHex(address)} · ${walletMode === 'external' ? 'External Wallet' : 'In-Game Smart Account'}`
            : 'Connect your In-Game Smart Account or External Base Wallet to deploy.'}
        </Text>

        <View style={styles.modeTabs}>
          {(['arena', 'team', 'offline'] as const).map((m) => {
            const active = deployMode === m;
            return (
              <TactileButton
                key={m}
                label={DEPLOY_THEMES[m].label}
                profile="subtle"
                onPress={() => selectDeployMode(m)}
                style={[
                  styles.modePill,
                  active ? { backgroundColor: DEPLOY_THEMES[m].hex } : styles.modePillInactive,
                ]}
                textStyle={active ? styles.modePillTextActive : styles.modePillTextInactive}
              />
            );
          })}
        </View>

        <TactileButton
          label="ENTER ARENA LOBBY"
          profile="hero"
          onPress={() => router.push('/lobby')}
          style={{ backgroundColor: palette.hex }}
        />
      </View>

      <View style={styles.spectateCard}>
        <Text style={styles.sectionTitle}>SPECTATE & PARIMUTUEL BETTING</Text>
        <View style={styles.spectateRow}>
          <TextInput
            value={spectateCode}
            onChangeText={setSpectateCode}
            placeholder="Room or Match ID…"
            placeholderTextColor="#64748B"
            autoCapitalize="characters"
            style={styles.input}
          />
          <TactileButton
            label="WATCH"
            disabled={!spectateCode.trim()}
            onPress={() => router.push(`/spectate/${encodeURIComponent(spectateCode.trim())}`)}
          />
        </View>
      </View>

      <View style={styles.grid}>
        <TactileButton
          label="WALLET & VAULT"
          onPress={() => router.push('/wallet')}
          style={styles.navTile}
          textStyle={styles.navTileText}
        />
        <TactileButton
          label="CLANS & WARS"
          onPress={() => router.push('/clans')}
          style={styles.navTile}
          textStyle={styles.navTileText}
        />
        <TactileButton
          label="MARKETPLACE"
          onPress={() => router.push('/marketplace')}
          style={styles.navTile}
          textStyle={styles.navTileText}
        />
        <TactileButton
          label="PRACTICE VS BOTS"
          onPress={() => router.push('/match/local-practice')}
          style={styles.navTile}
          textStyle={styles.navTileText}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 18,
    gap: 16,
  },
  heroCard: {
    backgroundColor: '#0B1726',
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 18,
    gap: 14,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 26,
    fontWeight: '900',
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: 13,
    lineHeight: 19,
  },
  modeTabs: {
    flexDirection: 'row',
    gap: 8,
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 36,
  },
  modePillInactive: {
    backgroundColor: '#16263B',
  },
  modePillTextActive: {
    color: '#02090D',
    fontSize: 11,
    fontWeight: '800',
  },
  modePillTextInactive: {
    color: '#CBD5E1',
    fontSize: 11,
    fontWeight: '700',
  },
  spectateCard: {
    backgroundColor: '#0B1726',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  sectionTitle: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  spectateRow: {
    flexDirection: 'row',
    gap: 10,
  },
  input: {
    flex: 1,
    backgroundColor: '#132337',
    borderRadius: 12,
    paddingHorizontal: 14,
    color: '#F8FAFC',
    fontSize: 14,
  },
  grid: {
    gap: 10,
  },
  navTile: {
    backgroundColor: '#122236',
  },
  navTileText: {
    color: '#E2E8F0',
  },
});
