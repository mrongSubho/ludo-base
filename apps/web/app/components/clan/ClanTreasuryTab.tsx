"use client";

import React from "react";
import {
    LuArrowDownLeft,
    LuArrowUpRight,
    LuLandmark,
    LuPlus,
} from "react-icons/lu";
import Button from "../Button";
import { HudSectionLabel } from "../HudPrimitives";
import type { Clan, ClanTreasuryLedgerEntry } from "@3077/protocol/clan/types";

const TREASURY_PRESETS = [500, 1000, 5000, 10000] as const;

interface ClanTreasuryTabProps {
    clan: Clan;
    treasuryLedger: ClanTreasuryLedgerEntry[];
    isFundingTreasury: boolean;
    fundAmountInput: string;
    fundSubmitting: boolean;
    onToggleFunding: () => void;
    onFundAmountChange: (val: string) => void;
    onFundSubmit: (e: React.FormEvent) => void;
}

export function ClanTreasuryTab({
    clan,
    treasuryLedger,
    isFundingTreasury,
    fundAmountInput,
    fundSubmitting,
    onToggleFunding,
    onFundAmountChange,
    onFundSubmit,
}: ClanTreasuryTabProps) {
    return (
        <div className="space-y-4 text-ludo-xs font-mono">
            <div className="p-4 rounded-2xl bg-surface-panel border border-accent/35 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-accent-soft border border-accent/40 flex items-center justify-center text-accent shrink-0">
                        <LuLandmark className="w-5 h-5" />
                    </div>
                    <div>
                        <div className="text-ink-muted">Clan War Chest</div>
                        <div className="text-ludo-lg font-bold text-accent tabular-nums">
                            {Number(clan.treasury_balance).toLocaleString()} CHIPS
                        </div>
                    </div>
                </div>
                <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<LuPlus className="w-3.5 h-3.5" />}
                    onClick={onToggleFunding}
                    className="whitespace-nowrap"
                >
                    {isFundingTreasury ? "Close" : "Fund"}
                </Button>
            </div>

            {isFundingTreasury && (
                <form onSubmit={onFundSubmit} className="p-4 rounded-2xl bg-surface-recessed border border-accent/30 space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                        {TREASURY_PRESETS.map((preset) => (
                            <button
                                key={preset}
                                type="button"
                                onClick={() => onFundAmountChange(String(preset))}
                                className={`px-2.5 py-1 rounded-lg border font-bold ${
                                    Number(fundAmountInput) === preset
                                        ? "bg-accent-soft border-accent text-accent"
                                        : "bg-surface-panel border-line-soft text-ink-muted hover:text-ink-strong"
                                }`}
                            >
                                {preset.toLocaleString()}
                            </button>
                        ))}
                    </div>
                    <div className="flex gap-2">
                        <input
                            type="text"
                            inputMode="numeric"
                            value={fundAmountInput}
                            onChange={(e) => onFundAmountChange(e.target.value.replace(/[^0-9]/g, ""))}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            enterKeyHint="done"
                            className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-surface-panel border border-line-soft text-ink-strong focus:outline-none focus:border-accent/60"
                        />
                        <Button type="submit" variant="primary" size="sm" disabled={fundSubmitting}>
                            {fundSubmitting ? "Depositing..." : "Deposit"}
                        </Button>
                    </div>
                </form>
            )}

            <HudSectionLabel right={<span className="text-ludo-xs font-mono text-ink-faint">{treasuryLedger.length} entries</span>}>
                Treasury Ledger
            </HudSectionLabel>

            {treasuryLedger.length === 0 ? (
                <div className="p-6 rounded-2xl bg-surface-panel border border-line-soft text-ink-faint text-center">
                    No treasury transactions yet. Win clan wars or donate CHIPS to build your war chest.
                </div>
            ) : (
                <div className="space-y-2 max-h-[260px] overflow-y-auto no-scrollbar">
                    {treasuryLedger.map((entry) => {
                        const positive = Number(entry.amount) >= 0;
                        return (
                            <div
                                key={entry.id}
                                className="p-3 rounded-2xl bg-surface-panel border border-line-soft flex items-center justify-between gap-2.5"
                            >
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <div
                                        className={`w-8 h-8 rounded-xl flex items-center justify-center border shrink-0 ${
                                            positive
                                                ? "bg-positive/15 border-positive/35 text-positive"
                                                : "bg-negative/15 border-negative/35 text-negative"
                                        }`}
                                    >
                                        {positive ? (
                                            <LuArrowDownLeft className="w-4 h-4" />
                                        ) : (
                                            <LuArrowUpRight className="w-4 h-4" />
                                        )}
                                    </div>
                                    <div className="min-w-0">
                                        <div className="font-bold text-ink-strong uppercase truncate">
                                            {entry.reason.replace("_", " ")}
                                        </div>
                                        <div className="text-ink-faint truncate">
                                            {new Date(entry.created_at).toLocaleDateString()}{" "}
                                            {entry.ref ? `· ${entry.ref.slice(0, 16)}` : ""}
                                        </div>
                                    </div>
                                </div>
                                <span className={`font-bold shrink-0 tabular-nums ${positive ? "text-positive" : "text-negative"}`}>
                                    {positive ? "+" : ""}
                                    {Number(entry.amount).toLocaleString()} CHIPS
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
