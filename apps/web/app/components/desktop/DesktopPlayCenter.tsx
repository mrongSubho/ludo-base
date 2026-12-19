'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { formatUnits } from 'viem';
import { Button } from '../Button';
import { PilotAvatar } from '../PilotAvatar';
import ComplianceGateModal from '../ComplianceGateModal';
import { DesktopSquadStage } from './DesktopSquadStage';
import { parseEmotePayload } from '../EmoteTray';
import { useToast } from '../Toast';
import {
    ChipsHexIcon,
    ClassicGridIcon,
    CtfFlagBeaconIcon,
    EyeSpectateIcon,
    OverdriveBoltIcon,
    PilotAvatarFallbackIcon,
    QuickDeployIcon,
    SimBotIcon,
    SnakesLadderIcon,
    SquadRoomIcon,
} from '../icons';
import {
    ENTRY_FEE_TIERS,
    formatDialTierLabel,
    getEntryFeeTierName,
} from '@3077/engine/entryFeeDial';
import { getProgression } from '@3077/engine/progression';
import { emoteSoundIdFor } from '@3077/engine/audio/boardAudioState';
import { formatCompactChips } from '@3077/web3/chips';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { clampChatText, parseChatPayload, type ChatEvent } from '@3077/client/chat';
import {
    EMOTE_TTL_MS,
    PROJECTILE_TTL_MS,
    type EmoteEvent,
    type ProjectileEvent,
    type ProjectileId,
} from '@3077/tokens/emotes';
import { useChipsBalance } from '@/hooks/useChipsBalance';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useGameData } from '@/hooks/GameDataContext';
import { usePreferences } from '@/hooks/usePreferences';
import { TABLE_LOCK_IN_SECS, useMatchQueue } from '@/hooks/MatchQueueContext';
import { useTeamUpContext } from '@/hooks/TeamUpContext';
import { useRoomAnnounce } from '@/hooks/useRoomAnnounce';
import { setDeployModeTheme } from '@/lib/deployTheme';
import type { BotDifficulty, LobbySlot, PlayerColor } from '@3077/engine/types';
import type { OnlinePlayer } from '../teamup/teamupHelpers';
import type { BroadcastData } from '../activity/activityTypes';
import type { DesktopDrawerId, DesktopWorkspaceId } from './DesktopNavRail';
import type {
    ShowcaseLiveOnlineConfig,
    ShowcaseLiveSquadConfig,
    ShowcaseSocialFeed,
    TableSettingNotice,
} from './showcase/showcaseTypes';

const DesktopArenaShowcase = dynamic(() => import('./DesktopArenaShowcase'), {
    ssr: false,
    loading: () => (
        <div className="w-full h-[360px] xl:h-[430px] flex items-center justify-center">
            <div className="w-7 h-7 rounded-full border-2 border-accent/25 border-t-accent animate-spin" />
        </div>
    ),
});

const InvitePopupSheet = dynamic(() =>
    import('../teamup/InvitePopupSheet').then((m) => m.InvitePopupSheet),
);

export type PlayGameMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
export type PlayMatchShape = '1v1' | '2v2' | '4P';
type PlayDockTab = 'online' | 'squad' | 'practice';

interface DesktopPlayCenterProps {
    gameMode: PlayGameMode;
    setGameMode: (mode: PlayGameMode) => void;
    matchType: PlayMatchShape;
    setMatchType: (shape: PlayMatchShape) => void;
    wager: number;
    setWager: (wager: number) => void;
    botDifficulty: BotDifficulty;
    onChangeBotDifficulty: (diff: BotDifficulty) => void;
    onStartGame: (isBot?: boolean, diff?: BotDifficulty) => void;
    onStartPassAndPlay: () => void;
    onWatchMatch: (roomCode: string) => void;
    onOpenProfile: (address: string) => void;
    onSelectWorkspace: (workspace: DesktopWorkspaceId) => void;
    onOpenDrawer: (drawer: Exclude<DesktopDrawerId, null>) => void;
    broadcastData?: BroadcastData;
}

const COMBAT_MODES: ReadonlyArray<{
    id: PlayGameMode;
    label: string;
    heroTitle: string;
    eyebrow: string;
    summary: string;
    Icon: React.ComponentType<{ className?: string; active?: boolean }>;
}> = [
    {
        id: 'power',
        label: 'Power',
        heroTitle: 'Power Arena',
        eyebrow: '15×15 · 6 Power Tiles',
        summary:
            'Six tactical power tiles spawn across the track. Chain Boosts, Shields, Teleports, and Nukes to extract all four tokens home.',
        Icon: OverdriveBoltIcon,
    },
    {
        id: 'classic',
        label: 'Classic',
        heroTitle: 'Classic Ludo',
        eyebrow: '15×15 · Pure Positional',
        summary:
            'Zero items or modifiers. Pure four-token positional discipline, double-token blockades, star safes, and exact home rolls.',
        Icon: ClassicGridIcon,
    },
    {
        id: 'quicky',
        label: 'Quicky',
        heroTitle: 'Quicky Blitz',
        eyebrow: '11×11 · 2-Token Sprint',
        summary:
            'Accelerated two-token sprint on a compact court built for rapid four-minute duels and immediate captures.',
        Icon: QuickDeployIcon,
    },
    {
        id: 'snakes',
        label: 'Snakes',
        heroTitle: 'Snakes 100',
        eyebrow: '10×10 · 100-Tile Climb',
        summary:
            'Serpentine 100-tile race with warp ladders, hazard chutes, and direct token knockbacks.',
        Icon: SnakesLadderIcon,
    },
    {
        id: 'ctf',
        label: 'CTF',
        heroTitle: 'Capture Flag',
        eyebrow: 'Objective · Beacon Extraction',
        summary:
            'Claim the center beacon, intercept rival carriers via pass-over steals, and escort the flag safely home.',
        Icon: CtfFlagBeaconIcon,
    },
];

const FORMATIONS: ReadonlyArray<{
    id: PlayMatchShape;
    shortLabel: string;
    label: string;
    payoutHint: string;
    seatCount: number;
    deployTone: 'arena' | 'team';
}> = [
    {
        id: '1v1',
        shortLabel: '1v1',
        label: '1v1 Duel',
        payoutHint: 'Winner Takes All',
        seatCount: 2,
        deployTone: 'arena',
    },
    {
        id: '2v2',
        shortLabel: '2v2',
        label: '2v2 Squad',
        payoutHint: '50 / 50 Team Split',
        seatCount: 4,
        deployTone: 'team',
    },
    {
        id: '4P',
        shortLabel: '4P',
        label: '4P Arena',
        payoutHint: '75 / 25 Podium',
        seatCount: 4,
        deployTone: 'arena',
    },
];

const AI_TIERS: ReadonlyArray<{
    id: BotDifficulty;
    label: string;
    desc: string;
}> = [
    { id: 'rookie', label: 'Rookie', desc: 'Casual' },
    { id: 'pro', label: 'Pro', desc: 'Balanced' },
    { id: 'master', label: 'Master', desc: 'Tactical' },
];

export const MATCH_HOUSE_FEE_BPS = 500; // 5% house / protocol cut
export const MATCH_BURN_FEE_BPS = 200; // 2% CHIPS burn
const MATCH_FEE_BPS_DENOM = 10_000;

export interface MatchPayoutEstimate {
    grossPot: number;
    houseCut: number;
    burnCut: number;
    netPool: number;
    /** Per-player net win (sole winner in 1v1, each teammate in 2v2, 1st place in 4P). */
    playerWin: number;
    /** 2nd-place podium payout in 4P Arena (25% of net pool); 0 for 1v1 and 2v2. */
    runnerUpWin: number;
    /** Per-player net profit above entry stake. */
    netProfit: number;
}

/**
 * Computes per-player net CHIPS payout after 5% house cut + 2% burn (93% net pool),
 * matching MatchPool / payoutPlan.ts splits (1v1 100%, 2v2 50/50, 4P 75/25 podium).
 */
export function computeNetMatchPayout(
    stake: number,
    shape: PlayMatchShape,
): MatchPayoutEstimate {
    if (!Number.isFinite(stake) || stake <= 0) {
        return {
            grossPot: 0,
            houseCut: 0,
            burnCut: 0,
            netPool: 0,
            playerWin: 0,
            runnerUpWin: 0,
            netProfit: 0,
        };
    }
    const seatCount = shape === '1v1' ? 2 : 4;
    const grossPot = Math.floor(stake * seatCount);
    const houseCut = Math.floor((grossPot * MATCH_HOUSE_FEE_BPS) / MATCH_FEE_BPS_DENOM);
    const burnCut = Math.floor((grossPot * MATCH_BURN_FEE_BPS) / MATCH_FEE_BPS_DENOM);
    const netPool = Math.max(0, grossPot - houseCut - burnCut);

    if (shape === '1v1') {
        return {
            grossPot,
            houseCut,
            burnCut,
            netPool,
            playerWin: netPool,
            runnerUpWin: 0,
            netProfit: Math.max(0, netPool - stake),
        };
    }

    if (shape === '2v2') {
        const playerWin = Math.floor(netPool / 2);
        return {
            grossPot,
            houseCut,
            burnCut,
            netPool,
            playerWin,
            runnerUpWin: 0,
            netProfit: Math.max(0, playerWin - stake),
        };
    }

    // 4P Arena top-2 podium: 1st 75%, 2nd 25% (exact remainder to 1st)
    const runnerUpWin = Math.floor((netPool * 25) / 100);
    const playerWin = netPool - runnerUpWin;
    return {
        grossPot,
        houseCut,
        burnCut,
        netPool,
        playerWin,
        runnerUpWin,
        netProfit: Math.max(0, playerWin - stake),
    };
}

function formatTicketChips(amount: number): string {
    if (!Number.isFinite(amount) || amount <= 0) return '0';
    const whole = Math.floor(amount);
    if (whole < 100_000) return whole.toLocaleString('en-US');
    return formatCompactChips(whole).toUpperCase();
}

function formatDuration(sec: number): string {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function DesktopPlayCenter({
    gameMode,
    setGameMode,
    matchType,
    setMatchType,
    wager,
    setWager,
    botDifficulty,
    onChangeBotDifficulty,
    onStartGame,
    onStartPassAndPlay,
    onWatchMatch,
    onOpenProfile,
    onSelectWorkspace,
    onOpenDrawer,
    broadcastData: _broadcastData,
}: DesktopPlayCenterProps) {
    const { address, profile, isConnected, isGuest } = useCurrentUser();
    const { preferences } = usePreferences();
    const { friends: friendsData, isBooting: isLoadingFriends } = useGameData();
    const chipsBal = useChipsBalance();
    const toast = useToast();
    const queue = useMatchQueue();
    const {
        roomSecret,
        broadcastSocial,
        swapPlayers,
        kickPlayer,
        sendInvite,
        toggleLobbyReady,
        updateLobbyPrivacy,
        fillEmptySeatsWithBots,
    } = useTeamUpContext();

    const launch = queue?.launch;
    const lobbyState = launch?.lobbyState ?? null;
    const hasSquadRoom = Boolean(lobbyState);
    const isHost = Boolean(launch?.isHost);
    const isQueueActive = Boolean(queue?.isQueueActive);
    const isOnlineQueue = Boolean(isQueueActive && !hasSquadRoom);
    const isOnlineMatched = Boolean(
        isOnlineQueue && queue && (queue.mmStatus === 'matched' || queue.isLockInActive),
    );

    const [dockTab, setDockTab] = useState<PlayDockTab>(() => (hasSquadRoom ? 'squad' : 'online'));
    const [boardBotFillBusy, setBoardBotFillBusy] = useState(false);
    const [boardInteractionSeq, setBoardInteractionSeq] = useState(0);
    const triggerBoardInteraction = useCallback(() => {
        setBoardInteractionSeq((n) => n + 1);
    }, []);
    const prevSquadRef = useRef(hasSquadRoom);

    // ── Unified Realtime Social State (Squad Room + Online Match Lock-In) ─────
    const [tableEmotes, setTableEmotes] = useState<EmoteEvent[]>([]);
    const [tableChats, setTableChats] = useState<Array<ChatEvent & { senderName?: string }>>([]);
    const [tableProjectiles, setTableProjectiles] = useState<ProjectileEvent[]>([]);
    const [teamChatOnly, setTeamChatOnly] = useState(false);

    // ── Live Tabletop Setting Telemetry Overlay (Host + Guests) ───────────────
    const [settingNotice, setSettingNotice] = useState<TableSettingNotice | null>(null);
    const settingTimerRef = useRef<number | null>(null);
    const prevLobbySettingsRef = useRef<{
        roomCode: string;
        joinPolicy?: string;
        allowInspect: boolean;
        allowBetting: boolean;
        turnTimerSecs?: number;
        botDifficulty?: BotDifficulty;
        botCount: number;
        entryFee: number;
    } | null>(null);
    const prevAnnouncedRef = useRef(false);

    const pushSettingNotice = useCallback(
        (next: Omit<TableSettingNotice, 'id'>, playTick = false) => {
            if (settingTimerRef.current) window.clearTimeout(settingTimerRef.current);
            setSettingNotice({ ...next, id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` });
            if (playTick) getSoundEngine().play('ui_select');
            settingTimerRef.current = window.setTimeout(() => {
                setSettingNotice(null);
                settingTimerRef.current = null;
            }, 3_400);
        },
        [],
    );

    useEffect(() => {
        return () => {
            if (settingTimerRef.current) window.clearTimeout(settingTimerRef.current);
        };
    }, []);

    // ── Board-Anchored Invite Popup State (Squad Open Seats) ──────────────────
    const [invitePopup, setInvitePopup] = useState<{ role: 'teammate' | 'opponent'; seat: number } | null>(null);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const [ftab, setFtab] = useState<'social' | 'global'>('social');
    const [globalOnline, setGlobalOnline] = useState<OnlinePlayer[]>([]);
    const [loadingOnline, setLoadingOnline] = useState(false);
    const [onlinePage, setOnlinePage] = useState(0);
    const [onlineHasMore, setOnlineHasMore] = useState(false);
    const [inviteBurst, setInviteBurst] = useState<Record<string, { at: number; count: number }>>({});
    const [, setInviteTick] = useState(0);
    const inviteCancelRef = useRef(false);

    // Shared Live Arena Broadcast controller for active Squad rooms
    const roomAnnounce = useRoomAnnounce({
        lobbyState,
        address: address ?? undefined,
        isHost,
        roomSecret,
        updateLobbyPrivacy,
        onToast: toast,
    });

    // Live overlay whenever host broadcasts room to Live Arena
    useEffect(() => {
        if (roomAnnounce.announced && !prevAnnouncedRef.current && lobbyState?.roomCode) {
            pushSettingNotice({
                badge: `BROADCAST · #${lobbyState.roomCode}`,
                detail: 'Room announced to Live Arena feed',
                tone: 'positive',
                icon: 'broadcast',
            });
        }
        prevAnnouncedRef.current = roomAnnounce.announced;
    }, [roomAnnounce.announced, lobbyState?.roomCode, pushSettingNotice]);

    // Deterministic setting-diff overlay for BOTH Host and Guests across every host control
    useEffect(() => {
        if (!lobbyState) {
            prevLobbySettingsRef.current = null;
            setSettingNotice(null);
            return;
        }
        const botCount = (lobbyState.slots || []).filter(
            (s) => s.status === 'joined' && (s.isBot || s.playerId?.startsWith('bot:')),
        ).length;
        const cur = {
            roomCode: lobbyState.roomCode,
            joinPolicy: lobbyState.joinPolicy,
            allowInspect: lobbyState.allowInspect !== false,
            allowBetting: lobbyState.allowBetting !== false,
            turnTimerSecs: lobbyState.turnTimerSecs,
            botDifficulty: lobbyState.botDifficulty,
            botCount,
            entryFee: lobbyState.entryFee,
        };
        const prev = prevLobbySettingsRef.current;
        prevLobbySettingsRef.current = cur;
        if (!prev || prev.roomCode !== cur.roomCode) return;

        const guestTick = !isHost;
        if (prev.joinPolicy !== cur.joinPolicy) {
            const isPub = cur.joinPolicy === 'open';
            pushSettingNotice(
                {
                    badge: isPub ? 'PUBLIC · ON' : 'INVITE-ONLY',
                    detail: isPub
                        ? 'Visible & joinable in Live Arena'
                        : 'Hidden from Live Arena directory',
                    tone: isPub ? 'accent' : 'muted',
                    icon: 'public',
                },
                guestTick,
            );
        } else if (prev.allowInspect !== cur.allowInspect) {
            pushSettingNotice(
                {
                    badge: cur.allowInspect ? 'INSPECT · ON' : 'INSPECT · OFF',
                    detail: cur.allowInspect
                        ? 'Spectators can watch this match'
                        : 'Spectator view disabled',
                    tone: cur.allowInspect ? 'positive' : 'muted',
                    icon: 'inspect',
                },
                guestTick,
            );
        } else if (prev.allowBetting !== cur.allowBetting) {
            pushSettingNotice(
                {
                    badge: cur.allowBetting ? 'BETTING · ON' : 'BETTING · OFF',
                    detail: cur.allowBetting
                        ? 'Live spectator prediction windows enabled'
                        : 'Spectator prediction betting disabled',
                    tone: cur.allowBetting ? 'warn' : 'muted',
                    icon: 'betting',
                },
                guestTick,
            );
        } else if (prev.turnTimerSecs !== cur.turnTimerSecs && cur.turnTimerSecs) {
            const tempo =
                cur.turnTimerSecs === 10
                    ? 'Blitz 10s turn clock active'
                    : cur.turnTimerSecs === 20
                      ? 'Tactical 20s turn clock active'
                      : 'Standard 15s turn clock active';
            pushSettingNotice(
                {
                    badge: `TURN TIMER · ${cur.turnTimerSecs}S`,
                    detail: tempo,
                    tone: 'accent',
                    icon: 'timer',
                },
                guestTick,
            );
        } else if (prev.botCount !== cur.botCount) {
            const delta = cur.botCount - prev.botCount;
            const tierLabel = (cur.botDifficulty || 'pro').toUpperCase();
            if (cur.botCount === 0) {
                pushSettingNotice(
                    {
                        badge: 'AI BOTS · CLEARED',
                        detail: 'Open seats ready for friends',
                        tone: 'muted',
                        icon: 'bots',
                    },
                    guestTick,
                );
            } else if (delta > 0) {
                pushSettingNotice(
                    {
                        badge: `AI BOTS · +${delta} SEATED`,
                        detail: `Staffed by ${tierLabel} AI (${cur.botCount} active)`,
                        tone: 'accent',
                        icon: 'bots',
                    },
                    guestTick,
                );
            } else {
                pushSettingNotice(
                    {
                        badge: 'AI BOT · REMOVED',
                        detail: `${cur.botCount} AI seat${cur.botCount === 1 ? '' : 's'} remaining`,
                        tone: 'muted',
                        icon: 'bots',
                    },
                    guestTick,
                );
            }
        } else if (prev.botDifficulty !== cur.botDifficulty && cur.botDifficulty) {
            pushSettingNotice(
                {
                    badge: `AI TIER · ${cur.botDifficulty.toUpperCase()}`,
                    detail: `Bot seats calibrated to ${cur.botDifficulty} difficulty`,
                    tone: 'accent',
                    icon: 'bots',
                },
                guestTick,
            );
        } else if (cur.entryFee < prev.entryFee) {
            pushSettingNotice(
                {
                    badge: cur.entryFee === 0 ? 'STAKE · FREE' : `STAKE · ${formatCompactChips(cur.entryFee)}`,
                    detail: 'Host lowered room entry stake',
                    tone: 'warn',
                    icon: 'stake',
                },
                guestTick,
            );
        }
    }, [lobbyState, isHost, pushSettingNotice]);

    // Automatically focus Squad tab when room is created/joined, or Online tab when match found
    useEffect(() => {
        if (hasSquadRoom && !prevSquadRef.current) {
            setDockTab('squad');
        }
        prevSquadRef.current = hasSquadRoom;
    }, [hasSquadRoom]);

    useEffect(() => {
        if (isOnlineMatched) {
            setDockTab('online');
        }
    }, [isOnlineMatched]);

    // Reset social feeds when room/match context changes
    const socialContextKey = lobbyState?.roomCode || queue?.matchedMatchId || '';
    useEffect(() => {
        setTableEmotes([]);
        setTableChats([]);
        setTableProjectiles([]);
        setInvitePopup(null);
    }, [socialContextKey]);

    // Subscribe to realtime ludo-emote, ludo-chat, and ludo-projectile events
    useEffect(() => {
        if (!hasSquadRoom && !isOnlineMatched) return;

        const onEmote = (ev: Event) => {
            const parsed = parseEmotePayload((ev as CustomEvent).detail);
            if (!parsed) return;
            setTableEmotes((prev) => [...prev.slice(-6), parsed]);
            getSoundEngine().play(emoteSoundIdFor(parsed.emoteId, parsed.assetUrl));
        };

        const onChat = (ev: Event) => {
            const detail = (ev as CustomEvent).detail;
            const parsed = parseChatPayload(detail);
            if (!parsed) return;
            const senderName =
                detail && typeof detail === 'object' && typeof (detail as { senderName?: unknown }).senderName === 'string'
                    ? (detail as { senderName: string }).senderName
                    : undefined;
            setTableChats((prev) => [...prev.slice(-14), { ...parsed, senderName }]);
            getSoundEngine().play(parsed.audience === 'team' ? 'chat_team' : 'chat_all');
        };

        const onProjectile = (ev: Event) => {
            const d = (ev as CustomEvent).detail as Partial<ProjectileEvent> | undefined;
            if (!d?.projectileId || !d.fromColor || !d.toColor) return;
            const normalized: ProjectileEvent = {
                id: d.id || `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                projectileId: d.projectileId,
                fromColor: d.fromColor,
                toColor: d.toColor,
                actor: d.actor,
                t: d.t || Date.now(),
            };
            setTableProjectiles((prev) => [...prev.slice(-6), normalized]);
        };

        window.addEventListener('ludo-emote', onEmote);
        window.addEventListener('ludo-chat', onChat);
        window.addEventListener('ludo-projectile', onProjectile);
        return () => {
            window.removeEventListener('ludo-emote', onEmote);
            window.removeEventListener('ludo-chat', onChat);
            window.removeEventListener('ludo-projectile', onProjectile);
        };
    }, [hasSquadRoom, isOnlineMatched]);

    // Prune expired emote & projectile floats
    useEffect(() => {
        if (tableEmotes.length === 0) return;
        const expiresAt = Math.min(...tableEmotes.map((e) => e.t + EMOTE_TTL_MS));
        const wait = Math.max(80, expiresAt - Date.now());
        const id = window.setTimeout(() => {
            setTableEmotes((prev) => prev.filter((x) => Date.now() - x.t < EMOTE_TTL_MS));
        }, wait);
        return () => window.clearTimeout(id);
    }, [tableEmotes]);

    useEffect(() => {
        if (tableProjectiles.length === 0) return;
        const expiresAt = Math.min(...tableProjectiles.map((p) => p.t + PROJECTILE_TTL_MS));
        const wait = Math.max(80, expiresAt - Date.now());
        const id = window.setTimeout(() => {
            setTableProjectiles((prev) => prev.filter((x) => Date.now() - x.t < PROJECTILE_TTL_MS));
        }, wait);
        return () => window.clearTimeout(id);
    }, [tableProjectiles]);

    // Load online presence list when board invite sheet opens
    const fetchOnlinePage = useCallback(
        async (page: number, append: boolean) => {
            setLoadingOnline(true);
            try {
                const params = new URLSearchParams({ page: String(page), limit: '25' });
                if (address) params.set('walletAddress', address);
                const res = await fetch(`/api/presence/online?${params.toString()}`);
                if (!res.ok) throw new Error('Presence directory failed');
                const { players, hasMore } = await res.json();
                if (!inviteCancelRef.current) {
                    setGlobalOnline((prev) =>
                        append
                            ? [...prev, ...((players || []) as OnlinePlayer[])]
                            : ((players || []) as OnlinePlayer[]),
                    );
                    setOnlinePage(page);
                    setOnlineHasMore(Boolean(hasMore));
                }
            } catch {
                if (!inviteCancelRef.current && !append) setGlobalOnline([]);
            } finally {
                if (!inviteCancelRef.current) setLoadingOnline(false);
            }
        },
        [address],
    );

    useEffect(() => {
        if (!invitePopup) return;
        inviteCancelRef.current = false;
        setGlobalOnline([]);
        setOnlinePage(0);
        setOnlineHasMore(false);
        void fetchOnlinePage(0, false);
        return () => {
            inviteCancelRef.current = true;
        };
    }, [invitePopup, fetchOnlinePage]);

    useEffect(() => {
        if (Object.keys(inviteBurst).length === 0) return;
        const id = window.setInterval(() => setInviteTick((x) => x + 1), 1000);
        return () => window.clearInterval(id);
    }, [inviteBurst]);

    const meLower = address?.toLowerCase();
    const myLobbySlot = useMemo(() => {
        if (!lobbyState || !meLower) return null;
        return (lobbyState.slots || []).find(
            (s) => s.status === 'joined' && s.playerId?.toLowerCase() === meLower,
        ) ?? null;
    }, [lobbyState, meLower]);

    const myActiveColor: PlayerColor =
        myLobbySlot?.color ?? queue?.mySeatColor ?? 'green';

    const handleSendEmote = useCallback(
        (event: EmoteEvent) => {
            const stamped: EmoteEvent = {
                ...event,
                color: myActiveColor,
                actor: meLower,
                t: Date.now(),
            };
            const sent = broadcastSocial('EMOTE', {
                emoteId: stamped.emoteId,
                color: stamped.color,
                actor: stamped.actor,
                ...(stamped.customText ? { customText: stamped.customText } : {}),
                ...(stamped.assetUrl ? { assetUrl: stamped.assetUrl } : {}),
                t: stamped.t,
            });
            if (sent) {
                setTableEmotes((prev) => [...prev.slice(-6), stamped]);
                getSoundEngine().play(emoteSoundIdFor(stamped.emoteId, stamped.assetUrl));
            }
        },
        [myActiveColor, meLower, broadcastSocial],
    );

    const handleSendChatText = useCallback(
        (rawText: string) => {
            const text = clampChatText(rawText);
            if (!text) return;
            const effectiveType = lobbyState?.matchType ?? matchType;
            const ev: ChatEvent & { senderName?: string } = {
                text,
                color: myActiveColor,
                actor: meLower,
                senderName: myLobbySlot?.playerName || profile?.username || undefined,
                audience: effectiveType === '2v2' && teamChatOnly ? 'team' : 'all',
                t: Date.now(),
            };
            const sent = broadcastSocial('CHAT', {
                text: ev.text,
                color: ev.color,
                actor: ev.actor,
                audience: ev.audience,
                t: ev.t,
            });
            if (sent) {
                setTableChats((prev) => [...prev.slice(-14), ev]);
                getSoundEngine().play(ev.audience === 'team' ? 'chat_team' : 'chat_all');
            }
        },
        [lobbyState?.matchType, matchType, myActiveColor, meLower, myLobbySlot?.playerName, profile?.username, teamChatOnly, broadcastSocial],
    );

    const handleThrowProjectile = useCallback(
        (projectileId: ProjectileId, toColor: PlayerColor) => {
            const ev: ProjectileEvent = {
                id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                projectileId,
                fromColor: myActiveColor,
                toColor,
                actor: meLower,
                t: Date.now(),
            };
            const sent = broadcastSocial('PROJECTILE', {
                id: ev.id,
                projectileId: ev.projectileId,
                fromColor: ev.fromColor,
                toColor: ev.toColor,
                actor: ev.actor,
                t: ev.t,
            });
            if (sent) {
                setTableProjectiles((prev) => [...prev.slice(-6), ev]);
                getSoundEngine().play('ui_select');
            }
        },
        [myActiveColor, meLower, broadcastSocial],
    );

    const openInviteForSlot = useCallback((slot: LobbySlot) => {
        getSoundEngine().play('ui_select');
        const role: 'teammate' | 'opponent' =
            slot.role === 'teammate' ? 'teammate' : 'opponent';
        setInvitePopup({ role, seat: slot.slotIndex });
    }, []);

    const rankOf = (f: OnlinePlayer) => {
        const s = (f.status || 'offline').toLowerCase();
        if (s.includes('online')) return 0;
        if (s.includes('match') || s.includes('play') || s.includes('busy') || s.includes('game')) return 1;
        return 2;
    };

    const inviteStateFor = (wallet?: string) => {
        const key = (wallet || '').toLowerCase();
        const rec = inviteBurst[key];
        if (rec && rec.count >= 3) return { label: 'Max invites', disabled: true };
        if (rec && Date.now() - rec.at < 10_000) {
            const left = Math.ceil((10_000 - (Date.now() - rec.at)) / 1000);
            return { label: `Sent (${left}s)`, disabled: true };
        }
        return { label: 'Invite', disabled: false };
    };

    const inviteLinkFor = (seat?: number) => {
        if (typeof window === 'undefined' || !lobbyState?.roomCode) return '';
        const secret = roomSecret || lobbyState.roomSecret;
        const s = secret ? `&s=${encodeURIComponent(secret)}` : '';
        return `${window.location.origin}${window.location.pathname}?room=${lobbyState.roomCode}${s}${seat !== undefined ? `&seat=${seat}` : ''}`;
    };

    const handleCopyInviteText = async (text: string, key: string) => {
        try {
            await navigator.clipboard.writeText(text);
            getSoundEngine().play('ui_copy');
            setCopiedKey(key);
            toast('Copied seat invite link.', 'info');
            window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
        } catch {
            toast('Could not copy invite link.', 'error');
        }
    };

    const handleSendFriendInvite = (friend: OnlinePlayer) => {
        const key = (friend.wallet_address || '').toLowerCase();
        const now = Date.now();
        const rec = inviteBurst[key];
        if (rec && (rec.count >= 3 || now - rec.at < 10_000)) return;
        getSoundEngine().play('ui_select');
        sendInvite(friend.wallet_address, friend.username ?? undefined, invitePopup?.role);
        setInviteBurst((prev) => ({
            ...prev,
            [key]: { at: now, count: (prev[key]?.count ?? 0) + 1 },
        }));
        toast(`Invited ${friend.username || 'player'} to Seat ${(invitePopup?.seat ?? 0) + 1}.`, 'info');
        setInvitePopup(null);
    };

    const handleFillSingleBotSeat = useCallback(
        async (slotIndex: number, diff: BotDifficulty) => {
            if (!isHost || boardBotFillBusy) return;
            setBoardBotFillBusy(true);
            try {
                const res = await fillEmptySeatsWithBots({ slotIndex, botDifficulty: diff });
                if (!res.ok) {
                    toast(res.error || 'Could not add AI bot to this seat.', 'error');
                }
            } finally {
                setBoardBotFillBusy(false);
            }
        },
        [isHost, boardBotFillBusy, fillEmptySeatsWithBots, toast],
    );

    const walletChips =
        chipsBal.balance !== undefined ? Math.floor(Number(formatUnits(chipsBal.balance, 18))) : 0;
    const vaultChips = launch?.vault.availableChips ?? 0;
    const playableChips =
        isConnected && !isGuest ? walletChips + vaultChips : profile?.coins ?? 0;

    const activeMode = COMBAT_MODES.find((m) => m.id === gameMode) ?? COMBAT_MODES[0];
    const activeFormation = FORMATIONS.find((f) => f.id === matchType) ?? FORMATIONS[0];
    const activeAiTier = AI_TIERS.find((t) => t.id === botDifficulty) ?? AI_TIERS[1];
    const configLocked = isQueueActive || hasSquadRoom;
    // B4: guests and unconnected visitors may browse and play free modes, but a
    // staked tier is a wallet-only action — lock paid stops honestly on the ruler.
    const identityRequired = !isConnected || isGuest;
    const isPracticeTab = dockTab === 'practice';

    const effectiveStake = isPracticeTab ? 0 : wager;
    const payoutEstimate = useMemo(
        () => computeNetMatchPayout(effectiveStake, matchType),
        [effectiveStake, matchType],
    );

    const standardStakeTiers = useMemo(
        () => (ENTRY_FEE_TIERS as readonly number[]).filter((t) => t <= 1_000_000),
        [],
    );
    const highRollerTiers = useMemo(
        () => (ENTRY_FEE_TIERS as readonly number[]).filter((t) => t > 1_000_000),
        [],
    );
    const [highStakesOpen, setHighStakesOpen] = useState(() => wager > 1_000_000);
    const isHighRollerSelected = !isPracticeTab && effectiveStake > 1_000_000;
    const showHighStakes = !isPracticeTab && (highStakesOpen || isHighRollerSelected);

    const activeTierIndex = useMemo(() => {
        const idx = (ENTRY_FEE_TIERS as readonly number[]).indexOf(effectiveStake);
        if (idx >= 0) return idx;
        let closest = 0;
        for (let i = 0; i < ENTRY_FEE_TIERS.length; i++) {
            if (ENTRY_FEE_TIERS[i] <= effectiveStake) closest = i;
        }
        return closest;
    }, [effectiveStake]);

    const activeStandardIndex = useMemo(() => {
        if (effectiveStake > 1_000_000) return standardStakeTiers.length - 1;
        const idx = standardStakeTiers.indexOf(effectiveStake);
        if (idx >= 0) return idx;
        let closest = 0;
        for (let i = 0; i < standardStakeTiers.length; i++) {
            if (standardStakeTiers[i] <= effectiveStake) closest = i;
        }
        return closest;
    }, [effectiveStake, standardStakeTiers]);

    const rulerFillRatio =
        activeStandardIndex / Math.max(1, standardStakeTiers.length - 1);
    const stakeShortfall =
        !isPracticeTab &&
        effectiveStake > 0 &&
        isConnected &&
        !isGuest &&
        playableChips < effectiveStake;
    const coverageRatio =
        isPracticeTab || effectiveStake <= 0
            ? 1
            : Math.max(0.06, Math.min(1, playableChips / effectiveStake));

    const handleRulerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (configLocked || isPracticeTab) return;
        const maxIdx = identityRequired ? 0 : ENTRY_FEE_TIERS.length - 1;
        let nextIdx = activeTierIndex;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            nextIdx = Math.min(maxIdx, activeTierIndex + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            nextIdx = Math.max(0, activeTierIndex - 1);
        } else if (e.key === 'Home') {
            nextIdx = 0;
        } else if (e.key === 'End') {
            nextIdx = maxIdx;
        } else {
            return;
        }
        e.preventDefault();
        if (nextIdx !== activeTierIndex) {
            const nextTier = ENTRY_FEE_TIERS[nextIdx];
            getSoundEngine().play('ui_select');
            if (nextTier > 1_000_000) setHighStakesOpen(true);
            setWager(nextTier);
        }
    };

    useEffect(() => {
        if (identityRequired && wager > 0 && !isQueueActive && !hasSquadRoom) {
            setWager(0);
        }
    }, [identityRequired, wager, isQueueActive, hasSquadRoom, setWager]);

    useEffect(() => {
        const nextMode =
            dockTab === 'practice'
                ? 'offline'
                : dockTab === 'squad' || matchType === '2v2'
                  ? 'team'
                  : 'arena';
        setDeployModeTheme(nextMode, false);
    }, [dockTab, matchType]);

    useEffect(() => {
        return () => {
            setDeployModeTheme('arena', false);
        };
    }, []);

    // Build showcase live props cleanly
    const idleSelf = useMemo(() => {
        if (!profile && !address) return null;
        const prog = getProgression(Number(profile?.lxp ?? 0), Number(profile?.rxp ?? 0));
        return {
            name: profile?.username || (address ? `Pilot ${address.slice(-4).toUpperCase()}` : 'Pilot'),
            avatarUrl: profile?.avatar_url || undefined,
            level: prog.level,
        };
    }, [profile, address]);

    const liveOnlineConfig = useMemo<ShowcaseLiveOnlineConfig | undefined>(() => {
        if (!isOnlineQueue || !queue) return undefined;
        return {
            active: true,
            mmStatus: queue.mmStatus,
            searchTime: queue.searchTime,
            activeWager: queue.activeWager,
            matchType,
            gameMode,
            matchedPlayers: queue.matchedPlayers,
            mySeatColor: queue.mySeatColor,
            lockInSecondsLeft: queue.lockInSecondsLeft,
            isLockInActive: queue.isLockInActive,
            secondsToJoin: queue.secondsToJoin,
            onEnterNow: queue.enterMatchedTableNow,
            onOpenProfile,
        };
    }, [isOnlineQueue, queue, matchType, gameMode, onOpenProfile]);

    const liveSquadConfig = useMemo<ShowcaseLiveSquadConfig | undefined>(() => {
        if (!lobbyState) return undefined;
        return {
            lobbyState,
            isHost,
            myAddress: address ?? undefined,
            isHunting: Boolean(launch?.embeddedHunt),
            botFillBusy: boardBotFillBusy,
            onInviteSlot: openInviteForSlot,
            onSwapSeats: swapPlayers,
            onKickSlot: kickPlayer,
            onToggleReady: (ready: boolean) => void toggleLobbyReady(ready),
            onFillSeatWithBot: (slotIdx: number, diff: BotDifficulty) =>
                void handleFillSingleBotSeat(slotIdx, diff),
            onOpenProfile,
        };
    }, [
        lobbyState,
        isHost,
        address,
        launch?.embeddedHunt,
        boardBotFillBusy,
        openInviteForSlot,
        swapPlayers,
        kickPlayer,
        toggleLobbyReady,
        handleFillSingleBotSeat,
        onOpenProfile,
    ]);

    const socialFeed = useMemo<ShowcaseSocialFeed | undefined>(() => {
        if (!hasSquadRoom && !isOnlineMatched) return undefined;
        return {
            myColor: myActiveColor,
            emotes: tableEmotes,
            chats: tableChats,
            projectiles: tableProjectiles,
            teamChatOnly,
            onSendEmote: handleSendEmote,
            onSendQuickChat: handleSendChatText,
            onThrowProjectile: handleThrowProjectile,
            onToggleTeamChat: () => setTeamChatOnly((v) => !v),
        };
    }, [
        hasSquadRoom,
        isOnlineMatched,
        myActiveColor,
        tableEmotes,
        tableChats,
        tableProjectiles,
        teamChatOnly,
        handleSendEmote,
        handleSendChatText,
        handleThrowProjectile,
    ]);

    const friendsList = useMemo<OnlinePlayer[]>(() => {
        const merged = [
            ...(friendsData?.gameFriends ?? []),
            ...(friendsData?.onchainFriends ?? []),
        ];
        const seen = new Set<string>();
        const out: OnlinePlayer[] = [];
        for (const f of merged) {
            const key = (f.wallet_address || '').toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            out.push({
                wallet_address: f.wallet_address,
                username: f.username ?? null,
                avatar_url: f.avatar_url ?? null,
                status: f.status,
            });
        }
        return out;
    }, [friendsData]);

    const stageOverlays =
        hasSquadRoom && lobbyState ? (
            <InvitePopupSheet
                invitePopup={invitePopup}
                roomCodeValue={lobbyState.roomCode}
                copiedKey={copiedKey}
                ftab={ftab}
                friendsList={friendsList}
                isLoadingFriends={isLoadingFriends}
                globalOnline={globalOnline}
                loadingOnline={loadingOnline}
                onlineHasMore={onlineHasMore}
                onlinePage={onlinePage}
                inviteLinkFor={inviteLinkFor}
                rankOf={rankOf}
                inviteStateFor={inviteStateFor}
                onClose={() => setInvitePopup(null)}
                onCopyText={(text, key) => void handleCopyInviteText(text, key)}
                onPickTab={setFtab}
                onInvite={handleSendFriendInvite}
                onLoadMoreOnline={(page) => void fetchOnlinePage(page, true)}
            />
        ) : null;

    const matchedSelf = queue?.matchedPlayers.find((p) => p.isSelf);
    const matchedRival = queue?.matchedPlayers.find((p) => !p.isSelf);
    const lockInScale =
        queue?.isLockInActive && queue.lockInSecondsLeft !== null
            ? Math.max(0, Math.min(1, queue.lockInSecondsLeft / TABLE_LOCK_IN_SECS))
            : 1;

    const triggerCreateSquad = () => {
        if (!launch || isQueueActive) return;
        triggerBoardInteraction();
        setDeployModeTheme('team', false);
        launch.handleCreateAndHostTeamUp();
    };

    return (
        <div className="desktop-play-grid">
            {/* ── LEFT STAGE: Live Interactive Top-Down / 3D Command Tabletop ── */}
            <div className="flex flex-col justify-between gap-3 min-w-0 min-h-0 h-full py-1">
                {/* Quiet Typography Header (condenses when live Squad/Online match is active) */}
                <div className="flex flex-col gap-1 max-w-lg shrink-0">
                    <span className="text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
                        {hasSquadRoom && lobbyState
                            ? `LIVE SQUAD TABLE · ROOM #${lobbyState.roomCode}`
                            : isOnlineMatched
                              ? 'MATCH LOCKED · LIVE TABLE SEATING'
                              : isOnlineQueue
                                ? 'TACTICAL RADAR · SCANNING LIVE POOL'
                                : activeMode.eyebrow}
                    </span>
                    <h1 className="text-ludo-2xl xl:text-ludo-3xl font-extrabold tracking-tight text-ink-strong">
                        {activeMode.heroTitle}
                    </h1>
                    {!hasSquadRoom && !isOnlineQueue && (
                        <p className="text-ludo-sm text-ink-muted leading-relaxed line-clamp-2">
                            {activeMode.summary}
                        </p>
                    )}
                </div>

                {/* Live Interactive Showpiece Board (3D Orbit default -> Top-Down on launch actions) */}
                <div className="flex-1 min-h-0 flex items-center justify-center">
                    <DesktopArenaShowcase
                        gameMode={gameMode}
                        matchType={matchType}
                        theme={preferences.theme}
                        tokenStyle={preferences.tokenStyle === 'chess' ? 'chess' : 'orb'}
                        idleSelf={idleSelf}
                        liveOnline={liveOnlineConfig}
                        liveSquad={liveSquadConfig}
                        social={socialFeed}
                        settingNotice={settingNotice}
                        overlaySlot={stageOverlays}
                        interactionSignal={boardInteractionSeq}
                    />
                </div>

                {/* Quiet Bottom Links — Zero Borders, High Breathing Room */}
                <div className="flex flex-wrap items-center gap-6 text-ludo-xs text-ink-muted shrink-0">
                    <button
                        type="button"
                        onClick={() => onWatchMatch('ARENA-POWER-4P')}
                        className="inline-flex items-center gap-2 hover:text-ink-strong transition-colors cursor-pointer"
                    >
                        <span className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot" />
                        <EyeSpectateIcon className="w-3.5 h-3.5 text-accent" />
                        <span>Watch 24/7 Live Arena</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => onSelectWorkspace('overview')}
                        className="hover:text-ink-strong transition-colors cursor-pointer"
                    >
                        Rules &amp; Engine Sandbox →
                    </button>
                </div>
            </div>

            {/* ── RIGHT DOCK: Concept B + A + D Hybrid Non-Collapsing Play Card ── */}
            <section
                aria-label="Match configuration"
                className="desktop-card desktop-play-dock"
            >
                {/* Header: Underlined Play Mode Tabs (Online | Squad | Practice) */}
                <div className="desktop-play-dock-header">
                    <div
                        role="tablist"
                        aria-label="Play mode"
                        className="grid grid-cols-3"
                    >
                        {(
                            [
                                { id: 'online', label: 'Online', dot: isOnlineQueue },
                                { id: 'squad', label: 'Squad', dot: hasSquadRoom },
                                { id: 'practice', label: 'Practice', dot: false },
                            ] as const
                        ).map((tab) => {
                            const active = dockTab === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    onClick={() => {
                                        getSoundEngine().play('ui_select');
                                        setDockTab(tab.id);
                                    }}
                                    className={`h-10 -mb-px text-ludo-sm font-semibold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                                        active
                                            ? 'border-accent text-ink-strong'
                                            : 'border-transparent text-ink-muted hover:text-ink-strong'
                                    }`}
                                >
                                    <span>{tab.label}</span>
                                    {tab.dot && (
                                        <span
                                            className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot"
                                            aria-hidden="true"
                                        />
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Active Squad Host Console vs Non-Collapsing 3-Tier Match Configurator */}
                {hasSquadRoom && dockTab === 'squad' ? (
                    <DesktopSquadStage
                        section="squad"
                        gameMode={gameMode}
                        matchType={matchType}
                        wager={wager}
                        botDifficulty={botDifficulty}
                        onChangeBotDifficulty={onChangeBotDifficulty}
                        onStartPracticeBots={(diff) => {
                            if (isQueueActive) return;
                            triggerBoardInteraction();
                            onStartGame(true, diff);
                        }}
                        onStartPassAndPlay={() => {
                            if (isQueueActive) return;
                            triggerBoardInteraction();
                            onStartPassAndPlay();
                        }}
                        onOpenProfile={onOpenProfile}
                        onOpenInviteSlot={openInviteForSlot}
                        onLaunchAction={triggerBoardInteraction}
                        roomAnnounce={roomAnnounce}
                    />
                ) : (
                    <>
                        {/* Scrollable Body (Tier 1 Recessed Setup + Tier 2 Elevated Economy) */}
                        <div className="desktop-play-dock-body">
                            {/* ── TIER 1 (Option 1: Full-Width Stacked RULESET & FORMATION Rows — 0px shift across all 3 tabs) ── */}
                            <div className="desktop-play-tier-setup">
                                {/* Row 1: RULESET */}
                                <div className="desktop-contract-row">
                                    <div className="desktop-contract-key">
                                        <span className="inline-flex items-center gap-1.5 min-w-0">
                                            <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                                                Ruleset
                                            </span>
                                            {configLocked && (
                                                <span className="px-1.5 py-0.5 rounded bg-surface-panel border border-line-soft text-ludo-xs font-mono text-ink-faint leading-none">
                                                    Locked
                                                </span>
                                            )}
                                        </span>
                                        <span className="text-ludo-xs font-mono uppercase tracking-wider text-ink-faint truncate">
                                            {activeMode.eyebrow}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Ruleset">
                                        {COMBAT_MODES.map(({ id, label, Icon }) => {
                                            const selected = gameMode === id;
                                            return (
                                                <button
                                                    key={id}
                                                    type="button"
                                                    disabled={configLocked}
                                                    onClick={() => {
                                                        getSoundEngine().play('ui_select');
                                                        setGameMode(id);
                                                    }}
                                                    aria-pressed={selected}
                                                    data-selected={selected ? 'true' : 'false'}
                                                    title={
                                                        configLocked
                                                            ? 'Cancel search or leave squad room to switch ruleset'
                                                            : label
                                                    }
                                                    className={`desktop-choice-pill py-2 px-1 flex flex-col items-center justify-center gap-1.5 ${
                                                        configLocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'
                                                    }`}
                                                >
                                                    <Icon
                                                        className={`w-4 h-4 ${selected ? 'text-accent' : 'text-ink-muted'}`}
                                                        active={selected}
                                                    />
                                                    <span className="text-ludo-xs font-semibold tracking-tight leading-none">
                                                        {label}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Row 2: FORMATION */}
                                <div className="desktop-contract-row">
                                    <div className="desktop-contract-key">
                                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                                            Formation
                                        </span>
                                        <span className="text-ludo-xs font-mono uppercase tracking-wider text-ink-faint truncate">
                                            {activeFormation.payoutHint}
                                        </span>
                                    </div>
                                    <div className="desktop-seg-track" role="group" aria-label="Formation">
                                        {FORMATIONS.map((f) => {
                                            const selected = matchType === f.id;
                                            return (
                                                <button
                                                    key={f.id}
                                                    type="button"
                                                    disabled={configLocked}
                                                    onClick={() => {
                                                        getSoundEngine().play('ui_select');
                                                        setMatchType(f.id);
                                                    }}
                                                    aria-label={f.label}
                                                    aria-pressed={selected}
                                                    data-selected={selected ? 'true' : 'false'}
                                                    title={
                                                        configLocked
                                                            ? 'Cancel search or leave squad room to switch formation'
                                                            : `${f.label} — ${f.payoutHint}`
                                                    }
                                                    className={`desktop-seg-btn text-ludo-xs font-semibold ${
                                                        configLocked ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'
                                                    }`}
                                                >
                                                    <span>{f.label}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            {/* ── TIER 2 (Option 1: Practice AI Tier + Simulation Ticket OR Entry Stake Ruler + Live Net Payout Ticket) ── */}
                            <div className="desktop-play-tier-economy">
                                {isPracticeTab ? (
                                    <>
                                        {/* Practice-only AI Difficulty Tier */}
                                        <div className="desktop-contract-row">
                                            <div className="desktop-contract-key">
                                                <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                                                    AI Tier
                                                </span>
                                                <span className="text-ludo-xs font-mono uppercase tracking-wider text-ink-faint">
                                                    Bot Difficulty
                                                </span>
                                            </div>
                                            <div
                                                className="grid grid-cols-3 gap-1.5"
                                                role="group"
                                                aria-label="AI difficulty tier"
                                            >
                                                {AI_TIERS.map((t) => {
                                                    const selected = botDifficulty === t.id;
                                                    return (
                                                        <button
                                                            key={t.id}
                                                            type="button"
                                                            onClick={() => {
                                                                getSoundEngine().play('ui_select');
                                                                onChangeBotDifficulty(t.id);
                                                            }}
                                                            aria-label={`${t.label} AI (${t.desc})`}
                                                            aria-pressed={selected}
                                                            data-selected={selected ? 'true' : 'false'}
                                                            title={`${t.label} — ${t.desc} AI`}
                                                            className="desktop-choice-pill py-2.5 px-2 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                                                        >
                                                            <span className="inline-flex items-center gap-1.5 text-ludo-xs font-semibold text-ink-strong leading-none">
                                                                {selected && (
                                                                    <span
                                                                        className="w-1.5 h-1.5 rounded-full bg-positive shrink-0"
                                                                        aria-hidden="true"
                                                                    />
                                                                )}
                                                                <span>{t.label}</span>
                                                            </span>
                                                            <span className="text-ludo-xs font-mono text-ink-faint leading-none">
                                                                {t.desc}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>

                                        {/* Practice Offline Simulation Ticket */}
                                        <div className="desktop-payout-ticket">
                                            <div className="desktop-payout-ticket-head">
                                                <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                                                    Local Simulation
                                                </span>
                                                <span className="text-ludo-sm font-mono font-bold text-positive tabular-nums">
                                                    OFFLINE · FREE
                                                </span>
                                            </div>
                                            <div className="desktop-payout-ticket-meta text-ludo-xs font-mono">
                                                <span className="text-ink-faint">
                                                    AI{' '}
                                                    <strong className="text-ink-strong font-semibold">
                                                        {activeAiTier.label}
                                                    </strong>
                                                </span>
                                                <span className="text-ink-faint">
                                                    Seats{' '}
                                                    <strong className="text-ink-strong font-semibold tabular-nums">
                                                        {activeFormation.shortLabel}
                                                    </strong>
                                                </span>
                                                <span className="text-ink-faint">
                                                    Stake{' '}
                                                    <strong className="text-ink-strong font-semibold tabular-nums">
                                                        0 CHIPS
                                                    </strong>
                                                </span>
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        {/* Entry Stake Header + High-Roller (+3M+) Expander + Wallet Balance */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                                <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                                                    Entry Stake
                                                </span>
                                                <span className="px-1.5 py-0.5 rounded bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-accent leading-none">
                                                    {`${getEntryFeeTierName(effectiveStake)} · ${formatDialTierLabel(effectiveStake)}`}
                                                </span>
                                                {highRollerTiers.length > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            getSoundEngine().play('ui_select');
                                                            setHighStakesOpen((prev) => !prev);
                                                        }}
                                                        aria-expanded={showHighStakes}
                                                        aria-controls="desktop-high-stakes-tray"
                                                        title="Toggle high-roller stakes (3M, 5M, 10M CHIPS)"
                                                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-ludo-xs font-mono font-bold leading-none transition-colors cursor-pointer ${
                                                            isHighRollerSelected || showHighStakes
                                                                ? 'border-warn/55 bg-warn/15 text-warn'
                                                                : 'border-line-soft bg-surface-recessed text-ink-muted hover:text-ink-strong hover:border-line-strong'
                                                        }`}
                                                    >
                                                        <span>{showHighStakes ? '−' : '+'}</span>
                                                        <span>3M+</span>
                                                    </button>
                                                )}
                                            </div>

                                            {isConnected && !isGuest ? (
                                                <button
                                                    type="button"
                                                    onClick={() => onOpenDrawer('wallet')}
                                                    title="Open Wallet and Match Vault"
                                                    className="px-2 py-1 rounded-lg bg-surface-recessed border border-line-soft hover:border-accent text-right flex flex-col items-end gap-0.5 transition-colors cursor-pointer shrink-0"
                                                >
                                                    <span className="inline-flex items-center gap-1 text-ludo-xs font-mono font-bold text-ink-strong tabular-nums leading-none">
                                                        <ChipsHexIcon className="w-3 h-3 text-accent shrink-0" active />
                                                        <span>{formatCompactChips(playableChips)}</span>
                                                    </span>
                                                    <span className="text-ludo-xs font-mono text-ink-faint leading-none">
                                                        {stakeShortfall ? 'Top Up →' : 'WALLET'}
                                                    </span>
                                                </button>
                                            ) : (
                                                <span className="px-2 py-1 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-faint shrink-0">
                                                    Free Only
                                                </span>
                                            )}
                                        </div>

                                        {/* Concept A: Clean 7-Stop Calibrated Horizontal Detent Ruler (FREE → 1M) */}
                                        <div
                                            role="radiogroup"
                                            aria-label="Entry stake tiers from Free to 10M CHIPS"
                                            tabIndex={configLocked ? -1 : 0}
                                            onKeyDown={handleRulerKeyDown}
                                            className="desktop-stake-ruler focus:outline-none"
                                        >
                                            <div className="desktop-stake-ruler-rail" aria-hidden="true">
                                                <div
                                                    className="desktop-stake-ruler-fill"
                                                    style={{ transform: `scaleX(${rulerFillRatio})` }}
                                                />
                                            </div>

                                            <div className="desktop-stake-ruler-stops">
                                                {standardStakeTiers.map((tier, idx) => {
                                                    const selected = !isHighRollerSelected && idx === activeStandardIndex;
                                                    const passed = isHighRollerSelected || idx <= activeStandardIndex;
                                                    const stakedLocked = tier > 0 && identityRequired;
                                                    const disabled = stakedLocked || configLocked;
                                                    const unaffordable =
                                                        tier > 0 &&
                                                        isConnected &&
                                                        !isGuest &&
                                                        playableChips < tier;
                                                    const label = formatDialTierLabel(tier);
                                                    const tierName = getEntryFeeTierName(tier);

                                                    return (
                                                        <button
                                                            key={tier}
                                                            type="button"
                                                            role="radio"
                                                            aria-checked={selected}
                                                            aria-label={`${tierName} ${label} CHIPS`}
                                                            disabled={disabled}
                                                            onClick={() => {
                                                                getSoundEngine().play('ui_select');
                                                                setWager(tier);
                                                            }}
                                                            data-selected={selected ? 'true' : 'false'}
                                                            data-passed={passed ? 'true' : 'false'}
                                                            title={
                                                                configLocked
                                                                    ? 'Cancel search or leave squad room to change stake'
                                                                    : stakedLocked
                                                                      ? 'Connect a wallet to play staked matches'
                                                                      : `${tierName} · ${tier === 0 ? 'Free' : `${formatCompactChips(tier)} CHIPS`}`
                                                            }
                                                            className={`desktop-stake-stop ${
                                                                disabled
                                                                    ? 'opacity-40 cursor-not-allowed'
                                                                    : unaffordable && !selected
                                                                      ? 'opacity-45 hover:opacity-90 cursor-pointer'
                                                                      : 'cursor-pointer'
                                                            }`}
                                                        >
                                                            {selected && (
                                                                <span className="desktop-stake-stop-caret" aria-hidden="true" />
                                                            )}
                                                            <span className="desktop-stake-stop-tick" aria-hidden="true" />
                                                            <span className="text-ludo-xs font-mono font-bold tracking-tight tabular-nums leading-none">
                                                                {label}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>

                                            {/* Tiny High-Roller Expander Tray (3M | 5M | 10M) */}
                                            {showHighStakes && highRollerTiers.length > 0 && (
                                                <div
                                                    id="desktop-high-stakes-tray"
                                                    className="desktop-high-stakes-tray"
                                                >
                                                    <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-warn shrink-0">
                                                        High
                                                    </span>
                                                    <div className="grid grid-cols-3 gap-1 flex-1 min-w-0">
                                                        {highRollerTiers.map((tier) => {
                                                            const selected = effectiveStake === tier;
                                                            const stakedLocked = identityRequired;
                                                            const disabled = stakedLocked || configLocked;
                                                            const unaffordable =
                                                                isConnected && !isGuest && playableChips < tier;
                                                            const label = formatDialTierLabel(tier);
                                                            const tierName = getEntryFeeTierName(tier);

                                                            return (
                                                                <button
                                                                    key={tier}
                                                                    type="button"
                                                                    role="radio"
                                                                    aria-checked={selected}
                                                                    aria-label={`${tierName} ${label} CHIPS`}
                                                                    disabled={disabled}
                                                                    onClick={() => {
                                                                        getSoundEngine().play('ui_select');
                                                                        setWager(tier);
                                                                    }}
                                                                    data-selected={selected ? 'true' : 'false'}
                                                                    title={
                                                                        configLocked
                                                                            ? 'Cancel search or leave squad room to change stake'
                                                                            : stakedLocked
                                                                              ? 'Connect a wallet to play staked matches'
                                                                              : `${tierName} · ${formatCompactChips(tier)} CHIPS`
                                                                    }
                                                                    className={`desktop-high-stake-pill ${
                                                                        disabled
                                                                            ? 'opacity-40 cursor-not-allowed'
                                                                            : unaffordable && !selected
                                                                              ? 'opacity-50 hover:opacity-95 cursor-pointer'
                                                                              : 'cursor-pointer'
                                                                    }`}
                                                                >
                                                                    {label}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Slim Wallet Coverage Meter */}
                                        <div className="flex flex-col gap-1">
                                            <div className="desktop-stake-coverage-bar" aria-hidden="true">
                                                <div
                                                    className={`desktop-stake-coverage-fill ${
                                                        stakeShortfall ? 'bg-warn' : 'bg-accent'
                                                    }`}
                                                    style={{ transform: `scaleX(${coverageRatio})` }}
                                                />
                                            </div>
                                            {stakeShortfall && (
                                                <div className="flex items-center justify-between text-ludo-xs font-mono text-warn">
                                                    <span>Short {formatCompactChips(effectiveStake - playableChips)} CHIPS</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => onOpenDrawer('wallet')}
                                                        className="underline hover:text-ink-strong cursor-pointer"
                                                    >
                                                        Fund Vault
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {/* Option 1: Live Net Match Payout Receipt Ticket (after 5% House Cut + 2% Burn) */}
                                        <div
                                            className={`desktop-payout-ticket ${
                                                dockTab === 'squad' ? 'desktop-payout-ticket--compact' : ''
                                            }`}
                                            aria-label="Estimated net match payout"
                                        >
                                            {effectiveStake > 0 ? (
                                                <>
                                                    <div className="desktop-payout-ticket-head">
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted shrink-0">
                                                                {matchType === '4P' ? 'YOU WIN · 1ST' : 'YOU WIN'}
                                                            </span>
                                                            {matchType === '2v2' && (
                                                                <span className="text-ludo-xs font-mono text-ink-faint truncate tabular-nums">
                                                                    EACH · TEAM {formatTicketChips(payoutEstimate.netPool)}
                                                                </span>
                                                            )}
                                                            {matchType === '4P' && payoutEstimate.runnerUpWin > 0 && (
                                                                <span className="text-ludo-xs font-mono text-ink-faint truncate tabular-nums">
                                                                    2ND {formatTicketChips(payoutEstimate.runnerUpWin)}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <span className="text-ludo-sm font-mono font-bold text-positive tabular-nums shrink-0">
                                                            {formatTicketChips(payoutEstimate.playerWin)} CHIPS
                                                        </span>
                                                    </div>
                                                    <div className="desktop-payout-ticket-meta text-ludo-xs font-mono tabular-nums">
                                                        <span className="text-ink-faint">
                                                            Gross Pot{' '}
                                                            <strong className="text-ink-strong font-semibold">
                                                                {formatTicketChips(payoutEstimate.grossPot)}
                                                            </strong>
                                                        </span>
                                                        <span className="text-ink-faint">
                                                            House (5%){' '}
                                                            <strong className="text-ink-muted font-semibold">
                                                                −{formatTicketChips(payoutEstimate.houseCut)}
                                                            </strong>
                                                        </span>
                                                        <span className="text-ink-faint">
                                                            Burn (2%){' '}
                                                            <strong className="text-ink-muted font-semibold">
                                                                −{formatTicketChips(payoutEstimate.burnCut)}
                                                            </strong>
                                                        </span>
                                                    </div>
                                                </>
                                            ) : (
                                                <>
                                                    <div className="desktop-payout-ticket-head">
                                                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-muted">
                                                            Free Arena
                                                        </span>
                                                        <span className="text-ludo-sm font-mono font-bold text-positive tabular-nums">
                                                            ZERO RISK
                                                        </span>
                                                    </div>
                                                    <div className="desktop-payout-ticket-meta text-ludo-xs font-mono tabular-nums">
                                                        <span className="text-ink-faint">
                                                            Entry{' '}
                                                            <strong className="text-ink-strong font-semibold">
                                                                0 CHIPS
                                                            </strong>
                                                        </span>
                                                        <span className="text-ink-faint">
                                                            House{' '}
                                                            <strong className="text-ink-muted font-semibold">
                                                                0%
                                                            </strong>
                                                        </span>
                                                        <span className="text-ink-faint">
                                                            Burn{' '}
                                                            <strong className="text-ink-muted font-semibold">
                                                                0%
                                                            </strong>
                                                        </span>
                                                    </div>
                                                </>
                                            )}
                                        </div>

                                        {/* Pre-room Squad Join-by-Code Input (kept visible in Squad tab) */}
                                        {dockTab === 'squad' && !hasSquadRoom && (
                                            <div className="pt-2 border-t border-line-soft">
                                                <DesktopSquadStage
                                                    section="squad"
                                                    gameMode={gameMode}
                                                    matchType={matchType}
                                                    wager={wager}
                                                    botDifficulty={botDifficulty}
                                                    onChangeBotDifficulty={onChangeBotDifficulty}
                                                    onStartPracticeBots={(diff) => {
                                                        if (isQueueActive) return;
                                                        triggerBoardInteraction();
                                                        onStartGame(true, diff);
                                                    }}
                                                    onStartPassAndPlay={() => {
                                                        if (isQueueActive) return;
                                                        triggerBoardInteraction();
                                                        onStartPassAndPlay();
                                                    }}
                                                    onOpenProfile={onOpenProfile}
                                                    onOpenInviteSlot={openInviteForSlot}
                                                    onLaunchAction={triggerBoardInteraction}
                                                    roomAnnounce={roomAnnounce}
                                                    externalPrimaryCta
                                                />
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>

                        {/* ── TIER 3 (Concept D Illuminated Pinned CTA & Live Queue Footer — Never Scrolls Away) ── */}
                        <div className="desktop-play-tier-footer">
                            {isQueueActive && queue ? (
                                <div className="flex flex-col gap-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span
                                                className={`w-2 h-2 rounded-full desktop-live-dot shrink-0 ${
                                                    isOnlineMatched ? 'bg-positive' : 'bg-accent'
                                                }`}
                                                aria-hidden="true"
                                            />
                                            <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong truncate">
                                                {queue.isLockInActive && queue.lockInSecondsLeft !== null
                                                    ? `Table Locked — Entering (${queue.lockInSecondsLeft}s)`
                                                    : queue.mmStatus === 'matched'
                                                      ? queue.secondsToJoin !== null
                                                          ? `Match Found — Linking (${queue.secondsToJoin}s)`
                                                          : 'Match Found — Linking Table'
                                                      : queue.mmStatus === 'expanding'
                                                        ? 'Widening Match Pool…'
                                                        : 'Radar Scanning Live Pool'}
                                            </span>
                                        </div>
                                        <span className="text-ludo-xs font-mono font-bold text-accent tabular-nums shrink-0">
                                            {formatDuration(queue.searchTime)}
                                        </span>
                                    </div>

                                    {/* Live VS Strip during Match Found / 5s Lock-In */}
                                    {isOnlineMatched && (
                                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-surface-recessed border border-line-soft">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <span className="w-6 h-6 rounded-full overflow-hidden bg-surface-panel border border-positive/50 flex items-center justify-center shrink-0">
                                                    {matchedSelf?.avatarUrl || idleSelf?.avatarUrl ? (
                                                        <PilotAvatar
                                                            avatarUrl={matchedSelf?.avatarUrl || idleSelf?.avatarUrl}
                                                            name={matchedSelf?.username || idleSelf?.name || 'You'}
                                                            size="xs"
                                                            className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                                        />
                                                    ) : (
                                                        <PilotAvatarFallbackIcon className="w-3.5 h-3.5 text-accent" />
                                                    )}
                                                </span>
                                                <span className="text-ludo-xs font-bold text-ink-strong truncate">
                                                    {matchedSelf?.username || idleSelf?.name || 'You'}
                                                </span>
                                            </div>

                                            <span className="text-ludo-xs font-mono font-extrabold text-accent shrink-0">
                                                VS
                                            </span>

                                            <div className="flex items-center gap-2 min-w-0 justify-end">
                                                <span className="text-ludo-xs font-bold text-ink-strong truncate">
                                                    {matchedRival?.username || (matchType === '1v1' ? 'Linking…' : `${queue.matchedPlayers.length} Pilots`)}
                                                </span>
                                                <span className="w-6 h-6 rounded-full overflow-hidden bg-surface-panel border border-accent/50 flex items-center justify-center shrink-0">
                                                    {matchedRival?.isAi ? (
                                                        <SimBotIcon className="w-3.5 h-3.5 text-accent" active />
                                                    ) : matchedRival?.avatarUrl ? (
                                                        <PilotAvatar
                                                            avatarUrl={matchedRival.avatarUrl}
                                                            name={matchedRival.username}
                                                            size="xs"
                                                            className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                                        />
                                                    ) : (
                                                        <PilotAvatarFallbackIcon className="w-3.5 h-3.5 text-accent" />
                                                    )}
                                                </span>
                                            </div>
                                        </div>
                                    )}

                                    {queue.isLockInActive ? (
                                        <div className="h-1.5 w-full rounded-full bg-surface-recessed overflow-hidden">
                                            <div
                                                className="h-full w-full bg-positive origin-left transition-transform duration-200"
                                                style={{ transform: `scaleX(${lockInScale})` }}
                                            />
                                        </div>
                                    ) : (
                                        <div className="desktop-sweep-track" aria-hidden="true" />
                                    )}

                                    {/* Nearby Pool Expansion Pills while Searching */}
                                    {!isOnlineMatched && queue.nearbyPools.length > 0 && (
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="text-ludo-xs font-mono uppercase tracking-wider text-ink-faint shrink-0">
                                                Nearby:
                                            </span>
                                            {queue.nearbyPools.slice(0, 3).map((pool) => (
                                                <button
                                                    key={pool.wager}
                                                    type="button"
                                                    onClick={() => void queue.switchQueueWager(pool.wager)}
                                                    className="px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft hover:border-accent text-ludo-xs font-mono font-semibold text-ink-strong cursor-pointer transition-colors"
                                                >
                                                    {formatDialTierLabel(pool.wager)} · {pool.waiters}
                                                </button>
                                            ))}
                                        </div>
                                    )}

                                    {queue.matchError && (
                                        <p role="alert" className="text-ludo-xs text-negative">{queue.matchError}</p>
                                    )}

                                    <div className="flex items-center gap-2">
                                        {queue.isLockInActive ? (
                                            <Button
                                                variant="primary"
                                                size="md"
                                                fullWidth
                                                leftIcon={<QuickDeployIcon className="w-4 h-4" active />}
                                                onClick={queue.enterMatchedTableNow}
                                            >
                                                Enter Now ({queue.lockInSecondsLeft}s)
                                            </Button>
                                        ) : (
                                            <>
                                                {queue.activeWager === 0 &&
                                                    queue.searchTime >= 10 &&
                                                    queue.mmStatus !== 'matched' && (
                                                        <Button
                                                            variant="secondary"
                                                            size="md"
                                                            loading={queue.isBackfillingBots}
                                                            leftIcon={<SimBotIcon className="w-4 h-4 text-accent" />}
                                                            onClick={() => void queue.triggerBotBackfill()}
                                                            className="flex-1"
                                                        >
                                                            Play Pro AI
                                                        </Button>
                                                    )}
                                                {queue.mmStatus !== 'matched' && (
                                                    <Button
                                                        variant="danger"
                                                        size="md"
                                                        fullWidth={!(queue.activeWager === 0 && queue.searchTime >= 10)}
                                                        onClick={queue.cancelActiveQueue}
                                                    >
                                                        Cancel Search
                                                    </Button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <>
                                    {/* Live Contract & Queue Telemetry Summary Strip */}
                                    <div className="flex items-center justify-between gap-2 text-ludo-xs font-mono">
                                        <span className="inline-flex items-center gap-1.5 text-ink-muted min-w-0 truncate">
                                            <span
                                                className="w-1.5 h-1.5 rounded-full bg-positive desktop-live-dot shrink-0"
                                                aria-hidden="true"
                                            />
                                            <span className="text-ink-strong font-semibold truncate">
                                                {activeFormation.shortLabel} {activeMode.label.toUpperCase()}
                                            </span>
                                            <span className="text-ink-faint" aria-hidden="true">·</span>
                                            <span
                                                className={`tabular-nums font-semibold shrink-0 ${
                                                    !isPracticeTab && effectiveStake > 0
                                                        ? 'text-positive'
                                                        : 'text-accent'
                                                }`}
                                            >
                                                {isPracticeTab
                                                    ? `${activeAiTier.label.toUpperCase()} AI`
                                                    : effectiveStake > 0
                                                      ? matchType === '4P'
                                                          ? `${formatTicketChips(payoutEstimate.playerWin)} 1ST`
                                                          : `${formatTicketChips(payoutEstimate.playerWin)} WIN`
                                                      : 'FREE POOL'}
                                            </span>
                                        </span>
                                        <span className="text-ink-faint tabular-nums shrink-0">
                                            GAS $0
                                        </span>
                                    </div>

                                    {/* Tab-Specific Pinned Launch CTA */}
                                    {dockTab === 'online' && (
                                        <Button
                                            variant="primary"
                                            size="lg"
                                            fullWidth
                                            disabled={hasSquadRoom}
                                            leftIcon={<ChipsHexIcon className="w-4 h-4" active />}
                                            onClick={() => {
                                                triggerBoardInteraction();
                                                launch?.handleStartQuickMatch(gameMode, matchType, wager);
                                            }}
                                        >
                                            {hasSquadRoom
                                                ? 'Leave Squad Room to Queue'
                                                : wager > 0
                                                  ? `Find Match · ${formatCompactChips(wager)} CHIPS`
                                                  : 'Find Match'}
                                        </Button>
                                    )}

                                    {dockTab === 'squad' && (
                                        <Button
                                            variant="primary"
                                            size="lg"
                                            fullWidth
                                            loading={Boolean(launch?.isCreatingRoom)}
                                            disabled={Boolean(launch?.isCreatingRoom)}
                                            leftIcon={<SquadRoomIcon className="w-4 h-4" active />}
                                            onClick={triggerCreateSquad}
                                        >
                                            {wager > 0
                                                ? `Create Squad · ${formatCompactChips(wager)} CHIPS`
                                                : 'Create Squad Room'}
                                        </Button>
                                    )}

                                    {dockTab === 'practice' && (
                                        <div className="grid grid-cols-3 gap-2">
                                            <Button
                                                variant="primary"
                                                size="lg"
                                                fullWidth
                                                leftIcon={<SimBotIcon className="w-4 h-4" active />}
                                                onClick={() => {
                                                    setDeployModeTheme('offline', false);
                                                    triggerBoardInteraction();
                                                    onStartGame(true, botDifficulty);
                                                }}
                                                className="col-span-2"
                                            >
                                                Play vs {activeAiTier.label} AI
                                            </Button>
                                            <Button
                                                variant="secondary"
                                                size="lg"
                                                fullWidth
                                                onClick={() => {
                                                    setDeployModeTheme('offline', false);
                                                    triggerBoardInteraction();
                                                    onStartPassAndPlay();
                                                }}
                                                title="Local hot-seat Pass & Play"
                                            >
                                                Pass &amp; Play
                                            </Button>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </>
                )}
            </section>

            {/* Paid Match Compliance Gate */}
            {launch?.compliance.modalOpen && (
                <ComplianceGateModal
                    open={launch.compliance.modalOpen}
                    status={launch.compliance.status}
                    isSubmitting={launch.compliance.isSubmitting}
                    error={launch.compliance.error}
                    onSubmit={launch.compliance.submitConsent}
                    onClose={launch.compliance.closeModal}
                />
            )}
        </div>
    );
}

export default DesktopPlayCenter;
