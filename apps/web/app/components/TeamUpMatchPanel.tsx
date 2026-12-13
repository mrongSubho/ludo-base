"use client";

import React, { useState, useEffect, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { motion, AnimatePresence } from 'framer-motion';
import { LuCopy, LuSmile } from 'react-icons/lu';
import { useGameData } from '@/hooks/GameDataContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppSession } from '@/hooks/useAppSession';
import { describeSendFailure } from '@3077/web3/sendErrors';
import { useTeamUpContext } from '@/hooks/TeamUpContext';
import {
    finishLatencyTrace,
    parseServerTimingHeader,
    recordServerTiming,
    startLatencyTrace,
} from '@3077/client/latencyTrace';
import { LobbyState, LobbySlot, type PlayerColor } from '@3077/engine/types';
import { canStartMatch, getTeam } from '@3077/engine/gameLogic';
import { useSoundEffects } from '../hooks/useSoundEffects';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { emoteSoundIdFor } from '@3077/engine/audio/boardAudioState';
import { GamePanelShell } from './GamePanelShell';
import { Button } from './Button';
import { useToast } from './Toast';
import { HudCornerTicks, HudSectionLabel } from './HudPrimitives';
import { ChatIcon, CheckGlyphIcon } from './icons';
import { EmoteTray, parseEmotePayload } from './EmoteTray';
import {
    EMOTE_TTL_MS,
    encodeChatDraft,
    type ChatDraftEmote,
    type EmoteEvent,
} from '@3077/tokens/emotes';
import { clampChatText, parseChatPayload, type ChatEvent } from '@3077/client/chat';
import { TeamTile, type OnlinePlayer } from './teamup/teamupHelpers';
import { HuntView, TeamSplitView } from './teamup/TeamSeatViews';

const JoinCodeView = dynamic(() =>
    import('./teamup/JoinCodeView').then((m) => m.JoinCodeView),
);
const InvitePopupSheet = dynamic(() =>
    import('./teamup/InvitePopupSheet').then((m) => m.InvitePopupSheet),
);
const SquadCommsSheet = dynamic(() =>
    import('./teamup/SquadCommsSheet').then((m) => m.SquadCommsSheet),
);

interface TeamUpMatchPanelProps {
    onClose: () => void;
    onJoin: (code: string, secret?: string) => void;
    onHost: () => void;
    currentRoomId: string;
    isHost: boolean;
    isLobbyConnected: boolean;
    lobbyState: LobbyState | null;
    onStartMatch: () => void;
    onSwapPlayers: (indexA: number, indexB: number) => void;
    onKickPlayer: (slotIndex: number) => void;
    onSendInvite: (friendId: string, friendName?: string, role?: 'teammate' | 'opponent') => void;
    onQuickMatch: () => void;
    /** Host-only: step entry fee down one preset. */
    onLowerFee?: () => void;
    hunting?: boolean;
    huntExpired?: boolean;
    huntTimeoutS?: number;
    onCancelHunt?: () => void;
    matchType?: '1v1' | '2v2' | '4P';
    gameMode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    entryFee?: number;
}

export const TeamUpMatchPanel = ({
    onClose,
    onJoin,
    onHost,
    currentRoomId,
    isHost,
    isLobbyConnected,
    lobbyState,
    onStartMatch,
    onSendInvite,
    onSwapPlayers,
    onKickPlayer,
    onQuickMatch,
    onLowerFee,
    hunting = false,
    huntExpired = false,
    huntTimeoutS = 40,
    onCancelHunt,
    matchType = '4P',
    gameMode = 'power',
    entryFee = 0,
}: TeamUpMatchPanelProps) => {
    const toast = useToast();
    const { playSelect, playClick } = useSoundEffects();
    const { address } = useCurrentUser();
    const { roomSecret, updateLobbyPrivacy, broadcastSocial } = useTeamUpContext();
    const { peekAppSession, ensureAppSession } = useAppSession();
    const isPublicRoom = lobbyState?.joinPolicy === 'open';
    const allowInspect = lobbyState?.allowInspect !== false;
    const allowBetting = lobbyState?.allowBetting !== false;
    const canAnnounceRoom = isPublicRoom || !roomSecret;
    const [privacyBusy, setPrivacyBusy] = useState<'public' | 'inspect' | 'betting' | null>(null);
    const [privacyNotice, setPrivacyNotice] = useState<{
        label: string;
        detail: string;
        tone: 'accent' | 'positive' | 'warn';
    } | null>(null);
    const privacyNoticeTimerRef = useRef<number | null>(null);
    const prevPrivacyRef = useRef<{ joinPolicy?: string; allowInspect: boolean; allowBetting: boolean } | null>(null);

    const showPrivacyPopup = useCallback((
        field: 'public' | 'inspect' | 'betting',
        enabled: boolean,
        byHost = false,
    ) => {
        if (privacyNoticeTimerRef.current !== null) {
            window.clearTimeout(privacyNoticeTimerRef.current);
        }
        const prefix = byHost ? 'Host set ' : '';
        const payload =
            field === 'public'
                ? enabled
                    ? { label: `${prefix}Public ON`, detail: 'Visible & joinable in Live Arena', tone: 'accent' as const }
                    : { label: `${prefix}Invite-Only`, detail: 'Hidden from Live Arena directory', tone: 'accent' as const }
                : field === 'inspect'
                  ? enabled
                      ? { label: `${prefix}Inspect ON`, detail: 'Spectators can watch this match live', tone: 'positive' as const }
                      : { label: `${prefix}Inspect OFF`, detail: 'Spectator live inspect disabled', tone: 'positive' as const }
                  : enabled
                    ? { label: `${prefix}Betting ON`, detail: 'Spectators can bet on this match', tone: 'warn' as const }
                    : { label: `${prefix}Betting OFF`, detail: 'Spectator betting disabled', tone: 'warn' as const };
        setPrivacyNotice(payload);
        privacyNoticeTimerRef.current = window.setTimeout(() => {
            setPrivacyNotice(null);
            privacyNoticeTimerRef.current = null;
        }, 2600);
    }, []);

    useEffect(() => {
        return () => {
            if (privacyNoticeTimerRef.current !== null) {
                window.clearTimeout(privacyNoticeTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (!lobbyState) {
            prevPrivacyRef.current = null;
            return;
        }
        const next = {
            joinPolicy: lobbyState.joinPolicy,
            allowInspect: lobbyState.allowInspect !== false,
            allowBetting: lobbyState.allowBetting !== false,
        };
        const prev = prevPrivacyRef.current;
        prevPrivacyRef.current = next;
        if (!prev || isHost) return;
        if (prev.joinPolicy !== next.joinPolicy) {
            showPrivacyPopup('public', next.joinPolicy === 'open', true);
        } else if (prev.allowInspect !== next.allowInspect) {
            showPrivacyPopup('inspect', next.allowInspect, true);
        } else if (prev.allowBetting !== next.allowBetting) {
            showPrivacyPopup('betting', next.allowBetting, true);
        }
    }, [lobbyState, isHost, showPrivacyPopup]);

    const handleTogglePrivacy = async (field: 'public' | 'inspect' | 'betting') => {
        if (!isHost || privacyBusy) return;
        playSelect();
        setPrivacyBusy(field);
        const nextEnabled =
            field === 'public'
                ? !isPublicRoom
                : field === 'inspect'
                  ? !allowInspect
                  : !allowBetting;
        try {
            const ok = await updateLobbyPrivacy(
                field === 'public'
                    ? { joinPolicy: isPublicRoom ? 'invite' : 'open' }
                    : field === 'inspect'
                      ? { allowInspect: !allowInspect }
                      : { allowBetting: !allowBetting },
            );
            if (!ok) {
                toast('Could not update room setting', 'error');
            } else {
                showPrivacyPopup(field, nextEnabled, false);
            }
        } finally {
            setPrivacyBusy(null);
        }
    };

    const hostSlot = lobbyState?.slots[0];
    const roomCodeValue = lobbyState?.roomCode || currentRoomId || '';
    const meLower = address?.toLowerCase();
    const myLobbySlot = lobbyState?.slots?.find(
        (s) => s.status === 'joined' && meLower && s.playerId?.toLowerCase() === meLower,
    );
    const mySlotColor: PlayerColor = myLobbySlot?.color || (isHost ? 'green' : 'yellow');

    // Unified Squad Comms state (listens to same `ludo-emote` & `ludo-chat` events as Board)
    const [lobbyEmotes, setLobbyEmotes] = useState<EmoteEvent[]>([]);
    const [lobbyChats, setLobbyChats] = useState<Array<ChatEvent & { senderName?: string }>>([]);
    const [commsOpen, setCommsOpen] = useState(false);
    const [hasUnreadChat, setHasUnreadChat] = useState(false);
    const commsOpenRef = useRef(false);
    commsOpenRef.current = commsOpen;
    const [chatDraft, setChatDraft] = useState('');
    const [chatDraftEmotes, setChatDraftEmotes] = useState<ChatDraftEmote[]>([]);
    const [chatEmojiOpen, setChatEmojiOpen] = useState(false);
    const [teamChatOnly, setTeamChatOnly] = useState(false);
    const commsFeedRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        setLobbyEmotes([]);
        setLobbyChats([]);
        setCommsOpen(false);
        setHasUnreadChat(false);
    }, [roomCodeValue]);

    useEffect(() => {
        if (!commsOpen) return;
        setHasUnreadChat(false);
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setCommsOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [commsOpen]);

    useEffect(() => {
        const onEmote = (ev: Event) => {
            const parsed = parseEmotePayload((ev as CustomEvent).detail);
            if (!parsed) return;
            const normalized = { ...parsed, t: Date.now() };
            setLobbyEmotes((prev) => [...prev.slice(-6), normalized]);
            getSoundEngine().play(emoteSoundIdFor(normalized.emoteId, normalized.assetUrl));
        };
        const onChat = (ev: Event) => {
            const detail = (ev as CustomEvent).detail as Record<string, unknown> | null;
            const parsed = parseChatPayload(detail);
            if (!parsed) return;
            if (parsed.audience === 'team' && matchType === '2v2') {
                if (getTeam(parsed.color, '2v2') !== getTeam(mySlotColor, '2v2')) {
                    return;
                }
            }
            const senderName = typeof detail?.senderName === 'string' ? detail.senderName : undefined;
            const normalized = { ...parsed, t: Date.now(), senderName };
            setLobbyChats((prev) => [...prev.slice(-14), normalized]);
            const isFromSelf = Boolean(meLower && parsed.actor && parsed.actor.toLowerCase() === meLower);
            if (!commsOpenRef.current && !isFromSelf) {
                setHasUnreadChat(true);
            }
            getSoundEngine().play(normalized.audience === 'team' ? 'chat_team' : 'chat_all');
        };
        window.addEventListener('ludo-emote', onEmote);
        window.addEventListener('ludo-chat', onChat);
        return () => {
            window.removeEventListener('ludo-emote', onEmote);
            window.removeEventListener('ludo-chat', onChat);
        };
    }, [matchType, mySlotColor, meLower]);

    useEffect(() => {
        if (lobbyEmotes.length === 0) return;
        const expiresAt = Math.min(...lobbyEmotes.map((e) => e.t + EMOTE_TTL_MS));
        const t = window.setTimeout(() => {
            setLobbyEmotes((prev) => prev.filter((x) => Date.now() - x.t < EMOTE_TTL_MS));
        }, Math.max(0, expiresAt - Date.now()));
        return () => window.clearTimeout(t);
    }, [lobbyEmotes]);

    useEffect(() => {
        if (!commsOpen) return;
        const el = commsFeedRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [lobbyChats.length, commsOpen]);

    const resolveSenderName = useCallback((color: PlayerColor, actor?: string, fallbackName?: string) => {
        if (actor && meLower && actor.toLowerCase() === meLower) return 'You';
        if (color === mySlotColor && !actor) return 'You';
        const matchSlot = lobbyState?.slots?.find(
            (s) => s.status === 'joined' && (
                (actor && s.playerId?.toLowerCase() === actor.toLowerCase()) ||
                s.color === color
            ),
        );
        if (matchSlot?.playerId && meLower && matchSlot.playerId.toLowerCase() === meLower) return 'You';
        return matchSlot?.playerName || fallbackName || color.toUpperCase();
    }, [lobbyState?.slots, meLower, mySlotColor]);

    const sendSquadChat = useCallback(() => {
        if (!roomCodeValue) return;
        const text = clampChatText(encodeChatDraft(chatDraft, chatDraftEmotes));
        if (!text) return;
        const ev: ChatEvent & { senderName?: string } = {
            text,
            color: mySlotColor,
            actor: meLower,
            senderName: myLobbySlot?.playerName || 'You',
            audience: matchType === '2v2' && teamChatOnly ? 'team' : 'all',
            t: Date.now(),
        };
        const sent = broadcastSocial('CHAT', {
            text: ev.text,
            color: ev.color,
            actor: ev.actor,
            senderName: ev.senderName,
            audience: ev.audience,
            t: ev.t,
        });
        if (sent) {
            setLobbyChats((prev) => [...prev.slice(-14), ev]);
            setChatDraft('');
            setChatDraftEmotes([]);
            setChatEmojiOpen(false);
            getSoundEngine().play(ev.audience === 'team' ? 'chat_team' : 'chat_all');
        }
    }, [roomCodeValue, chatDraft, chatDraftEmotes, mySlotColor, meLower, myLobbySlot?.playerName, matchType, teamChatOnly, broadcastSocial]);

    const recentSpeakerColors = React.useMemo(() => {
        const now = Date.now();
        const set = new Set<PlayerColor>();
        for (const m of lobbyChats.slice(-3)) {
            if (now - m.t < 4500) set.add(m.color);
        }
        return set;
    }, [lobbyChats]);
    const totalSeats = lobbyState?.slots.length ?? (matchType === '1v1' ? 2 : 4);
    const joinedCount = lobbyState
        ? lobbyState.slots.filter(s => s.status === 'joined').length
        : 1;
    const prevRoomRef = useRef<string>(roomCodeValue);
    const prevJoinedRef = useRef<number>(joinedCount);

    useEffect(() => {
        if (roomCodeValue && roomCodeValue !== prevRoomRef.current) {
            getSoundEngine().play('lobby_room_created');
        }
        prevRoomRef.current = roomCodeValue;
    }, [roomCodeValue]);

    useEffect(() => {
        if (joinedCount > prevJoinedRef.current) {
            getSoundEngine().play('lobby_player_join');
        } else if (joinedCount < prevJoinedRef.current) {
            getSoundEngine().play('lobby_player_leave');
        }
        prevJoinedRef.current = joinedCount;
    }, [joinedCount]);

    useEffect(() => {
        if (!hunting) return;
        const engine = getSoundEngine();
        engine.pushQueueing();
        return () => engine.popQueueing();
    }, [hunting]);
    const isSelfHost = hostSlot?.playerId
        ? !!address && hostSlot.playerId.toLowerCase() === address.toLowerCase()
        : true;
    const [view, setView] = useState<'console' | 'join'>('console');
    const [_roomCode, setRoomCode] = useState('');
    const [joinSecret, setJoinSecret] = useState('');
    const [pastedCode, setPastedCode] = useState(false);
    const joinInputRef = useRef<HTMLInputElement | null>(null);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const [ftab, setFtab] = useState<'social' | 'global'>('social');
    const [invitePopup, setInvitePopup] = useState<{ role: 'teammate' | 'opponent'; seat: number } | null>(null);

    const [announceCd, setAnnounceCd] = useState(0);
    const announced = announceCd > 0;
    useEffect(() => {
        if (announceCd <= 0) return;
        const t = setTimeout(() => setAnnounceCd(c => Math.max(0, c - 1)), 1000);
        return () => clearTimeout(t);
    }, [announceCd]);
    const announcedRef = useRef(false);
    const lastPostAt = useRef(0);
    const lastCount = useRef(-1);
    const lobbyCountsRef = useRef({ joined: 0, total: 0 });
    lobbyCountsRef.current = {
        joined: lobbyState?.slots.filter(s => s.status === 'joined').length ?? 0,
        total: lobbyState?.slots.length ?? 0,
    };

    const activeGameMode = lobbyState?.gameMode ?? gameMode;
    const modeLabel = activeGameMode === 'power' ? 'Power' : activeGameMode === 'quicky' ? 'Quicky' : activeGameMode === 'snakes' ? 'Snakes' : activeGameMode === 'ctf' ? 'CTF' : 'Classic';
    const fee = lobbyState?.entryFee ?? entryFee;
    const feeLabel = fee > 0 ? fee.toLocaleString() : 'Free';

    const postAnnounce = async (content: string, open: boolean) => {
        if (!roomCodeValue || !address) return false;
        const trace = startLatencyTrace('live_chat_announce');
        const optimisticId = `opt-${roomCodeValue}-${Date.now()}`;
        if (typeof window !== 'undefined') {
            window.dispatchEvent(
                new CustomEvent('ludo-live-chat-optimistic', {
                    detail: {
                        id: optimisticId,
                        sender_id: address.toLowerCase(),
                        username: hostSlot?.playerName || `User ${address.slice(0, 6).toUpperCase()}`,
                        avatar_url: hostSlot?.playerAvatar || null,
                        content,
                        country: 'XX',
                        created_at: new Date().toISOString(),
                        room_code: roomCodeValue,
                        room_open: open,
                    },
                }),
            );
        }
        try {
            const sid = peekAppSession() ?? (await ensureAppSession());
            const res = await fetch('/api/live-chat', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Trace-Id': trace.traceId,
                    ...(sid ? { Authorization: `Bearer ${sid}`, 'x-session-id': sid } : {}),
                },
                body: JSON.stringify({
                    wallet: address,
                    content,
                    roomCode: roomCodeValue,
                    roomOpen: open,
                    sessionId: sid ?? undefined,
                    traceId: trace.traceId,
                }),
            });
            if (!res.ok) {
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(
                        new CustomEvent('ludo-live-chat-optimistic-rollback', { detail: { id: optimisticId } }),
                    );
                }
                const { message } = await describeSendFailure(res);
                console.warn('[room-announce] failed:', message);
            } else {
                const timing = parseServerTimingHeader(res.headers.get('Server-Timing'));
                recordServerTiming(trace.traceId, { db: timing.db, api: timing.api });
                finishLatencyTrace(trace.traceId, 'db_commit');
            }
            return res.ok;
        } catch {
            if (typeof window !== 'undefined') {
                window.dispatchEvent(
                    new CustomEvent('ludo-live-chat-optimistic-rollback', { detail: { id: optimisticId } }),
                );
            }
            console.warn('[room-announce] unreachable — network error');
            return false;
        }
    };
    const announceContent = (joined: number, total: number) =>
        `${matchType} · ${modeLabel} · ${feeLabel} · ${joined}/${total} · join`;
    const announceRoom = async () => {
        if (announced || !roomCodeValue || !address) return;
        if (!canAnnounceRoom) {
            console.warn('🚫 Private room — use invite link (with secret), not live-chat announce');
            return;
        }
        const joined = lobbyState?.slots.filter(s => s.status === 'joined').length ?? 0;
        const total = lobbyState?.slots.length ?? 0;
        if (total > 0 && joined >= total) return;
        playSelect();
        const ok = await postAnnounce(announceContent(joined, total), true);
        if (!ok) return;
        announcedRef.current = true;
        lastCount.current = joined;
        lastPostAt.current = Date.now();
        setAnnounceCd(10);
    };

    useEffect(() => {
        if (!announcedRef.current || !roomCodeValue || !address) return;
        const joined = lobbyState?.slots.filter(s => s.status === 'joined').length ?? 0;
        const total = lobbyState?.slots.length ?? 0;
        if (joined === lastCount.current) return;
        if (Date.now() - lastPostAt.current < 10000) return;
        lastCount.current = joined;
        lastPostAt.current = Date.now();
        void postAnnounce(announceContent(joined, total), true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lobbyState, roomCodeValue, address]);

    useEffect(() => {
        if (!roomCodeValue || !address) return;
        const t = setInterval(() => {
            if (!announcedRef.current) return;
            const { joined, total } = lobbyCountsRef.current;
            void postAnnounce(announceContent(joined, total), true);
            lastPostAt.current = Date.now();
        }, 60000);
        return () => clearInterval(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [roomCodeValue, address]);

    useEffect(() => {
        const onUnload = () => {
            if (!announcedRef.current || !roomCodeValue || !address) return;
            try {
                navigator.sendBeacon?.('/api/live-chat', JSON.stringify({
                    wallet: address,
                    roomCode: roomCodeValue,
                    roomOpen: false,
                    content: `${matchType} · ${modeLabel} · ${feeLabel} · Closed`,
                }));
            } catch { /* best effort */ }
        };
        window.addEventListener('beforeunload', onUnload);
        return () => window.removeEventListener('beforeunload', onUnload);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [roomCodeValue, address]);

    const markClosed = (label: 'Started' | 'Closed') => {
        if (!announcedRef.current) return;
        announcedRef.current = false;
        setAnnounceCd(0);
        void postAnnounce(`${matchType} · ${modeLabel} · ${feeLabel} · ${label}`, false);
    };
    const handleClose = () => {
        if (isHost && roomCodeValue) markClosed('Closed');
        onClose();
    };

    const [globalOnline, setGlobalOnline] = useState<OnlinePlayer[]>([]);
    const [loadingOnline, setLoadingOnline] = useState(false);
    const PAGE_SIZE = 25;
    const [onlinePage, setOnlinePage] = useState(0);
    const [onlineHasMore, setOnlineHasMore] = useState(false);
    const cancelledRef = useRef(false);

    const fetchOnlinePage = async (page: number, append: boolean) => {
        setLoadingOnline(true);
        try {
            const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
            if (address) params.set('walletAddress', address);
            const res = await fetch(`/api/presence/online?${params.toString()}`);
            if (!res.ok) throw new Error(`Presence directory failed: ${res.status}`);
            const { players, hasMore } = await res.json();
            if (!cancelledRef.current) {
                setGlobalOnline(prev => append ? [...prev, ...((players || []) as OnlinePlayer[])] : ((players || []) as OnlinePlayer[]));
                setOnlinePage(page);
                setOnlineHasMore(!!hasMore);
            }
        } catch {
            if (!cancelledRef.current && !append) setGlobalOnline([]);
        } finally {
            if (!cancelledRef.current) setLoadingOnline(false);
        }
    };

    useEffect(() => {
        if (!invitePopup) return;
        cancelledRef.current = false;
        setGlobalOnline([]);
        setOnlinePage(0);
        setOnlineHasMore(false);
        void fetchOnlinePage(0, false);
        return () => { cancelledRef.current = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invitePopup, address]);

    const ensureRoom = () => {
        if (!roomCodeValue) onHost();
    };

    const openInvitePopup = (slot: LobbySlot) => {
        playSelect();
        ensureRoom();
        if (slot.role !== 'teammate' && slot.role !== 'opponent') return;
        setInvitePopup({ role: slot.role, seat: slot.slotIndex });
    };

    const rankOf = (f: OnlinePlayer) => {
        const s = (f.status || 'offline').toLowerCase();
        if (s.includes('online')) return 0;
        if (s.includes('match') || s.includes('play') || s.includes('busy') || s.includes('game')) return 1;
        return 2;
    };

    const { friends: friendsData, isBooting: isLoadingFriends } = useGameData();
    const isReady = lobbyState ? canStartMatch(lobbyState) : false;

    const prevFeeRef = useRef<number | null>(null);
    const [feeDropNotice, setFeeDropNotice] = useState<number | null>(null);
    useEffect(() => {
        if (!lobbyState || isHost) {
            prevFeeRef.current = lobbyState?.entryFee ?? null;
            return;
        }
        const next = lobbyState.entryFee;
        const prev = prevFeeRef.current;
        prevFeeRef.current = next;
        if (prev !== null && next < prev) {
            setFeeDropNotice(next);
            const t = setTimeout(() => setFeeDropNotice(null), 4500);
            return () => clearTimeout(t);
        }
    }, [lobbyState?.entryFee, isHost, lobbyState]);

    const lowBalanceCount = (lobbyState?.slots ?? []).filter(
        s => s.status === 'joined'
            && fee > 0
            && typeof s.playerCoins === 'number'
            && s.playerCoins < fee,
    ).length;

    const copyText = async (text: string, key: string) => {
        try { (window as unknown as { __ludoLastInvite?: string }).__ludoLastInvite = text; } catch { /* ignore */ }
        let ok = false;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                ok = true;
            }
        } catch {
            /* fall through */
        }
        if (!ok) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                document.body.removeChild(ta);
            } catch {
                ok = false;
            }
        }
        if (!ok) {
            getSoundEngine().play('ui_error');
            toast('Copy failed — tap the copy button beside the invite link again.', 'error');
            return;
        }
        getSoundEngine().play('ui_copy');
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(cur => (cur === key ? null : cur)), 1500);
    };

    const inviteLinkFor = (seat?: number) => {
        if (typeof window === 'undefined' || !roomCodeValue) return '';
        const s = roomSecret ? `&s=${encodeURIComponent(roomSecret)}` : '';
        return `${window.location.origin}${window.location.pathname}?room=${roomCodeValue}${s}${seat !== undefined ? `&seat=${seat}` : ''}`;
    };

    const [inviteBurst, setInviteBurst] = useState<Record<string, { at: number; count: number }>>({});
    const INVITE_MAX = 3;
    const INVITE_GAP_MS = 10_000;

    const handleInvite = (friend: OnlinePlayer) => {
        const key = (friend.wallet_address || '').toLowerCase();
        const now = Date.now();
        const rec = inviteBurst[key];
        if (rec && rec.count >= INVITE_MAX) return;
        if (rec && now - rec.at < INVITE_GAP_MS) return;
        playSelect();
        onSendInvite(friend.wallet_address, friend.username ?? undefined, invitePopup?.role);
        setInviteBurst(prev => {
            const prevRec = prev[key];
            return {
                ...prev,
                [key]: {
                    at: now,
                    count: (prevRec?.count ?? 0) + 1,
                },
            };
        });
        setInvitePopup(null);
    };

    const [, setInviteTick] = useState(0);
    useEffect(() => {
        if (Object.keys(inviteBurst).length === 0) return;
        const t = setInterval(() => setInviteTick(x => x + 1), 1000);
        return () => clearInterval(t);
    }, [inviteBurst]);

    const inviteStateFor = (wallet?: string) => {
        const key = (wallet || '').toLowerCase();
        const rec = inviteBurst[key];
        if (!rec) return { label: 'Invite', disabled: false, left: 0, used: 0 };
        const elapsed = Date.now() - rec.at;
        if (rec.count >= INVITE_MAX) return { label: 'Max invites', disabled: true, left: 0, used: rec.count };
        if (elapsed < INVITE_GAP_MS) {
            const left = Math.max(1, Math.ceil((INVITE_GAP_MS - elapsed) / 1000));
            return { label: `${left}s`, disabled: true, left, used: rec.count };
        }
        return { label: rec.count > 0 ? `Invite again (${rec.count}/${INVITE_MAX})` : 'Invite', disabled: false, left: 0, used: rec.count };
    };

    return (
        <>
            {/* Guest: host lowered the entry fee */}
            {feeDropNotice !== null && !isHost && (
                <div className="fixed inset-0 z-[230] flex items-start justify-center px-4 pt-20 sm:items-center sm:pt-0 pointer-events-none">
                    <div
                        className="ludo-teamup-scope panel-shell-3077 pointer-events-auto relative w-full max-w-[360px] rounded-[24px] border border-warn/45 bg-surface-panel px-6 py-6 text-center shadow-2xl overflow-hidden"
                        style={{ backdropFilter: 'blur(32px)' }}
                    >
                        <HudCornerTicks />
                        <p className="text-ludo-xs font-extrabold uppercase tracking-[0.3em] text-warn">
                            Entry fee updated
                        </p>
                        <p className="mt-2 text-lg font-extrabold text-ink-strong">
                            Host lowered entry to{' '}
                            <span className="text-warn tabular-nums">
                                {feeDropNotice > 0 ? feeDropNotice.toLocaleString() : 'Free'}
                            </span>
                        </p>
                        <p className="mt-1.5 text-ludo-sm text-ink-muted font-bold uppercase tracking-wider">
                            You’re still seated · waiting for host to start
                        </p>
                    </div>
                </div>
            )}

            <GamePanelShell
                scopeClass="ludo-teamup-scope"
                kicker="// SQUAD LOBBY"
                title={(
                    <span className="inline-flex items-center gap-2">
                        <TeamTile />
                        <span>Team Up</span>
                    </span>
                )}
                subtitle={(
                    <div className="w-full flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 uppercase tracking-wide min-w-0">
                            <span className="inline-flex items-center gap-1.5">
                                <span className={`w-1.5 h-1.5 rounded-full ${isLobbyConnected ? 'hud-status-breath bg-accent shadow-[0_0_8px_color-mix(in_srgb,var(--accent)_85%,transparent)]' : 'bg-line-strong'}`} />
                                <span className={`font-extrabold ${isLobbyConnected ? 'text-accent' : 'text-ink-faint'}`}>
                                    {isLobbyConnected ? 'Online' : 'Offline'}
                                </span>
                            </span>
                            <span className="w-1 h-1 rounded-full bg-line-strong" />
                            <span className="font-extrabold text-ink-muted tabular-nums">
                                {joinedCount} of {totalSeats}
                            </span>
                        </span>
                        {!hunting && (
                            <button
                                type="button"
                                onClick={() => {
                                    playSelect();
                                    setInvitePopup(null);
                                    setView((cur) => (cur === 'join' ? 'console' : 'join'));
                                }}
                                className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-ludo-xs font-extrabold uppercase tracking-[0.14em] transition-all active:scale-95 ${
                                    view === 'join'
                                        ? 'bg-accent/15 border-accent/45 text-accent'
                                        : 'bg-surface-recessed border-line-soft text-ink-muted hover:text-ink-strong hover:border-accent/40'
                                }`}
                            >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-3 h-3">
                                    {view === 'join' ? (
                                        <path d="M19 12H5M12 19l-7-7 7-7" />
                                    ) : (
                                        <>
                                            <rect x="4" y="10" width="16" height="10" rx="2" />
                                            <path d="M8 15h.01M12 15h.01M16 15h.01M7 10V7a5 5 0 0 1 10 0v3" />
                                        </>
                                    )}
                                </svg>
                                <span>{view === 'join' ? 'Lobby' : 'Join Code'}</span>
                            </button>
                        )}
                    </div>
                )}
                onClose={handleClose}
                hideOrbs
            >
                <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
                    {/* Room Info */}
                    <div className="px-5 pt-3 relative z-10 shrink-0">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-ludo-sm font-extrabold text-ink-strong tracking-wide uppercase truncate">
                                {modeLabel} • {feeLabel}
                                {isHost && fee > 0 && onLowerFee && (
                                    <button
                                        onClick={(e) => { e.stopPropagation(); playSelect(); onLowerFee(); }}
                                        className="ml-2 px-2 py-0.5 rounded-lg bg-warn/15 border border-warn/40 text-warn text-ludo-xs font-extrabold uppercase tracking-[0.12em] hover:bg-warn/25 transition-all"
                                        title="Step entry fee down one preset"
                                    >
                                        Lower fee
                                    </button>
                                )}
                            </span>
                            {roomCodeValue ? (
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); playSelect(); void copyText(roomCodeValue, 'room'); }}
                                    aria-label={copiedKey === 'room' ? 'Copied room code' : `Copy room code ${roomCodeValue}`}
                                    title="Copy room code"
                                    className={`shrink-0 inline-flex items-center gap-1.5 bg-surface-recessed border px-2.5 py-1.5 rounded-xl text-ludo-xs font-mono font-extrabold tracking-[0.16em] uppercase transition-all active:scale-95 ${
                                        copiedKey === 'room'
                                            ? 'border-positive/55 text-positive'
                                            : 'border-line-soft text-ink-strong hover:border-accent/45 hover:text-accent'
                                    }`}
                                >
                                    <span>{roomCodeValue}</span>
                                    {copiedKey === 'room' ? (
                                        <CheckGlyphIcon className="w-3.5 h-3.5 text-positive shrink-0" />
                                    ) : (
                                        <LuCopy className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                                    )}
                                </button>
                            ) : (
                                <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={(e) => { e.stopPropagation(); playSelect(); onHost(); }}
                                    className="shrink-0 px-3 tracking-[0.12em] uppercase"
                                >
                                    Create room
                                </Button>
                            )}
                        </div>
                    </div>

                    {/* Core Context View */}
                    <div className="flex-1 w-full flex flex-col overflow-hidden relative z-10 min-h-0">
                        {hunting ? (
                            <HuntView
                                empty={lobbyState?.slots.filter(s => s.status === 'empty').length ?? 0}
                                total={lobbyState?.slots.length ?? 0}
                                isHost={isHost}
                                expired={huntExpired}
                                timeoutS={huntTimeoutS}
                                onCancel={() => { playClick(); onCancelHunt?.(); setInvitePopup(null); setView('console'); }}
                            />
                        ) : (
                            <>
                                {view === 'console' && (
                                    <div className="flex-1 min-h-0 flex flex-col justify-center gap-2.5 animate-in fade-in duration-200 px-4 sm:px-5 py-2">
                                        <HudSectionLabel className="mb-0">
                                            {joinedCount} of {totalSeats} players
                                        </HudSectionLabel>
                                        <TeamSplitView
                                            mode={matchType}
                                            slots={lobbyState?.slots ?? [
                                                { slotIndex: 0, role: 'host', color: 'green', status: 'joined' } as LobbySlot,
                                                ...(matchType === '1v1'
                                                    ? [{ slotIndex: 1, role: 'opponent', color: 'yellow', status: 'empty' } as LobbySlot]
                                                    : matchType === '2v2'
                                                        ? [
                                                            { slotIndex: 1, role: 'teammate', color: 'yellow', status: 'empty' } as LobbySlot,
                                                            { slotIndex: 2, role: 'opponent', color: 'red', status: 'empty' } as LobbySlot,
                                                            { slotIndex: 3, role: 'opponent', color: 'blue', status: 'empty' } as LobbySlot,
                                                        ]
                                                        : [
                                                            { slotIndex: 1, role: 'opponent', color: 'red', status: 'empty' } as LobbySlot,
                                                            { slotIndex: 2, role: 'opponent', color: 'yellow', status: 'empty' } as LobbySlot,
                                                            { slotIndex: 3, role: 'opponent', color: 'blue', status: 'empty' } as LobbySlot,
                                                        ]),
                                            ]}
                                            isSelfHost={!!isSelfHost}
                                            myAddress={address}
                                            emoteFloats={lobbyEmotes}
                                            recentSpeakerColors={recentSpeakerColors}
                                            onInviteSlot={(slot) => { setCommsOpen(false); openInvitePopup(slot); }}
                                            onSwapPlayers={onSwapPlayers ? (a, b) => {
                                                getSoundEngine().play('lobby_seat_swap');
                                                onSwapPlayers(a, b);
                                            } : undefined}
                                            onKickPlayer={onKickPlayer ? (slotIdx) => {
                                                getSoundEngine().play('lobby_player_kick');
                                                onKickPlayer(slotIdx);
                                            } : undefined}
                                            entryFee={fee}
                                            showLowBadges={isHost}
                                        />
                                    </div>
                                )}

                                {view === 'join' && (
                                    <JoinCodeView
                                        joinSecret={joinSecret}
                                        pastedCode={pastedCode}
                                        joinInputRef={joinInputRef}
                                        onJoinSecretChange={setJoinSecret}
                                        onPasteClick={() => {
                                            playSelect();
                                            void (async () => {
                                                try {
                                                    const clip = await navigator.clipboard.readText();
                                                    const cleaned = clip.trim();
                                                    if (cleaned) {
                                                        setJoinSecret(cleaned);
                                                        setPastedCode(true);
                                                        window.setTimeout(() => setPastedCode(false), 1600);
                                                    } else {
                                                        toast('Clipboard is empty', 'error');
                                                        joinInputRef.current?.focus();
                                                    }
                                                } catch {
                                                    toast('Tap the field and paste your code', 'error');
                                                    joinInputRef.current?.focus();
                                                }
                                            })();
                                        }}
                                        onJoinSubmit={(code, secret) => {
                                            setRoomCode(code);
                                            onJoin(code, secret);
                                        }}
                                        onBackToLobby={() => {
                                            setRoomCode('');
                                            setJoinSecret('');
                                            setView('console');
                                        }}
                                    />
                                )}
                            </>
                        )}
                    </div>

                    <InvitePopupSheet
                        invitePopup={invitePopup}
                        roomCodeValue={roomCodeValue}
                        copiedKey={copiedKey}
                        ftab={ftab}
                        friendsList={(friendsData.gameFriends || []) as OnlinePlayer[]}
                        isLoadingFriends={isLoadingFriends}
                        globalOnline={globalOnline}
                        loadingOnline={loadingOnline}
                        onlineHasMore={onlineHasMore}
                        onlinePage={onlinePage}
                        inviteLinkFor={inviteLinkFor}
                        rankOf={rankOf}
                        inviteStateFor={inviteStateFor}
                        onClose={() => setInvitePopup(null)}
                        onCopyText={(text, key) => void copyText(text, key)}
                        onPickTab={setFtab}
                        onInvite={handleInvite}
                        onLoadMoreOnline={(page) => void fetchOnlinePage(page, true)}
                    />

                    {/* Footer: Squad Comms Sheet + Privacy Change Popup + Controls + Emotes/Chat Bar */}
                    {roomCodeValue && view === 'console' && (
                        <div className="w-full mt-1 flex flex-col gap-2 px-5 pb-3.5 pt-2.5 border-t border-line-soft relative z-20 shrink-0">
                            <SquadCommsSheet
                                open={Boolean(commsOpen && view === 'console' && !hunting)}
                                matchType={matchType}
                                teamChatOnly={teamChatOnly}
                                lobbyChats={lobbyChats}
                                chatDraft={chatDraft}
                                chatDraftEmotes={chatDraftEmotes}
                                chatEmojiOpen={chatEmojiOpen}
                                commsFeedRef={commsFeedRef}
                                resolveSenderName={resolveSenderName}
                                onToggleTeamChat={() => setTeamChatOnly((v) => !v)}
                                onClose={() => { setCommsOpen(false); setChatEmojiOpen(false); }}
                                onChatDraftChange={setChatDraft}
                                onChatDraftEmotesChange={setChatDraftEmotes}
                                onToggleEmoji={() => setChatEmojiOpen((v) => !v)}
                                onCloseEmoji={() => setChatEmojiOpen(false)}
                                onSendChat={sendSquadChat}
                            />

                            <AnimatePresence>
                                {privacyNotice && (
                                    <motion.div
                                        key={`${privacyNotice.label}-${privacyNotice.detail}`}
                                        initial={{ opacity: 0, y: 6, scale: 0.96 }}
                                        animate={{ opacity: 1, y: 0, scale: 1 }}
                                        exit={{ opacity: 0, y: 4, scale: 0.97 }}
                                        transition={{ duration: 0.16 }}
                                        role="status"
                                        className={`pointer-events-none absolute -top-9 left-5 right-5 z-20 px-3 py-1.5 rounded-xl border bg-surface-panel/95 shadow-xl flex items-center justify-between gap-2 backdrop-blur-md ${
                                            privacyNotice.tone === 'accent'
                                                ? 'border-accent/50'
                                                : privacyNotice.tone === 'positive'
                                                  ? 'border-positive/50'
                                                  : 'border-warn/50'
                                        }`}
                                    >
                                        <span className={`text-ludo-xs font-extrabold uppercase tracking-[0.12em] shrink-0 ${
                                            privacyNotice.tone === 'accent'
                                                ? 'text-accent'
                                                : privacyNotice.tone === 'positive'
                                                  ? 'text-positive'
                                                  : 'text-warn'
                                        }`}>
                                            {privacyNotice.label}
                                        </span>
                                        <span className="text-ludo-xs font-bold text-ink-muted truncate">
                                            {privacyNotice.detail}
                                        </span>
                                    </motion.div>
                                )}
                            </AnimatePresence>
                            {isHost && !hunting && (
                                <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Room visibility and spectator settings">
                                    <button
                                        type="button"
                                        onClick={() => void handleTogglePrivacy('public')}
                                        disabled={privacyBusy !== null}
                                        aria-pressed={isPublicRoom}
                                        className={`py-1.5 px-2 rounded-xl border text-ludo-xs font-extrabold uppercase tracking-[0.12em] transition-all flex items-center justify-center gap-1.5 ${
                                            isPublicRoom
                                                ? 'bg-accent/15 border-accent/45 text-accent'
                                                : 'bg-surface-2/60 border-line-soft text-ink-faint hover:text-ink'
                                        }`}
                                    >
                                        <span className={`w-1.5 h-1.5 rounded-full ${isPublicRoom ? 'bg-accent' : 'bg-ink-faint/50'}`} />
                                        Public
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleTogglePrivacy('inspect')}
                                        disabled={privacyBusy !== null}
                                        aria-pressed={allowInspect}
                                        className={`py-1.5 px-2 rounded-xl border text-ludo-xs font-extrabold uppercase tracking-[0.12em] transition-all flex items-center justify-center gap-1.5 ${
                                            allowInspect
                                                ? 'bg-positive/12 border-positive/40 text-positive'
                                                : 'bg-surface-2/60 border-line-soft text-ink-faint hover:text-ink'
                                        }`}
                                    >
                                        <span className={`w-1.5 h-1.5 rounded-full ${allowInspect ? 'bg-positive' : 'bg-ink-faint/50'}`} />
                                        Inspect
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleTogglePrivacy('betting')}
                                        disabled={privacyBusy !== null}
                                        aria-pressed={allowBetting}
                                        className={`py-1.5 px-2 rounded-xl border text-ludo-xs font-extrabold uppercase tracking-[0.12em] transition-all flex items-center justify-center gap-1.5 ${
                                            allowBetting
                                                ? 'bg-warn/12 border-warn/40 text-warn'
                                                : 'bg-surface-2/60 border-line-soft text-ink-faint hover:text-ink'
                                        }`}
                                    >
                                        <span className={`w-1.5 h-1.5 rounded-full ${allowBetting ? 'bg-warn' : 'bg-ink-faint/50'}`} />
                                        Betting
                                    </button>
                                </div>
                            )}
                            {isHost && !isReady && !hunting && (
                                <div className="grid grid-cols-2 gap-2">
                                    {(lobbyState?.slots.some(s => s.status === 'empty')) && (
                                        <button
                                            onClick={announceRoom}
                                            disabled={announced || !canAnnounceRoom}
                                            title={canAnnounceRoom ? 'Announce in live chat' : 'Private room — share the invite link instead'}
                                            className={`announce-btn py-2.5 rounded-2xl border transition-all active:scale-95 flex flex-col items-center justify-center gap-0.5 ${announced ? 'announce-live bg-positive/15 border-positive/35 text-positive cursor-default' : 'bg-warn/15 border-warn/35 text-warn hover:bg-warn/25'}`}
                                        >
                                            <span className="flex items-center gap-1.5 font-extrabold tracking-[0.18em] text-ludo-sm uppercase">
                                                {announced ? (
                                                    <>
                                                        <CheckGlyphIcon className="w-3.5 h-3.5" />
                                                        Announced
                                                    </>
                                                ) : (
                                                    <>
                                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5"><path d="M3 11l18-7-7 18-2.5-7.5L3 11z" /></svg>
                                                        Announce
                                                    </>
                                                )}
                                            </span>
                                            <span className="text-ludo-xs font-bold tracking-wide text-ink-faint">
                                                {announced ? `next in ${announceCd}s` : 'in Live chat'}
                                            </span>
                                        </button>
                                    )}
                                    {lobbyState && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); playSelect(); onQuickMatch(); }}
                                            className="py-2.5 rounded-2xl bg-accent-soft border border-accent/35 text-accent transition-all hover:bg-accent/20 active:scale-95 flex flex-col items-center justify-center gap-0.5"
                                        >
                                            <span className="flex items-center gap-1.5 font-extrabold tracking-[0.18em] text-ludo-sm uppercase">
                                                <svg viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5"><path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z" /></svg>
                                                Hunt
                                            </span>
                                            <span className="text-ludo-xs font-bold tracking-wide text-ink-muted">Autofill with online players</span>
                                        </button>
                                    )}
                                </div>
                            )}

                            {hunting && isHost && (
                                <Button
                                    variant="secondary"
                                    size="md"
                                    fullWidth
                                    onClick={() => { playClick(); onCancelHunt?.(); setInvitePopup(null); setView('console'); }}
                                    className="flex-col py-2.5"
                                >
                                    <span className="font-extrabold tracking-[0.2em] text-xs uppercase">Cancel hunt</span>
                                    <span className="text-ludo-xs font-bold normal-case tracking-wide text-ink-faint">Back to invites</span>
                                </Button>
                            )}

                            {isHost && lowBalanceCount > 0 && (
                                <p className="px-1 pb-1 text-ludo-xs font-bold text-warn leading-snug">
                                    {lowBalanceCount === 1 ? '1 player is' : `${lowBalanceCount} players are`} short on coins for this entry. Lower the fee or start anyway.
                                </p>
                            )}

                            <Button
                                variant="primary"
                                size="lg"
                                fullWidth
                                disabled={!isHost || !isReady}
                                onClick={() => {
                                    if (isHost && isReady) {
                                        getSoundEngine().play('lobby_countdown_go');
                                        markClosed('Started');
                                        onStartMatch();
                                    }
                                }}
                                className="uppercase tracking-[0.2em]"
                            >
                                {!isHost ? 'Waiting for Host…' : isReady ? 'Start Game' : 'Waiting for Players…'}
                            </Button>

                            {view === 'console' && !hunting && (
                                <div className="grid grid-cols-2 gap-2 pt-0.5">
                                    <EmoteTray
                                        myColor={mySlotColor}
                                        triggerIcon={<LuSmile className="w-3.5 h-3.5 shrink-0" />}
                                        triggerClassName="w-full"
                                        onEmote={(event) => {
                                            const stamped: EmoteEvent = {
                                                ...event,
                                                actor: meLower,
                                                t: Date.now(),
                                            };
                                            const sent = broadcastSocial('EMOTE', {
                                                emoteId: stamped.emoteId,
                                                color: stamped.color,
                                                actor: stamped.actor,
                                                customText: stamped.customText,
                                                assetUrl: stamped.assetUrl,
                                                t: stamped.t,
                                            });
                                            if (sent) {
                                                setLobbyEmotes((prev) => [...prev.slice(-6), stamped]);
                                                getSoundEngine().play(emoteSoundIdFor(stamped.emoteId, stamped.assetUrl));
                                            }
                                        }}
                                    />
                                    <div className="relative w-full">
                                        <button
                                            type="button"
                                            className={`match-foot-pill ${commsOpen ? 'on' : ''}`}
                                            onClick={() => {
                                                playClick();
                                                setChatEmojiOpen(false);
                                                setCommsOpen((v) => !v);
                                            }}
                                            aria-label="Chat"
                                            aria-expanded={commsOpen}
                                        >
                                            <ChatIcon className="w-3.5 h-3.5 shrink-0" active={commsOpen} />
                                            <span>Chat</span>
                                        </button>
                                        {!commsOpen && hasUnreadChat && (
                                            <span
                                                aria-label="Unread squad messages"
                                                className="pointer-events-none absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-accent border border-surface-panel shadow-[0_0_8px_var(--accent)] animate-pulse"
                                            />
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </GamePanelShell>
        </>
    );
};
