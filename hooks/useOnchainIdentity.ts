"use client";

import { useQuery } from "@tanstack/react-query";
import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";

const ensPublicClient = createPublicClient({
    chain: mainnet,
    transport: http(),
});

export interface OnchainIdentity {
    name: string | null;
    avatar: string | null;
}

/**
 * Wave 9.1 — Lightweight viem ENS/Basename identity lookup replacing
 * `@coinbase/onchainkit/identity`. Only executes when `enabled` is true
 * (i.e. both Farcaster SDK and Neynar returned no profile).
 */
export function useOnchainIdentity(
    address: `0x${string}` | undefined,
    enabled: boolean,
) {
    return useQuery<OnchainIdentity>({
        queryKey: ["onchain-identity", address?.toLowerCase() ?? ""],
        enabled: Boolean(enabled && address),
        staleTime: 24 * 60 * 60 * 1000,
        gcTime: 24 * 60 * 60 * 1000,
        retry: 0,
        queryFn: async () => {
            if (!address) return { name: null, avatar: null };
            try {
                const name = await ensPublicClient.getEnsName({ address });
                if (!name) return { name: null, avatar: null };
                let avatar: string | null = null;
                try {
                    avatar = await ensPublicClient.getEnsAvatar({ name: normalize(name) });
                } catch {
                    avatar = null;
                }
                return { name, avatar };
            } catch {
                return { name: null, avatar: null };
            }
        },
    });
}
