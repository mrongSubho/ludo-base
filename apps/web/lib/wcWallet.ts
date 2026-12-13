"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- WalletKit wire types; typed burn-down */

/**
 * W5 — Ludo as WalletConnect **wallet** (SMART_WALLET_PLANNING §5.7).
 * Pair with wc: URI from a third-party dapp; approve session + requests
 * (no auto-approve). Sign via usePlayerSigner (player / CDP smart).
 */

import { WalletKit } from "@reown/walletkit";
import { Core } from "@walletconnect/core";
import { CANONICAL_APP_URL } from "@3077/client/appUrl";
import { getPublicEnv } from "@3077/protocol/env";
import {
    WC_ALLOWED_CHAINS,
    WC_DENIED_METHODS,
    WC_BASE_METHODS,
    buildApproveSession,
    isAllowedChain,
    parsePersonalSignParams,
    decodeSignMessage,
    isUnlimitedOrHighRiskCalldata,
} from "@3077/web3/wcPolicy";

export {
    WC_ALLOWED_CHAINS,
    WC_DENIED_METHODS,
    WC_BASE_METHODS,
    buildApproveSession,
    isAllowedChain,
    parsePersonalSignParams,
    decodeSignMessage,
    isUnlimitedOrHighRiskCalldata,
};

export const WC_WALLET_METADATA = {
    name: "Ludo 3077",
    description: "Ludo 3077 — The Onchain Arena",
    url: typeof window !== "undefined" ? window.location.origin : CANONICAL_APP_URL,
    icons: [typeof window !== "undefined" ? `${window.location.origin}/ludo-base-logo.svg` : ""],
};

let kitPromise: Promise<any> | null = null;

export function getWalletConnectProjectId(): string {
    return getPublicEnv("WC_PROJECT_ID") || "";
}

/** WalletKit instance (typed loosely — SDK ships mixed ICore versions). */
export async function getWalletKit(): Promise<any> {
    if (!kitPromise) {
        const projectId = getWalletConnectProjectId();
        if (!projectId) {
            throw new Error("NEXT_PUBLIC_WC_PROJECT_ID is not set");
        }
        kitPromise = (async () => {
            const core = new (Core as any)({ projectId });
            return WalletKit.init({
                core,
                metadata: WC_WALLET_METADATA,
            });
        })();
    }
    return kitPromise;
}

export type PendingProposal = {
    id: number;
    proposerName: string;
    proposerUrl: string;
    requiredChains: string[];
    optionalChains: string[];
    requiredMethods: string[];
    optionalMethods: string[];
};

export type PendingRequest = {
    id: number;
    topic: string;
    method: string;
    params: any;
    chainId: string;
    peerName: string;
};

export function summarizeProposal(proposal: any): PendingProposal {
    const { id, params } = proposal;
    const proposer = params?.proposer?.metadata ?? {};
    const required = params?.requiredNamespaces ?? {};
    const optional = params?.optionalNamespaces ?? {};
    const requiredChains = Object.values(required).flatMap((n: any) => (n as any)?.chains ?? []);
    const optionalChains = Object.values(optional).flatMap((n: any) => (n as any)?.chains ?? []);
    const requiredMethods = Object.values(required).flatMap((n: any) => (n as any)?.methods ?? []);
    const optionalMethods = Object.values(optional).flatMap((n: any) => (n as any)?.methods ?? []);
    return {
        id,
        proposerName: proposer.name || "Unknown dapp",
        proposerUrl: proposer.url || "",
        requiredChains: [...new Set(requiredChains as string[])],
        optionalChains: [...new Set(optionalChains as string[])],
        requiredMethods: [...new Set(requiredMethods as string[])],
        optionalMethods: [...new Set(optionalMethods as string[])],
    };
}
