import { ACTIVE_CHAIN_ID, ACTIVE_CHAIN_NAME } from './chains';

export type SwitchChainFn = (args: { chainId: number }) => Promise<unknown>;

/**
 * T3-B3: Fail-closed ChainGate for external wallets.
 * Must be called with `useAccount().chainId` (NOT `useChainId()`, which returns
 * the single configured Wagmi chain even when MetaMask is on another network).
 * Throws if the switch fails or is rejected so no write falls through on the wrong chain.
 */
export async function ensureActiveChain(
    walletChainId: number | undefined,
    switchChainAsync?: SwitchChainFn,
): Promise<void> {
    if (walletChainId === ACTIVE_CHAIN_ID) return;
    if (!switchChainAsync) {
        throw new Error(`Please switch your wallet to ${ACTIVE_CHAIN_NAME} (chain ${ACTIVE_CHAIN_ID}) before continuing.`);
    }
    try {
        await switchChainAsync({ chainId: ACTIVE_CHAIN_ID });
    } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(`Network switch to ${ACTIVE_CHAIN_NAME} required: ${reason}`);
    }
}
