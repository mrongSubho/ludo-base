/* eslint-disable @typescript-eslint/no-explicit-any -- WalletConnect proposal wire payloads */
/**
 * Pure WalletConnect session policy, allowlists, and high-risk calldata decoders (`@3077/web3`).
 * Extracted from `wcWallet.ts` so `@3077/web3` (`wcDecode.ts`) and `apps/mobile` share
 * identical security rules without importing `@reown/walletkit` or browser `window`.
 */

import { ACTIVE_CHAIN_ID } from './chains';

/** Active Base network only (Mainnet 8453 or Sepolia 84532 per build config). */
export const WC_ALLOWED_CHAINS = [`eip155:${ACTIVE_CHAIN_ID}`];

/** Methods we never advertise or execute (wallet-drain / chain hijack). */
export const WC_DENIED_METHODS = new Set([
    'eth_sign',
    'eth_signTransaction',
    'wallet_addEthereumChain',
    'wallet_switchEthereumChain',
    'wallet_watchAsset',
    'wallet_registerOnboarding',
    'wallet_scanQRCode',
]);

/** Methods we may approve in a session (scoped by mode; extras filtered at request time). */
export const WC_BASE_METHODS = [
    'personal_sign',
    'eth_signTypedData_v4',
    'eth_signTypedData',
    'eth_sendTransaction',
    'wallet_sendCalls',
    'eth_accounts',
    'eth_chainId',
    'eth_getBalance',
    'eth_call',
    'eth_getCode',
    'eth_getTransactionReceipt',
    'eth_getTransactionByHash',
];

/** Build approve args: Base chains only; methods intersection + allowlist; no denied methods. */
export function buildApproveSession(proposal: any, accounts: string[], mode: 'external' | 'ingame' = 'external') {
    const { id, params } = proposal;
    const required = (params?.requiredNamespaces?.eip155 ?? {}) as any;
    const optional = (params?.optionalNamespaces?.eip155 ?? {}) as any;

    const chainCandidates = [
        ...(((required.chains as string[]) ?? [])),
        ...(((optional.chains as string[]) ?? [])),
    ].filter((c) => WC_ALLOWED_CHAINS.includes(c));
    const chains = chainCandidates.length ? [...new Set(chainCandidates)] : [...WC_ALLOWED_CHAINS];

    const requested = [
        ...(((required.methods as string[]) ?? [])),
        ...(((optional.methods as string[]) ?? [])),
    ];
    // Never grant more than we implement; never grant denied methods.
    const modeExtra = mode === 'ingame' ? ['wallet_sendCalls'] : ['eth_sendTransaction', 'wallet_sendCalls'];
    const methods = [...new Set([...WC_BASE_METHODS, ...modeExtra])]
        .filter((m) => (requested.length ? requested.includes(m) || WC_BASE_METHODS.includes(m) : true))
        .filter((m) => !WC_DENIED_METHODS.has(m));

    const events = [
        ...(((required.events as string[]) ?? [])),
        ...(((optional.events as string[]) ?? [])),
        'accountsChanged',
        'chainChanged',
    ].filter((e, i, a) => a.indexOf(e) === i);

    return {
        id,
        namespaces: {
            eip155: {
                chains,
                methods,
                events,
                accounts: chains.flatMap((c: string) => accounts.map((a) => `${c}:${a}`)),
            },
        },
    };
}

/** Fail closed: missing/unknown chain is never allowed. */
export function isAllowedChain(chainId: string | undefined): boolean {
    if (!chainId || typeof chainId !== 'string') return false;
    return WC_ALLOWED_CHAINS.includes(chainId) || WC_ALLOWED_CHAINS.some((c) => chainId.startsWith(`${c}:`));
}

/**
 * personal_sign params vary: [message, address] or [address, message].
 * Detect address-shaped first arg and swap.
 */
export function parsePersonalSignParams(params: unknown): { message: string; account?: string } {
    const arr = Array.isArray(params) ? params : [];
    const a = arr[0] != null ? String(arr[0]) : '';
    const b = arr[1] != null ? String(arr[1]) : '';
    const isAddr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);
    if (isAddr(a) && !isAddr(b)) return { account: a, message: b };
    return { message: a, account: isAddr(b) ? b : undefined };
}

/** Decode hex or utf8 personal_sign payload to a display string. */
export function decodeSignMessage(messageArg: string): string {
    if (!messageArg.startsWith('0x')) return messageArg;
    try {
        const hex = messageArg.slice(2);
        if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) return messageArg;
        const bytes = hex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16));
        return new TextDecoder().decode(Uint8Array.from(bytes));
    } catch {
        return messageArg;
    }
}

const HIGH_RISK_AMOUNT_THRESHOLD = BigInt('1000000') * BigInt(10) ** BigInt(6);

/** ERC-20 approve / increaseAllowance / setApprovalForAll / permit risk check. */
export function isUnlimitedOrHighRiskCalldata(data: string | undefined): {
    unlimitedApprove: boolean;
    selector?: string;
} {
    if (!data || data === '0x' || data.length < 10) return { unlimitedApprove: false };
    const selector = data.slice(0, 10).toLowerCase();
    // approve(address,uint256) = 0x095ea7b3 | increaseAllowance(address,uint256) = 0x39509351
    if (selector === '0x095ea7b3' || selector === '0x39509351') {
        const amountHex = data.slice(10 + 64, 10 + 128);
        if (!amountHex || amountHex.length < 64) return { unlimitedApprove: true, selector };
        try {
            const amt = BigInt(`0x${amountHex}`);
            return { unlimitedApprove: amt >= HIGH_RISK_AMOUNT_THRESHOLD, selector };
        } catch {
            return { unlimitedApprove: true, selector };
        }
    }
    // setApprovalForAll(address,bool) = 0xa22cb465
    if (selector === '0xa22cb465') {
        const flagHex = data.slice(10 + 64, 10 + 128);
        if (!flagHex || flagHex.length < 64) return { unlimitedApprove: true, selector };
        try {
            return { unlimitedApprove: BigInt(`0x${flagHex}`) !== BigInt(0), selector };
        } catch {
            return { unlimitedApprove: true, selector };
        }
    }
    // permit(address,address,uint256,uint256,uint8,bytes32,bytes32) = 0xd505accf
    if (selector === '0xd505accf') {
        return { unlimitedApprove: true, selector };
    }
    return { unlimitedApprove: false, selector };
}
