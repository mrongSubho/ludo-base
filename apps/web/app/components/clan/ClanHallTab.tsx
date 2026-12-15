"use client";

import React from "react";
import {
    LuCoins,
    LuMessageSquare,
    LuRadio,
    LuSwords,
    LuTrophy,
    LuUsers,
} from "react-icons/lu";
import Button from "../Button";
import { TacticalChatComposer, TacticalMessageBubble } from "../TacticalChat";
import type { ChatDraftEmote } from "@3077/tokens/emotes";
import type {
    Clan,
    ClanChatMessage,
    ClanLevelConfig,
    ClanWar,
    ClanWarCall,
    ClanWarStake,
} from "@3077/protocol/clan/types";

interface ClanHallTabProps {
    clan: Clan;
    levelConfig: ClanLevelConfig | null;
    warCall: ClanWarCall | null;
    activeWar: ClanWar | null;
    stakes: ClanWarStake[];
    chatMessages: ClanChatMessage[];
    address: string | undefined;
    chatInput: string;
    chatEmotes: ChatDraftEmote[];
    chatEmojiOpen: boolean;
    sendingChat: boolean;
    chatThreadRef: React.RefObject<HTMLDivElement | null>;
    chatEndRef: React.RefObject<HTMLDivElement | null>;
    onSelectTab: (tab: "war" | "treasury" | "members") => void;
    onChatInputChange: (val: string) => void;
    onChatEmotesChange: (emotes: ChatDraftEmote[]) => void;
    onToggleEmoji: () => void;
    onCloseEmoji: () => void;
    onSendMessage: () => void;
    sidebarCompact?: boolean;
}

export function ClanHallTab({
    clan,
    levelConfig,
    warCall,
    activeWar,
    stakes,
    chatMessages,
    address,
    chatInput,
    chatEmotes,
    chatEmojiOpen,
    sendingChat,
    chatThreadRef,
    chatEndRef,
    onSelectTab,
    onChatInputChange,
    onChatEmotesChange,
    onToggleEmoji,
    onCloseEmoji,
    onSendMessage,
    sidebarCompact = false,
}: ClanHallTabProps) {
    return (
        <div className="flex-1 min-h-0 flex flex-col space-y-3">
            {!sidebarCompact && (
                <>
                    {/* 3-Card Quick Stat HUD */}
                    <div className="grid grid-cols-3 gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => onSelectTab("war")}
                            className="p-2.5 rounded-2xl bg-surface-panel border border-line-soft hover:border-warn/45 text-left transition-colors"
                        >
                            <div className="flex items-center gap-1.5 text-ludo-xs font-mono text-warn">
                                <LuTrophy className="w-3.5 h-3.5" />
                                <span>CWR</span>
                            </div>
                            <div className="text-ludo-md font-bold font-mono text-ink-strong mt-0.5 tabular-nums">
                                {clan.cwr.toLocaleString()}
                            </div>
                        </button>
                        <button
                            type="button"
                            onClick={() => onSelectTab("treasury")}
                            className="p-2.5 rounded-2xl bg-surface-panel border border-line-soft hover:border-accent/45 text-left transition-colors"
                        >
                            <div className="flex items-center gap-1.5 text-ludo-xs font-mono text-accent">
                                <LuCoins className="w-3.5 h-3.5" />
                                <span>VAULT</span>
                            </div>
                            <div className="text-ludo-md font-bold font-mono text-ink-strong mt-0.5 tabular-nums truncate">
                                {Number(clan.treasury_balance).toLocaleString()}
                            </div>
                        </button>
                        <button
                            type="button"
                            onClick={() => onSelectTab("members")}
                            className="p-2.5 rounded-2xl bg-surface-panel border border-line-soft hover:border-positive/45 text-left transition-colors"
                        >
                            <div className="flex items-center gap-1.5 text-ludo-xs font-mono text-positive">
                                <LuUsers className="w-3.5 h-3.5" />
                                <span>SQUAD</span>
                            </div>
                            <div className="text-ludo-md font-bold font-mono text-ink-strong mt-0.5 tabular-nums">
                                {clan.member_count}/{levelConfig?.member_cap ?? 20}
                            </div>
                        </button>
                    </div>

                    {/* Active War Banner */}
                    {(warCall || activeWar) && (
                        <div className="p-3.5 rounded-2xl bg-warn/10 border border-warn/35 flex items-center justify-between gap-3 shrink-0">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-xl bg-warn/20 border border-warn/40 flex items-center justify-center text-warn shrink-0">
                                    <LuSwords className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                    <div className="text-ludo-sm font-bold text-warn truncate">
                                        {activeWar
                                            ? `ACTIVE WAR: ${activeWar.clan_a_score} – ${activeWar.clan_b_score}`
                                            : `WAR CALL: ${warCall!.bracket}v${warCall!.bracket} BRACKET`}
                                    </div>
                                    <div className="text-ludo-xs font-mono text-ink-muted truncate">
                                        {activeWar
                                            ? `${activeWar.bracket}v${activeWar.bracket} · ${activeWar.status.replace("_", " ").toUpperCase()}`
                                            : `${warCall!.member_fee.toLocaleString()} CHIPS · ${stakes.length}/${warCall!.bracket} Locked`}
                                    </div>
                                </div>
                            </div>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => onSelectTab("war")}
                                className="text-ludo-xs font-mono uppercase shrink-0"
                            >
                                War Room
                            </Button>
                        </div>
                    )}
                </>
            )}

            {/* Live Plaintext Clan Comms */}
            <div className="flex-1 min-h-0 flex flex-col justify-between rounded-2xl bg-surface-recessed border border-line-soft p-3.5">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-line-soft shrink-0">
                    <span className="inline-flex items-center gap-1.5 text-ludo-xs font-mono font-bold text-accent uppercase tracking-wider">
                        <LuRadio className="w-3.5 h-3.5" />
                        Live Syndicate Comms
                    </span>
                    <span className="text-ludo-xs font-mono text-ink-faint">
                        {chatMessages.length} msgs
                    </span>
                </div>

                <div ref={chatThreadRef} className="chat-thread-scroll flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-2.5 pr-1">
                    {chatMessages.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-ink-faint font-mono text-ludo-xs text-center gap-2 py-8">
                            <LuMessageSquare className="w-6 h-6 text-ink-faint" />
                            <span>Channel open. Coordinate matches &amp; war tactics here.</span>
                        </div>
                    ) : (
                        chatMessages.map((msg) => {
                            const isMine = Boolean(
                                address &&
                                    msg.wallet_address.toLowerCase() === address.toLowerCase(),
                            );
                            return (
                                <TacticalMessageBubble
                                    key={msg.id}
                                    isMine={isMine}
                                    sender={msg.sender_name}
                                    meta={new Date(msg.created_at).toLocaleTimeString([], {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                    })}
                                    content={msg.content}
                                />
                            );
                        })
                    )}
                    <div ref={chatEndRef} />
                </div>

                <TacticalChatComposer
                    className="mt-3"
                    value={chatInput}
                    emotes={chatEmotes}
                    emojiOpen={chatEmojiOpen}
                    onValueChange={onChatInputChange}
                    onEmotesChange={onChatEmotesChange}
                    onEmojiToggle={onToggleEmoji}
                    onEmojiClose={onCloseEmoji}
                    onSend={onSendMessage}
                    placeholder="Transmit tactical message..."
                    ariaLabel="Clan chat message"
                    maxLength={280}
                    maxEncodedLength={280}
                    sending={sendingChat}
                />
            </div>
        </div>
    );
}
