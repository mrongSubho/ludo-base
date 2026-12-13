"use client";

import React from "react";
import {
    LuCalendar,
    LuEye,
    LuLock,
    LuSettings,
    LuSparkles,
    LuSwords,
} from "react-icons/lu";
import Button from "../Button";
import {
    ClanCrestBadge,
    CREST_EMBLEMS,
    CREST_PALETTES,
    type CrestEmblem,
} from "../ClanCrestBadge";
import { HudCornerTicks } from "../HudPrimitives";
import { CloseReticleIcon } from "../icons";
import type {
    Clan,
    ClanJoinPolicy,
    ClanMember,
    ClanWarCall,
    ClanWarFixture,
} from "@3077/protocol/clan/types";

interface CreateClanModalProps {
    open: boolean;
    createName: string;
    createTag: string;
    createBio: string;
    createEmblem: CrestEmblem;
    createPaletteIdx: number;
    createSubmitting: boolean;
    createError: string | null;
    onNameChange: (v: string) => void;
    onTagChange: (v: string) => void;
    onBioChange: (v: string) => void;
    onEmblemChange: (v: CrestEmblem) => void;
    onPaletteIdxChange: (idx: number) => void;
    onClose: () => void;
    onSubmit: (e: React.FormEvent) => void;
}

export function CreateClanModal({
    open,
    createName,
    createTag,
    createBio,
    createEmblem,
    createPaletteIdx,
    createSubmitting,
    createError,
    onNameChange,
    onTagChange,
    onBioChange,
    onEmblemChange,
    onPaletteIdxChange,
    onClose,
    onSubmit,
}: CreateClanModalProps) {
    if (!open) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-surface-page/75 backdrop-blur-md">
            <div
                className="ludo-arena-scope ludo-clan-scope panel-shell-3077 relative w-full max-w-md p-6 rounded-[28px] border border-line-strong shadow-2xl space-y-4 text-ink-strong font-sans overflow-hidden"
                style={{
                    backgroundImage: "var(--panel-bg-image, var(--ludo-bg-cosmic))",
                    backgroundColor: "var(--panel-bg, rgba(11, 15, 23, 0.98))",
                    backdropFilter: "blur(32px)",
                }}
            >
                <HudCornerTicks />
                <h3 className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2 relative z-10">
                    <LuSparkles className="w-5 h-5 text-accent" />
                    <span>Forge Tactical Clan</span>
                </h3>
                <div className="p-3 rounded-xl bg-accent-soft border border-accent/25 text-ludo-xs font-mono text-accent relative z-10">
                    Clan creation fee: <strong>10,000 CHIPS</strong>, verified pre-flight before transferring to the protocol treasury on Base Sepolia.
                </div>

                {createError && (
                    <div className="p-2.5 rounded-xl bg-negative/15 border border-negative/30 text-ludo-xs font-mono text-negative relative z-10">
                        {createError}
                    </div>
                )}

                <form onSubmit={onSubmit} className="space-y-3 font-mono text-ludo-xs relative z-10">
                    <div className="flex items-center gap-3 p-2.5 rounded-xl bg-surface-recessed border border-line-soft">
                        <ClanCrestBadge
                            crest={{
                                emblem: createEmblem,
                                primary: CREST_PALETTES[createPaletteIdx].primary,
                                secondary: CREST_PALETTES[createPaletteIdx].secondary,
                            }}
                            tag={createTag || "TAG"}
                            size="lg"
                        />
                        <div className="flex-1 space-y-1.5">
                            <div className="flex gap-1.5">
                                {CREST_EMBLEMS.map((em) => (
                                    <button
                                        key={em}
                                        type="button"
                                        onClick={() => onEmblemChange(em)}
                                        className={`px-2 py-1 rounded border capitalize ${
                                            createEmblem === em
                                                ? "border-accent bg-accent-soft text-accent"
                                                : "border-line-soft bg-surface-panel text-ink-muted"
                                        }`}
                                    >
                                        {em}
                                    </button>
                                ))}
                            </div>
                            <div className="flex gap-2">
                                {CREST_PALETTES.map((pal, idx) => (
                                    <button
                                        key={pal.label}
                                        type="button"
                                        onClick={() => onPaletteIdxChange(idx)}
                                        className={`w-5 h-5 rounded-full border-2 ${
                                            createPaletteIdx === idx ? "border-ink-strong scale-110" : "border-transparent opacity-70"
                                        }`}
                                        style={{ backgroundColor: pal.primary }}
                                        aria-label={pal.label}
                                    />
                                ))}
                            </div>
                        </div>
                    </div>

                    <div>
                        <label className="text-ink-muted block mb-1">Clan Name (3-24 chars)</label>
                        <input
                            type="text"
                            required
                            minLength={3}
                            maxLength={24}
                            value={createName}
                            onChange={(e) => onNameChange(e.target.value)}
                            placeholder="e.g. Cyber Vanguard"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong placeholder:text-ink-faint focus:outline-none focus:border-accent/60"
                        />
                    </div>

                    <div>
                        <label className="text-ink-muted block mb-1">Clan Tag (2-5 uppercase chars)</label>
                        <input
                            type="text"
                            required
                            minLength={2}
                            maxLength={5}
                            value={createTag}
                            onChange={(e) => onTagChange(e.target.value.toUpperCase())}
                            placeholder="e.g. CYBER"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong placeholder:text-ink-faint focus:outline-none focus:border-accent/60 uppercase"
                        />
                    </div>

                    <div>
                        <label className="text-ink-muted block mb-1">Motto / Bio (optional)</label>
                        <input
                            type="text"
                            maxLength={200}
                            value={createBio}
                            onChange={(e) => onBioChange(e.target.value)}
                            placeholder="Tactical supremacy on Base Sepolia"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong placeholder:text-ink-faint focus:outline-none focus:border-accent/60"
                        />
                    </div>

                    <div className="flex gap-2 pt-2">
                        <Button
                            variant="secondary"
                            size="md"
                            type="button"
                            onClick={onClose}
                            className="flex-1"
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="primary"
                            size="md"
                            type="submit"
                            disabled={createSubmitting}
                            className="flex-1"
                        >
                            {createSubmitting ? "Checking & Approving..." : "Forge Clan (10,000)"}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
}

interface PostWarNoticeModalProps {
    open: boolean;
    clan: Clan | null;
    noticeBracket: 5 | 10 | 15 | 20;
    noticeFee: number;
    noticeSubsidy: number;
    splitStakers: number;
    splitTreasury: number;
    splitLeader: number;
    splitOfficers: number;
    splitSum: number;
    isSplitValid: boolean;
    noticeSubmitting: boolean;
    onBracketChange: (b: 5 | 10 | 15 | 20) => void;
    onFeeChange: (v: number) => void;
    onSubsidyChange: (v: number) => void;
    onSplitStakersChange: (v: number) => void;
    onSplitTreasuryChange: (v: number) => void;
    onSplitLeaderChange: (v: number) => void;
    onSplitOfficersChange: (v: number) => void;
    onClose: () => void;
    onSubmit: (e: React.FormEvent) => void;
}

export function PostWarNoticeModal({
    open,
    clan,
    noticeBracket,
    noticeFee,
    noticeSubsidy,
    splitStakers,
    splitTreasury,
    splitLeader,
    splitOfficers,
    splitSum,
    isSplitValid,
    noticeSubmitting,
    onBracketChange,
    onFeeChange,
    onSubsidyChange,
    onSplitStakersChange,
    onSplitTreasuryChange,
    onSplitLeaderChange,
    onSplitOfficersChange,
    onClose,
    onSubmit,
}: PostWarNoticeModalProps) {
    if (!open) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-surface-page/75 backdrop-blur-md">
            <div
                className="ludo-arena-scope ludo-clan-scope panel-shell-3077 relative w-full max-w-md p-6 rounded-[28px] border border-warn/45 shadow-2xl space-y-4 text-ink-strong font-sans overflow-hidden"
                style={{
                    backgroundImage: "var(--panel-bg-image, var(--ludo-bg-cosmic))",
                    backgroundColor: "var(--panel-bg, rgba(11, 15, 23, 0.98))",
                    backdropFilter: "blur(32px)",
                }}
            >
                <HudCornerTicks />
                <h3 className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2 relative z-10">
                    <LuSwords className="w-5 h-5 text-warn" />
                    <span>Call to Arms: Post War Notice</span>
                </h3>
                <form onSubmit={onSubmit} className="space-y-4 font-mono text-ludo-xs relative z-10">
                    <div>
                        <label className="text-ink-muted block mb-1">Bracket Size</label>
                        <div className="grid grid-cols-4 gap-2">
                            {([5, 10, 15, 20] as const).map((b) => (
                                <button
                                    key={b}
                                    type="button"
                                    onClick={() => onBracketChange(b)}
                                    className={`py-2 rounded-xl border text-center font-bold ${
                                        noticeBracket === b
                                            ? "border-warn bg-warn/20 text-warn"
                                            : "border-line-soft bg-surface-recessed text-ink-muted"
                                    }`}
                                >
                                    {b}v{b}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                        <div>
                            <label className="text-ink-muted block mb-1">Member Entry Fee</label>
                            <input
                                type="text"
                                inputMode="numeric"
                                value={String(noticeFee || "")}
                                onChange={(e) => {
                                    const digits = e.target.value.replace(/[^0-9]/g, "");
                                    onFeeChange(digits ? Number(digits) : 0);
                                }}
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                enterKeyHint="next"
                                className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong focus:outline-none focus:border-warn"
                            />
                        </div>
                        <div>
                            <label className="text-ink-muted block mb-1">Treasury Subsidy</label>
                            <input
                                type="text"
                                inputMode="numeric"
                                value={String(noticeSubsidy || 0)}
                                onChange={(e) => {
                                    const digits = e.target.value.replace(/[^0-9]/g, "");
                                    const max = Number(clan?.treasury_balance || 0);
                                    const next = digits ? Number(digits) : 0;
                                    onSubsidyChange(Math.min(max, next));
                                }}
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                enterKeyHint="done"
                                className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong focus:outline-none focus:border-warn"
                            />
                        </div>
                    </div>

                    <div className="text-ink-muted">
                        Target War Pot: <strong className="text-warn">{(noticeBracket * noticeFee).toLocaleString()} CHIPS</strong> ({noticeBracket * 3} fixtures)
                    </div>

                    <div className="p-3 rounded-xl bg-surface-recessed border border-line-soft space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-ink-faint font-bold">20% Governance Split</span>
                            <span className={isSplitValid ? "text-positive font-bold" : "text-negative font-bold"}>
                                Sum: {splitSum}% {isSplitValid ? "OK" : "(Must equal 100%)"}
                            </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="text-ink-muted block">Stakers: {splitStakers}%</label>
                                <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    value={splitStakers}
                                    onChange={(e) => onSplitStakersChange(Number(e.target.value))}
                                    className="w-full accent-amber-400"
                                />
                            </div>
                            <div>
                                <label className="text-ink-muted block">Treasury: {splitTreasury}%</label>
                                <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    value={splitTreasury}
                                    onChange={(e) => onSplitTreasuryChange(Number(e.target.value))}
                                    className="w-full accent-emerald-400"
                                />
                            </div>
                            <div>
                                <label className="text-ink-muted block">Leader (max 50%): {splitLeader}%</label>
                                <input
                                    type="range"
                                    min={0}
                                    max={50}
                                    value={splitLeader}
                                    onChange={(e) => onSplitLeaderChange(Number(e.target.value))}
                                    className="w-full accent-cyan-400"
                                />
                            </div>
                            <div>
                                <label className="text-ink-muted block">Officers (max 50%): {splitOfficers}%</label>
                                <input
                                    type="range"
                                    min={0}
                                    max={50}
                                    value={splitOfficers}
                                    onChange={(e) => onSplitOfficersChange(Number(e.target.value))}
                                    className="w-full accent-cyan-400"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="flex gap-2 pt-2">
                        <Button
                            variant="secondary"
                            size="md"
                            type="button"
                            onClick={onClose}
                            className="flex-1"
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="primary"
                            size="md"
                            type="submit"
                            disabled={noticeSubmitting || !isSplitValid}
                            className="flex-1"
                        >
                            {noticeSubmitting ? "Posting..." : "Broadcast Notice"}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
}

interface WarBoardModalProps {
    open: boolean;
    clanId: string | undefined;
    warBoard: Array<ClanWarCall & { clan?: Pick<Clan, "name" | "tag" | "crest" | "cwr"> | null }>;
    matchingCallId: string | null;
    onMatchOpponent: (callId: string) => void;
    onClose: () => void;
}

export function WarBoardModal({
    open,
    clanId,
    warBoard,
    matchingCallId,
    onMatchOpponent,
    onClose,
}: WarBoardModalProps) {
    if (!open) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-surface-page/75 backdrop-blur-md">
            <div
                className="ludo-arena-scope ludo-clan-scope panel-shell-3077 relative w-full max-w-lg max-h-[80vh] flex flex-col p-6 rounded-[28px] border border-line-strong shadow-2xl space-y-4 text-ink-strong font-sans overflow-hidden"
                style={{
                    backgroundImage: "var(--panel-bg-image, var(--ludo-bg-cosmic))",
                    backgroundColor: "var(--panel-bg, rgba(11, 15, 23, 0.98))",
                    backdropFilter: "blur(32px)",
                }}
            >
                <HudCornerTicks />
                <div className="flex items-center justify-between gap-2 relative z-10">
                    <h3 className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2">
                        <LuSwords className="w-5 h-5 text-warn" />
                        <span>Open War Board</span>
                    </h3>
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={onClose}
                        aria-label="Close Open War Board"
                        className="panel-close-3077 bg-surface-hover border border-line-soft shrink-0"
                    >
                        <CloseReticleIcon className="icon-md" />
                    </Button>
                </div>

                <div className="flex-1 overflow-y-auto no-scrollbar space-y-3 relative z-10">
                    {warBoard.filter((c) => c.clan_id !== clanId).length === 0 ? (
                        <div className="py-12 text-center text-ink-faint font-mono text-ludo-xs">
                            No other clans currently searching in this bracket. Your notice is listed for other clans to match!
                        </div>
                    ) : (
                        warBoard
                            .filter((c) => c.clan_id !== clanId)
                            .map((c) => (
                                <div
                                    key={c.id}
                                    className="p-3.5 rounded-2xl bg-surface-panel border border-line-soft flex flex-wrap items-center justify-between gap-3 text-ludo-xs font-mono"
                                >
                                    <div className="flex items-center gap-3">
                                        <ClanCrestBadge crest={c.clan?.crest} tag={c.clan?.tag} size="md" />
                                        <div>
                                            <div className="font-bold text-ink-strong text-ludo-sm">
                                                {c.clan?.name} <span className="text-accent">[{c.clan?.tag}]</span>
                                            </div>
                                            <div className="text-ink-muted">
                                                {c.bracket}v{c.bracket} • Stake: {Number(c.total_stake).toLocaleString()} CHIPS • CWR: {c.clan?.cwr}
                                            </div>
                                        </div>
                                    </div>

                                    <button
                                        disabled={matchingCallId === c.id}
                                        onClick={() => onMatchOpponent(c.id)}
                                        className="px-4 py-2 rounded-xl bg-warn/20 hover:bg-warn/30 border border-warn/40 text-warn font-bold transition-all"
                                    >
                                        {matchingCallId === c.id ? "Matching..." : "Match Clan"}
                                    </button>
                                </div>
                            ))
                    )}
                </div>
            </div>
        </div>
    );
}

interface ScheduleFixtureModalProps {
    fixture: ClanWarFixture | null;
    scheduleTimeInput: string;
    scheduleSubmitting: boolean;
    onTimeChange: (v: string) => void;
    onClose: () => void;
    onSubmit: (e: React.FormEvent) => void;
}

export function ScheduleFixtureModal({
    fixture,
    scheduleTimeInput,
    scheduleSubmitting,
    onTimeChange,
    onClose,
    onSubmit,
}: ScheduleFixtureModalProps) {
    if (!fixture) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-surface-page/75 backdrop-blur-md">
            <div
                className="ludo-arena-scope ludo-clan-scope panel-shell-3077 relative w-full max-w-sm p-6 rounded-[28px] border border-line-strong shadow-2xl space-y-4 text-ink-strong font-sans overflow-hidden"
                style={{
                    backgroundImage: "var(--panel-bg-image, var(--ludo-bg-cosmic))",
                    backgroundColor: "var(--panel-bg, rgba(11, 15, 23, 0.98))",
                    backdropFilter: "blur(32px)",
                }}
            >
                <HudCornerTicks />
                <h3 className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2 relative z-10">
                    <LuCalendar className="w-5 h-5 text-accent" />
                    <span>Schedule Fixture #{fixture.fixture_index}</span>
                </h3>
                <form onSubmit={onSubmit} className="space-y-3 font-mono text-ludo-xs relative z-10">
                    <div>
                        <label className="text-ink-muted block mb-1">Proposed Match Time (Local)</label>
                        <input
                            type="datetime-local"
                            required
                            value={scheduleTimeInput}
                            onChange={(e) => onTimeChange(e.target.value)}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong focus:outline-none focus:border-accent/60"
                        />
                    </div>
                    <div className="flex gap-2 pt-2">
                        <Button type="button" variant="secondary" size="md" onClick={onClose} className="flex-1">
                            Cancel
                        </Button>
                        <Button type="submit" variant="primary" size="md" disabled={scheduleSubmitting} className="flex-1">
                            {scheduleSubmitting ? "Sending..." : "Send Proposal"}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
}

interface ClanSettingsModalProps {
    open: boolean;
    member: ClanMember | null;
    settingsPolicy: ClanJoinPolicy;
    settingsBio: string;
    settingsMinLevel: number;
    settingsChannel: string;
    settingsTreasuryPublic: boolean;
    settingsSubmitting: boolean;
    onPolicyChange: (p: ClanJoinPolicy) => void;
    onBioChange: (v: string) => void;
    onMinLevelChange: (v: number) => void;
    onChannelChange: (v: string) => void;
    onTreasuryPublicChange: (v: boolean) => void;
    onClose: () => void;
    onSubmit: (e: React.FormEvent) => void;
}

export function ClanSettingsModal({
    open,
    member,
    settingsPolicy,
    settingsBio,
    settingsMinLevel,
    settingsChannel,
    settingsTreasuryPublic,
    settingsSubmitting,
    onPolicyChange,
    onBioChange,
    onMinLevelChange,
    onChannelChange,
    onTreasuryPublicChange,
    onClose,
    onSubmit,
}: ClanSettingsModalProps) {
    if (!open) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-surface-page/75 backdrop-blur-md">
            <div
                className="ludo-arena-scope ludo-clan-scope panel-shell-3077 relative w-full max-w-md p-6 rounded-[28px] border border-line-strong shadow-2xl space-y-4 text-ink-strong font-sans overflow-hidden"
                style={{
                    backgroundImage: "var(--panel-bg-image, var(--ludo-bg-cosmic))",
                    backgroundColor: "var(--panel-bg, rgba(11, 15, 23, 0.98))",
                    backdropFilter: "blur(32px)",
                }}
            >
                <HudCornerTicks />
                <h3 className="text-ludo-lg font-bold text-ink-strong flex items-center gap-2 relative z-10">
                    <LuSettings className="w-5 h-5 text-accent" />
                    <span>Clan Settings</span>
                </h3>
                <form onSubmit={onSubmit} className="space-y-3 font-mono text-ludo-xs relative z-10">
                    <div>
                        <label className="text-ink-muted block mb-1">Join Policy</label>
                        <div className="grid grid-cols-3 gap-2">
                            {(["open", "request", "invite_only"] as ClanJoinPolicy[]).map((p) => (
                                <button
                                    key={p}
                                    type="button"
                                    onClick={() => onPolicyChange(p)}
                                    className={`py-2 rounded-xl border uppercase font-bold ${
                                        settingsPolicy === p
                                            ? "border-accent bg-accent-soft text-accent"
                                            : "border-line-soft bg-surface-recessed text-ink-muted"
                                    }`}
                                >
                                    {p.replace("_", " ")}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div>
                        <label className="text-ink-muted block mb-1">Motto / Bio</label>
                        <input
                            type="text"
                            maxLength={200}
                            value={settingsBio}
                            onChange={(e) => onBioChange(e.target.value)}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            enterKeyHint="next"
                            className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong focus:outline-none focus:border-accent/60"
                        />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div>
                            <label className="text-ink-muted block mb-1">Min Player Level</label>
                            <input
                                type="text"
                                inputMode="numeric"
                                value={String(settingsMinLevel || 1)}
                                onChange={(e) => {
                                    const digits = e.target.value.replace(/[^0-9]/g, "");
                                    onMinLevelChange(digits ? Math.max(1, Number(digits)) : 1);
                                }}
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                enterKeyHint="next"
                                className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong focus:outline-none focus:border-accent/60"
                            />
                        </div>
                        <div>
                            <label className="text-ink-muted block mb-1">Farcaster Channel</label>
                            <input
                                type="text"
                                maxLength={64}
                                placeholder="/ludo-clan"
                                value={settingsChannel}
                                onChange={(e) => onChannelChange(e.target.value)}
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                enterKeyHint="done"
                                className="w-full px-3 py-2 rounded-xl bg-surface-recessed border border-line-soft text-ink-strong placeholder:text-ink-faint focus:outline-none focus:border-accent/60"
                            />
                        </div>
                    </div>
                    {member?.role === "commander" && (
                        <div className="pt-1">
                            <label className="text-ink-muted block mb-1">
                                Treasury Balance &amp; P&amp;L Visibility (Commander)
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    type="button"
                                    onClick={() => onTreasuryPublicChange(false)}
                                    className={`py-2 px-2 rounded-xl border uppercase font-bold inline-flex items-center justify-center gap-1.5 ${
                                        !settingsTreasuryPublic
                                            ? "border-warn bg-warn/15 text-warn"
                                            : "border-line-soft bg-surface-recessed text-ink-muted"
                                    }`}
                                >
                                    <LuLock className="w-3.5 h-3.5" />
                                    <span>Members Only</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onTreasuryPublicChange(true)}
                                    className={`py-2 px-2 rounded-xl border uppercase font-bold inline-flex items-center justify-center gap-1.5 ${
                                        settingsTreasuryPublic
                                            ? "border-positive bg-positive/15 text-positive"
                                            : "border-line-soft bg-surface-recessed text-ink-muted"
                                    }`}
                                >
                                    <LuEye className="w-3.5 h-3.5" />
                                    <span>Public</span>
                                </button>
                            </div>
                        </div>
                    )}
                    <div className="flex gap-2 pt-2">
                        <Button type="button" variant="secondary" size="md" onClick={onClose} className="flex-1">
                            Cancel
                        </Button>
                        <Button type="submit" variant="primary" size="md" disabled={settingsSubmitting} className="flex-1">
                            {settingsSubmitting ? "Saving..." : "Save Settings"}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
}
