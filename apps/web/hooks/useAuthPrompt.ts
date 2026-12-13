"use client";

import { useSyncExternalStore } from "react";
import type { PreflightTelemetry } from "@3077/web3/txSimulator";

export type AuthPromptContext =
    | "general"
    | "quick-match"
    | "teamup"
    | "messaging"
    | "social"
    | "marketplace"
    | "missions"
    | "betting"
    | "mission-claim"
    | "sync-matches"
    | "pool-join"
    | "pool-settle"
    | "pool-claim"
    | "token-send"
    | "merkle-claim"
    | "contract-call"
    | "clan-claim"
    | "clan-batch-claim"
    | "clan-create"
    | "clan-war-buyin"
    | "clan-treasury-fund"
    | "clan-rename"
    | "vault-deposit"
    | "vault-claim";

export type PromptMode = "signature" | "transaction";

export interface AuthPromptOptions {
    context?: AuthPromptContext;
    mode?: PromptMode;
    title?: string;
    badgeText?: string;
    statusText?: string;
    networkText?: string;
    explanationText?: string;
    cancelLabel?: string;
    telemetry?: PreflightTelemetry;
    onCancel?: () => void;
}

export interface AuthPromptState {
    isOpen: boolean;
    mode: PromptMode;
    title: string;
    badgeText: string;
    statusText: string;
    networkText?: string;
    explanationText?: string;
    cancelLabel?: string;
    telemetry?: PreflightTelemetry;
    onCancel?: () => void;
}

export const CONTEXT_PRESETS: Record<
    AuthPromptContext,
    {
        mode: PromptMode;
        title: string;
        badgeText: string;
        statusText: string;
        networkText?: string;
        explanationText?: string;
        cancelLabel?: string;
    }
> = {
    general: {
        mode: "signature",
        title: "WALLET SIGN-IN REQUIRED",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve the sign-in request in your wallet to proceed. No gas fee required.",
        explanationText: "Zero gas fee. Sign-in only proves wallet ownership.",
        cancelLabel: "Return to Lobby",
    },
    "quick-match": {
        mode: "signature",
        title: "MATCHMAKING SIGN-IN",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve the sign-in request in your wallet to search for online opponents.",
        explanationText: "Zero gas fee. Cryptographically establishes your match queue ticket.",
        cancelLabel: "Cancel Matchmaking",
    },
    teamup: {
        mode: "signature",
        title: "TEAM UP SIGN-IN",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve the sign-in request in your wallet to host or join multiplayer parties.",
        explanationText: "Zero gas fee. Validates party membership credentials.",
        cancelLabel: "Cancel",
    },
    messaging: {
        mode: "signature",
        title: "MESSAGING SIGN-IN",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve the sign-in request in your wallet to decrypt and send end-to-end encrypted messages.",
        explanationText: "Zero gas fee. Generates local ECDH session key.",
        cancelLabel: "Dismiss",
    },
    social: {
        mode: "signature",
        title: "SOCIAL ACTION SIGN-IN",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve the sign-in request in your wallet to update friends or send pokes.",
        explanationText: "Zero gas fee. Authenticates friendship updates.",
        cancelLabel: "Dismiss",
    },
    marketplace: {
        mode: "signature",
        title: "CUSTOMIZATION SIGN-IN",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve sign-in in your wallet to save your equipped board style and token skins.",
        explanationText: "Zero gas fee. Persists visual skin preferences to profile.",
        cancelLabel: "Dismiss",
    },
    missions: {
        mode: "signature",
        title: "CLAIM REWARD SIGN-IN",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve sign-in in your wallet to generate and verify your mission claim voucher.",
        explanationText: "Zero gas fee. Prepares voucher credentials.",
        cancelLabel: "Cancel",
    },
    betting: {
        mode: "signature",
        title: "SPECTATOR BETTING SIGN-IN",
        badgeText: "Awaiting Signature",
        statusText:
            "Please approve sign-in in your wallet to register your live match prediction.",
        explanationText: "Zero gas fee. Registers prediction slip.",
        cancelLabel: "Cancel",
    },
    "mission-claim": {
        mode: "transaction",
        title: "CLAIM MISSION REWARD",
        badgeText: "Awaiting Confirmation",
        statusText:
            "Approve the transaction in your wallet to claim your CHIPS reward directly on-chain.",
        networkText: "Base Sepolia (84532)",
        explanationText:
            "Calling claimMission on MissionSystem. CHIPS are sent straight to your wallet upon confirmation.",
        cancelLabel: "Cancel Claim",
    },
    "sync-matches": {
        mode: "transaction",
        title: "SYNC MATCHES ON-CHAIN",
        badgeText: "Awaiting Confirmation",
        statusText:
            "Approve the batch-sync transaction in your wallet to record your matches onto the blockchain.",
        networkText: "Base Sepolia (84532)",
        explanationText:
            "Batch writes signed match attestations to MissionSystem. Progress counts towards daily & weekly missions.",
        cancelLabel: "Cancel Sync",
    },
    "pool-join": {
        mode: "transaction",
        title: "ENTER RANKED POOL",
        badgeText: "Awaiting Confirmation",
        statusText:
            "Approve the entry fee transaction in your wallet to enter the ranked match pool.",
        networkText: "Base Sepolia (84532)",
        explanationText:
            "Tokens are deposited into the MatchPool contract and held until match resolution.",
        cancelLabel: "Cancel",
    },
    "pool-settle": {
        mode: "transaction",
        title: "SETTLE MATCH POOL",
        badgeText: "Awaiting Confirmation",
        statusText:
            "Approve the settlement transaction in your wallet to distribute winnings according to the verified match outcome.",
        networkText: "Base Sepolia (84532)",
        explanationText:
            "Payouts are cryptographically validated against signed server match proofs.",
        cancelLabel: "Cancel",
    },
    "pool-claim": {
        mode: "transaction",
        title: "CLAIM POOL WINNINGS",
        badgeText: "Awaiting Confirmation",
        statusText:
            "Approve the withdrawal transaction in your wallet to transfer your winnings into your personal wallet.",
        networkText: "Base Sepolia (84532)",
        explanationText:
            "Contract directly transfers accumulated pool rewards to your wallet.",
        cancelLabel: "Cancel",
    },
    "token-send": {
        mode: "transaction",
        title: "SEND CHIPS",
        badgeText: "Awaiting Confirmation",
        statusText:
            "Approve the token transfer in your wallet to send CHIPS to the recipient address.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Standard ERC-20 transfer with memo on Base.",
        cancelLabel: "Cancel Send",
    },
    "merkle-claim": {
        mode: "transaction",
        title: "CLAIM SEASON REWARD",
        badgeText: "Awaiting Confirmation",
        statusText:
            "Approve the claim transaction in your wallet to verify your Merkle proof and claim season tokens.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Verified against the season Merkle root.",
        cancelLabel: "Cancel",
    },
    "contract-call": {
        mode: "transaction",
        title: "ON-CHAIN TRANSACTION",
        badgeText: "Awaiting Confirmation",
        statusText: "Please approve the contract interaction in your wallet to proceed.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Standard network gas fee applies on Base.",
        cancelLabel: "Cancel",
    },
    "clan-claim": {
        mode: "transaction",
        title: "CLAIM CLAN REWARD",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve the voucher claim in your wallet to withdraw your war rewards or refunded stakes.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Calling claimWithVoucher on ClanClaim. Escrowed CHIPS are transferred to your wallet.",
        cancelLabel: "Cancel Claim",
    },
    "clan-batch-claim": {
        mode: "transaction",
        title: "BATCH CLAIM CLAN REWARDS",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve the multi-voucher batch transaction in your wallet to claim all available clan rewards.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Calling claimBatch on ClanClaim contract. Gas optimized pull claim.",
        cancelLabel: "Cancel Claims",
    },
    "clan-create": {
        mode: "transaction",
        title: "FORGE CLAN",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve the 10,000 CHIPS creation fee transfer in your wallet to forge your clan.",
        networkText: "Base Sepolia (84532)",
        explanationText: "10,000 CHIPS creation fee transferred directly to protocol treasury on Base Sepolia.",
        cancelLabel: "Cancel Creation",
    },
    "clan-war-buyin": {
        mode: "transaction",
        title: "LOCK WAR STAKE",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve your CHIPS war stake deposit into ClanClaim escrow on Base Sepolia.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Stakes are held non-custodially by ClanClaim and released via pull-claim on win or cancellation.",
        cancelLabel: "Cancel Stake",
    },
    "clan-treasury-fund": {
        mode: "transaction",
        title: "FUND CLAN TREASURY",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve your CHIPS deposit into your Clan Treasury on Base Sepolia.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Funds are held non-custodially by ClanClaim for clan war subsidies and grants.",
        cancelLabel: "Cancel Deposit",
    },
    "clan-rename": {
        mode: "transaction",
        title: "REBRAND CLAN",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve the escalating CHIPS rebrand fee transfer in your wallet to rename your clan.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Escalating CHIPS rebrand fee (2k -> 3k -> 5k...) transferred directly to protocol treasury on Base Sepolia.",
        cancelLabel: "Cancel Rebrand",
    },
    "vault-deposit": {
        mode: "transaction",
        title: "TOP UP MATCH VAULT",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve CHIPS deposit into your reusable Arena Match Vault on Base Sepolia.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Funds stay in your Match Vault across cancelled searches & rooms with 0 repeat gas.",
        cancelLabel: "Cancel Top-Up",
    },
    "vault-claim": {
        mode: "transaction",
        title: "CLAIM / WITHDRAW CHIPS",
        badgeText: "Awaiting Confirmation",
        statusText: "Approve the transaction in your wallet to withdraw CHIPS from ArenaVault.",
        networkText: "Base Sepolia (84532)",
        explanationText: "Non-custodial EIP-712 pull claim directly to your wallet. User pays Base Sepolia gas.",
        cancelLabel: "Cancel Claim",
    },
};

let currentPromptId = 0;

let currentState: AuthPromptState = {
    isOpen: false,
    mode: "signature",
    title: CONTEXT_PRESETS.general.title,
    badgeText: CONTEXT_PRESETS.general.badgeText,
    statusText: CONTEXT_PRESETS.general.statusText,
    networkText: CONTEXT_PRESETS.general.networkText,
    explanationText: CONTEXT_PRESETS.general.explanationText,
    cancelLabel: CONTEXT_PRESETS.general.cancelLabel,
    telemetry: undefined,
};

const listeners = new Set<() => void>();

function emit() {
    listeners.forEach((l) => l());
}

/**
 * Activates the system-wide SignWaitModal with contextual copy.
 * Returns a cleanup function that automatically closes the modal.
 */
export function showAuthPrompt(opts?: AuthPromptOptions): () => void {
    const id = ++currentPromptId;
    const preset = CONTEXT_PRESETS[opts?.context || "general"];
    const mode = opts?.mode || preset.mode || "signature";
    currentState = {
        isOpen: true,
        mode,
        title: opts?.title || preset.title,
        badgeText: opts?.badgeText || preset.badgeText,
        statusText: opts?.statusText || preset.statusText,
        networkText: opts?.networkText || preset.networkText,
        explanationText: opts?.explanationText || preset.explanationText,
        cancelLabel: opts?.cancelLabel || preset.cancelLabel,
        telemetry: opts?.telemetry,
        onCancel: opts?.onCancel,
    };
    emit();

    return () => {
        if (currentPromptId === id) {
            hideAuthPrompt();
        }
    };
}

/**
 * Activates the system-wide modal in transaction mode for on-chain contract interactions.
 * Returns a cleanup function that automatically closes the modal.
 */
export function showTxPrompt(opts: AuthPromptOptions): () => void {
    return showAuthPrompt({
        ...opts,
        mode: "transaction",
        badgeText: opts.badgeText || "Awaiting Confirmation",
        cancelLabel: opts.cancelLabel || "Cancel Transaction",
    });
}

/**
 * Dismisses the system-wide modal.
 */
export function hideAuthPrompt(): void {
    if (!currentState.isOpen) return;
    currentState = {
        ...currentState,
        isOpen: false,
        telemetry: undefined,
        onCancel: undefined,
    };
    emit();
}

/**
 * Updates status text and badge on the active modal while in-flight.
 */
export function updateAuthPromptStatus(statusText: string, badgeText?: string): void {
    if (!currentState.isOpen) return;
    currentState = {
        ...currentState,
        statusText,
        badgeText: badgeText || currentState.badgeText,
    };
    emit();
}

/**
 * Updates or streams pre-flight simulation telemetry into the active modal.
 */
export function updateAuthPromptTelemetry(telemetry?: PreflightTelemetry): void {
    if (!currentState.isOpen) return;
    currentState = {
        ...currentState,
        telemetry,
    };
    emit();
}

/**
 * Called when the user clicks 'Return to Lobby' / 'Cancel' on the modal.
 */
export function cancelAuthPrompt(): void {
    if (!currentState.isOpen) return;
    const cancelFn = currentState.onCancel;
    hideAuthPrompt();
    cancelFn?.();
}

/**
 * Returns whether any auth prompt is currently open.
 */
export function isAuthPromptOpen(): boolean {
    return currentState.isOpen;
}

/**
 * Returns a snapshot of the current auth prompt state.
 */
export function getAuthPromptState(): AuthPromptState {
    return currentState;
}

/**
 * React hook to subscribe to the global auth prompt state.
 */
export function useAuthPrompt(): AuthPromptState {
    return useSyncExternalStore(
        (fn) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        () => currentState,
        () => currentState,
    );
}
