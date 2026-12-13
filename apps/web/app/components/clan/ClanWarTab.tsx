"use client";

import React from "react";
import {
    LuCalendar,
    LuCheck,
    LuClock,
    LuCoins,
    LuLock,
    LuPlay,
    LuPlus,
    LuSearch,
    LuSwords,
    LuUsers,
    LuX,
} from "react-icons/lu";
import Button from "../Button";
import Chip from "../Chip";
import { ClanCrestBadge } from "../ClanCrestBadge";
import { HudProgressGauge, HudSectionLabel } from "../HudPrimitives";
import type {
    Clan,
    ClanWar,
    ClanWarCall,
    ClanWarFixture,
    ClanWarStake,
} from "@3077/protocol/clan/types";

interface ClanWarTabProps {
    clan: Clan;
    isOfficer: boolean;
    address: string | undefined;
    warCall: ClanWarCall | null;
    stakes: ClanWarStake[];
    totalCommitted: number;
    activeWar: ClanWar | null;
    fixtures: ClanWarFixture[];
    buyInSubmitting: boolean;
    buyInError: string | null;
    formatSeatLabel: (wallets: string[]) => string;
    onOpenPostNotice: () => void;
    onOpenWarBoard: (bracket: number) => void;
    onCancelNotice: () => void;
    onStartSearch: () => void;
    onJoinWarRoster: () => void;
    onDeployFixture: (fixture: ClanWarFixture) => void;
    onConfirmSchedule: (fixtureId: string) => void;
    onOpenScheduleModal: (fixture: ClanWarFixture) => void;
}

export function ClanWarTab({
    clan,
    isOfficer,
    address,
    warCall,
    stakes,
    totalCommitted,
    activeWar,
    fixtures,
    buyInSubmitting,
    buyInError,
    formatSeatLabel,
    onOpenPostNotice,
    onOpenWarBoard,
    onCancelNotice,
    onStartSearch,
    onJoinWarRoster,
    onDeployFixture,
    onConfirmSchedule,
    onOpenScheduleModal,
}: ClanWarTabProps) {
    return (
        <div className="space-y-4">
            {!warCall && !activeWar ? (
                <div className="py-10 px-4 rounded-2xl bg-surface-panel border border-line-soft flex flex-col items-center justify-center text-center space-y-4">
                    <div className="w-16 h-16 rounded-2xl bg-warn/15 border border-warn/35 flex items-center justify-center text-warn shadow-[0_0_24px_rgba(245,158,11,0.2)]">
                        <LuSwords className="w-8 h-8" />
                    </div>
                    <div>
                        <h3 className="text-ludo-lg font-bold text-ink-strong">War Room Ready</h3>
                        <p className="text-ludo-xs font-mono text-ink-muted max-w-xs mt-1">
                            Commanders and officers can rally the roster with a stake-backed Call-to-Arms for 1v1 &amp; 2v2 syndicate combat.
                        </p>
                    </div>
                    {isOfficer && (
                        <Button
                            variant="primary"
                            size="md"
                            leftIcon={<LuPlus className="w-4 h-4" />}
                            onClick={onOpenPostNotice}
                            className="font-bold tracking-wider whitespace-nowrap"
                        >
                            Post War Notice
                        </Button>
                    )}
                </div>
            ) : warCall && !activeWar ? (
                /* NOTICE / SEARCHING PHASE */
                <div className="space-y-4">
                    <div className="p-4 rounded-2xl bg-surface-panel border border-warn/35 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <div className="flex items-center gap-2">
                                    <Chip size="sm" status={warCall.status === "searching" ? "ok" : "warn"}>
                                        {warCall.status === "searching" ? "SEARCHING" : "CALL TO ARMS"}
                                    </Chip>
                                    <span className="font-mono text-ludo-xs text-ink-muted">
                                        {warCall.bracket}v{warCall.bracket} Bracket
                                    </span>
                                </div>
                                <div className="text-ludo-lg font-bold font-mono text-ink-strong mt-1.5 flex items-center gap-1.5">
                                    <LuCoins className="w-4 h-4 text-warn" />
                                    <span>
                                        {totalCommitted.toLocaleString()} / {(warCall.bracket * warCall.member_fee).toLocaleString()} CHIPS
                                    </span>
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                {isOfficer && warCall.status === "searching" && (
                                    <button
                                        onClick={() => onOpenWarBoard(warCall.bracket)}
                                        className="px-3 py-2 rounded-xl bg-accent-soft hover:bg-accent/20 border border-accent/40 text-accent font-mono text-ludo-xs font-bold inline-flex items-center gap-1.5"
                                    >
                                        <LuSearch className="w-3.5 h-3.5" />
                                        <span>War Board</span>
                                    </button>
                                )}
                                {isOfficer && (
                                    <button
                                        onClick={onCancelNotice}
                                        className="px-3 py-2 rounded-xl bg-negative/15 hover:bg-negative/25 border border-negative/35 text-negative font-mono text-ludo-xs font-bold inline-flex items-center gap-1"
                                    >
                                        <LuX className="w-3.5 h-3.5" />
                                        <span>Cancel</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Roster Fill Bar */}
                        <div className="space-y-1.5">
                            <div className="flex justify-between text-ludo-xs font-mono text-ink-muted">
                                <span className="inline-flex items-center gap-1">
                                    <LuUsers className="w-3.5 h-3.5 text-accent" />
                                    Mobilized Roster
                                </span>
                                <span className="font-bold text-ink-strong">
                                    {stakes.length}/{warCall.bracket} Locked
                                </span>
                            </div>
                            <HudProgressGauge
                                percent={Math.min(100, Math.round((stakes.length / warCall.bracket) * 100))}
                                tone="warn"
                            />
                        </div>

                        {/* Governance Split Breakdown */}
                        <div className="p-3 rounded-xl bg-surface-recessed border border-line-soft space-y-2.5 text-ludo-xs font-mono">
                            <div className="flex items-center justify-between">
                                <span className="text-ink-muted">Profit Split (80% Merit / 20% Gov)</span>
                                <span className="text-accent font-bold">5% Protocol Rake</span>
                            </div>
                            <div className="h-2 rounded-full overflow-hidden flex bg-line-soft">
                                {warCall.stakers_pct > 0 && <div className="bg-warn h-full min-w-0" style={{ flex: warCall.stakers_pct }} />}
                                {warCall.treasury_pct > 0 && <div className="bg-positive h-full min-w-0" style={{ flex: warCall.treasury_pct }} />}
                                {warCall.leader_pct > 0 && <div className="bg-accent h-full min-w-0" style={{ flex: warCall.leader_pct }} />}
                                {warCall.officers_pct > 0 && <div className="bg-ink-faint h-full min-w-0" style={{ flex: warCall.officers_pct }} />}
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-warn">Stakers</span>
                                    <span className="font-bold text-ink-strong">{warCall.stakers_pct}%</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-positive">Treasury</span>
                                    <span className="font-bold text-ink-strong">{warCall.treasury_pct}%</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-accent">Leader</span>
                                    <span className="font-bold text-ink-strong">{warCall.leader_pct}%</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-ink-muted">Officers</span>
                                    <span className="font-bold text-ink-strong">{warCall.officers_pct}%</span>
                                </div>
                            </div>
                        </div>

                        {buyInError && (
                            <div className="p-2.5 rounded-xl bg-negative/15 border border-negative/25 text-ludo-xs font-mono text-negative">
                                {buyInError}
                            </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <span className="text-ludo-xs font-mono text-ink-muted">
                                Entry: <strong className="text-ink-strong">{warCall.member_fee.toLocaleString()} CHIPS</strong>
                            </span>

                            {(() => {
                                const myAddr = address?.toLowerCase();
                                const myStake = myAddr
                                    ? stakes.find(
                                          (s) =>
                                              s.wallet_address.toLowerCase() === myAddr &&
                                              s.kind === "member_fee",
                                      )
                                    : undefined;

                                if (stakes.length >= warCall.bracket) {
                                    return isOfficer && warCall.status === "notice_open" ? (
                                        <Button
                                            variant="primary"
                                            size="md"
                                            onClick={onStartSearch}
                                        >
                                            Roster Full! Start War Search
                                        </Button>
                                    ) : (
                                        <Chip size="sm" status="ok">Searching Opponent</Chip>
                                    );
                                }

                                if (myStake) {
                                    return (
                                        <Chip size="sm" status="ok">
                                            Locked ({Number(myStake.stake_amount).toLocaleString()} CHIPS)
                                        </Chip>
                                    );
                                }

                                return (
                                    <Button
                                        variant="primary"
                                        size="md"
                                        disabled={buyInSubmitting}
                                        leftIcon={<LuLock className="w-3.5 h-3.5" />}
                                        onClick={onJoinWarRoster}
                                        className="whitespace-nowrap"
                                    >
                                        {buyInSubmitting
                                            ? "Approving in Wallet..."
                                            : `Lock ${warCall.member_fee.toLocaleString()} CHIPS`}
                                    </Button>
                                );
                            })()}
                        </div>
                    </div>
                </div>
            ) : (
                /* ACTIVE / PREP WAR PHASE */
                <div className="space-y-4">
                    <div className="p-4 rounded-2xl bg-surface-panel border border-accent/40 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <Chip size="sm" status="ok">
                                {activeWar?.status === "prep_phase" ? "48H PREP PHASE" : "ACTIVE COMBAT"}
                            </Chip>
                            <span className="font-mono text-ludo-xs text-ink-muted">
                                {(activeWar?.bracket || 10) * 3} Fixtures ({(activeWar?.bracket || 10) * 2}×1v1 + {activeWar?.bracket || 10}×2v2)
                            </span>
                        </div>

                        <div className="flex items-center justify-between gap-3 py-1">
                            <div className="flex items-center gap-2 min-w-0">
                                <ClanCrestBadge crest={activeWar?.clan_a?.crest} tag={activeWar?.clan_a?.tag} size="sm" />
                                <span className="font-mono font-bold text-ink-strong truncate">
                                    [{activeWar?.clan_a?.tag || "CLAN A"}]
                                </span>
                            </div>
                            <div className="px-3 py-1 rounded-xl bg-surface-recessed border border-line-soft font-mono text-ludo-lg font-bold text-accent shrink-0 tabular-nums">
                                {activeWar?.clan_a_score} – {activeWar?.clan_b_score}
                            </div>
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="font-mono font-bold text-ink-strong truncate">
                                    [{activeWar?.clan_b?.tag || "CLAN B"}]
                                </span>
                                <ClanCrestBadge crest={activeWar?.clan_b?.crest} tag={activeWar?.clan_b?.tag} size="sm" />
                            </div>
                        </div>
                    </div>

                    <HudSectionLabel right={<span className="text-ludo-xs font-mono text-ink-faint">{fixtures.length} battles</span>}>
                        Fixtures Matrix
                    </HudSectionLabel>

                    <div className="grid grid-cols-1 gap-2.5 max-h-[340px] overflow-y-auto no-scrollbar">
                        {fixtures.map((f) => {
                            const myAddr = address?.toLowerCase();
                            const inA = myAddr && (f.clan_a_seats || []).some((s: string) => s.toLowerCase() === myAddr);
                            const inB = myAddr && (f.clan_b_seats || []).some((s: string) => s.toLowerCase() === myAddr);
                            const isSeated = Boolean(inA || inB);
                            const mySide: "a" | "b" | null = inA
                                ? "a"
                                : inB
                                  ? "b"
                                  : activeWar?.clan_a_id === clan.id
                                    ? "a"
                                    : "b";
                            const isClanAHost = myAddr && f.clan_a_seats?.[0]?.toLowerCase() === myAddr;
                            const canPlay =
                                activeWar?.status === "active_war" &&
                                !["completed", "walkover", "mutual_void"].includes(f.status) &&
                                isSeated;
                            const canConfirmProposal =
                                f.status === "reschedule_pending" &&
                                f.proposed_by &&
                                mySide &&
                                f.proposed_by !== mySide &&
                                (isSeated || isOfficer);
                            const canPropose =
                                !["completed", "walkover", "mutual_void"].includes(f.status) &&
                                (isSeated || isOfficer);

                            return (
                                <div
                                    key={f.id}
                                    className="p-3 rounded-2xl bg-surface-panel border border-line-soft flex flex-col gap-2 text-ludo-xs font-mono"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className="px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft text-ink-muted shrink-0">
                                                #{f.fixture_index}
                                            </span>
                                            <span className="px-2 py-0.5 rounded-md bg-accent-soft text-accent font-bold shrink-0">
                                                {f.game_shape}
                                            </span>
                                            <span className="text-ink-strong truncate">
                                                {formatSeatLabel(f.clan_a_seats)} vs {formatSeatLabel(f.clan_b_seats)}
                                            </span>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                            {canPlay ? (
                                                <Button
                                                    size="sm"
                                                    variant={isClanAHost ? "primary" : "secondary"}
                                                    leftIcon={<LuPlay className="w-3 h-3" />}
                                                    onClick={() => onDeployFixture(f)}
                                                    className="whitespace-nowrap"
                                                >
                                                    {isClanAHost ? "Deploy" : "Join"}
                                                </Button>
                                            ) : (
                                                <Chip
                                                    size="sm"
                                                    status={
                                                        f.status === "completed" || f.status === "scheduled_agreed"
                                                            ? "ok"
                                                            : f.status === "reschedule_pending"
                                                              ? "warn"
                                                              : "off"
                                                    }
                                                >
                                                    {f.status.replace("_", " ")}
                                                </Chip>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-line-soft text-ink-muted">
                                        <span className="inline-flex items-center gap-1">
                                            <LuCalendar className="w-3 h-3 text-accent" />
                                            {f.scheduled_at
                                                ? new Date(f.scheduled_at).toLocaleString([], {
                                                      month: "short",
                                                      day: "numeric",
                                                      hour: "2-digit",
                                                      minute: "2-digit",
                                                  })
                                                : "Unscheduled"}
                                        </span>
                                        <div className="flex items-center gap-2">
                                            {canConfirmProposal && (
                                                <button
                                                    type="button"
                                                    onClick={() => onConfirmSchedule(f.id)}
                                                    className="px-2 py-1 rounded-lg bg-positive/20 hover:bg-positive/30 text-positive font-bold inline-flex items-center gap-1"
                                                >
                                                    <LuCheck className="w-3 h-3" />
                                                    <span>Confirm</span>
                                                </button>
                                            )}
                                            {canPropose && (
                                                <button
                                                    type="button"
                                                    onClick={() => onOpenScheduleModal(f)}
                                                    className="px-2 py-1 rounded-lg bg-surface-recessed hover:bg-surface-hover text-accent inline-flex items-center gap-1"
                                                >
                                                    <LuClock className="w-3 h-3" />
                                                    <span>{f.scheduled_at ? "Reschedule" : "Propose"}</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}
