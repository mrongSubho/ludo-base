"use client";

import React, { useMemo, useState } from "react";
import { useReadContract } from "wagmi";
import { ACTIVE_CHAIN_ID } from "@3077/web3/chains";
import { CHIPS_ERC20_ABI, chipsAddress, matchPoolAddress, formatChips, shortHex } from "@3077/web3/chips";
import { useCurrentUser } from "@/hooks/useCurrentUser";

/**
 * Burn / supply explorer — dual-theme (daybreak porcelain / retro night).
 *
 * Paint used to come from `useIsDaybreak()` + a body.classList MutationObserver
 * feeding inline hex ternaries (UI_DESIGN_AUDIT P0-3) whose values had already
 * drifted from the CSS tokens. It is now a static table of custom-property
 * references: each theme block owns the resolved value, so the feed follows the
 * theme through the cascade — no JS branching, no second render, no observer.
 * The `color-mix(...)` entries are the 10-12% washes that used to be hardcoded
 * per theme; mixing from the semantic colour keeps them in lockstep with it.
 */
const BURN_PAINT = {
    ink: "var(--ink-strong)",
    muted: "var(--ink-muted)",
    faint: "var(--ink-faint)",
    card: "var(--surface-recessed)",
    line: "var(--line-soft)",
    blue: "var(--accent)",
    blueSoft: "var(--accent-soft)",
    red: "var(--negative)",
    redSoft: "color-mix(in srgb, var(--negative) 12%, transparent)",
    amber: "var(--warn)",
    amberSoft: "color-mix(in srgb, var(--warn) 12%, transparent)",
} as const;

type BurnPaint = typeof BURN_PAINT;

function SectionLabel({ children, p }: { children: React.ReactNode; p: BurnPaint }) {
    return (
        <div className="flex items-center gap-2.5 mb-2">
            <span
                className="px-2 py-0.5 rounded-md text-ludo-xs font-bold label-chrome tracking-[0.18em] font-mono uppercase"
                style={{ background: p.blueSoft, color: p.blue, border: `1px solid ${p.line}` }}
            >
                {children}
            </span>
            <div className="flex-1 h-px" style={{ background: p.line }} />
        </div>
    );
}

function MetricRow({
    label,
    value,
    hint,
    icon,
    iconBg,
    iconColor,
    p,
    last,
}: {
    label: string;
    value: string;
    hint?: string;
    icon?: React.ReactNode;
    iconBg?: string;
    iconColor?: string;
    p: BurnPaint;
    last?: boolean;
}) {
    return (
        <div
            className="flex items-center gap-3 p-3.5"
            style={{ borderBottom: last ? "none" : `1px solid ${p.line}` }}
        >
            {icon != null && (
                <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-ludo-md font-bold"
                    style={{ background: iconBg ?? p.blueSoft, color: iconColor ?? p.blue }}
                >
                    {icon}
                </div>
            )}
            <div className="flex-1 min-w-0">
                <div className="text-ludo-md font-bold truncate" style={{ color: p.ink }}>
                    {label}
                </div>
                {hint && (
                    <div className="text-ludo-xs font-bold font-mono truncate mt-0.5" style={{ color: p.faint }}>
                        {hint}
                    </div>
                )}
            </div>
            <div
                className="text-ludo-lg font-bold label-chrome tabular-nums shrink-0 text-right"
                style={{ color: p.ink, maxWidth: "42%" }}
            >
                <span className="block truncate">{value}</span>
            </div>
        </div>
    );
}

function ContractRow({
    label,
    address,
    href,
    p,
    last,
}: {
    label: string;
    address: string | undefined;
    href: string | null;
    p: BurnPaint;
    last?: boolean;
}) {
    const [copied, setCopied] = useState(false);

    const handleCopy = async () => {
        if (!address) return;
        try {
            await navigator.clipboard.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
        } catch {
            /* ignore clipboard errors */
        }
    };

    return (
        <div
            className="flex items-center gap-3 p-3.5"
            style={{ borderBottom: last ? "none" : `1px solid ${p.line}` }}
        >
            <div
                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                style={{ background: p.blueSoft, color: p.blue }}
                aria-hidden="true"
            >
                <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 2 4 7v10l8 5 8-5V7l-8-5Z" />
                    <path d="M12 22V12" />
                    <path d="m20 7-8 5-8-5" />
                </svg>
            </div>
            <div className="flex-1 min-w-0">
                <div className="text-ludo-md font-bold truncate" style={{ color: p.ink }}>
                    {label}
                </div>
                <div className="text-ludo-xs font-bold font-mono truncate mt-0.5" style={{ color: p.faint }}>
                    {address ? shortHex(address) : "Not configured"}
                </div>
            </div>
            {address && (
                <div className="flex items-center gap-1.5 shrink-0">
                    <button
                        type="button"
                        onClick={() => void handleCopy()}
                        aria-label={`Copy ${label} contract address`}
                        className="px-2 py-1 rounded-lg border border-line-soft bg-surface-panel text-ludo-xs font-mono font-bold text-ink-muted hover:text-ink-strong hover:border-line-strong transition-colors cursor-pointer"
                    >
                        {copied ? "Copied" : "Copy"}
                    </button>
                    {href && (
                        <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${label} on BaseScan`}
                            className="px-2 py-1 rounded-lg border border-accent/35 bg-accent-soft text-ludo-xs font-mono font-bold text-accent hover:brightness-110 transition-all"
                        >
                            Scan
                        </a>
                    )}
                </div>
            )}
        </div>
    );
}

function Card({ children, p }: { children: React.ReactNode; p: BurnPaint }) {
    return (
        <div
            className="rounded-2xl overflow-hidden"
            style={{ background: p.card, border: `1px solid ${p.line}` }}
        >
            {children}
        </div>
    );
}

/** Burn / supply explorer — dual-theme (daybreak porcelain / retro night). */
export function BurnFeed() {
    const p = BURN_PAINT;
    const { address: rawAddress, isGuest } = useCurrentUser();
    const address = !isGuest && rawAddress && rawAddress.startsWith("0x")
        ? (rawAddress as `0x${string}`)
        : undefined;
    const chips = chipsAddress();
    const pool = matchPoolAddress();

    const { data: totalSupply, isLoading: supplyLoading, isError: supplyError } = useReadContract({
        address: chips,
        abi: CHIPS_ERC20_ABI,
        functionName: "totalSupply",
        chainId: ACTIVE_CHAIN_ID,
        query: { enabled: Boolean(chips) },
    });

    const { data: myBal, isLoading: balLoading, isError: balError } = useReadContract({
        address: chips,
        abi: CHIPS_ERC20_ABI,
        functionName: "balanceOf",
        args: address ? [address] : undefined,
        chainId: ACTIVE_CHAIN_ID,
        query: { enabled: Boolean(chips && address) },
    });

    const { data: burnInputs, isLoading: burnLoading, isError: burnError } = useReadContract({
        address: pool,
        abi: [
            {
                type: "function",
                name: "burnRatioInputs",
                stateMutability: "view",
                inputs: [],
                outputs: [
                    { name: "burned", type: "uint256" },
                    { name: "fees", type: "uint256" },
                ],
            },
        ],
        functionName: "burnRatioInputs",
        chainId: ACTIVE_CHAIN_ID,
        query: { enabled: Boolean(pool) },
    });

    const burned = burnInputs?.[0];
    const fees = burnInputs?.[1];
    const hasReadError = supplyError || balError || burnError;

    const explorer = useMemo(
        () => (ACTIVE_CHAIN_ID === 8453 ? "https://basescan.org" : "https://sepolia.basescan.org"),
        [],
    );

    const fmtMetric = (val: bigint | undefined, loading: boolean) =>
        val != null ? formatChips(val) : loading ? "…" : "—";

    return (
        <div className="flex flex-col gap-4">
            <section>
                <SectionLabel p={p}>Supply</SectionLabel>
                <Card p={p}>
                    <MetricRow
                        p={p}
                        icon={
                            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M18 6H7l5 6-5 6h11" />
                            </svg>
                        }
                        label="Total supply"
                        value={fmtMetric(totalSupply as bigint | undefined, supplyLoading)}
                        hint="B20 CHIPS"
                    />
                    <MetricRow
                        p={p}
                        last
                        icon={
                            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <circle cx="12" cy="12" r="9" />
                                <circle cx="12" cy="12" r="3" />
                            </svg>
                        }
                        label="Your balance"
                        value={address ? fmtMetric(myBal as bigint | undefined, balLoading) : "—"}
                        hint={address ? shortHex(address) : "not connected"}
                    />
                </Card>
            </section>

            <section>
                <SectionLabel p={p}>Sinks</SectionLabel>
                <Card p={p}>
                    <MetricRow
                        p={p}
                        icon={
                            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M12 5v14M6 13l6 6 6-6" />
                            </svg>
                        }
                        iconBg={p.redSoft}
                        iconColor={p.red}
                        label="Burned (MatchPool)"
                        value={fmtMetric(burned, burnLoading)}
                        hint="match:burn · market:burn"
                    />
                    <MetricRow
                        p={p}
                        last
                        icon={
                            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M7 7h11l-3-3M17 17H6l3 3" />
                            </svg>
                        }
                        iconBg={p.amberSoft}
                        iconColor={p.amber}
                        label="Protocol fees routed"
                        value={fmtMetric(fees, burnLoading)}
                        hint="match:fee"
                    />
                </Card>
            </section>

            <section>
                <SectionLabel p={p}>Contracts</SectionLabel>
                <Card p={p}>
                    <ContractRow
                        p={p}
                        label="Token"
                        address={chips}
                        href={chips ? `${explorer}/token/${chips}` : null}
                    />
                    <ContractRow
                        p={p}
                        last
                        label="MatchPool"
                        address={pool}
                        href={pool ? `${explorer}/address/${pool}` : null}
                    />
                </Card>
            </section>

            {hasReadError && (
                <p className="text-ludo-xs font-bold px-1" style={{ color: p.amber }} role="status">
                    Live chain read temporarily unavailable — values will refresh automatically.
                </p>
            )}

            {!chips && (
                <p className="text-ludo-sm font-bold px-1" style={{ color: p.amber }}>
                    Set NEXT_PUBLIC_CHIPS_ADDRESS to load live data.
                </p>
            )}

            <p className="text-ludo-xs font-bold leading-relaxed px-1" style={{ color: p.faint }}>
                Burn tags: match:burn · market:burn · forge:burn · vanity:burn · pass:burn ·
                tour:forfeit · match:abandon · boost:burn · treasury:bb.
            </p>
        </div>
    );
}

export default BurnFeed;
