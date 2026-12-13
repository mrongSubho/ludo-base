/**
 * Arena Lobby & Matchmaking Screen (`apps/mobile/app/lobby.tsx`).
 *
 * Supports all 5 game modes (`classic`, `power`, `quicky`, `snakes`, `ctf`),
 * shapes (`1v1`, `2v2`, `4P`), CHIPS entry fee tiers (`DEFAULT_CONFIG_BUCKETS[1001]`),
 * and server-authoritative matchmaking (`/api/matchmaking/join`).
 */

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DEFAULT_CONFIG_BUCKETS } from '@3077/protocol/configTypes';
import type { EngineGameMode } from '@3077/engine/core';
import { TactileButton } from '../src/board/TactileButton';
import { buildMobileApiHeaders, resolveApiBaseUrl } from '../src/wallet/mobileSession';
import { buildDepositArenaVaultCall } from '../src/wallet/onchainActions';
import { useMobileWallet } from '../src/wallet/WalletContext';

const GAME_MODES: readonly { id: EngineGameMode; label: string }[] = [
  { id: 'classic', label: 'CLASSIC' },
  { id: 'power', label: 'POWER' },
  { id: 'quicky', label: 'QUICKY 11×11' },
  { id: 'snakes', label: 'SNAKES 10×10' },
  { id: 'ctf', label: 'CAPTURE FLAG' },
];

const SHAPES: readonly ('1v1' | '2v2' | '4P')[] = ['1v1', '2v2', '4P'];

export default function LobbyScreen() {
  const router = useRouter();
  const { ensureAuthenticatedSession, requestTransaction } = useMobileWallet();

  const [mode, setMode] = useState<EngineGameMode>('classic');
  const [shape, setShape] = useState<'1v1' | '2v2' | '4P'>('1v1');
  const [wagerChips, setWagerChips] = useState<number>(0);
  const [searching, setSearching] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const tiers = DEFAULT_CONFIG_BUCKETS[1001].tiers;

  const handleQueueMatch = async () => {
    setSearching(true);
    setStatusMsg(null);
    try {
      const sess = await ensureAuthenticatedSession();
      const baseUrl = resolveApiBaseUrl();
      const res = await fetch(`${baseUrl}/api/matchmaking/join`, {
        method: 'POST',
        headers: buildMobileApiHeaders(sess.token),
        body: JSON.stringify({
          gameMode: mode,
          matchShape: shape,
          wagerChips,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        matchId?: string;
        status?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Matchmaking failed (${res.status})`);
      }
      if (data.matchId) {
        router.push(`/match/${encodeURIComponent(data.matchId)}`);
        return;
      }
      setStatusMsg(`Ticket queued (${data.status ?? 'searching'}) — awaiting opponents…`);
    } catch (err) {
      setStatusMsg((err as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const handleTopUpVault = async () => {
    if (wagerChips <= 0) return;
    setStatusMsg(null);
    try {
      const tx = buildDepositArenaVaultCall({ wholeChips: wagerChips });
      const hash = await requestTransaction(`Deposit ${wagerChips} CHIPS to ArenaVault`, tx);
      setStatusMsg(`ArenaVault deposit confirmed: ${hash.slice(0, 10)}…`);
    } catch (err) {
      setStatusMsg((err as Error).message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.section}>
        <Text style={styles.label}>GAME MODE</Text>
        <View style={styles.wrapRow}>
          {GAME_MODES.map((m) => (
            <TactileButton
              key={m.id}
              label={m.label}
              profile="subtle"
              onPress={() => setMode(m.id)}
              style={[styles.chipBtn, mode === m.id ? styles.chipActive : null]}
              textStyle={mode === m.id ? styles.chipTextActive : styles.chipText}
            />
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>MATCH SHAPE</Text>
        <View style={styles.wrapRow}>
          {SHAPES.map((s) => (
            <TactileButton
              key={s}
              label={s}
              profile="subtle"
              onPress={() => setShape(s)}
              style={[styles.chipBtn, shape === s ? styles.chipActive : null]}
              textStyle={shape === s ? styles.chipTextActive : styles.chipText}
            />
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>ENTRY STAKE (CHIPS)</Text>
        <View style={styles.wrapRow}>
          {tiers.slice(0, 6).map((tier) => (
            <TactileButton
              key={tier}
              label={tier === 0 ? 'FREE' : `${tier} CHIPS`}
              profile="subtle"
              onPress={() => setWagerChips(tier)}
              style={[styles.chipBtn, wagerChips === tier ? styles.chipActive : null]}
              textStyle={wagerChips === tier ? styles.chipTextActive : styles.chipText}
            />
          ))}
        </View>
      </View>

      {wagerChips > 0 ? (
        <TactileButton
          label={`PRE-FUND ${wagerChips} CHIPS IN ARENAVAULT`}
          profile="tactile"
          onPress={() => {
            void handleTopUpVault();
          }}
          style={styles.vaultBtn}
          textStyle={styles.vaultBtnText}
        />
      ) : null}

      <TactileButton
        label={searching ? 'MATCHMAKING…' : `FIND ${shape} ${mode.toUpperCase()} MATCH`}
        profile="hero"
        disabled={searching}
        onPress={() => {
          void handleQueueMatch();
        }}
      />

      {statusMsg ? <Text style={styles.status}>{statusMsg}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 18,
    gap: 18,
  },
  section: {
    backgroundColor: '#0B1726',
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  label: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chipBtn: {
    backgroundColor: '#15263D',
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipActive: {
    backgroundColor: '#00E5FF',
  },
  chipText: {
    color: '#E2E8F0',
    fontSize: 12,
  },
  chipTextActive: {
    color: '#02090D',
    fontSize: 12,
  },
  vaultBtn: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  vaultBtnText: {
    color: '#7CEFFF',
  },
  status: {
    color: '#E2E8F0',
    backgroundColor: '#102033',
    borderRadius: 12,
    padding: 12,
    fontSize: 13,
  },
});
