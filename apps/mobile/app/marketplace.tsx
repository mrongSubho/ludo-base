/**
 * Cosmetics Marketplace Screen (`apps/mobile/app/marketplace.tsx`).
 *
 * Full parity across signed CHIPS escrow purchase intents (`buildPurchaseIntentMessage`)
 * and direct on-chain USDC / ETH cosmetic settlement via `SignWaitModal`.
 */

import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Address } from 'viem';
import { TactileButton } from '../src/board/TactileButton';
import {
  buildMarketplacePaymentCall,
  submitMobileChipsPurchaseIntent,
} from '../src/wallet/onchainActions';
import { useMobileWallet } from '../src/wallet/WalletContext';

const CATALOG = [
  { id: 'dice-3077-rail', name: '3077 Magnetic Rail Dice', chips: 500, usdc: '2.50', eth: '0.001' },
  { id: 'dice-daybreak', name: 'Daybreak Ceramic Dice', chips: 350, usdc: '1.75', eth: '0.0007' },
  { id: 'trail-plasma', name: 'Plasma Hop Trail', chips: 800, usdc: '4.00', eth: '0.0016' },
] as const;

const TREASURY_FALLBACK = '0xadace69584e7c301d177636101277F7f0a53a9F0' as Address;

export default function MarketplaceScreen() {
  const { ensureAuthenticatedSession, requestPersonalSign, requestTransaction } =
    useMobileWallet();
  const [currency, setCurrency] = useState<'CHIPS' | 'USDC' | 'ETH'>('CHIPS');
  const [status, setStatus] = useState<string | null>(null);

  const handleBuy = async (item: (typeof CATALOG)[number]) => {
    setStatus(null);
    try {
      if (currency === 'CHIPS') {
        const sess = await ensureAuthenticatedSession();
        const res = await submitMobileChipsPurchaseIntent({
          appToken: sess.token,
          buyer: sess.wallet,
          itemIds: [item.id],
          totalChips: item.chips,
          signMessage: (msg) => requestPersonalSign(`Purchase ${item.name}`, msg),
        });
        if (!res.ok) throw new Error(res.error || 'Purchase rejected');
        setStatus(`Unlocked ${item.name} with ${item.chips} CHIPS!`);
        return;
      }

      const amountHuman = currency === 'USDC' ? item.usdc : item.eth;
      const tx = buildMarketplacePaymentCall({
        currency,
        treasuryRecipient: TREASURY_FALLBACK,
        amountHuman,
      });
      const hash = await requestTransaction(`Buy ${item.name} (${amountHuman} ${currency})`, tx);
      setStatus(`On-chain purchase submitted: ${hash.slice(0, 12)}…`);
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.railRow}>
        {(['CHIPS', 'USDC', 'ETH'] as const).map((cur) => (
          <TactileButton
            key={cur}
            label={`PAY IN ${cur}`}
            profile="subtle"
            onPress={() => setCurrency(cur)}
            style={[styles.railBtn, currency === cur ? styles.railBtnActive : null]}
            textStyle={currency === cur ? styles.railTextActive : styles.railText}
          />
        ))}
      </View>

      {CATALOG.map((item) => {
        const priceLabel =
          currency === 'CHIPS'
            ? `${item.chips} CHIPS`
            : currency === 'USDC'
              ? `${item.usdc} USDC`
              : `${item.eth} ETH`;
        return (
          <View key={item.id} style={styles.itemCard}>
            <View style={styles.itemInfo}>
              <Text style={styles.itemName}>{item.name}</Text>
              <Text style={styles.itemPrice}>{priceLabel}</Text>
            </View>
            <TactileButton
              label="UNLOCK"
              profile="tactile"
              onPress={() => {
                void handleBuy(item);
              }}
            />
          </View>
        );
      })}

      {status ? <Text style={styles.status}>{status}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 18,
    gap: 14,
  },
  railRow: {
    flexDirection: 'row',
    gap: 8,
  },
  railBtn: {
    flex: 1,
    backgroundColor: '#14243A',
    minHeight: 38,
    paddingHorizontal: 10,
  },
  railBtnActive: {
    backgroundColor: '#00E5FF',
  },
  railText: {
    color: '#E2E8F0',
    fontSize: 12,
  },
  railTextActive: {
    color: '#02090D',
    fontSize: 12,
  },
  itemCard: {
    backgroundColor: '#0B1726',
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  itemInfo: {
    gap: 4,
    flex: 1,
    paddingRight: 12,
  },
  itemName: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '800',
  },
  itemPrice: {
    color: '#7CEFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  status: {
    color: '#E2E8F0',
    backgroundColor: '#102033',
    padding: 12,
    borderRadius: 12,
    fontSize: 12,
  },
});
