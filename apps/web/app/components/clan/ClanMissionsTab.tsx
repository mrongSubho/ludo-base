"use client";

import React from "react";
import {
    LuCheck,
    LuClock,
    LuFlame,
    LuLock,
    LuTarget,
    LuTrophy,
    LuZap,
} from "react-icons/lu";
import Button from "../Button";
import Chip from "../Chip";
import { HudSectionLabel } from "../HudPrimitives";
import { MissionCard } from "../MissionCard";
import type { ClanMissionContract, ClanWeeklyVaultSummary } from "@3077/protocol/clan/types";

interface ClanMissionsTabProps {
    weeklyVault: ClanWeeklyVaultSummary | null;
    missions: ClanMissionContract[];
    onGoToWar: () => void;
    onClose: () => void;
}

export function ClanMissionsTab({
    weeklyVault,
    missions,
    onGoToWar,
    onClose,
}: ClanMissionsTabProps) {
    return (
        <div className="space-y-4 text-ludo-xs font-mono">
            <div className="p-4 rounded-2xl bg-surface-panel border border-warn/35 space-y-3">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-warn/15 border border-warn/40 flex items-center justify-center text-warn shrink-0">
                            <LuTrophy className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                            <div className="text-ink-strong font-bold text-ludo-sm truncate">Sunday Weekly Vault</div>
                            <div className="text-ink-muted inline-flex items-center gap-1">
                                <LuClock className="w-3 h-3 text-warn" />
                                <span>
                                    {weeklyVault
                                        ? new Date(weeklyVault.unlocksAtUtc).toUTCString().slice(0, 22)
                                        : "Sunday 23:59 UTC"}
                                </span>
                            </div>
                        </div>
                    </div>
                    <Chip size="sm" status={weeklyVault && weeklyVault.currentTier > 0 ? "ok" : "warn"}>
                        {weeklyVault && weeklyVault.currentTier > 0
                            ? `T${weeklyVault.currentTier} · ${weeklyVault.rewardPerMemberChips}`
                            : "Tier 0"}
                    </Chip>
                </div>

                {weeklyVault && (
                    <div className="space-y-2">
                        <div className="flex justify-between text-ink-muted">
                            <span>Weekly CXP: {weeklyVault.weeklyClanCxp.toLocaleString()}</span>
                            <span>
                                {weeklyVault.nextTierTargetCxp
                                    ? `T${weeklyVault.nextTier}: ${weeklyVault.nextTierTargetCxp.toLocaleString()}`
                                    : "Max Tier"}
                            </span>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5">
                            {weeklyVault.tiers.map((t) => (
                                <div
                                    key={t.tier}
                                    className={`p-2 rounded-xl border text-center space-y-0.5 ${
                                        t.reached
                                            ? "bg-positive/20 border-positive/45 text-positive"
                                            : t.unlocked
                                              ? "bg-surface-panel border-line-soft text-ink-strong"
                                              : "bg-surface-recessed border-line-soft text-ink-faint"
                                    }`}
                                >
                                    <div className="font-bold flex items-center justify-center gap-1">
                                        {t.reached ? (
                                            <LuCheck className="w-3 h-3" />
                                        ) : !t.unlocked ? (
                                            <LuLock className="w-3 h-3" />
                                        ) : null}
                                        <span>T{t.tier}</span>
                                    </div>
                                    <div>{t.chipsPerMember}</div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            <HudSectionLabel>Clan Contracts &amp; Objectives</HudSectionLabel>

            {missions.length === 0 ? (
                <div className="p-6 rounded-2xl bg-surface-panel border border-line-soft text-ink-faint text-center">
                    Play online matches or clan war fixtures to progress syndicate contracts.
                </div>
            ) : (
                <div className="space-y-2.5">
                    {missions.map((m) => {
                        const contractDesc =
                            m.key === "daily_online_matches_3"
                                ? "Complete online matches to add syndicate CXP."
                                : m.key === "daily_captures_5"
                                  ? "Capture opponent tokens across live matches."
                                  : m.key === "daily_clan_war_points"
                                    ? "Earn War Points in active Clan War fixtures."
                                    : "Collective syndicate members reaching weekly CXP tier.";
                        return (
                            <MissionCard
                                key={m.key}
                                title={m.title}
                                description={contractDesc}
                                icon={
                                    m.scope === "weekly" ? (
                                        <LuFlame className="w-5 h-5" />
                                    ) : (
                                        <LuTarget className="w-5 h-5" />
                                    )
                                }
                                iconContainerClassName={
                                    m.scope === "weekly"
                                        ? "bg-warn/15 text-warn border-warn/40"
                                        : "bg-accent-soft text-accent border-accent/35"
                                }
                                rewardAmount={`+${m.rewardCxp}`}
                                rewardUnit="CXP"
                                rewardTone={m.scope === "weekly" ? "amber" : "cxp"}
                                rewardIcon={<LuZap className="w-3 h-3 text-accent" />}
                                scopeLabel={m.scope === "weekly" ? "WEEKLY SYNDICATE" : "DAILY CONTRACT"}
                                progress={m.progress}
                                target={m.target}
                                isCompleted={m.completed}
                                actionSlot={
                                    m.completed ? (
                                        <span className="min-w-[70px] px-2.5 py-1.5 rounded-xl border border-positive/40 bg-positive/15 text-positive font-mono text-ludo-xs font-bold inline-flex items-center justify-center gap-1">
                                            <LuCheck className="w-3 h-3" />
                                            <span>DONE</span>
                                        </span>
                                    ) : m.key === "daily_clan_war_points" ? (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={onGoToWar}
                                            className="min-w-[70px] rounded-xl font-mono text-ludo-xs uppercase"
                                        >
                                            WAR
                                        </Button>
                                    ) : (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={onClose}
                                            className="min-w-[70px] rounded-xl font-mono text-ludo-xs uppercase"
                                        >
                                            GO
                                        </Button>
                                    )
                                }
                            />
                        );
                    })}
                </div>
            )}
        </div>
    );
}
