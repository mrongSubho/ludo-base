"use client";

import React from "react";
import {
    LuCheck,
    LuCrown,
    LuPlus,
    LuSettings,
    LuShield,
    LuStar,
    LuUsers,
    LuX,
} from "react-icons/lu";
import { shortHex } from "@3077/web3/chips";
import type {
    Clan,
    ClanJoinRequest,
    ClanLevelConfig,
    ClanMember,
} from "@3077/protocol/clan/types";

interface ClanRosterTabProps {
    clan: Clan;
    levelConfig: ClanLevelConfig | null;
    members: ClanMember[];
    joinRequests: ClanJoinRequest[];
    isCommander: boolean;
    isOfficer: boolean;
    onOpenSettings: () => void;
    onLeaveClan: () => void;
    onReviewRequest: (clanId: string, wallet: string, action: "accept" | "reject") => void;
    onUpdateRole: (wallet: string, role: "officer" | "member") => void;
    onKickMember: (wallet: string) => void;
}

export function ClanRosterTab({
    clan,
    levelConfig,
    members,
    joinRequests,
    isCommander,
    isOfficer,
    onOpenSettings,
    onLeaveClan,
    onReviewRequest,
    onUpdateRole,
    onKickMember,
}: ClanRosterTabProps) {
    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between text-ludo-xs font-mono text-ink-muted">
                <span className="inline-flex items-center gap-1.5">
                    <LuUsers className="w-3.5 h-3.5 text-accent" />
                    Roster ({members.length || clan.member_count}/{levelConfig?.member_cap ?? 20})
                </span>
                <div className="flex items-center gap-3">
                    {isOfficer && (
                        <button
                            type="button"
                            onClick={onOpenSettings}
                            className="px-2.5 py-1 rounded-lg bg-surface-panel hover:bg-surface-hover border border-line-soft text-accent inline-flex items-center gap-1"
                        >
                            <LuSettings className="w-3.5 h-3.5" />
                            <span>Settings</span>
                        </button>
                    )}
                    <button
                        onClick={onLeaveClan}
                        className="px-2.5 py-1 rounded-lg bg-negative/10 hover:bg-negative/20 border border-negative/30 text-negative"
                    >
                        Leave
                    </button>
                </div>
            </div>

            {/* Pending Join Requests */}
            {isOfficer && joinRequests.length > 0 && (
                <div className="space-y-2 p-3 rounded-2xl bg-accent-soft border border-accent/35">
                    <div className="text-ludo-xs font-mono font-bold text-accent uppercase flex items-center gap-1.5">
                        <LuPlus className="w-3.5 h-3.5" />
                        <span>Pending Applications ({joinRequests.length})</span>
                    </div>
                    {joinRequests.map((req) => (
                        <div
                            key={req.id}
                            className="p-2.5 rounded-xl bg-surface-recessed border border-line-soft flex items-center justify-between gap-2 text-ludo-xs font-mono"
                        >
                            <div className="min-w-0">
                                <div className="font-bold text-ink-strong truncate">
                                    {req.player?.username || shortHex(req.wallet_address)}
                                </div>
                                <div className="text-ink-faint">{req.player?.rank_tier || "Unranked"}</div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => onReviewRequest(clan.id, req.wallet_address, "accept")}
                                    className="px-2.5 py-1 rounded-lg bg-positive/20 hover:bg-positive/30 text-positive font-bold inline-flex items-center gap-1"
                                >
                                    <LuCheck className="w-3.5 h-3.5" />
                                    <span>Accept</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onReviewRequest(clan.id, req.wallet_address, "reject")}
                                    className="px-2 py-1 rounded-lg bg-negative/15 hover:bg-negative/25 text-negative inline-flex items-center"
                                    aria-label="Reject"
                                >
                                    <LuX className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <div className="space-y-2 max-h-[360px] overflow-y-auto no-scrollbar">
                {members.length === 0 ? (
                    <div className="p-3.5 rounded-2xl bg-surface-panel border border-line-soft flex items-center justify-between text-ludo-xs font-mono">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-warn/20 border border-warn/35 text-warn flex items-center justify-center">
                                <LuCrown className="w-4 h-4" />
                            </div>
                            <div>
                                <div className="font-bold text-ink-strong">{shortHex(clan.leader_wallet)}</div>
                                <div className="text-warn text-ludo-xs">COMMANDER</div>
                            </div>
                        </div>
                        <span className="text-ink-faint">Leader</span>
                    </div>
                ) : (
                    members.map((m) => (
                        <div
                            key={m.id}
                            className="p-3 rounded-2xl bg-surface-panel border border-line-soft flex items-center justify-between text-ludo-xs font-mono gap-2"
                        >
                            <div className="flex items-center gap-3 min-w-0">
                                <div
                                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                                        m.role === "commander"
                                            ? "bg-warn/15 border-warn/35 text-warn"
                                            : m.role === "officer"
                                              ? "bg-accent-soft border-accent/35 text-accent"
                                              : "bg-surface-recessed border-line-soft text-ink-muted"
                                    }`}
                                >
                                    {m.role === "commander" ? (
                                        <LuCrown className="w-4 h-4" />
                                    ) : m.role === "officer" ? (
                                        <LuStar className="w-4 h-4" />
                                    ) : (
                                        <LuShield className="w-4 h-4" />
                                    )}
                                </div>
                                <div className="min-w-0">
                                    <div className="font-bold text-ink-strong truncate">
                                        {m.player?.username || shortHex(m.wallet_address)}
                                    </div>
                                    <div className="text-accent text-ludo-xs uppercase truncate">
                                        {m.role} · {m.war_points} WP · {m.weekly_cxp} wCXP
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                                {isCommander && m.wallet_address.toLowerCase() !== clan.leader_wallet.toLowerCase() && (
                                    <>
                                        <button
                                            onClick={() => onUpdateRole(m.wallet_address, m.role === "officer" ? "member" : "officer")}
                                            className="px-2 py-1 rounded-lg bg-surface-recessed hover:bg-surface-hover text-ink-muted hover:text-ink-strong"
                                        >
                                            {m.role === "officer" ? "Demote" : "Promote"}
                                        </button>
                                        <button
                                            onClick={() => onKickMember(m.wallet_address)}
                                            className="px-2 py-1 rounded-lg bg-negative/15 hover:bg-negative/25 text-negative"
                                        >
                                            Kick
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
