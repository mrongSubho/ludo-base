"use client";

import React from "react";
import {
    LuChevronRight,
    LuEye,
    LuLock,
    LuPlus,
    LuSearch,
    LuSparkles,
    LuTrophy,
    LuUsers,
    LuX,
} from "react-icons/lu";
import Button from "../Button";
import Chip from "../Chip";
import { ClanCrestBadge } from "../ClanCrestBadge";
import { HudSectionLabel } from "../HudPrimitives";
import { SessionAuthBanner } from "../SessionAuthBanner";
import { ThinkingOrb } from "../ThinkingOrb";
import type { Clan } from "@3077/protocol/clan/types";

const DIVISIONS = ["All", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Master"] as const;

const DIVISION_BEAM: Record<string, string> = {
    Master: "bg-warn",
    Diamond: "bg-accent",
    Platinum: "bg-accent/70",
    Gold: "bg-warn/85",
    Silver: "bg-ink-muted",
    Bronze: "bg-warn/55",
};

interface ClanDiscoverViewProps {
    searchQuery: string;
    onSearchQueryChange: (q: string) => void;
    divisionFilter: string;
    onDivisionFilterChange: (div: string) => void;
    isSearching: boolean;
    discoveredClans: Clan[];
    joiningClanId: string | null;
    onOpenCreateClan: () => void;
    onScoutClan: (clanId: string) => void;
    onJoinClan: (clanId: string) => void;
}

export function ClanDiscoverView({
    searchQuery,
    onSearchQueryChange,
    divisionFilter,
    onDivisionFilterChange,
    isSearching,
    discoveredClans,
    joiningClanId,
    onOpenCreateClan,
    onScoutClan,
    onJoinClan,
}: ClanDiscoverViewProps) {
    return (
        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar p-5 space-y-4 relative z-10">
            <SessionAuthBanner />
            {/* Forge Hero Card */}
            <div className="p-4 rounded-2xl bg-surface-panel border border-accent/35 flex items-center justify-between gap-3 shadow-[0_0_24px_color-mix(in_srgb,var(--accent)_8%,transparent)]">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-accent-soft border border-accent/40 flex items-center justify-center text-accent shrink-0">
                        <LuSparkles className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                        <div className="text-ludo-sm font-bold text-ink-strong truncate">
                            Launch Your Syndicate
                        </div>
                        <div className="text-ludo-xs font-mono text-ink-muted truncate">
                            10,000 CHIPS · Wars, Vaults &amp; 50 Seats
                        </div>
                    </div>
                </div>
                <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<LuPlus className="w-4 h-4" />}
                    onClick={onOpenCreateClan}
                    className="shrink-0 font-bold tracking-wider whitespace-nowrap"
                >
                    Forge
                </Button>
            </div>

            {/* Search + Division Filters */}
            <div className="space-y-2.5">
                <div className="flex items-center gap-2 bg-surface-recessed border border-line-soft rounded-xl px-3 h-10 focus-within:border-accent/60 transition-colors">
                    <LuSearch className="w-4 h-4 text-ink-faint shrink-0" />
                    <input
                        type="text"
                        placeholder="Search syndicates by name or tag..."
                        aria-label="Search syndicates by name or tag"
                        value={searchQuery}
                        onChange={(e) => onSearchQueryChange(e.target.value)}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="search"
                        className="flex-1 min-w-0 bg-transparent border-0 text-ink-strong placeholder:text-ink-faint text-ludo-sm focus:outline-none font-mono"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            onClick={() => onSearchQueryChange("")}
                            className="text-ink-muted hover:text-ink-strong"
                            aria-label="Clear search"
                        >
                            <LuX className="w-3.5 h-3.5" />
                        </button>
                    )}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {DIVISIONS.map((div) => (
                        <button
                            key={div}
                            type="button"
                            aria-pressed={divisionFilter === div}
                            onClick={() => onDivisionFilterChange(div)}
                            className={`px-2.5 py-1 rounded-lg font-mono text-ludo-xs font-bold border shrink-0 transition-colors cursor-pointer ${
                                divisionFilter === div
                                    ? "bg-accent-soft border-accent/60 text-accent"
                                    : "bg-surface-panel border-line-soft text-ink-muted hover:text-ink-strong"
                            }`}
                        >
                            {div}
                        </button>
                    ))}
                </div>
            </div>

            <HudSectionLabel right={<span className="text-ludo-xs font-mono text-ink-faint">{discoveredClans.length} found</span>}>
                Active Syndicates
            </HudSectionLabel>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {isSearching ? (
                    <div className="lg:col-span-2 py-12 flex flex-col items-center justify-center text-ink-muted gap-3">
                        <ThinkingOrb state="solving" size={32} tone="accent" label="Scanning on-chain syndicates" />
                        <span className="font-mono text-ludo-xs">Scanning On-Chain Syndicates...</span>
                    </div>
                ) : discoveredClans.length === 0 ? (
                    <div className="lg:col-span-2 py-10 text-center text-ink-faint font-mono text-ludo-sm rounded-2xl bg-surface-panel border border-line-soft">
                        No clans match your filter. Forge the first one!
                    </div>
                ) : (
                    discoveredClans.map((c) => {
                        const policyLabel =
                            c.join_policy === "open"
                                ? "OPEN"
                                : c.join_policy === "invite_only"
                                  ? "INVITE ONLY"
                                  : "REQUEST";
                        const policyStatus =
                            c.join_policy === "open"
                                ? "ok"
                                : c.join_policy === "invite_only"
                                  ? "off"
                                  : "warn";
                        const isInviteOnly = c.join_policy === "invite_only";
                        const beamClass = DIVISION_BEAM[c.division] ?? DIVISION_BEAM.Bronze;
                        return (
                            <div
                                key={c.id}
                                className="relative pl-4 pr-3.5 py-3.5 rounded-2xl bg-surface-panel border border-line-soft hover:border-accent/45 transition-all flex flex-col gap-2.5 overflow-hidden"
                            >
                                <div className={`absolute left-0 top-3 bottom-3 w-[3px] rounded-full ${beamClass}`} />

                                <div className="flex items-start justify-between gap-2">
                                    <button
                                        type="button"
                                        onClick={() => onScoutClan(c.id)}
                                        className="flex items-center gap-3 min-w-0 text-left group cursor-pointer"
                                    >
                                        <ClanCrestBadge crest={c.crest} tag={c.tag} size="md" />
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2">
                                                <span className="font-bold text-ink-strong text-ludo-md truncate group-hover:text-accent transition-colors">{c.name}</span>
                                                <span className="text-ludo-xs font-mono text-accent shrink-0">[{c.tag}]</span>
                                            </div>
                                            <div className="flex items-center gap-2 text-ludo-xs text-ink-muted font-mono mt-0.5">
                                                <span>LVL {c.level}</span>
                                                <span>•</span>
                                                <span>{c.division}</span>
                                                <span>•</span>
                                                <span className="inline-flex items-center gap-1">
                                                    <LuUsers className="w-3 h-3" />
                                                    {c.member_count}
                                                </span>
                                            </div>
                                        </div>
                                    </button>
                                    <Chip size="sm" status={policyStatus}>
                                        {policyLabel}
                                    </Chip>
                                </div>

                                {c.bio && (
                                    <p className="text-ludo-xs text-ink-muted line-clamp-2 italic">
                                        &ldquo;{c.bio}&rdquo;
                                    </p>
                                )}

                                <div className="flex items-center justify-between pt-2 border-t border-line-soft gap-2 mt-auto">
                                    <span className="inline-flex items-center gap-1.5 text-ludo-xs font-mono text-warn font-bold">
                                        <LuTrophy className="w-3.5 h-3.5" />
                                        {c.cwr} CWR
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => onScoutClan(c.id)}
                                            className="px-2.5 py-1.5 rounded-xl border border-line-soft bg-surface-recessed hover:bg-surface-hover text-ink-strong font-mono text-ludo-xs font-bold uppercase inline-flex items-center gap-1 transition-all cursor-pointer"
                                        >
                                            <LuEye className="w-3 h-3" />
                                            <span>Scout</span>
                                        </button>
                                        <button
                                            type="button"
                                            disabled={isInviteOnly || joiningClanId === c.id}
                                            onClick={() => onJoinClan(c.id)}
                                            className={`px-3.5 py-1.5 rounded-xl border font-mono text-ludo-xs font-bold uppercase inline-flex items-center gap-1.5 transition-all ${
                                                isInviteOnly
                                                    ? "bg-surface-recessed border-line-soft text-ink-faint cursor-not-allowed"
                                                    : "bg-accent-soft hover:bg-accent/20 border-accent/45 text-accent cursor-pointer"
                                            }`}
                                        >
                                            {isInviteOnly ? (
                                                <>
                                                    <LuLock className="w-3 h-3" />
                                                    <span>Invite Only</span>
                                                </>
                                            ) : (
                                                <>
                                                    <span>
                                                        {joiningClanId === c.id
                                                            ? "Joining..."
                                                            : c.join_policy === "open"
                                                              ? "Join Clan"
                                                              : "Apply"}
                                                    </span>
                                                    <LuChevronRight className="w-3.5 h-3.5" />
                                                </>
                                            )}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>
        </div>
    );
}
