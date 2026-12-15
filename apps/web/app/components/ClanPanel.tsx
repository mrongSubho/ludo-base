"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { useAccount } from "wagmi";
import {
    LuCoins,
    LuEye,
    LuLock,
    LuMessageSquare,
    LuShield,
    LuSlidersHorizontal,
    LuStar,
    LuSwords,
    LuTarget,
    LuTrophy,
    LuUsers,
    LuX,
} from "react-icons/lu";
import { useTeamUpContext } from "@/hooks/TeamUpContext";
import { useClanData } from "@/hooks/useClanData";
import { useClanWar } from "@/hooks/useClanWar";
import { useClanClaims } from "@/hooks/useClanClaims";
import { shortHex } from "@3077/web3/chips";
import { GamePanelShell } from "./GamePanelShell";
import { HudProgressGauge } from "./HudPrimitives";
import { getSoundEngine } from "@3077/client/audio/SoundEngine";
import { ThinkingOrb } from "./ThinkingOrb";
import { ClanCrestBadge, CREST_PALETTES, type CrestEmblem } from "./ClanCrestBadge";
import type { Clan, ClanJoinPolicy, ClanWarFixture } from "@3077/protocol/clan/types";
import ComplianceGateModal from "./ComplianceGateModal";
import { useComplianceConsent } from "@/hooks/useComplianceConsent";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { ClanDossierContent } from "./clan/ClanDossierContent";
import ClanProfileModal from "./ClanProfileModal";
import { SyndicateShieldIcon } from "./icons";
import { encodeChatDraft, type ChatDraftEmote } from "@3077/tokens/emotes";
import { useIsDesktop } from "@/hooks/useIsDesktop";

const ClanDiscoverView = dynamic(() =>
    import("./clan/ClanDiscoverView").then((m) => m.ClanDiscoverView),
);
const ClanHallTab = dynamic(() =>
    import("./clan/ClanHallTab").then((m) => m.ClanHallTab),
);
const ClanWarTab = dynamic(() =>
    import("./clan/ClanWarTab").then((m) => m.ClanWarTab),
);
const ClanMissionsTab = dynamic(() =>
    import("./clan/ClanMissionsTab").then((m) => m.ClanMissionsTab),
);
const ClanTreasuryTab = dynamic(() =>
    import("./clan/ClanTreasuryTab").then((m) => m.ClanTreasuryTab),
);
const ClanRosterTab = dynamic(() =>
    import("./clan/ClanRosterTab").then((m) => m.ClanRosterTab),
);
const CreateClanModal = dynamic(() =>
    import("./clan/ClanModals").then((m) => m.CreateClanModal),
);
const PostWarNoticeModal = dynamic(() =>
    import("./clan/ClanModals").then((m) => m.PostWarNoticeModal),
);
const WarBoardModal = dynamic(() =>
    import("./clan/ClanModals").then((m) => m.WarBoardModal),
);
const ScheduleFixtureModal = dynamic(() =>
    import("./clan/ClanModals").then((m) => m.ScheduleFixtureModal),
);
const ClanSettingsModal = dynamic(() =>
    import("./clan/ClanModals").then((m) => m.ClanSettingsModal),
);

interface ClanPanelProps {
    isOpen: boolean;
    onClose: () => void;
    onOpenProfile?: (wallet: string) => void;
}

type ClanTab = "profile" | "hall" | "war" | "missions" | "treasury" | "members";

function formatLocalDateTimeInput(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ClanPanel({ isOpen, onClose, onOpenProfile }: ClanPanelProps) {
    const isDesktop = useIsDesktop();
    const {
        clan,
        member,
        levelConfig,
        nextLevelConfig,
        members,
        joinRequests,
        treasuryLedger,
        missions,
        weeklyVault,
        dossier,
        chatMessages,
        error: clanDataError,
        sendChatMessage,
        createClan,
        fundTreasury,
        renameClan,
        updateCrest,
        requestJoin,
        reviewRequest,
        leaveClan,
        kickMember,
        updateRole,
        updateSettings,
        refresh: refreshClan,
    } = useClanData();

    const {
        warCall,
        stakes,
        totalCommitted,
        activeWar,
        fixtures,
        warBoard,
        error: warError,
        postNotice,
        cancelNotice,
        buyIn,
        startSearch,
        fetchWarBoard,
        matchOpponent,
        scheduleFixture,
        refresh: refreshWar,
    } = useClanWar(clan?.id);

    const {
        totalClaimableChips,
        claimAll,
        isClaimingAll,
        error: claimError,
    } = useClanClaims();

    const { address } = useAccount();
    const { address: currentAddress, isGuest } = useCurrentUser();
    const activeWallet = !isGuest ? (currentAddress ?? address) : undefined;
    const compliance = useComplianceConsent(activeWallet);
    const { deployClanWarFixture } = useTeamUpContext();

    const [activeTab, setActiveTab] = useState<ClanTab>("profile");
    const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);
    const [isXlDesktop, setIsXlDesktop] = useState(true);
    const [scoutClanTarget, setScoutClanTarget] = useState<string | null>(null);
    const [chatInput, setChatInput] = useState("");
    const [chatEmotes, setChatEmotes] = useState<ChatDraftEmote[]>([]);
    const [chatEmojiOpen, setChatEmojiOpen] = useState(false);
    const [sendingChat, setSendingChat] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [actionSuccess, setActionSuccess] = useState<string | null>(null);

    const chatEndRef = useRef<HTMLDivElement | null>(null);
    const chatThreadRef = useRef<HTMLDivElement | null>(null);

    // Discovery & Creation modal states
    const [isCreatingClan, setIsCreatingClan] = useState(false);
    const [createName, setCreateName] = useState("");
    const [createTag, setCreateTag] = useState("");
    const [createBio, setCreateBio] = useState("");
    const [createEmblem, setCreateEmblem] = useState<CrestEmblem>("shield");
    const [createPaletteIdx, setCreatePaletteIdx] = useState(0);
    const [createSubmitting, setCreateSubmitting] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    // Search clans state
    const [searchQuery, setSearchQuery] = useState("");
    const [divisionFilter, setDivisionFilter] = useState<string>("All");
    const [discoveredClans, setDiscoveredClans] = useState<Clan[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [joiningClanId, setJoiningClanId] = useState<string | null>(null);

    // War notice form state
    const [isPostingNotice, setIsPostingNotice] = useState(false);
    const [noticeBracket, setNoticeBracket] = useState<5 | 10 | 15 | 20>(10);
    const [noticeFee, setNoticeFee] = useState<number>(5000);
    const [noticeSubsidy, setNoticeSubsidy] = useState<number>(0);
    const [splitStakers, setSplitStakers] = useState<number>(50);
    const [splitTreasury, setSplitTreasury] = useState<number>(25);
    const [splitLeader, setSplitLeader] = useState<number>(15);
    const [splitOfficers, setSplitOfficers] = useState<number>(10);
    const [noticeSubmitting, setNoticeSubmitting] = useState(false);
    const [buyInSubmitting, setBuyInSubmitting] = useState(false);
    const [buyInError, setBuyInError] = useState<string | null>(null);

    // Open War Board modal
    const [showWarBoard, setShowWarBoard] = useState(false);
    const [matchingCallId, setMatchingCallId] = useState<string | null>(null);

    // Fixture scheduling state
    const [schedulingFixture, setSchedulingFixture] = useState<ClanWarFixture | null>(null);
    const [scheduleTimeInput, setScheduleTimeInput] = useState("");
    const [scheduleSubmitting, setScheduleSubmitting] = useState(false);

    // Treasury funding state
    const [isFundingTreasury, setIsFundingTreasury] = useState(false);
    const [fundAmountInput, setFundAmountInput] = useState("1000");
    const [fundSubmitting, setFundSubmitting] = useState(false);

    // Clan Settings modal
    const [isEditingSettings, setIsEditingSettings] = useState(false);
    const [settingsBio, setSettingsBio] = useState("");
    const [settingsPolicy, setSettingsPolicy] = useState<ClanJoinPolicy>("request");
    const [settingsMinLevel, setSettingsMinLevel] = useState(1);
    const [settingsChannel, setSettingsChannel] = useState("");
    const [settingsTreasuryPublic, setSettingsTreasuryPublic] = useState(false);
    const [settingsSubmitting, setSettingsSubmitting] = useState(false);

    useEffect(() => {
        if (typeof window === "undefined" || !window.matchMedia) return;
        const mq = window.matchMedia("(min-width: 1280px)");
        const sync = () => {
            setIsXlDesktop(mq.matches);
            if (mq.matches) {
                setCompactSidebarOpen(false);
                setActiveTab((prev) => (prev === "hall" ? "profile" : prev));
            }
        };
        sync();
        mq.addEventListener("change", sync);
        return () => mq.removeEventListener("change", sync);
    }, []);

    useEffect(() => {
        if (!compactSidebarOpen || isXlDesktop) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.stopPropagation();
                setCompactSidebarOpen(false);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [compactSidebarOpen, isXlDesktop]);

    const memberNameMap = useMemo(() => {
        const m = new Map<string, string>();
        for (const row of members) {
            const name = row.player?.username || shortHex(row.wallet_address);
            m.set(row.wallet_address.toLowerCase(), name);
        }
        return m;
    }, [members]);

    const formatSeatLabel = (wallets: string[]) =>
        wallets.map((w) => memberNameMap.get(w.toLowerCase()) || shortHex(w)).join(" & ");

    useEffect(() => {
        if ((activeTab === "hall" || isDesktop) && chatThreadRef.current) {
            chatThreadRef.current.scrollTop = chatThreadRef.current.scrollHeight;
        }
    }, [chatMessages.length, activeTab, isDesktop]);

    useEffect(() => {
        if (clan || !isOpen) return;
        const controller = new AbortController();
        setIsSearching(true);
        const timer = window.setTimeout(() => {
            const params = new URLSearchParams({ limit: "20" });
            if (searchQuery.trim()) params.set("query", searchQuery.trim());
            if (divisionFilter !== "All") params.set("division", divisionFilter);
            fetch(`/api/clans?${params.toString()}`, { signal: controller.signal })
                .then((res) => {
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    return res.json();
                })
                .then((data) => {
                    if (!controller.signal.aborted) {
                        setDiscoveredClans(data.clans || []);
                    }
                })
                .catch((e) => {
                    if (!controller.signal.aborted) {
                        console.warn("Failed to load discovery clans", e);
                    }
                })
                .finally(() => {
                    if (!controller.signal.aborted) setIsSearching(false);
                });
        }, 250);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [clan, isOpen, searchQuery, divisionFilter]);

    const isCommander = member?.role === "commander";
    const isOfficer = member?.role === "officer" || isCommander;

    const splitSum = splitStakers + splitTreasury + splitLeader + splitOfficers;
    const isSplitValid = splitSum === 100 && splitLeader <= 50 && splitOfficers <= 50;

    const currentLevelFloor = levelConfig?.cxp_required ?? 0;
    const nextLevelTarget = nextLevelConfig?.cxp_required ?? null;
    const cxpPct =
        clan && nextLevelTarget && nextLevelTarget > currentLevelFloor
            ? Math.min(100, Math.max(0, Math.round(((clan.cxp - currentLevelFloor) / (nextLevelTarget - currentLevelFloor)) * 100)))
            : 100;

    const showErr = (err: unknown, fallback: string) => {
        setActionSuccess(null);
        getSoundEngine().play("ui_error");
        setActionError(err instanceof Error ? err.message : fallback);
    };

    const handleDeployFixture = (f: ClanWarFixture) => {
        if (!activeWar) return;
        if (typeof window !== "undefined") {
            sessionStorage.setItem("ludo_active_fixture_id", f.id);
            sessionStorage.setItem("ludo_active_war_id", activeWar.id);
        }
        setActionError(null);
        void deployClanWarFixture(f.id).then((res) => {
            if (!res.ok) {
                getSoundEngine().play("ui_error");
                setActionError(res.error || "Failed to deploy fixture");
                return;
            }
            if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("ludo-open-teamup"));
            }
            onClose();
        });
    };

    const handleSendMessage = async () => {
        const text = encodeChatDraft(chatInput.trim(), chatEmotes).slice(0, 280);
        if (!text || sendingChat) return;
        setSendingChat(true);
        setActionError(null);
        setChatEmojiOpen(false);
        try {
            await sendChatMessage(text);
            setChatInput("");
            setChatEmotes([]);
        } catch (err) {
            showErr(err, "Failed to send chat message");
        } finally {
            setSendingChat(false);
        }
    };

    const handleCreateClanSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setCreateSubmitting(true);
        setCreateError(null);
        try {
            const palette = CREST_PALETTES[createPaletteIdx] || CREST_PALETTES[0];
            await createClan({
                name: createName.trim(),
                tag: createTag.trim().toUpperCase(),
                bio: createBio.trim() || undefined,
                crest: {
                    emblem: createEmblem,
                    primary: palette.primary,
                    secondary: palette.secondary,
                },
            });
            setIsCreatingClan(false);
            setCreateName("");
            setCreateTag("");
            setCreateBio("");
            getSoundEngine().play("clan_action");
            await refreshClan();
        } catch (err: unknown) {
            getSoundEngine().play("ui_error");
            setCreateError(err instanceof Error ? err.message : "Failed to create clan");
        } finally {
            setCreateSubmitting(false);
        }
    };

    const handleJoinClan = async (targetClanId: string) => {
        setJoiningClanId(targetClanId);
        setActionError(null);
        setActionSuccess(null);
        try {
            const res = await requestJoin(targetClanId);
            getSoundEngine().play("clan_action");
            setActionSuccess(res?.message || "Join request processed");
        } catch (err) {
            showErr(err, "Failed to join clan");
        } finally {
            setJoiningClanId(null);
        }
    };

    const handlePostNoticeSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isSplitValid) {
            setActionError(`Governance split must equal 100% (currently ${splitSum}%)`);
            return;
        }
        setNoticeSubmitting(true);
        setActionError(null);
        try {
            await postNotice({
                bracket: noticeBracket,
                memberFee: noticeFee,
                stakersPct: splitStakers,
                treasuryPct: splitTreasury,
                leaderPct: splitLeader,
                officersPct: splitOfficers,
                treasurySubsidy: noticeSubsidy > 0 ? noticeSubsidy : undefined,
            });
            setIsPostingNotice(false);
            setActionSuccess("War notice broadcast to clan roster.");
            await refreshWar();
        } catch (err: unknown) {
            showErr(err, "Failed to post war notice");
        } finally {
            setNoticeSubmitting(false);
        }
    };

    const handleJoinWarRoster = async () => {
        if (!warCall || buyInSubmitting) return;
        const compliant = await compliance.ensureCompliance();
        if (!compliant) {
            setBuyInError("Age 18+ and Terms confirmation required before Clan War buy-in.");
            return;
        }
        setBuyInSubmitting(true);
        setBuyInError(null);
        try {
            await buyIn(warCall.member_fee);
            await refreshWar();
        } catch (err: unknown) {
            setBuyInError(err instanceof Error ? err.message : "War stake transaction failed");
        } finally {
            setBuyInSubmitting(false);
        }
    };

    const handleMatchOpponent = async (opposingCallId: string) => {
        if (!warCall) return;
        setMatchingCallId(opposingCallId);
        setActionError(null);
        try {
            await matchOpponent(warCall.id, opposingCallId);
            setShowWarBoard(false);
            setActionSuccess("Clan war matched! 48h preparation phase started.");
            await refreshWar();
        } catch (err: unknown) {
            showErr(err, "Failed to match opponent");
        } finally {
            setMatchingCallId(null);
        }
    };

    const handleProposeSchedule = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!schedulingFixture || !scheduleTimeInput) return;
        setScheduleSubmitting(true);
        setActionError(null);
        try {
            const iso = new Date(scheduleTimeInput).toISOString();
            await scheduleFixture(schedulingFixture.id, iso, "propose");
            setSchedulingFixture(null);
            setScheduleTimeInput("");
            setActionSuccess("Schedule proposal sent to opponent.");
        } catch (err) {
            showErr(err, "Failed to propose schedule");
        } finally {
            setScheduleSubmitting(false);
        }
    };

    const handleConfirmSchedule = async (fixtureId: string) => {
        setActionError(null);
        try {
            await scheduleFixture(fixtureId, undefined, "confirm");
            setActionSuccess("Fixture match time confirmed bilaterally.");
        } catch (err) {
            showErr(err, "Failed to confirm fixture time");
        }
    };

    const handleFundTreasurySubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const amt = Math.floor(Number(fundAmountInput));
        if (!Number.isFinite(amt) || amt <= 0) {
            setActionError("Enter a valid CHIPS amount greater than 0");
            return;
        }
        setFundSubmitting(true);
        setActionError(null);
        try {
            await fundTreasury(amt);
            setIsFundingTreasury(false);
            setActionSuccess(`Deposited ${amt.toLocaleString()} CHIPS to Clan Treasury.`);
        } catch (err) {
            showErr(err, "Treasury deposit failed");
        } finally {
            setFundSubmitting(false);
        }
    };

    const openSettingsModal = () => {
        if (!clan) return;
        setSettingsBio(clan.bio || "");
        setSettingsPolicy(clan.join_policy);
        setSettingsMinLevel(clan.min_level);
        setSettingsChannel(clan.farcaster_channel || "");
        setSettingsTreasuryPublic(Boolean(clan.treasury_public));
        setIsEditingSettings(true);
    };

    const handleSaveSettings = async (e: React.FormEvent) => {
        e.preventDefault();
        setSettingsSubmitting(true);
        setActionError(null);
        try {
            await updateSettings({
                bio: settingsBio,
                join_policy: settingsPolicy,
                min_level: settingsMinLevel,
                farcaster_channel: settingsChannel,
                ...(member?.role === "commander" ? { treasury_public: settingsTreasuryPublic } : {}),
            });
            setIsEditingSettings(false);
            setActionSuccess("Clan settings updated.");
        } catch (err) {
            showErr(err, "Failed to update settings");
        } finally {
            setSettingsSubmitting(false);
        }
    };

    const bannerError = actionError || clanDataError || warError || claimError;

    const tabConfig: Array<{
        id: ClanTab;
        label: string;
        desktopLabel: string;
        icon: React.ReactNode;
        dot?: "warn" | "accent";
    }> = [
        { id: "profile", label: "Profile", desktopLabel: "Overview", icon: <LuShield className="w-3.5 h-3.5" /> },
        {
            id: "war",
            label: "War",
            desktopLabel: "War Room",
            icon: <LuSwords className="w-3.5 h-3.5" />,
            dot: warCall || activeWar ? "warn" : undefined,
        },
        { id: "missions", label: "Missions", desktopLabel: "Missions", icon: <LuTarget className="w-3.5 h-3.5" /> },
        { id: "treasury", label: "Vault", desktopLabel: "Vault", icon: <LuCoins className="w-3.5 h-3.5" /> },
        {
            id: "members",
            label: "Roster",
            desktopLabel: "Roster",
            icon: <LuUsers className="w-3.5 h-3.5" />,
            dot: isOfficer && joinRequests.length > 0 ? "accent" : undefined,
        },
    ];

    const mobileTabConfig: Array<{
        id: ClanTab;
        label: string;
        icon: React.ReactNode;
        dot?: "warn" | "accent";
    }> = [
        { id: "profile", label: "Profile", icon: <LuShield className="w-3.5 h-3.5" /> },
        { id: "hall", label: "Hall", icon: <LuMessageSquare className="w-3.5 h-3.5" /> },
        {
            id: "war",
            label: "War",
            icon: <LuSwords className="w-3.5 h-3.5" />,
            dot: warCall || activeWar ? "warn" : undefined,
        },
        { id: "missions", label: "Missions", icon: <LuTarget className="w-3.5 h-3.5" /> },
        { id: "treasury", label: "Vault", icon: <LuCoins className="w-3.5 h-3.5" /> },
        {
            id: "members",
            label: "Roster",
            icon: <LuUsers className="w-3.5 h-3.5" />,
            dot: isOfficer && joinRequests.length > 0 ? "accent" : undefined,
        },
    ];

    if (!isOpen) return null;

    const renderActiveTabBody = (useBento: boolean) => (
        <>
            {activeTab === "profile" && (
                dossier ? (
                    <ClanDossierContent
                        dossier={dossier}
                        mode="account"
                        desktopBento={useBento}
                        onEditCrest={(crest) => updateCrest(crest)}
                        onRenameClan={(p) => renameClan(p)}
                        onToggleTreasuryPrivacy={async (nextPublic) => {
                            await updateSettings({ treasury_public: nextPublic });
                        }}
                        onOpenSettings={openSettingsModal}
                        onInspectMember={onOpenProfile}
                        onInspectClan={(target) => setScoutClanTarget(target)}
                        onRefresh={refreshClan}
                    />
                ) : (
                    <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-center">
                        <ThinkingOrb state="searching" size={32} tone="accent" label="Loading syndicate dossier" />
                        <div className="text-ludo-xs font-mono text-ink-faint uppercase tracking-wider">
                            Loading Syndicate Dossier...
                        </div>
                    </div>
                )
            )}

            {activeTab === "hall" && clan && (
                <ClanHallTab
                    clan={clan}
                    levelConfig={levelConfig}
                    warCall={warCall}
                    activeWar={activeWar}
                    stakes={stakes}
                    chatMessages={chatMessages}
                    address={activeWallet}
                    chatInput={chatInput}
                    chatEmotes={chatEmotes}
                    chatEmojiOpen={chatEmojiOpen}
                    sendingChat={sendingChat}
                    chatThreadRef={chatThreadRef}
                    chatEndRef={chatEndRef}
                    onSelectTab={(t) => setActiveTab(t)}
                    onChatInputChange={setChatInput}
                    onChatEmotesChange={setChatEmotes}
                    onToggleEmoji={() => setChatEmojiOpen((open) => !open)}
                    onCloseEmoji={() => setChatEmojiOpen(false)}
                    onSendMessage={() => void handleSendMessage()}
                />
            )}

            {activeTab === "war" && clan && (
                <ClanWarTab
                    clan={clan}
                    isOfficer={isOfficer}
                    address={activeWallet}
                    warCall={warCall}
                    stakes={stakes}
                    totalCommitted={totalCommitted}
                    activeWar={activeWar}
                    fixtures={fixtures}
                    buyInSubmitting={buyInSubmitting}
                    buyInError={buyInError}
                    formatSeatLabel={formatSeatLabel}
                    onOpenPostNotice={() => setIsPostingNotice(true)}
                    onOpenWarBoard={(bracket) => {
                        void fetchWarBoard(bracket);
                        setShowWarBoard(true);
                    }}
                    onCancelNotice={() => void cancelNotice().catch((e) => showErr(e, "Failed to cancel notice"))}
                    onStartSearch={() => void startSearch().catch((e) => showErr(e, "Failed to start search"))}
                    onJoinWarRoster={() => void handleJoinWarRoster()}
                    onDeployFixture={handleDeployFixture}
                    onConfirmSchedule={(id) => void handleConfirmSchedule(id)}
                    onOpenScheduleModal={(f) => {
                        setSchedulingFixture(f);
                        setScheduleTimeInput(
                            f.scheduled_at
                                ? formatLocalDateTimeInput(new Date(f.scheduled_at))
                                : formatLocalDateTimeInput(new Date(Date.now() + 2 * 3600 * 1000)),
                        );
                    }}
                />
            )}

            {activeTab === "missions" && (
                <ClanMissionsTab
                    weeklyVault={weeklyVault}
                    missions={missions}
                    onGoToWar={() => setActiveTab("war")}
                    onClose={onClose}
                />
            )}

            {activeTab === "treasury" && clan && (
                <ClanTreasuryTab
                    clan={clan}
                    treasuryLedger={treasuryLedger}
                    isFundingTreasury={isFundingTreasury}
                    fundAmountInput={fundAmountInput}
                    fundSubmitting={fundSubmitting}
                    onToggleFunding={() => setIsFundingTreasury((v) => !v)}
                    onFundAmountChange={setFundAmountInput}
                    onFundSubmit={handleFundTreasurySubmit}
                />
            )}

            {activeTab === "members" && clan && (
                <ClanRosterTab
                    clan={clan}
                    levelConfig={levelConfig}
                    members={members}
                    joinRequests={joinRequests}
                    isCommander={isCommander}
                    isOfficer={isOfficer}
                    onOpenSettings={openSettingsModal}
                    onLeaveClan={() => void leaveClan().catch((e) => showErr(e, "Failed to leave clan"))}
                    onReviewRequest={(cId, wallet, action) =>
                        void reviewRequest(cId, wallet, action).catch((e) =>
                            showErr(e, `Failed to ${action}`),
                        )
                    }
                    onUpdateRole={(wallet, role) =>
                        void updateRole(wallet, role).catch((e) => showErr(e, "Failed to update role"))
                    }
                    onKickMember={(wallet) =>
                        void kickMember(wallet).catch((e) => showErr(e, "Failed to kick member"))
                    }
                />
            )}
        </>
    );

    const renderDesktopRightSidebar = () => {
        if (!clan) return null;
        return (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {/* Active War Status Card */}
                <div className="shrink-0 p-4 border-b border-line-soft space-y-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-muted">
                            Active War Status
                        </span>
                        <div className="flex items-center gap-2">
                            <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-ludo-xs font-mono font-bold ${
                                    clan.treasury_public
                                        ? "bg-positive/10 border-positive/35 text-positive"
                                        : "bg-warn/10 border-warn/35 text-warn"
                                }`}
                            >
                                {clan.treasury_public ? <LuEye className="w-3 h-3" /> : <LuLock className="w-3 h-3" />}
                                <span>{clan.treasury_public ? "Public Vault" : "Members Only"}</span>
                            </span>
                            <button
                                type="button"
                                onClick={() => setCompactSidebarOpen(false)}
                                aria-label="Close hall sidebar"
                                className="xl:hidden w-6 h-6 rounded-lg border border-line-soft bg-surface-recessed flex items-center justify-center text-ink-muted hover:text-ink-strong cursor-pointer"
                            >
                                <LuX className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    </div>

                    {activeWar ? (
                        <div className="rounded-xl border border-warn/40 bg-warn/10 p-3 space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="inline-flex items-center gap-1.5 text-ludo-xs font-mono font-extrabold text-warn uppercase">
                                    <LuSwords className="w-3.5 h-3.5" />
                                    Live War · {activeWar.bracket}v{activeWar.bracket}
                                </span>
                                <span className="text-ludo-sm font-mono font-extrabold text-ink-strong tabular-nums">
                                    {activeWar.clan_a_score} – {activeWar.clan_b_score}
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveTab("war");
                                    setCompactSidebarOpen(false);
                                }}
                                className="w-full py-1.5 rounded-lg bg-warn text-accent-ink text-ludo-xs font-extrabold uppercase tracking-wider cursor-pointer"
                            >
                                Open War Room
                            </button>
                        </div>
                    ) : warCall ? (
                        <div className="rounded-xl border border-accent/35 bg-accent-soft/60 p-3 space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="text-ludo-xs font-mono font-extrabold text-accent uppercase">
                                    War Call · {warCall.bracket}v{warCall.bracket}
                                </span>
                                <span className="text-ludo-xs font-mono font-bold text-ink-strong tabular-nums">
                                    {stakes.length}/{warCall.bracket} Staked
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveTab("war");
                                    setCompactSidebarOpen(false);
                                }}
                                className="w-full py-1.5 rounded-lg bg-accent text-accent-ink text-ludo-xs font-extrabold uppercase tracking-wider cursor-pointer"
                            >
                                View War Call
                            </button>
                        </div>
                    ) : (
                        <div className="rounded-xl border border-line-soft bg-surface-recessed/70 p-3 flex items-center justify-between gap-2.5">
                            <div className="min-w-0">
                                <div className="text-ludo-xs font-bold text-ink-strong">No Active War</div>
                                <div className="text-ludo-xs text-ink-faint truncate">
                                    Ready to issue a syndicate challenge
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveTab("war");
                                    setCompactSidebarOpen(false);
                                    if (isOfficer) setIsPostingNotice(true);
                                }}
                                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-accent-soft border border-accent/40 text-accent hover:bg-accent hover:text-accent-ink text-ludo-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
                            >
                                {isOfficer ? "Post Notice" : "War Room"}
                            </button>
                        </div>
                    )}
                </div>

                {/* Persistent Live Syndicate Hall Chat */}
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-4">
                    <ClanHallTab
                        sidebarCompact
                        clan={clan}
                        levelConfig={levelConfig}
                        warCall={warCall}
                        activeWar={activeWar}
                        stakes={stakes}
                        chatMessages={chatMessages}
                        address={activeWallet}
                        chatInput={chatInput}
                        chatEmotes={chatEmotes}
                        chatEmojiOpen={chatEmojiOpen}
                        sendingChat={sendingChat}
                        chatThreadRef={chatThreadRef}
                        chatEndRef={chatEndRef}
                        onSelectTab={(t) => {
                            setActiveTab(t);
                            setCompactSidebarOpen(false);
                        }}
                        onChatInputChange={setChatInput}
                        onChatEmotesChange={setChatEmotes}
                        onToggleEmoji={() => setChatEmojiOpen((open) => !open)}
                        onCloseEmoji={() => setChatEmojiOpen(false)}
                        onSendMessage={() => void handleSendMessage()}
                    />
                </div>
            </div>
        );
    };

    return (
        <>
            <GamePanelShell
                scopeClass="ludo-arena-scope ludo-clan-scope"
                kicker="// SYNDICATE OPS"
                hideWorkspaceHeader={isDesktop}
                bodyScroll={false}
                title={(
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                        {clan ? (
                            <ClanCrestBadge crest={clan.crest} tag={clan.tag} size="md" />
                        ) : (
                            <span className="hud-chamfer-sm w-7 h-7 rounded-lg bg-accent-soft border border-accent/35 flex items-center justify-center text-accent shrink-0">
                                <SyndicateShieldIcon className="w-4 h-4" active />
                            </span>
                        )}
                        <span className="truncate">{clan ? clan.name : "Tactical Clans"}</span>
                        {clan && (
                            <span className="px-2 py-0.5 rounded-md bg-accent-soft text-accent font-mono text-ludo-xs font-bold border border-accent/35 shrink-0">
                                [{clan.tag}]
                            </span>
                        )}
                    </span>
                )}
                subtitle={
                    clan ? (
                        <span className="inline-flex items-center gap-2 font-mono">
                            <span className="inline-flex items-center gap-1 text-accent font-bold">
                                <LuStar className="w-3 h-3" />
                                LVL {clan.level}
                            </span>
                            <span className="text-ink-faint">•</span>
                            <span className="inline-flex items-center gap-1">
                                <LuTrophy className="w-3 h-3 text-warn" />
                                {clan.division}
                            </span>
                            <span className="text-ink-faint">•</span>
                            <span className="inline-flex items-center gap-1">
                                <LuUsers className="w-3 h-3 text-ink-muted" />
                                {clan.member_count}/{levelConfig?.member_cap ?? 20}
                            </span>
                        </span>
                    ) : (
                        <span>On-chain syndicates, 2v2 squads &amp; wars</span>
                    )
                }
                onClose={onClose}
                hideOrbs
            >
                {isDesktop ? (
                    !clan ? (
                        <div className="flex-1 min-h-0 flex flex-col overflow-hidden max-w-[1480px] mx-auto w-full">
                            {(bannerError || actionSuccess) && (
                                <div className="px-6 pt-4 shrink-0">
                                    <div
                                        className={`px-3 py-2 rounded-xl border text-ludo-xs font-mono flex items-center justify-between gap-2 ${
                                            bannerError
                                                ? "bg-negative/15 border-negative/35 text-negative"
                                                : "bg-positive/15 border-positive/35 text-positive"
                                        }`}
                                    >
                                        <span className="break-words">{bannerError || actionSuccess}</span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setActionError(null);
                                                setActionSuccess(null);
                                            }}
                                            className="text-ink-muted hover:text-ink-strong shrink-0"
                                            aria-label="Dismiss message"
                                        >
                                            <LuX className="w-3.5 h-3.5" />
                                        </button>
                                    </div>
                                </div>
                            )}
                            <div className="flex-1 min-h-0 flex flex-col overflow-hidden max-w-5xl w-full mx-auto">
                                <ClanDiscoverView
                                    searchQuery={searchQuery}
                                    onSearchQueryChange={setSearchQuery}
                                    divisionFilter={divisionFilter}
                                    onDivisionFilterChange={setDivisionFilter}
                                    isSearching={isSearching}
                                    discoveredClans={discoveredClans}
                                    joiningClanId={joiningClanId}
                                    onOpenCreateClan={() => {
                                        setCreateError(null);
                                        setIsCreatingClan(true);
                                    }}
                                    onScoutClan={(id) => setScoutClanTarget(id)}
                                    onJoinClan={(id) => void handleJoinClan(id)}
                                />
                            </div>
                        </div>
                    ) : (
                        <div className="flex-1 min-h-0 flex flex-row overflow-hidden relative max-w-[1480px] mx-auto w-full">
                            {/* Left Main Syndicate Command Column */}
                            <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                                {/* Compact 88px Syndicate Hero Banner */}
                                <div className="shrink-0 px-6 py-3.5 border-b border-line-soft bg-surface-panel/55 flex items-center justify-between gap-4">
                                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                        <ClanCrestBadge crest={clan.crest} tag={clan.tag} size="lg" />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <h2 className="text-ludo-lg font-extrabold text-ink-strong truncate">
                                                    {clan.name}
                                                </h2>
                                                <span className="px-2 py-0.5 rounded-md bg-accent-soft border border-accent/35 text-accent font-mono text-ludo-xs font-bold shrink-0">
                                                    [{clan.tag}]
                                                </span>
                                                <span className="text-ludo-xs font-mono text-ink-muted shrink-0">
                                                    LVL {clan.level} · {clan.division} · {clan.member_count}/{levelConfig?.member_cap ?? 20}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-3 mt-1.5">
                                                <div className="flex items-center gap-2 w-[220px] shrink-0">
                                                    <span className="text-ludo-xs font-mono font-bold text-accent uppercase shrink-0">
                                                        CXP
                                                    </span>
                                                    <HudProgressGauge percent={cxpPct} tone="accent" className="flex-1 min-w-0" />
                                                    <span className="text-ludo-xs font-mono text-ink-faint tabular-nums shrink-0">
                                                        {nextLevelTarget
                                                            ? `${clan.cxp.toLocaleString()}/${nextLevelTarget.toLocaleString()}`
                                                            : "MAX"}
                                                    </span>
                                                </div>
                                                {clan.bio && (
                                                    <span className="hidden 2xl:block text-ludo-xs text-ink-faint truncate italic">
                                                        &ldquo;{clan.bio}&rdquo;
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                        {totalClaimableChips > 0 && (
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    void claimAll()
                                                        .then(() => getSoundEngine().play("claim_reward_burst"))
                                                        .catch((e) => showErr(e, "Claim failed"))
                                                }
                                                disabled={isClaimingAll}
                                                className="px-3 h-9 rounded-xl bg-positive/20 hover:bg-positive/30 border border-positive/40 text-positive font-mono text-ludo-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                            >
                                                <LuCoins className="w-3.5 h-3.5" />
                                                <span>Claim {totalClaimableChips.toLocaleString()}</span>
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setActiveTab("war");
                                                if (isOfficer && !warCall && !activeWar) {
                                                    setIsPostingNotice(true);
                                                }
                                            }}
                                            className="px-3.5 h-9 rounded-xl bg-accent text-accent-ink hover:brightness-110 text-ludo-xs font-extrabold uppercase tracking-[0.12em] inline-flex items-center gap-1.5 transition-all cursor-pointer"
                                        >
                                            <LuSwords className="w-3.5 h-3.5" />
                                            <span>{activeWar ? "Active War" : warCall ? "War Call" : "Start Clan War"}</span>
                                        </button>

                                        {isOfficer && (
                                            <button
                                                type="button"
                                                onClick={openSettingsModal}
                                                aria-label="Clan settings"
                                                title="Clan Settings"
                                                className="w-9 h-9 rounded-xl border border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong hover:border-line-strong inline-flex items-center justify-center transition-colors cursor-pointer"
                                            >
                                                <LuSlidersHorizontal className="w-4 h-4" />
                                            </button>
                                        )}

                                        {!isXlDesktop && (
                                            <button
                                                type="button"
                                                aria-pressed={compactSidebarOpen}
                                                onClick={() => setCompactSidebarOpen((v) => !v)}
                                                className="xl:hidden px-3 h-9 rounded-xl border border-line-soft bg-surface-recessed text-ludo-xs font-bold text-ink-strong hover:border-accent/50 inline-flex items-center gap-1.5 cursor-pointer"
                                            >
                                                <LuMessageSquare className="w-3.5 h-3.5 text-accent" />
                                                <span>Hall</span>
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* Single Clean Underline Navigation Bar */}
                                <div role="tablist" aria-label="Clan sections" className="h-[44px] shrink-0 px-6 border-b border-line-soft bg-surface-panel/35 flex items-center gap-6">
                                    {tabConfig.map((t) => {
                                        const active = activeTab === t.id;
                                        return (
                                            <button
                                                key={t.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                onClick={() => setActiveTab(t.id)}
                                                className={`relative h-full inline-flex items-center gap-1.5 text-ludo-xs font-extrabold uppercase tracking-[0.12em] transition-colors cursor-pointer shrink-0 ${
                                                    active ? "text-ink-strong" : "text-ink-muted hover:text-ink-strong"
                                                }`}
                                            >
                                                <span className={active ? "text-accent" : "text-ink-faint"}>{t.icon}</span>
                                                <span>{t.desktopLabel}</span>
                                                {t.dot && (
                                                    <span
                                                        className={`w-1.5 h-1.5 rounded-full ${
                                                            t.dot === "warn" ? "bg-warn" : "bg-accent"
                                                        }`}
                                                    />
                                                )}
                                                {active && (
                                                    <span className="absolute bottom-0 inset-x-0 h-[2px] bg-accent rounded-full" />
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>

                                {(bannerError || actionSuccess) && (
                                    <div className="px-6 pt-3 shrink-0">
                                        <div
                                            className={`px-3 py-2 rounded-xl border text-ludo-xs font-mono flex items-center justify-between gap-2 ${
                                                bannerError
                                                    ? "bg-negative/15 border-negative/35 text-negative"
                                                    : "bg-positive/15 border-positive/35 text-positive"
                                            }`}
                                        >
                                            <span className="break-words">{bannerError || actionSuccess}</span>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setActionError(null);
                                                    setActionSuccess(null);
                                                }}
                                                className="text-ink-muted hover:text-ink-strong shrink-0"
                                                aria-label="Dismiss message"
                                            >
                                                <LuX className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Main Tab Body */}
                                <div
                                    className={`flex-1 min-h-0 px-6 py-5 ${
                                        activeTab === "hall"
                                            ? "flex flex-col overflow-hidden"
                                            : "overflow-y-auto no-scrollbar"
                                    }`}
                                >
                                    {renderActiveTabBody(true)}
                                </div>
                            </div>

                            {/* Persistent Right Syndicate Hall & War Sidebar (>= 1280px) */}
                            {isXlDesktop && (
                                <aside className="hidden xl:flex w-[336px] shrink-0 min-h-0 flex-col border-l border-line-soft bg-surface-panel/45 overflow-hidden">
                                    {renderDesktopRightSidebar()}
                                </aside>
                            )}

                            {/* Collapsible Hall Drawer (1024px - 1279px) */}
                            {!isXlDesktop && compactSidebarOpen && (
                                <>
                                    <div
                                        className="xl:hidden absolute inset-0 z-20 bg-surface-page/55 backdrop-blur-[2px]"
                                        onClick={() => setCompactSidebarOpen(false)}
                                        aria-hidden="true"
                                    />
                                    <div
                                        role="dialog"
                                        aria-modal="true"
                                        aria-label="Syndicate Hall"
                                        className="xl:hidden absolute inset-y-0 right-0 z-30 w-[336px] max-w-full border-l border-line-strong bg-surface-panel shadow-2xl flex flex-col overflow-hidden"
                                    >
                                        {renderDesktopRightSidebar()}
                                    </div>
                                </>
                            )}
                        </div>
                    )
                ) : (
                    <>
                        {(clan || totalClaimableChips > 0) && (
                            <div className="px-5 py-2.5 border-b border-line-soft bg-surface-recessed/60 relative z-10 shrink-0 flex items-center gap-3">
                                {clan && (
                                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                                        <span className="text-ludo-xs font-mono font-bold text-accent uppercase tracking-wider shrink-0">
                                            CXP
                                        </span>
                                        <HudProgressGauge percent={cxpPct} tone="accent" className="flex-1 min-w-0" />
                                        <span className="text-ludo-xs font-mono text-ink-muted tabular-nums shrink-0">
                                            {nextLevelTarget
                                                ? `${clan.cxp.toLocaleString()} / ${nextLevelTarget.toLocaleString()}`
                                                : `${clan.cxp.toLocaleString()} MAX`}
                                        </span>
                                    </div>
                                )}
                                {totalClaimableChips > 0 && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void claimAll()
                                                .then(() => getSoundEngine().play("claim_reward_burst"))
                                                .catch((e) => showErr(e, "Claim failed"))
                                        }
                                        disabled={isClaimingAll}
                                        className="px-2.5 py-1 rounded-xl bg-positive/20 hover:bg-positive/30 border border-positive/40 text-positive font-mono text-ludo-xs font-bold flex items-center gap-1.5 transition-all shrink-0"
                                    >
                                        <LuCoins className="w-3.5 h-3.5 text-positive" />
                                        <span>{totalClaimableChips.toLocaleString()}</span>
                                    </button>
                                )}
                            </div>
                        )}

                        {(bannerError || actionSuccess) && (
                            <div className="px-5 pt-3 relative z-10 shrink-0">
                                <div
                                    className={`px-3 py-2 rounded-xl border text-ludo-xs font-mono flex items-center justify-between gap-2 ${
                                        bannerError
                                            ? "bg-negative/15 border-negative/35 text-negative"
                                            : "bg-positive/15 border-positive/35 text-positive"
                                    }`}
                                >
                                    <span className="break-words">{bannerError || actionSuccess}</span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setActionError(null);
                                            setActionSuccess(null);
                                        }}
                                        className="text-ink-muted hover:text-ink-strong shrink-0"
                                        aria-label="Dismiss message"
                                    >
                                        <LuX className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                        )}

                        {!clan ? (
                            <ClanDiscoverView
                                searchQuery={searchQuery}
                                onSearchQueryChange={setSearchQuery}
                                divisionFilter={divisionFilter}
                                onDivisionFilterChange={setDivisionFilter}
                                isSearching={isSearching}
                                discoveredClans={discoveredClans}
                                joiningClanId={joiningClanId}
                                onOpenCreateClan={() => {
                                    setCreateError(null);
                                    setIsCreatingClan(true);
                                }}
                                onScoutClan={(id) => setScoutClanTarget(id)}
                                onJoinClan={(id) => void handleJoinClan(id)}
                            />
                        ) : (
                            <div className="flex-1 flex flex-col min-h-0 relative z-10">
                                <div className="px-4 pt-3 pb-2 shrink-0">
                                    <div className="grid grid-cols-6 gap-1 p-1 rounded-2xl bg-surface-recessed border border-line-soft">
                                        {mobileTabConfig.map((t) => {
                                            const active = activeTab === t.id;
                                            return (
                                                <button
                                                    key={t.id}
                                                    type="button"
                                                    onClick={() => setActiveTab(t.id)}
                                                    className={`relative flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl text-ludo-xs font-bold uppercase tracking-wider transition-all border ${
                                                        active
                                                            ? "bg-accent-soft text-accent border-accent/45"
                                                            : "text-ink-muted hover:text-ink-strong border-transparent"
                                                    }`}
                                                >
                                                    <span className={active ? "text-accent" : ""}>{t.icon}</span>
                                                    <span className="truncate max-w-full">{t.label}</span>
                                                    {t.dot && (
                                                        <span
                                                            className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                                                                t.dot === "warn" ? "bg-warn" : "bg-accent"
                                                            }`}
                                                        />
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div
                                    className={`flex-1 min-h-0 px-5 pb-4 pt-1 ${
                                        activeTab === "hall"
                                            ? "flex flex-col overflow-hidden"
                                            : "overflow-y-auto no-scrollbar"
                                    }`}
                                >
                                    {renderActiveTabBody(false)}
                                </div>
                            </div>
                        )}
                    </>
                )}
            </GamePanelShell>

            <CreateClanModal
                open={isCreatingClan}
                createName={createName}
                createTag={createTag}
                createBio={createBio}
                createEmblem={createEmblem}
                createPaletteIdx={createPaletteIdx}
                createSubmitting={createSubmitting}
                createError={createError}
                onNameChange={setCreateName}
                onTagChange={setCreateTag}
                onBioChange={setCreateBio}
                onEmblemChange={setCreateEmblem}
                onPaletteIdxChange={setCreatePaletteIdx}
                onClose={() => setIsCreatingClan(false)}
                onSubmit={handleCreateClanSubmit}
            />

            <PostWarNoticeModal
                open={isPostingNotice}
                clan={clan}
                noticeBracket={noticeBracket}
                noticeFee={noticeFee}
                noticeSubsidy={noticeSubsidy}
                splitStakers={splitStakers}
                splitTreasury={splitTreasury}
                splitLeader={splitLeader}
                splitOfficers={splitOfficers}
                splitSum={splitSum}
                isSplitValid={isSplitValid}
                noticeSubmitting={noticeSubmitting}
                onBracketChange={setNoticeBracket}
                onFeeChange={setNoticeFee}
                onSubsidyChange={setNoticeSubsidy}
                onSplitStakersChange={setSplitStakers}
                onSplitTreasuryChange={setSplitTreasury}
                onSplitLeaderChange={setSplitLeader}
                onSplitOfficersChange={setSplitOfficers}
                onClose={() => setIsPostingNotice(false)}
                onSubmit={handlePostNoticeSubmit}
            />

            <WarBoardModal
                open={showWarBoard}
                clanId={clan?.id}
                warBoard={warBoard}
                matchingCallId={matchingCallId}
                onMatchOpponent={(callId) => void handleMatchOpponent(callId)}
                onClose={() => setShowWarBoard(false)}
            />

            <ScheduleFixtureModal
                fixture={schedulingFixture}
                scheduleTimeInput={scheduleTimeInput}
                scheduleSubmitting={scheduleSubmitting}
                onTimeChange={setScheduleTimeInput}
                onClose={() => setSchedulingFixture(null)}
                onSubmit={handleProposeSchedule}
            />

            <ClanSettingsModal
                open={isEditingSettings}
                member={member}
                settingsPolicy={settingsPolicy}
                settingsBio={settingsBio}
                settingsMinLevel={settingsMinLevel}
                settingsChannel={settingsChannel}
                settingsTreasuryPublic={settingsTreasuryPublic}
                settingsSubmitting={settingsSubmitting}
                onPolicyChange={setSettingsPolicy}
                onBioChange={setSettingsBio}
                onMinLevelChange={setSettingsMinLevel}
                onChannelChange={setSettingsChannel}
                onTreasuryPublicChange={setSettingsTreasuryPublic}
                onClose={() => setIsEditingSettings(false)}
                onSubmit={handleSaveSettings}
            />

            <ClanProfileModal
                isOpen={Boolean(scoutClanTarget)}
                clanIdOrTag={scoutClanTarget}
                onClose={() => setScoutClanTarget(null)}
                onJoined={() => void refreshClan()}
                onInspectMember={onOpenProfile}
            />

            <ComplianceGateModal
                open={compliance.modalOpen}
                status={compliance.status}
                isSubmitting={compliance.isSubmitting}
                error={compliance.error}
                onSubmit={compliance.submitConsent}
                onClose={compliance.closeModal}
                contextLabel="Clan War Stake Buy-In"
            />
        </>
    );
}
