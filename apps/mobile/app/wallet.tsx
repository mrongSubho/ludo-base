/**
 * Dual-Modal Wallet, Vault & Claims Screen (`apps/mobile/app/wallet.tsx`).
 *
 * Exposes:
 *   - `ingame` (CDP Embedded Smart Account — FaceID / TouchID / BiometricPrompt)
 *   - `external` (Base Mobile Wallet / WalletConnect — external app owns unlock)
 *   - Unified CHIPS Breakdown (`computeTotalChipsBreakdown`)
 *   - 1-Tap MissionSystem & ArenaVault claims via `SignWaitModal`
 */

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { keccak256, toBytes } from 'viem';
import { computeTotalChipsBreakdown, shortHex } from '@3077/web3/chips';
import { TactileButton } from '../src/board/TactileButton';
import {
  buildClaimMissionSystemCall,
  buildDepositArenaVaultCall,
} from '../src/wallet/onchainActions';
import { useMobileWallet } from '../src/wallet/WalletContext';

export default function WalletScreen() {
  const {
    address,
    walletMode,
    chainId,
    session,
    connecting,
    connectInGameWallet,
    connectExternalWallet,
    disconnectWallet,
    ensureAuthenticatedSession,
    requestTransaction,
  } = useMobileWallet();

  const [notice, setNotice] = useState<string | null>(null);

  const breakdown = computeTotalChipsBreakdown({
    walletChips: 0,
    vaultAvailableChips: 0,
    vaultReservedChips: 0,
    vaultClaimableChips: 0,
  });

  const handleClaimDailyMission = async () => {
    setNotice(null);
    try {
      const missionIdBytes32 = keccak256(toBytes('daily_first_win'));
      const tx = buildClaimMissionSystemCall({ missionIdBytes32 });
      const hash = await requestTransaction('Claim Daily Mission CHIPS', tx);
      setNotice(`Mission claim confirmed: ${hash.slice(0, 12)}…`);
    } catch (err) {
      setNotice((err as Error).message);
    }
  };

  const handleDepositVault = async () => {
    setNotice(null);
    try {
      const tx = buildDepositArenaVaultCall({ wholeChips: 100 });
      const hash = await requestTransaction('Deposit 100 CHIPS to ArenaVault', tx);
      setNotice(`Vault deposit confirmed: ${hash.slice(0, 12)}…`);
    } catch (err) {
      setNotice((err as Error).message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.kicker}>DUAL-MODAL WALLET GUARD · CHAIN {chainId}</Text>
        <Text style={styles.address}>
          {address ? shortHex(address) : 'No Wallet Connected'}
        </Text>
        <Text style={styles.meta}>
          Active Mode:{' '}
          {walletMode === 'ingame'
            ? 'In-Game Smart Account (FaceID / Biometric Protected)'
            : walletMode === 'external'
              ? 'External Base / WalletConnect (External App Signing)'
              : 'Disconnected'}
        </Text>
        <Text style={styles.meta}>
          Session v2: {session ? `Active until ${session.expiresAt.slice(0, 16)}` : 'Not signed in'}
        </Text>

        <View style={styles.btnStack}>
          <TactileButton
            label={connecting ? 'CONNECTING…' : 'USE IN-GAME SMART ACCOUNT (BIOMETRIC)'}
            profile="hero"
            disabled={connecting}
            onPress={() => {
              void connectInGameWallet()
                .then(() => setNotice('In-Game Smart Account unlocked.'))
                .catch((e: Error) => setNotice(e.message));
            }}
          />
          <TactileButton
            label="CONNECT EXTERNAL BASE / WALLETCONNECT"
            profile="tactile"
            disabled={connecting}
            onPress={() => {
              void connectExternalWallet()
                .then(() => setNotice('External Base Wallet linked.'))
                .catch((e: Error) => setNotice(e.message));
            }}
            style={styles.externalBtn}
            textStyle={styles.externalBtnText}
          />
          {address ? (
            <TactileButton
              label="SIGN IN SESSION V2 + ENABLE PUSH"
              profile="subtle"
              onPress={() => {
                void ensureAuthenticatedSession()
                  .then(() => setNotice('Session v2 active & native push registered.'))
                  .catch((e: Error) => setNotice(e.message));
              }}
              style={styles.secondaryBtn}
              textStyle={styles.secondaryText}
            />
          ) : null}
          {address ? (
            <TactileButton
              label="DISCONNECT"
              profile="subtle"
              onPress={() => {
                void disconnectWallet();
              }}
              style={styles.secondaryBtn}
              textStyle={styles.secondaryText}
            />
          ) : null}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.kicker}>TOTAL CHIPS PORTFOLIO</Text>
        <Text style={styles.totalValue}>{breakdown.totalFormatted} CHIPS</Text>
        <TactileButton
          label="DEPOSIT 100 CHIPS TO ARENAVAULT"
          onPress={() => {
            void handleDepositVault();
          }}
        />
        <TactileButton
          label="CLAIM DAILY MISSION ON-CHAIN"
          onPress={() => {
            void handleClaimDailyMission();
          }}
          style={styles.externalBtn}
          textStyle={styles.externalBtnText}
        />
      </View>

      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 18,
    gap: 16,
  },
  card: {
    backgroundColor: '#0B1726',
    borderRadius: 18,
    padding: 18,
    gap: 12,
  },
  kicker: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  address: {
    color: '#F8FAFC',
    fontSize: 22,
    fontWeight: '900',
  },
  meta: {
    color: '#94A3B8',
    fontSize: 13,
  },
  btnStack: {
    gap: 10,
    marginTop: 4,
  },
  externalBtn: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  externalBtnText: {
    color: '#7CEFFF',
  },
  secondaryBtn: {
    backgroundColor: '#152438',
  },
  secondaryText: {
    color: '#CBD5E1',
  },
  totalValue: {
    color: '#4ADE80',
    fontSize: 26,
    fontWeight: '900',
  },
  notice: {
    color: '#E2E8F0',
    backgroundColor: '#102033',
    borderRadius: 12,
    padding: 12,
    fontSize: 12,
  },
});
