/**
 * Universal Dual-Modal Wallet Guard.
 *
 * Guarantees that NO wallet signature or on-chain transaction approval
 * anywhere in the app can pop up without the Dual Modal Mode active.
 */

import {
    isAuthPromptOpen,
    showAuthPrompt,
    showTxPrompt,
    updateAuthPromptStatus,
    updateAuthPromptTelemetry,
} from '@/hooks/useAuthPrompt';
import { ACTIVE_CHAIN_ID, ACTIVE_CHAIN_NAME } from '@3077/web3/chains';
import { simulatePreflight, getInitialTelemetry } from '@3077/web3/txSimulator';

const ACTIVE_NETWORK_TEXT = `${ACTIVE_CHAIN_NAME} (${ACTIVE_CHAIN_ID})`;

export const SIGNATURE_METHODS = new Set([
    'personal_sign',
    'eth_sign',
    'eth_signTypedData',
    'eth_signTypedData_v1',
    'eth_signTypedData_v3',
    'eth_signTypedData_v4',
]);

export const TRANSACTION_METHODS = new Set([
    'eth_sendTransaction',
    'eth_sendRawTransaction',
    'wallet_sendCalls',
]);

export interface Eip1193Provider {
    request: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>;
    [key: string]: unknown;
}

type ExtractedTx = {
    to?: `0x${string}`;
    data?: `0x${string}`;
    value?: bigint;
    from?: `0x${string}`;
};

function parseValue(raw: unknown): bigint | undefined {
    if (typeof raw === 'bigint') return raw;
    if (typeof raw === 'string') {
        try {
            return BigInt(raw);
        } catch {
            return undefined;
        }
    }
    return undefined;
}

function extractTxList(args: { method: string; params?: unknown[] | Record<string, unknown> }): ExtractedTx[] {
    if (!args.params || !Array.isArray(args.params) || !args.params[0]) return [];
    if (args.method === 'eth_sendTransaction') {
        const tx = args.params[0] as Record<string, unknown>;
        return [{
            to: typeof tx.to === 'string' && tx.to.startsWith('0x') ? (tx.to as `0x${string}`) : undefined,
            data: typeof tx.data === 'string' && tx.data.startsWith('0x') ? (tx.data as `0x${string}`) : undefined,
            from: typeof tx.from === 'string' && tx.from.startsWith('0x') ? (tx.from as `0x${string}`) : undefined,
            value: parseValue(tx.value),
        }];
    }
    if (args.method === 'wallet_sendCalls') {
        const req = args.params[0] as Record<string, unknown>;
        const from = typeof req.from === 'string' && req.from.startsWith('0x') ? (req.from as `0x${string}`) : undefined;
        const calls = Array.isArray(req.calls) ? req.calls : [];
        return calls
            .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
            .map((c) => ({
                to: typeof c.to === 'string' && c.to.startsWith('0x') ? (c.to as `0x${string}`) : undefined,
                data: typeof c.data === 'string' && c.data.startsWith('0x') ? (c.data as `0x${string}`) : undefined,
                from,
                value: parseValue(c.value),
            }));
    }
    return [];
}

export function wrapEip1193Provider<T extends Eip1193Provider>(provider: T | null | undefined): T | null | undefined {
    if (!provider || typeof provider.request !== 'function') return provider;
    if ((provider as unknown as { __isLudoGuarded?: boolean }).__isLudoGuarded) return provider;

    const originalRequest = provider.request.bind(provider);

    const guardedRequest = async (args: { method: string; params?: unknown[] | Record<string, unknown> }) => {
        const method = args?.method;
        const isSig = SIGNATURE_METHODS.has(method);
        const isTx = TRANSACTION_METHODS.has(method);

        if (isSig) {
            if (isAuthPromptOpen()) {
                return originalRequest(args);
            }
            const hide = showAuthPrompt({
                context: 'general',
                title: 'WALLET SIGN-IN REQUIRED',
                badgeText: 'Awaiting Signature',
                statusText: 'Please approve the sign-in request in your wallet to proceed.',
                explanationText: 'Zero gas fee. Sign-in only proves wallet ownership.',
            });
            try {
                return await originalRequest(args);
            } finally {
                hide();
            }
        }

        if (isTx) {
            const txList = extractTxList(args);
            const isBatchCalls = method === 'wallet_sendCalls' && txList.length > 1;
            const runPreflightCheck = async () => {
                for (let idx = 0; idx < txList.length; idx++) {
                    const txInfo = txList[idx];
                    if (!txInfo.to) continue;
                    const initial = getInitialTelemetry({
                        to: txInfo.to,
                        data: txInfo.data,
                        value: txInfo.value,
                    });
                    updateAuthPromptTelemetry(initial);
                    // T3-B6: In EIP-5792 atomic batches (e.g., [approve, joinPool]), call 2+
                    // depends on state mutations from call 1; do not revert-block call 2+ against pre-call-1 state.
                    if (isBatchCalls && idx > 0) continue;
                    try {
                        const telemetry = await Promise.race([
                            simulatePreflight({
                                to: txInfo.to,
                                data: txInfo.data,
                                value: txInfo.value,
                                from: txInfo.from,
                            }),
                            new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
                        ]);
                        if (telemetry) {
                            updateAuthPromptTelemetry(telemetry);
                            if (telemetry.status === 'reverted') {
                                throw new Error(telemetry.revertReason || 'Pre-flight simulation reverted');
                            }
                        }
                    } catch (simErr) {
                        if (simErr instanceof Error && simErr.message) {
                            throw simErr;
                        }
                    }
                }
            };

            if (isAuthPromptOpen()) {
                await runPreflightCheck();
                const res = await originalRequest(args);
                updateAuthPromptStatus('Transaction submitted! Confirming on-chain...', 'Confirming On-Chain');
                return res;
            }
            const hide = showTxPrompt({
                context: 'contract-call',
                title: 'ON-CHAIN TRANSACTION REQUIRED',
                badgeText: 'Awaiting Confirmation',
                statusText: 'Please approve the transaction in your wallet to proceed on-chain.',
                explanationText: 'Standard network gas fee applies on Base. Transaction will be verified on-chain.',
                networkText: ACTIVE_NETWORK_TEXT,
            });
            let preflightReverted = false;
            try {
                try {
                    await runPreflightCheck();
                } catch (err) {
                    preflightReverted = true;
                    throw err;
                }
                const res = await originalRequest(args);
                updateAuthPromptStatus('Transaction submitted! Confirming on-chain...', 'Confirming On-Chain');
                return res;
            } finally {
                if (!preflightReverted) hide();
            }
        }

        return originalRequest(args);
    };

    try {
        provider.request = guardedRequest as typeof provider.request;
        (provider as unknown as { __isLudoGuarded: boolean }).__isLudoGuarded = true;
        return provider;
    } catch {
        // T3-B4: Frozen/read-only EIP-1193 provider fallback via Proxy.
        return new Proxy(provider, {
            get(target, prop, receiver) {
                if (prop === 'request') return guardedRequest;
                if (prop === '__isLudoGuarded') return true;
                const value = Reflect.get(target, prop, receiver);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
    }
}

function wrapSingleConnector(rawConnector: unknown) {
    const connector = rawConnector as {
        __isLudoGuarded?: boolean;
        getProvider?: (params?: unknown) => Promise<unknown>;
    };
    if (!connector || typeof connector.getProvider !== 'function') return;
    if (connector.__isLudoGuarded) return;
    connector.__isLudoGuarded = true;

    const originalGetProvider = connector.getProvider.bind(connector);
    connector.getProvider = async function (params?: unknown) {
        const provider = await originalGetProvider(params);
        return wrapEip1193Provider(provider as Eip1193Provider);
    };
}

export function installWagmiConnectorGuards(config: {
    connectors?: readonly unknown[];
    _internal?: { connectors?: { subscribe?: (fn: (connectors: readonly unknown[]) => void) => unknown } };
}) {
    if (config?.connectors) {
        for (const rawConnector of config.connectors) {
            wrapSingleConnector(rawConnector);
        }
    }
    // T3-B4: Subscribe to dynamically hydrated EIP-6963 MIPD connectors (io.metamask, phantom, rabby).
    const sub = config?._internal?.connectors?.subscribe;
    if (typeof sub === 'function') {
        sub((nextConnectors) => {
            if (Array.isArray(nextConnectors)) {
                for (const c of nextConnectors) wrapSingleConnector(c);
            }
        });
    }
}

export function installBrowserWindowGuard() {
    if (typeof window === 'undefined') return;
    const win = window as unknown as { ethereum?: Eip1193Provider };
    if (win.ethereum) {
        wrapEip1193Provider(win.ethereum);
    }

    // Modern multi-wallet discovery (EIP-6963): attach listener then request already-announced providers.
    window.addEventListener('eip6963:announceProvider', ((event: CustomEvent<{ provider: Eip1193Provider }>) => {
        if (event?.detail?.provider) {
            wrapEip1193Provider(event.detail.provider);
        }
    }) as EventListener);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
}

export async function guardAsyncSignature<T>(
    fn: () => Promise<T>,
    opts?: { title?: string; statusText?: string; explanationText?: string }
): Promise<T> {
    if (isAuthPromptOpen()) {
        return fn();
    }
    const hide = showAuthPrompt({
        context: 'general',
        title: opts?.title || 'WALLET SIGN-IN REQUIRED',
        badgeText: 'Awaiting Signature',
        statusText: opts?.statusText || 'Please approve the sign-in request in your wallet to proceed.',
        explanationText: opts?.explanationText || 'Zero gas fee. Sign-in only proves wallet ownership.',
    });
    try {
        return await fn();
    } finally {
        hide();
    }
}

export async function guardAsyncTransaction<T>(
    fn: () => Promise<T>,
    opts?: { title?: string; statusText?: string; explanationText?: string; networkText?: string }
): Promise<T> {
    if (isAuthPromptOpen()) {
        return fn();
    }
    const hide = showTxPrompt({
        context: 'contract-call',
        title: opts?.title || 'ON-CHAIN TRANSACTION REQUIRED',
        badgeText: 'Awaiting Confirmation',
        statusText: opts?.statusText || 'Please approve the transaction in your wallet to proceed on-chain.',
        explanationText: opts?.explanationText || 'Standard network gas fee applies on Base. Transaction will be verified on-chain.',
        networkText: opts?.networkText || ACTIVE_NETWORK_TEXT,
    });
    try {
        const res = await fn();
        updateAuthPromptStatus('Transaction submitted! Confirming on-chain...', 'Confirming On-Chain');
        return res;
    } finally {
        hide();
    }
}
