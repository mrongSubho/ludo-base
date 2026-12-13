/**
 * Clans & Clan Wars Screen (`apps/mobile/app/clans.tsx`).
 *
 * Full on-chain `ClanClaim` parity (`fundTreasury` & `depositWarStake`)
 * routed through `SignWaitModal` pre-flight simulation on Base Sepolia `84532`.
 */

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { keccak256, toBytes } from 'viem';
import { TactileButton } from '../src/board/TactileButton';
import {
  buildDepositClanWarStakeCall,
  buildFundClanTreasuryCall,
} from '../src/wallet/onchainActions';
import { useMobileWallet } from '../src/wallet/WalletContext';

export default function ClansScreen() {
  const { requestTransaction } = useMobileWallet();
  const [clanSlug, setClanSlug] = useState('alpha-squad');
  const [warSlug, setWarSlug] = useState('season1-war-01');
  const [chipsAmount, setChipsAmount] = useState('250');
  const [txNotice, setTxNotice] = useState<string | null>(null);

  const handleFundTreasury = async () => {
    setTxNotice(null);
    try {
      const clanId = keccak256(toBytes(clanSlug.trim() || 'alpha-squad'));
      const whole = Math.max(1, Number.parseInt(chipsAmount, 10) || 100);
      const tx = buildFundClanTreasuryCall({ clanId, wholeChips: whole });
      const hash = await requestTransaction(`Fund ${clanSlug} Treasury`, tx);
      setTxNotice(`Clan treasury funded: ${hash.slice(0, 12)}…`);
    } catch (err) {
      setTxNotice((err as Error).message);
    }
  };

  const handleStakeWar = async () => {
    setTxNotice(null);
    try {
      const clanId = keccak256(toBytes(clanSlug.trim() || 'alpha-squad'));
      const warId = keccak256(toBytes(warSlug.trim() || 'season1-war-01'));
      const whole = Math.max(1, Number.parseInt(chipsAmount, 10) || 100);
      const tx = buildDepositClanWarStakeCall({ warId, clanId, wholeChips: whole });
      const hash = await requestTransaction(`Stake Clan War (${warSlug})`, tx);
      setTxNotice(`War stake deposited: ${hash.slice(0, 12)}…`);
    } catch (err) {
      setTxNotice((err as Error).message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>CLAN TREASURY & WAR VAULT</Text>
        <Text style={styles.subtitle}>
          All ClanClaim transactions execute on Base Sepolia (84532) with Pre-Flight Telemetry.
        </Text>

        <Text style={styles.fieldLabel}>CLAN IDENTIFIER</Text>
        <TextInput
          value={clanSlug}
          onChangeText={setClanSlug}
          style={styles.input}
          autoCapitalize="none"
        />

        <Text style={styles.fieldLabel}>CLAN WAR ID</Text>
        <TextInput
          value={warSlug}
          onChangeText={setWarSlug}
          style={styles.input}
          autoCapitalize="none"
        />

        <Text style={styles.fieldLabel}>CHIPS AMOUNT</Text>
        <TextInput
          value={chipsAmount}
          onChangeText={setChipsAmount}
          keyboardType="number-pad"
          style={styles.input}
        />

        <TactileButton
          label="FUND CLAN TREASURY"
          profile="tactile"
          onPress={() => {
            void handleFundTreasury();
          }}
        />
        <TactileButton
          label="DEPOSIT CLAN WAR STAKE"
          profile="hero"
          onPress={() => {
            void handleStakeWar();
          }}
          style={styles.warBtn}
        />

        {txNotice ? <Text style={styles.notice}>{txNotice}</Text> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 18,
  },
  card: {
    backgroundColor: '#0B1726',
    borderRadius: 18,
    padding: 18,
    gap: 12,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '900',
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: 13,
  },
  fieldLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '800',
  },
  input: {
    backgroundColor: '#132337',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: '#F8FAFC',
    fontSize: 14,
  },
  warBtn: {
    backgroundColor: '#F59E0B',
  },
  notice: {
    color: '#7CEFFF',
    fontSize: 12,
    marginTop: 4,
  },
});
