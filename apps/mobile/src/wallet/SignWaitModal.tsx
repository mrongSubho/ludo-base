/**
 * Native Pre-Flight Telemetry & Signature Review Modal (`apps/mobile/src/wallet/SignWaitModal.tsx`).
 *
 * Wraps every off-chain signature and on-chain transaction with `@3077/web3/txSimulator`
 * (`getInitialTelemetry` + `simulatePreflight`), presenting:
 *   - Core Contract Verification Badge
 *   - Decoded Method Name & Summary
 *   - You Send vs You Receive Asset Flows
 *   - Approval Safety Rating & Zero-Gas Revert Protection
 *   - Dual-Modal Wallet Surface Indicator (`ingame` CDP Smart Account vs `external` Wallet App)
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  getInitialTelemetry,
  simulatePreflight,
  type PreflightTelemetry,
} from '@3077/web3/txSimulator';
import type { WalletMode } from '@3077/client/walletMode';
import { TactileButton } from '../board/TactileButton';
import type { PreparedContractTx } from './onchainActions';

export type PendingSignRequest =
  | {
      kind: 'personal_sign';
      title: string;
      message: string;
      walletMode: WalletMode;
    }
  | {
      kind: 'transaction';
      title: string;
      from?: `0x${string}`;
      tx: PreparedContractTx;
      walletMode: WalletMode;
    };

export interface SignWaitModalProps {
  visible: boolean;
  request: PendingSignRequest | null;
  busy: boolean;
  errorMessage?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function SignWaitModal({
  visible,
  request,
  busy,
  errorMessage,
  onConfirm,
  onCancel,
}: SignWaitModalProps) {
  const [telemetry, setTelemetry] = useState<PreflightTelemetry | null>(null);

  useEffect(() => {
    if (!visible || !request || request.kind !== 'transaction') {
      setTelemetry(null);
      return;
    }

    let cancelled = false;
    const initial = getInitialTelemetry({
      to: request.tx.to,
      data: request.tx.data,
      value: request.tx.value,
    });
    setTelemetry(initial);

    void simulatePreflight({
      from: request.from,
      to: request.tx.to,
      data: request.tx.data,
      value: request.tx.value,
    }).then((res) => {
      if (!cancelled) {
        setTelemetry(res);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [request, visible]);

  if (!request) return null;

  const isBlockedByRevert = telemetry?.status === 'reverted';
  const surfaceBadge =
    request.walletMode === 'ingame'
      ? 'IN-GAME SMART ACCOUNT · FACE ID / BIOMETRIC'
      : 'EXTERNAL WALLET APP · BASE SEPOLIA (84532)';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.kicker}>{surfaceBadge}</Text>
          <Text style={styles.title}>{request.title}</Text>

          {request.kind === 'personal_sign' ? (
            <View style={styles.card}>
              <Text style={styles.sectionLabel}>OFF-CHAIN MESSAGE (ZERO GAS)</Text>
              <Text style={styles.monoPreview} numberOfLines={8}>
                {request.message}
              </Text>
            </View>
          ) : (
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.contractName}>
                  {telemetry?.contractName ?? 'Contract Interaction'}
                </Text>
                <Text
                  style={[
                    styles.verifyPill,
                    telemetry?.isVerifiedCore ? styles.verifiedOk : styles.verifiedWarn,
                  ]}
                >
                  {telemetry?.isVerifiedCore ? 'VERIFIED CORE' : 'UNVERIFIED'}
                </Text>
              </View>
              <Text style={styles.methodLabel}>
                Method: {telemetry?.methodName ?? request.tx.summary}
              </Text>

              {telemetry?.approvalSafety === 'warning' ? (
                <Text style={styles.warningText}>
                  High-risk / unlimited token allowance detected. Review carefully.
                </Text>
              ) : null}

              <View style={styles.flowSection}>
                <Text style={styles.sectionLabel}>YOU SEND</Text>
                {(telemetry?.assetFlow.sending ?? []).map((item, idx) => (
                  <View key={`send-${idx}`} style={styles.rowBetween}>
                    <Text style={styles.flowLabel}>{item.label}</Text>
                    <Text style={styles.flowOut}>{item.amount}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.flowSection}>
                <Text style={styles.sectionLabel}>YOU RECEIVE</Text>
                {(telemetry?.assetFlow.receiving ?? []).map((item, idx) => (
                  <View key={`recv-${idx}`} style={styles.rowBetween}>
                    <Text style={styles.flowLabel}>{item.label}</Text>
                    <Text style={styles.flowIn}>{item.amount}</Text>
                  </View>
                ))}
              </View>

              {telemetry?.status === 'simulating' ? (
                <View style={styles.simRow}>
                  <ActivityIndicator size="small" color="#00E5FF" />
                  <Text style={styles.simText}>Simulating pre-flight on Base Sepolia…</Text>
                </View>
              ) : null}

              {isBlockedByRevert ? (
                <Text style={styles.revertBox}>
                  Pre-Flight Revert Blocked: {telemetry?.revertReason || 'Execution would revert'}
                </Text>
              ) : null}
            </View>
          )}

          {errorMessage ? <Text style={styles.revertBox}>{errorMessage}</Text> : null}

          <View style={styles.actionsRow}>
            <TactileButton
              label="CANCEL"
              profile="subtle"
              disabled={busy}
              onPress={onCancel}
              style={styles.cancelBtn}
              textStyle={styles.cancelText}
            />
            <TactileButton
              label={busy ? 'SIGNING…' : 'CONFIRM'}
              profile="hero"
              disabled={busy || isBlockedByRevert}
              onPress={onConfirm}
              style={styles.confirmBtn}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 9, 13, 0.82)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#0B1624',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.35)',
    padding: 20,
    gap: 14,
  },
  kicker: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 20,
    fontWeight: '800',
  },
  card: {
    backgroundColor: '#102033',
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  contractName: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
  },
  verifyPill: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  verifiedOk: {
    backgroundColor: 'rgba(34, 197, 94, 0.2)',
    color: '#4ADE80',
  },
  verifiedWarn: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    color: '#FBBF24',
  },
  methodLabel: {
    color: '#94A3B8',
    fontSize: 13,
  },
  sectionLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  monoPreview: {
    color: '#E2E8F0',
    fontSize: 12,
    lineHeight: 18,
  },
  flowSection: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(148, 163, 184, 0.14)',
    paddingTop: 8,
    gap: 4,
  },
  flowLabel: {
    color: '#CBD5E1',
    fontSize: 13,
  },
  flowOut: {
    color: '#F87171',
    fontSize: 13,
    fontWeight: '700',
  },
  flowIn: {
    color: '#4ADE80',
    fontSize: 13,
    fontWeight: '700',
  },
  simRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  simText: {
    color: '#7CEFFF',
    fontSize: 12,
  },
  warningText: {
    color: '#FBBF24',
    fontSize: 12,
    fontWeight: '700',
  },
  revertBox: {
    color: '#FCA5A5',
    backgroundColor: 'rgba(127, 29, 29, 0.45)',
    borderRadius: 10,
    padding: 10,
    fontSize: 12,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#1E293B',
  },
  cancelText: {
    color: '#E2E8F0',
  },
  confirmBtn: {
    flex: 1,
  },
});
