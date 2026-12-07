/**
 * R3 / H1 — decode WalletConnect call payloads for informed consent.
 * SMART_WALLET_PLANNING §7b H1. Never auto-approve; show value-at-risk + risk flags.
 */

import { formatUnits, getAddress, toFunctionSelector, type Hex } from "viem";
import { isUnlimitedOrHighRiskCalldata } from "./wcWallet";

export type DecodedCall = {
    to: string;
    valueWei: bigint;
    valueEth: string;
    /** Human summary: "Send 1 ETH" | "approve USDC (unlimited)" | "joinPool" | "Contract call" */
    summary: string;
    function?: string;
    unlimitedApprove: boolean;
    risk?: string;
};

/** 1,000,000 USDC-scale (6 dec) threshold so high-value 6-dec approvals are always flagged. */
const HIGH_APPROVAL_THRESHOLD = BigInt("1000000") * BigInt(10) ** BigInt(6);

const ZERO = BigInt(0);

function safeBigInt(val: string | bigint | number | undefined): bigint {
    if (typeof val === "bigint") return val >= ZERO ? val : ZERO;
    if (typeof val === "number") return Number.isFinite(val) && val >= 0 ? BigInt(Math.trunc(val)) : ZERO;
    if (typeof val === "string") {
        const trimmed = val.trim();
        if (!trimmed || trimmed === "0x" || trimmed === "0X") return ZERO;
        try {
            const parsed = BigInt(trimmed);
            return parsed >= ZERO ? parsed : ZERO;
        } catch {
            return ZERO;
        }
    }
    return ZERO;
}

const JOIN_POOL_SEL = toFunctionSelector("joinPool(bytes32)").toLowerCase();
const CLAIM_MATCH_SEL = toFunctionSelector("claimMatch(bytes32)").toLowerCase();

const SELECTORS: Record<string, { name: string; decode: (data: Hex) => { summary: string; highRisk?: boolean } }> = {
    // transfer(address,uint256)
    "0xa9059cbb": {
        name: "transfer",
        decode: (data) => {
            if (data.length < 138) return { summary: "Transfer (malformed calldata)" };
            const to = getAddress(`0x${data.slice(34, 74)}`);
            const amount = BigInt(`0x${data.slice(74, 138)}`);
            return { summary: `Transfer to ${to.slice(0, 8)}… amount raw ${amount}` };
        },
    },
    // approve(address,uint256)
    "0x095ea7b3": {
        name: "approve",
        decode: (data) => {
            if (data.length < 138) return { summary: "Approve (malformed calldata)", highRisk: true };
            const spender = getAddress(`0x${data.slice(34, 74)}`);
            const amount = BigInt(`0x${data.slice(74, 138)}`);
            const unlimited = amount >= HIGH_APPROVAL_THRESHOLD;
            return {
                summary: `Approve ${spender.slice(0, 8)}… ${unlimited ? "UNLIMITED" : amount.toString()}`,
                highRisk: unlimited,
            };
        },
    },
    // increaseAllowance(address,uint256)
    "0x39509351": {
        name: "increaseAllowance",
        decode: (data) => {
            if (data.length < 138) return { summary: "Increase allowance (malformed calldata)", highRisk: true };
            const spender = getAddress(`0x${data.slice(34, 74)}`);
            const amount = BigInt(`0x${data.slice(74, 138)}`);
            const unlimited = amount >= HIGH_APPROVAL_THRESHOLD;
            return {
                summary: `Increase allowance for ${spender.slice(0, 8)}… ${unlimited ? "UNLIMITED" : amount.toString()}`,
                highRisk: unlimited,
            };
        },
    },
    // setApprovalForAll(address,bool)
    "0xa22cb465": {
        name: "setApprovalForAll",
        decode: (data) => {
            if (data.length < 138) return { summary: "Set approval for all NFTs", highRisk: true };
            const operator = getAddress(`0x${data.slice(34, 74)}`);
            const approved = BigInt(`0x${data.slice(74, 138)}`) !== ZERO;
            return {
                summary: `${approved ? "Grant" : "Revoke"} ALL-NFT operator ${operator.slice(0, 8)}…`,
                highRisk: approved,
            };
        },
    },
    // permit(address,address,uint256,uint256,uint8,bytes32,bytes32)
    "0xd505accf": {
        name: "permit",
        decode: () => ({
            summary: "ERC-2612 Permit token approval",
            highRisk: true,
        }),
    },
    [JOIN_POOL_SEL]: {
        name: "joinPool",
        decode: () => ({ summary: "Join match pool (entry fee pulled per contract)" }),
    },
    [CLAIM_MATCH_SEL]: {
        name: "claimMatch",
        decode: () => ({ summary: "Claim match prize" }),
    },
};

export function decodeCall(call: {
    to?: string;
    value?: string | bigint | number;
    data?: string;
}): DecodedCall {
    const to = call.to || "—";
    const valueWei = safeBigInt(call.value);
    const rawData = typeof call.data === "string" && call.data.startsWith("0x") ? call.data : "0x";
    const data = rawData as Hex;
    const selector = data.slice(0, 10).toLowerCase();
    const risk = isUnlimitedOrHighRiskCalldata(data);
    const known = SELECTORS[selector];

    let summary: string;
    let fn: string | undefined;
    let highRisk = risk.unlimitedApprove;

    if (data === "0x" || data.length < 10) {
        summary = valueWei > ZERO ? `Send ${formatUnits(valueWei, 18)} ETH` : "Native transfer";
    } else if (known) {
        fn = known.name;
        try {
            const decoded = known.decode(data);
            summary = decoded.summary;
            if (decoded.highRisk) highRisk = true;
        } catch {
            summary = `Contract call ${known.name} (unparseable args)`;
            highRisk = true;
        }
        if (highRisk) summary += " · HIGH RISK APPROVAL";
    } else {
        fn = selector;
        summary = `Contract call ${selector}`;
    }

    return {
        to,
        valueWei,
        valueEth: formatUnits(valueWei, 18),
        summary,
        function: fn,
        unlimitedApprove: highRisk,
        risk: highRisk
            ? "High-risk / unlimited token or NFT approval — dapp can move your balance. Reject unless you trust it."
            : undefined,
    };
}

export function decodeCallsList(
    calls: Array<{ to?: string; value?: string | bigint; data?: string }>,
): { decoded: DecodedCall[]; valueAtRiskEth: string; unlimited: boolean } {
    const decoded = calls.map(decodeCall);
    const total = decoded.reduce((s, c) => s + c.valueWei, BigInt(0));
    return {
        decoded,
        valueAtRiskEth: formatUnits(total, 18),
        unlimited: decoded.some((c) => c.unlimitedApprove),
    };
}

export function extractCalls(params: unknown): Array<{ to?: string; value?: string | bigint; data?: string }> {
    if (Array.isArray(params)) {
        const first = params[0];
        // T3-B1: EIP-5792 wallet_sendCalls passes [{ version, chainId, from, calls: [...] }].
        // Unwrap nested `.calls` BEFORE falling back to single-tx `to` detection.
        if (first && typeof first === "object" && Array.isArray((first as { calls?: unknown }).calls)) {
            return (first as { calls: Array<{ to?: string; value?: string | bigint; data?: string }> }).calls;
        }
        // eth_sendTransaction: [tx]
        if (first && typeof first === "object" && "to" in (first as object)) {
            return [first as { to?: string; value?: string | bigint; data?: string }];
        }
        if (Array.isArray(first)) {
            return first as Array<{ to?: string; value?: string | bigint; data?: string }>;
        }
        return params as Array<{ to?: string; value?: string | bigint; data?: string }>;
    }
    if (params && typeof params === "object") {
        const p = params as { calls?: Array<{ to?: string; value?: string | bigint; data?: string }> };
        if (Array.isArray(p.calls)) return p.calls;
    }
    return [];
}
