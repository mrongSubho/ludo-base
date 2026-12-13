import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { MATCH_POOL_ABI, matchPoolAddress } from "@3077/web3/chips";
import { ACTIVE_CHAIN_ID, viemChainFor, verifyRpcUrl } from "@3077/web3/chains";
import { reportProgress } from "./missionOracle";
import type { PayoutEntry } from "@3077/web3/chipsSettle";

export function getRelayerAccount() {
    const rawPk = process.env.EDGE_SETTLE_PRIVATE_KEY || process.env.MISSION_PROGRESS_PRIVATE_KEY;
    if (!rawPk) return null;
    const pk = rawPk.startsWith("0x") || rawPk.startsWith("0X") ? rawPk : `0x${rawPk}`;
    if (!/^0x[0-9a-fA-F]{64}$/.test(pk)) return null;
    return privateKeyToAccount(pk as Hex);
}

/**
 * Server Relayer (Option 2): Simulates, broadcasts, and confirms `settlePool`
 * on the active Base chain before emitting bounded on-chain mission progress.
 */
export async function relaySettlePool(args: {
    poolId: Hex;
    payoutPlan: PayoutEntry[];
    deadline: bigint;
    nonce: bigint;
    hostSig: Hex;
    edgeSig: Hex;
    winnerAddresses?: Address[];
    participants?: Address[];
}): Promise<Hex | null> {
    const pool = matchPoolAddress();
    const account = getRelayerAccount();
    if (!pool || !account) {
        console.warn("[poolRelayer] MatchPool or relayer account not configured; skipping auto-settle");
        return null;
    }

    try {
        const chain = viemChainFor(ACTIVE_CHAIN_ID);
        const rpc = verifyRpcUrl(ACTIVE_CHAIN_ID) || undefined;
        const publicClient = createPublicClient({ chain, transport: http(rpc) });
        const walletClient = createWalletClient({ account, chain, transport: http(rpc) });

        const contractArgs = [
            args.poolId,
            args.payoutPlan.map((p) => ({ addr: p.addr, amount: p.amount })),
            args.deadline,
            args.nonce,
            args.hostSig,
            args.edgeSig,
        ] as const;

        // Pre-flight simulation prevents relayer gas drain from invalid/stale signatures.
        const { request } = await publicClient.simulateContract({
            account,
            address: pool,
            abi: MATCH_POOL_ABI,
            functionName: "settlePool",
            args: contractArgs,
        });

        const tx = await walletClient.writeContract(request);
        const receipt = await publicClient.waitForTransactionReceipt({
            hash: tx,
            confirmations: 1,
            timeout: 30_000,
        });

        if (receipt.status !== "success") {
            console.error(`[poolRelayer] settlePool tx reverted: ${tx}`);
            return null;
        }

        console.info(`[poolRelayer] auto-settled pool ${args.poolId} in tx ${tx}`);

        // Derive winners strictly from the confirmed payoutPlan (never trust unbounded caller arrays).
        const verifiedWinners = [...new Set(args.payoutPlan.filter((p) => p.amount > BigInt(0)).map((p) => p.addr))].slice(0, 4);
        for (const w of verifiedWinners) {
            void reportProgress(w, "daily_win_1", 1);
            void reportProgress(w, "weekly_win_3", 1);
        }

        const boundedParticipants = [...new Set((args.participants ?? verifiedWinners))].slice(0, 4);
        for (const p of boundedParticipants) {
            void reportProgress(p, "daily_play_3", 1);
            void reportProgress(p, "weekly_play_10", 1);
        }

        return tx;
    } catch (err: unknown) {
        console.error("[poolRelayer] failed to auto-settle pool:", err);
        return null;
    }
}
