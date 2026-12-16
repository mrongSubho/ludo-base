import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '@3077/client/supabase';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useTeamUpContext } from '@/hooks/TeamUpContext';
import { useSoundEffects } from '../hooks/useSoundEffects';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { useAppSession } from '@/hooks/useAppSession';
import { HudCornerTicks } from './HudPrimitives';
import Button from './Button';
import {
    finishLatencyTrace,
    markLatencyStage,
    recordLatencyObservation,
    startLatencyTrace,
} from '@3077/client/latencyTrace';

// ─── Theme-agnostic contract ────────────────────────────────────────────────
// Uses panel-shell-3077 + semantic tokens across retro-futurism and daybreak.

type InviteRow = {
    id?: string;
    match_id?: string | null;
    host_address: string;
    room_code: string;
    match_type?: string | null;
    game_mode?: string | null;
    entry_fee?: number | null;
    validation_token?: string | null;
    status?: string | null;
    expires_at?: string | null;
};

const INVITE_LIFETIME_S = 15;
const DISMISSED_STORAGE_KEY = 'ludo:dismissedInvites';

function loadDismissedInvites(): Set<string> {
    if (typeof window === 'undefined') return new Set();
    try {
        const raw = window.sessionStorage.getItem(DISMISSED_STORAGE_KEY);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw) as unknown;
        return Array.isArray(parsed)
            ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
            : new Set();
    } catch {
        return new Set();
    }
}

function saveDismissedInvites(ids: Set<string>): void {
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(Array.from(ids).slice(-50)));
    } catch {
        // Ignore storage quota / privacy mode restrictions
    }
}

export const InviteNotification = () => {
    const { address, profile } = useCurrentUser();
    const { joinLobbyRoom, lobbyState, leaveGame, roomStatus, hasAuthoritativeSnapshot } = useTeamUpContext();
    const { playSelect } = useSoundEffects();
    const { ensureAppSession, peekAppSession, sessionId } = useAppSession();
    const myCoins = typeof profile?.coins === 'number' ? profile.coins : null;
    const playSelectRef = useRef(playSelect);
    useEffect(() => { playSelectRef.current = playSelect; }, [playSelect]);

    const [invite, setInvite] = useState<InviteRow | null>(null);
    const [hostProfile, setHostProfile] = useState<{ username: string; avatar_url: string } | null>(null);
    const [secsLeft, setSecsLeft] = useState(INVITE_LIFETIME_S);
    /**
     * Two-stage acceptance feedback:
     *   'card'            = accept / ignore
     *   'joining_seat'    = POST /api/lobby/join in flight (reserving seat)
     *   'connecting_room' = seat joined, waiting for MatchRoom WS snapshot
     *   'error'           = join failed
     */
    const [phase, setPhase] = useState<'card' | 'joining_seat' | 'connecting_room' | 'error'>('card');
    const [joinError, setJoinError] = useState<string | null>(null);

    // Lifetime is deadline-based so a stalled interval can't freeze the label.
    const expiresAtRef = useRef(0);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const tickTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const joinWatch = useRef<ReturnType<typeof setInterval> | null>(null);
    const acceptTraceRef = useRef<string | null>(null);
    const lastInviteIdRef = useRef<string | null>(null);
    const pollNowRef = useRef<(() => void) | null>(null);
    const dismissedIdsRef = useRef<Set<string> | null>(null);
    const joinedCodeRef = useRef<string | null>(null);
    const phaseRef = useRef<'card' | 'joining_seat' | 'connecting_room' | 'error'>(phase);
    useEffect(() => { phaseRef.current = phase; }, [phase]);
    const me = address?.toLowerCase();

    const getDismissedIds = useCallback((): Set<string> => {
        if (!dismissedIdsRef.current) {
            dismissedIdsRef.current = loadDismissedInvites();
        }
        return dismissedIdsRef.current;
    }, []);

    const markInviteDismissed = useCallback(async (row: InviteRow | null | undefined) => {
        if (!row) return;
        const set = getDismissedIds();
        if (row.id) {
            set.add(row.id);
            saveDismissedInvites(set);
        }
        try {
            const sessionId = await ensureAppSession();
            if (!sessionId) return;
            const qs = row.id
                ? `id=${encodeURIComponent(row.id)}`
                : row.room_code
                    ? `roomCode=${encodeURIComponent(row.room_code)}`
                    : '';
            if (!qs) return;
            await fetch(`/api/lobby/invites?${qs}`, {
                method: 'DELETE',
                headers: {
                    Authorization: `Bearer ${sessionId}`,
                    'x-session-id': sessionId,
                },
            });
        } catch {
            // Non-fatal: server TTL & presence filtering remain authoritative
        }
    }, [ensureAppSession, getDismissedIds]);

    const clearLifetimeTimers = useCallback(() => {
        if (hideTimer.current) clearTimeout(hideTimer.current);
        if (tickTimer.current) clearInterval(tickTimer.current);
        hideTimer.current = null;
        tickTimer.current = null;
    }, []);

    const clearJoinWatch = useCallback(() => {
        if (joinWatch.current) clearInterval(joinWatch.current);
        joinWatch.current = null;
    }, []);

    const dismissAll = useCallback(() => {
        clearLifetimeTimers();
        clearJoinWatch();
        setInvite(null);
        setPhase('card');
        setJoinError(null);
        joinedCodeRef.current = null;
    }, [clearLifetimeTimers, clearJoinWatch]);

    const showToast = useCallback(async (newInvite: InviteRow) => {
        if (!newInvite.match_id) return;
        if (newInvite.status && newInvite.status !== 'pending') return;
        if (newInvite.expires_at && Date.parse(newInvite.expires_at) <= Date.now()) return;
        if (newInvite.id && (lastInviteIdRef.current === newInvite.id || getDismissedIds().has(newInvite.id))) return;
        // Never clobber an in-flight join loading window.
        if (joinedCodeRef.current || phaseRef.current === 'joining_seat' || phaseRef.current === 'connecting_room') return;
        lastInviteIdRef.current = newInvite.id || null;

        const { data: profile } = await supabase
            .from('players')
            .select('username, avatar_url')
            .eq('wallet_address', String(newInvite.host_address).toLowerCase())
            .maybeSingle();
        // Re-check: a join may have started while the profile query was in flight.
        if (joinedCodeRef.current || (phaseRef.current as string) === 'joining_seat' || (phaseRef.current as string) === 'connecting_room') return;

        setHostProfile({
            username: profile?.username || 'Host',
            avatar_url: profile?.avatar_url || ''
        });
        setInvite(newInvite);
        setPhase('card');
        setJoinError(null);
        getSoundEngine().play('invite_received');
        clearLifetimeTimers();
        expiresAtRef.current = Date.now() + INVITE_LIFETIME_S * 1000;
        setSecsLeft(INVITE_LIFETIME_S);
        tickTimer.current = setInterval(() => {
            const left = Math.max(0, Math.ceil((expiresAtRef.current - Date.now()) / 1000));
            setSecsLeft(left);
            if (left <= 0 && tickTimer.current) {
                clearInterval(tickTimer.current);
                tickTimer.current = null;
            }
        }, 250);
        hideTimer.current = setTimeout(() => {
            void markInviteDismissed(newInvite);
            setInvite(null);
            setPhase('card');
        }, INVITE_LIFETIME_S * 1000);
    }, [clearLifetimeTimers, getDismissedIds, markInviteDismissed]);

    // Event-first delivery: establish Realtime broadcast subscription BEFORE initial fetch
    // to close the missed-event gap, and retain polling strictly as a degraded fallback.
    useEffect(() => {
        if (!address) return;
        const lowerAddr = address.toLowerCase();
        let active = true;
        let initialFetched = false;
        let pollTimer: ReturnType<typeof setInterval> | null = null;
        let subFallbackTimer: ReturnType<typeof setTimeout> | null = null;

        const poll = async (signalMeta?: { traceId?: string; sentAt?: number }) => {
            if (!active) return;
            try {
                const pollSessionId = peekAppSession();
                if (!pollSessionId || !active) return;
                const res = await fetch(`/api/lobby/invites?wallet=${encodeURIComponent(lowerAddr)}`, {
                    headers: {
                        Authorization: `Bearer ${pollSessionId}`,
                        'x-session-id': pollSessionId,
                        ...(signalMeta?.traceId ? { 'X-Trace-Id': signalMeta.traceId } : {}),
                    },
                    signal: AbortSignal.timeout(8000),
                });
                if (!res.ok || !active) return;
                const data = await res.json();
                const first = data?.invites?.[0];
                if (first && first.id !== lastInviteIdRef.current) {
                    await showToast(first);
                    if (typeof signalMeta?.sentAt === 'number') {
                        recordLatencyObservation('invite_notify', Date.now() - signalMeta.sentAt, {
                            traceId: signalMeta.traceId,
                        });
                    }
                }
            } catch { /* network / timeout */ }
        };

        const runInitialFetchOnce = () => {
            if (initialFetched || !active) return;
            initialFetched = true;
            if (subFallbackTimer) {
                clearTimeout(subFallbackTimer);
                subFallbackTimer = null;
            }
            void poll();
        };

        const scheduleFallbackPoll = (intervalMs: number) => {
            if (pollTimer) clearInterval(pollTimer);
            pollTimer = setInterval(() => {
                void poll();
            }, intervalMs);
        };

        // The session guard can resolve after this effect mounts; poll again
        // the moment a session exists instead of prompting for one here.
        pollNowRef.current = () => {
            void poll();
        };

        // Safety timer if Realtime handshake stalls on a poor network
        subFallbackTimer = setTimeout(() => {
            runInitialFetchOnce();
            scheduleFallbackPoll(5000);
        }, 1500);

        const channel = supabase
            .channel(`invite-inbox-${lowerAddr}`)
            .on('broadcast', { event: 'invite-signal' }, ({ payload }) => {
                if (!active || !payload || typeof payload !== 'object') return;
                const sig = payload as {
                    type?: 'created' | 'dismissed' | 'expired';
                    inviteId?: string;
                    traceId?: string;
                    sentAt?: number;
                };
                if (sig.type === 'dismissed' || sig.type === 'expired') {
                    if (sig.inviteId && lastInviteIdRef.current === sig.inviteId) {
                        dismissAll();
                    }
                    return;
                }
                if (sig.type === 'created') {
                    void poll({ traceId: sig.traceId, sentAt: sig.sentAt });
                }
            })
            .subscribe((status) => {
                if (!active) return;
                if (status === 'SUBSCRIBED') {
                    runInitialFetchOnce();
                    scheduleFallbackPoll(20_000);
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                    runInitialFetchOnce();
                    scheduleFallbackPoll(5000);
                }
            });

        return () => {
            active = false;
            pollNowRef.current = null;
            if (pollTimer) clearInterval(pollTimer);
            if (subFallbackTimer) clearTimeout(subFallbackTimer);
            void supabase.removeChannel(channel);
        };
    }, [address, peekAppSession, showToast, dismissAll]);

    useEffect(() => {
        if (!sessionId) return;
        pollNowRef.current?.();
    }, [sessionId]);

    // Unmount: drop every timer.
    useEffect(() => () => {
        clearLifetimeTimers();
        clearJoinWatch();
    }, [clearLifetimeTimers, clearJoinWatch]);

    // Stage 2 completion: room socket connected with authoritative lobby/state snapshot → dismiss
    useEffect(() => {
        if (phase !== 'connecting_room' || !invite || !me) return;
        const code = invite.room_code?.toUpperCase();
        const seated = !!lobbyState
            && lobbyState.roomCode?.toUpperCase() === code
            && (lobbyState.slots || []).some(s => s.status === 'joined' && s.playerId?.toLowerCase() === me);
        if ((seated && roomStatus === 'connected') || hasAuthoritativeSnapshot) {
            finishLatencyTrace(acceptTraceRef.current, 'first_snapshot');
            acceptTraceRef.current = null;
            dismissAll();
        }
    }, [phase, invite, me, lobbyState, roomStatus, hasAuthoritativeSnapshot, dismissAll]);

    // Host started the match while we were joining → drop overlay, ride into game.
    useEffect(() => {
        if (phase !== 'joining_seat' && phase !== 'connecting_room' && phase !== 'error') return;
        if (lobbyState?.status === 'playing') {
            finishLatencyTrace(acceptTraceRef.current, 'first_snapshot');
            acceptTraceRef.current = null;
            dismissAll();
        }
    }, [phase, lobbyState?.status, dismissAll]);

    const startJoin = useCallback((row: InviteRow) => {
        clearLifetimeTimers();
        clearJoinWatch();
        const trace = startLatencyTrace('invite_accept_to_room');
        acceptTraceRef.current = trace.traceId;
        setPhase('joining_seat');
        setJoinError(null);
        joinedCodeRef.current = row.room_code;
        void joinLobbyRoom({
            matchId: row.match_id || undefined,
            roomCode: row.room_code,
            secret: row.validation_token || undefined,
            inviteId: row.id,
        }).then((res) => {
            if (res.ok) {
                markLatencyStage(trace.traceId, 'db_commit');
                setPhase('connecting_room');
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('ludo-open-teamup'));
                }
                // Safety fallback: never trap the user on the modal if WS takes >2.5s
                hideTimer.current = setTimeout(() => {
                    if (phaseRef.current === 'connecting_room') {
                        finishLatencyTrace(acceptTraceRef.current, 'first_snapshot');
                        acceptTraceRef.current = null;
                        dismissAll();
                    }
                }, 2500);
                return;
            }
            acceptTraceRef.current = null;
            setPhase('error');
            setJoinError(
                res.error === 'LOBBY_FULL'
                    ? 'This lobby is already full.'
                    : res.error === 'LOBBY_ALREADY_STARTED'
                        ? 'This match has already started.'
                        : "Couldn't join the room. The host may have closed it.",
            );
        });
    }, [clearLifetimeTimers, clearJoinWatch, joinLobbyRoom, dismissAll]);

    const handleAccept = () => {
        if (!invite || phase !== 'card') return;
        getSoundEngine().play('invite_accept');
        startJoin(invite);
    };

    const handleIgnore = () => {
        getSoundEngine().play('invite_reject');
        void markInviteDismissed(invite);
        dismissAll();
    };

    const handleCancelJoin = () => {
        try { leaveGame(); } catch { /* already clean */ }
        void markInviteDismissed(invite);
        dismissAll();
    };

    if (!invite) return null;

    const hostName = hostProfile?.username || 'Host';
    const matchLabel = (invite.match_type || 'MATCH').toUpperCase();
    const feeLabel = typeof invite.entry_fee === 'number' && invite.entry_fee > 0
        ? `${invite.entry_fee.toLocaleString()} LUDO`
        : 'FREE';
    const fee = typeof invite.entry_fee === 'number' ? invite.entry_fee : 0;
    const shortOnCoins = fee > 0 && myCoins !== null && myCoins < fee;
    const acceptLabel = phase === 'card'
        ? (secsLeft > 0 ? `Accept · ${secsLeft}s` : 'Accept')
        : 'Accept';

    return (
        <div
            className="fixed inset-0 z-[220] flex items-start justify-center px-4 pt-16 sm:items-center sm:pt-0 pointer-events-none"
            role="status"
            aria-live="polite"
        >
            <div
                className="ludo-invite-scope panel-shell-3077 pointer-events-auto w-full max-w-[380px] rounded-[28px] border border-line-soft shadow-2xl overflow-hidden relative"
            >
                <HudCornerTicks />
                {phase === 'card' && (
                    <div className="absolute top-0 left-5 right-5 h-0.5 rounded-full bg-surface-recessed overflow-hidden pointer-events-none">
                        <div
                            className="h-full w-full bg-accent origin-left transition-transform duration-200 ease-linear"
                            style={{ transform: `scaleX(${Math.max(0, Math.min(1, secsLeft / INVITE_LIFETIME_S))})` }}
                        />
                    </div>
                )}

                {phase === 'joining_seat' || phase === 'connecting_room' ? (
                    <div className="flex flex-col items-center text-center px-6 py-8 gap-3">
                        <div className="w-10 h-10 border-[3px] border-accent/20 border-t-accent rounded-full animate-spin" />
                        <p className="text-ludo-xs font-bold label-chrome uppercase tracking-[0.3em] text-accent">
                            {phase === 'joining_seat' ? 'Joining seat' : 'Seat joined · Connecting room'}
                        </p>
                        <p className="text-2xl font-bold label-chrome text-ink-strong tracking-[0.22em]">
                            {invite.room_code}
                        </p>
                        <p className="text-ludo-sm text-ink-faint font-bold uppercase tracking-wider">
                            {phase === 'joining_seat'
                                ? `Reserving your seat with ${hostName}…`
                                : `Syncing live room with ${hostName}…`}
                        </p>
                        <Button
                            variant="secondary"
                            size="md"
                            fullWidth
                            onClick={handleCancelJoin}
                            className="mt-2 label-chrome uppercase tracking-[0.2em]"
                        >
                            Cancel
                        </Button>
                    </div>
                ) : phase === 'error' ? (
                    <div className="flex flex-col items-center text-center px-6 py-7 gap-2.5">
                        <p className="text-ludo-xs font-bold label-chrome uppercase tracking-[0.3em] text-warn">
                            Room unavailable
                        </p>
                        <p className="text-ludo-md font-bold text-ink-strong leading-relaxed">
                            {joinError || 'Join failed.'}
                        </p>
                        <div className="flex gap-2 w-full mt-2">
                            <Button
                                variant="primary"
                                size="md"
                                onClick={() => {
                                    if (!invite) return;
                                    joinedCodeRef.current = null;
                                    startJoin(invite);
                                }}
                                className="flex-1 label-chrome uppercase tracking-[0.2em]"
                            >
                                Try again
                            </Button>
                            <Button
                                variant="secondary"
                                size="md"
                                onClick={dismissAll}
                                className="flex-1 label-chrome uppercase tracking-[0.2em]"
                            >
                                Close
                            </Button>
                        </div>
                    </div>
                ) : (
                    <div className="relative">
                        <div className="absolute inset-0 bg-gradient-to-b from-accent/10 to-transparent pointer-events-none" />

                        <div className="relative flex items-center gap-3 px-5 pt-5">
                            <div className="relative w-12 h-12 shrink-0">
                                <div className="absolute inset-0 bg-accent-soft rounded-full animate-pulse" />
                                <div className="w-full h-full rounded-full border-2 border-accent/50 overflow-hidden bg-surface-recessed">
                                    {hostProfile?.avatar_url ? (
                                        <img
                                            loading="lazy"
                                            decoding="async"
                                            src={hostProfile.avatar_url}
                                            alt=""
                                            className="w-full h-full object-cover"
                                            width={96}
                                            height={96}
                                        />
                                    ) : (
                                        <div className="w-full h-full flex items-center justify-center text-xl font-bold label-chrome text-accent">
                                            {hostName[0]?.toUpperCase() || 'H'}
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="flex-1 min-w-0">
                                <span className="flex items-center gap-1.5 text-ludo-xs font-bold label-chrome text-accent tracking-[0.2em] uppercase mb-1">
                                    <span className="w-1 h-1 rounded-full bg-accent animate-pulse" />
                                    Incoming Signal
                                </span>
                                <h4 className="text-ink-strong font-bold text-base leading-tight truncate">
                                    {hostName} <span className="text-ink-faint font-medium">invites you</span>
                                </h4>
                                <div className="flex gap-3 mt-1">
                                    <span className="text-ludo-xs font-bold text-ink-faint uppercase tracking-widest">
                                        {matchLabel}
                                    </span>
                                    <span className="text-ludo-xs font-bold text-warn uppercase tracking-widest">
                                        {feeLabel}
                                    </span>
                                </div>
                                {shortOnCoins && phase === 'card' && (
                                    <p className="mt-1.5 text-ludo-xs font-bold text-warn leading-snug">
                                        You have {myCoins?.toLocaleString() ?? 0} · entry is {fee.toLocaleString()}. Host can lower the fee.
                                    </p>
                                )}
                            </div>
                        </div>

                        <div className="relative flex gap-2 px-5 pt-4 pb-5">
                            <Button
                                variant="primary"
                                size="md"
                                onClick={handleAccept}
                                disabled={secsLeft <= 0}
                                className="invite-accept-btn flex-1 label-chrome uppercase tracking-[0.16em] tabular-nums"
                            >
                                {acceptLabel}
                            </Button>
                            <Button
                                variant="secondary"
                                size="md"
                                onClick={handleIgnore}
                                className="px-5 label-chrome uppercase tracking-[0.2em]"
                            >
                                Ignore
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
