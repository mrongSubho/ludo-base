/**
 * Unified Mobile Wallet Context (`apps/mobile/src/wallet/WalletContext.tsx`).
 *
 * Bridges:
 *   - `ingame`: Hardware-sealed Embedded Smart Account signer (`expo-secure-store` +
 *     `viem/accounts` + CDP paymaster/bundler RPC on Base Sepolia `84532`), gated by
 *     FaceID / TouchID / BiometricPrompt (`useWalletMode`).
 *   - `external`: Base Mobile Wallet / WalletConnect v2 (`@walletconnect/universal-provider`)
 *     on Base Sepolia `84532` — external app owns unlock; zero in-game lock prompts.
 *   - `SignWaitModal`: Pre-flight telemetry review sheet wrapping every signature and tx.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as SecureStore from 'expo-secure-store';
import * as Linking from 'expo-linking';
import UniversalProvider from '@walletconnect/universal-provider';
import {
  createPublicClient,
  createWalletClient,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { ACTIVE_CHAIN, ACTIVE_CHAIN_ID } from '@3077/web3/chains';
import { createFallbackRpcTransport } from '@3077/web3/rpcTransport';
import { getPublicEnv } from '@3077/protocol/env';
import type { WalletMode } from '@3077/client/walletMode';
import { ensurePersistentMobileIdentityKey } from '../adapters/keystore.secure';
import { registerNativePushSubscription } from '../notifications/push.native';
import {
  clearStoredAppSession,
  loadStoredAppSession,
  signInWithMobileChallenge,
  type StoredMobileSession,
} from './mobileSession';
import type { PreparedContractTx } from './onchainActions';
import { SignWaitModal, type PendingSignRequest } from './SignWaitModal';
import { useWalletMode } from './useWalletMode';

const INGAME_KEY_STORE = 'ludo_ingame_embedded_pk_v1';

export interface MobileWalletContextValue {
  address: Address | null;
  walletMode: WalletMode | null;
  chainId: number;
  session: StoredMobileSession | null;
  connecting: boolean;
  connectInGameWallet: () => Promise<Address>;
  connectExternalWallet: () => Promise<Address>;
  disconnectWallet: () => Promise<void>;
  ensureAuthenticatedSession: () => Promise<StoredMobileSession>;
  requestPersonalSign: (title: string, message: string) => Promise<Hex>;
  requestTransaction: (title: string, tx: PreparedContractTx) => Promise<Hex>;
}

const MobileWalletContext = createContext<MobileWalletContextValue | null>(null);

interface DeferredApproval {
  request: PendingSignRequest;
  execute: () => Promise<Hex>;
  resolve: (sigOrHash: Hex) => void;
  reject: (err: Error) => void;
}

export function MobileWalletProvider({ children }: { children: React.ReactNode }) {
  const [inGameAddress, setInGameAddress] = useState<Address | null>(null);
  const [externalAddress, setExternalAddress] = useState<Address | null>(null);
  const [session, setSession] = useState<StoredMobileSession | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<DeferredApproval | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const wcProviderRef = useRef<Awaited<ReturnType<typeof UniversalProvider.init>> | null>(null);

  const { activeMode, setMode, verifyDualModalUnlock } = useWalletMode({
    hasInGameAccount: Boolean(inGameAddress),
    hasExternalAccount: Boolean(externalAddress),
  });

  const activeAddress: Address | null =
    activeMode === 'ingame'
      ? inGameAddress
      : activeMode === 'external'
        ? externalAddress
        : inGameAddress ?? externalAddress;

  useEffect(() => {
    void (async () => {
      const existingPk = await SecureStore.getItemAsync(INGAME_KEY_STORE).catch(() => null);
      if (existingPk && /^0x[0-9a-fA-F]{64}$/.test(existingPk)) {
        const acct = privateKeyToAccount(existingPk as Hex);
        setInGameAddress(acct.address);
      }
      const storedSess = await loadStoredAppSession();
      if (storedSess) {
        setSession(storedSess);
      }
    })();
  }, []);

  const getOrCreateInGameAccount = useCallback(async () => {
    let pk = await SecureStore.getItemAsync(INGAME_KEY_STORE);
    if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
      pk = generatePrivateKey();
      await SecureStore.setItemAsync(INGAME_KEY_STORE, pk, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    }
    return privateKeyToAccount(pk as Hex);
  }, []);

  const getWcProvider = useCallback(async () => {
    if (wcProviderRef.current) return wcProviderRef.current;
    const projectId = getPublicEnv('WC_PROJECT_ID');
    if (!projectId) {
      throw new Error('EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID is required for External Wallet Connect');
    }
    const provider = await UniversalProvider.init({
      projectId,
      metadata: {
        name: 'Ludo 3077',
        description: 'Server-Authoritative On-Chain Ludo on Base',
        url: 'https://play.ludobase.live',
        icons: ['https://play.ludobase.live/favicon.ico'],
        redirect: {
          native: 'ludo3077://',
        },
      },
    });
    provider.on('display_uri', (uri: string) => {
      void Linking.openURL(`cbwallet://wc?uri=${encodeURIComponent(uri)}`).catch(() => {
        void Linking.openURL(uri).catch(() => {});
      });
    });
    wcProviderRef.current = provider;
    return provider;
  }, []);

  const connectInGameWallet = useCallback(async (): Promise<Address> => {
    setConnecting(true);
    try {
      setMode('ingame');
      const unlock = await verifyDualModalUnlock('Unlock Ludo 3077 In-Game Wallet');
      if (!unlock.ok) {
        throw new Error(unlock.error || 'Biometric unlock required');
      }
      const account = await getOrCreateInGameAccount();
      setInGameAddress(account.address);
      await ensurePersistentMobileIdentityKey(account.address);
      return account.address;
    } finally {
      setConnecting(false);
    }
  }, [getOrCreateInGameAccount, setMode, verifyDualModalUnlock]);

  const connectExternalWallet = useCallback(async (): Promise<Address> => {
    setConnecting(true);
    try {
      // External mode: NEVER invoke verifyDualModalUnlock — external wallet app owns unlock!
      setMode('external');
      const provider = await getWcProvider();
      await provider.connect({
        namespaces: {
          eip155: {
            methods: [
              'personal_sign',
              'eth_signTypedData_v4',
              'eth_sendTransaction',
            ],
            chains: [`eip155:${ACTIVE_CHAIN_ID}`],
            events: ['chainChanged', 'accountsChanged'],
          },
        },
      });
      const accounts = (await provider.request({
        method: 'eth_accounts',
        params: [],
      })) as string[];
      const first = accounts?.[0];
      if (!first || !/^0x[0-9a-fA-F]{40}$/.test(first)) {
        throw new Error('No Base account returned by external wallet');
      }
      const normalized = first as Address;
      setExternalAddress(normalized);
      await ensurePersistentMobileIdentityKey(normalized);
      return normalized;
    } finally {
      setConnecting(false);
    }
  }, [getWcProvider, setMode]);

  const disconnectWallet = useCallback(async () => {
    if (wcProviderRef.current) {
      await wcProviderRef.current.disconnect().catch(() => {});
    }
    setExternalAddress(null);
    setMode(null);
    setSession(null);
    await clearStoredAppSession();
  }, [setMode]);

  const enqueueModalApproval = useCallback(
    (request: PendingSignRequest, execute: () => Promise<Hex>): Promise<Hex> => {
      setModalError(null);
      return new Promise<Hex>((resolve, reject) => {
        setPendingApproval({ request, execute, resolve, reject });
      });
    },
    [],
  );

  const requestPersonalSign = useCallback(
    async (title: string, message: string): Promise<Hex> => {
      const mode: WalletMode = activeMode ?? 'ingame';
      return enqueueModalApproval(
        { kind: 'personal_sign', title, message, walletMode: mode },
        async () => {
          if (mode === 'ingame') {
            const unlock = await verifyDualModalUnlock(title);
            if (!unlock.ok) {
              throw new Error(unlock.error || 'Biometric unlock declined');
            }
            const account = await getOrCreateInGameAccount();
            return account.signMessage({ message });
          }

          const provider = await getWcProvider();
          const addr = externalAddress;
          if (!addr) throw new Error('External wallet is not connected');
          const sig = (await provider.request(
            {
              method: 'personal_sign',
              params: [toHex(message), addr],
            },
            `eip155:${ACTIVE_CHAIN_ID}`,
          )) as Hex;
          return sig;
        },
      );
    },
    [activeMode, enqueueModalApproval, externalAddress, getOrCreateInGameAccount, getWcProvider, verifyDualModalUnlock],
  );

  const requestTransaction = useCallback(
    async (title: string, tx: PreparedContractTx): Promise<Hex> => {
      if (tx.chainId !== ACTIVE_CHAIN_ID) {
        throw new Error(`Chain mismatch: expected ${ACTIVE_CHAIN_ID}, got ${tx.chainId}`);
      }
      const mode: WalletMode = activeMode ?? 'ingame';
      return enqueueModalApproval(
        {
          kind: 'transaction',
          title,
          from: activeAddress ?? undefined,
          tx,
          walletMode: mode,
        },
        async () => {
          if (mode === 'ingame') {
            const unlock = await verifyDualModalUnlock(title);
            if (!unlock.ok) {
              throw new Error(unlock.error || 'Biometric unlock declined');
            }
            const account = await getOrCreateInGameAccount();
            const transport = createFallbackRpcTransport(ACTIVE_CHAIN_ID);
            const publicClient = createPublicClient({ chain: ACTIVE_CHAIN, transport });
            const walletClient = createWalletClient({
              account,
              chain: ACTIVE_CHAIN,
              transport,
            });
            const hash = await walletClient.sendTransaction({
              account,
              chain: ACTIVE_CHAIN,
              to: tx.to,
              data: tx.data,
              value: tx.value,
            });
            await publicClient.waitForTransactionReceipt({ hash });
            return hash;
          }

          const provider = await getWcProvider();
          const addr = externalAddress;
          if (!addr) throw new Error('External wallet is not connected');
          const hash = (await provider.request(
            {
              method: 'eth_sendTransaction',
              params: [
                {
                  from: addr,
                  to: tx.to,
                  data: tx.data,
                  value: toHex(tx.value),
                },
              ],
            },
            `eip155:${ACTIVE_CHAIN_ID}`,
          )) as Hex;
          return hash;
        },
      );
    },
    [activeAddress, activeMode, enqueueModalApproval, externalAddress, getOrCreateInGameAccount, getWcProvider, verifyDualModalUnlock],
  );

  const ensureAuthenticatedSession = useCallback(async (): Promise<StoredMobileSession> => {
    const addr = activeAddress ?? (await connectInGameWallet());
    if (session && session.wallet.toLowerCase() === addr.toLowerCase()) {
      const expMs = Date.parse(session.expiresAt);
      if (Number.isFinite(expMs) && expMs > Date.now() + 30_000) {
        return session;
      }
    }
    const fresh = await signInWithMobileChallenge({
      wallet: addr,
      signMessage: (msg) => requestPersonalSign('Sign In to Ludo 3077', msg),
    });
    setSession(fresh);
    void registerNativePushSubscription(fresh.token, fresh.wallet).catch(() => {});
    return fresh;
  }, [activeAddress, connectInGameWallet, requestPersonalSign, session]);

  const handleConfirmModal = useCallback(async () => {
    if (!pendingApproval || modalBusy) return;
    setModalBusy(true);
    setModalError(null);
    try {
      const result = await pendingApproval.execute();
      const target = pendingApproval;
      setPendingApproval(null);
      setModalBusy(false);
      target.resolve(result);
    } catch (err) {
      const message = (err as Error).message || 'Signing failed';
      setModalError(message);
      setModalBusy(false);
    }
  }, [modalBusy, pendingApproval]);

  const handleCancelModal = useCallback(() => {
    if (!pendingApproval || modalBusy) return;
    const target = pendingApproval;
    setPendingApproval(null);
    setModalError(null);
    target.reject(new Error('User cancelled wallet action'));
  }, [modalBusy, pendingApproval]);

  const value = useMemo<MobileWalletContextValue>(
    () => ({
      address: activeAddress,
      walletMode: activeMode,
      chainId: ACTIVE_CHAIN_ID,
      session,
      connecting,
      connectInGameWallet,
      connectExternalWallet,
      disconnectWallet,
      ensureAuthenticatedSession,
      requestPersonalSign,
      requestTransaction,
    }),
    [
      activeAddress,
      activeMode,
      connecting,
      connectExternalWallet,
      connectInGameWallet,
      disconnectWallet,
      ensureAuthenticatedSession,
      requestPersonalSign,
      requestTransaction,
      session,
    ],
  );

  return (
    <MobileWalletContext.Provider value={value}>
      {children}
      <SignWaitModal
        visible={Boolean(pendingApproval)}
        request={pendingApproval?.request ?? null}
        busy={modalBusy}
        errorMessage={modalError}
        onConfirm={() => {
          void handleConfirmModal();
        }}
        onCancel={handleCancelModal}
      />
    </MobileWalletContext.Provider>
  );
}

export function useMobileWallet(): MobileWalletContextValue {
  const ctx = useContext(MobileWalletContext);
  if (!ctx) {
    throw new Error('useMobileWallet must be used inside MobileWalletProvider');
  }
  return ctx;
}
