'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useMissionVoucherClaim } from '@/hooks/useMissionVoucher';
import { missionClaimAddress } from '@3077/web3/missionVoucher';
import { isMissionSystemConfigured } from '@3077/web3/missionSystem';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppSession } from '@/hooks/useAppSession';
import { useGuestWall } from '@/hooks/GuestWallContext';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { PanelChildTabs, TabCount } from './PanelTabs';
import { OnboardingPanel } from './OnboardingPanel';
import { ThinkingOrb } from './ThinkingOrb';
import {
    LuShieldCheck,
    LuGift,
    LuDices,
    LuTrophy,
    LuSwords,
    LuBell,
    LuEye,
    LuUsers,
    LuTarget,
    LuClock,
    LuRefreshCw,
} from 'react-icons/lu';
import { missionBadgeFor, type MissionBadgeKey } from '@3077/engine/missionBadge';
import { Button } from './Button';
import { useToast } from './Toast';
import { useMissionOnChainState } from '@/hooks/useMissionOnChainState';
import { MissionCard } from './MissionCard';
import { GamePanelShell } from './GamePanelShell';
import { HudSectionLabel } from './HudPrimitives';
import { CheckGlyphIcon, ChipsHexIcon, DirectiveTargetIcon } from './icons';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';

type MissionTab = 'daily' | 'weekly' | 'onboard';
type NavTab =
    | 'friends'
    | 'leaderboard'
    | 'mission'
    | 'arena'
    | 'marketplace'
    | 'settings'
    | 'messages'
    | 'wallet'
    | 'profile'
    | 'clan'
    | null;

const MISSION_BADGE_ICON: Record<MissionBadgeKey, React.ReactNode> = {
    bonus: <LuGift className="w-5 h-5" />,
    play: <LuDices className="w-5 h-5" />,
    win: <LuTrophy className="w-5 h-5" />,
    capture: <LuSwords className="w-5 h-5" />,
    poke: <LuBell className="w-5 h-5" />,
    predict: <LuEye className="w-5 h-5" />,
    social: <LuUsers className="w-5 h-5" />,
    default: <LuTarget className="w-5 h-5" />,
};

interface Mission {
    id: string;
    title: string;
    description: string;
    target: number;
    progress?: number;
    is_claimed?: boolean;
    rewardType: 'chips';
    rewardAmount: number;
    category?: 'daily' | 'weekly';
    period?: 'once' | 'day' | 'week';
}

interface MissionPanelProps {
    isOpen: boolean;
    onClose: () => void;
    onSwitchTab?: (tab: NavTab) => void;
}

function getDailyResetString(): string {
    const now = new Date();
    const nextMidnight = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
    );
    const diffMs = Math.max(0, nextMidnight.getTime() - now.getTime());
    const totalSecs = Math.floor(diffMs / 1000);
    const hours = Math.floor(totalSecs / 3600);
    const minutes = Math.floor((totalSecs % 3600) / 60);
    const seconds = totalSecs % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function getWeeklyResetString(): string {
    const now = new Date();
    const currentDay = now.getUTCDay();
    const daysUntilNextMonday = currentDay === 0 ? 1 : 8 - currentDay;
    const nextMonday = new Date(
        Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate() + daysUntilNextMonday,
            0,
            0,
            0,
            0,
        ),
    );
    const diffMs = Math.max(0, nextMonday.getTime() - now.getTime());
    const totalSecs = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSecs / 86400);
    const hours = Math.floor((totalSecs % 86400) / 3600);
    const minutes = Math.floor((totalSecs % 3600) / 60);
    if (days > 0) return `${days}d ${String(hours).padStart(2, '0')}h`;
    return `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m`;
}

const MissionResetTimer = React.memo(function MissionResetTimer({
    activeMissionTab,
    isOpen,
}: {
    activeMissionTab: MissionTab;
    isOpen: boolean;
}) {
    const [resetTimerStr, setResetTimerStr] = useState<string>('');

    useEffect(() => {
        if (!isOpen || activeMissionTab === 'onboard') {
            setResetTimerStr('');
            return;
        }
        const updateTimer = () => {
            if (activeMissionTab === 'daily') setResetTimerStr(getDailyResetString());
            else if (activeMissionTab === 'weekly') setResetTimerStr(getWeeklyResetString());
            else setResetTimerStr('');
        };
        updateTimer();
        const interval = window.setInterval(updateTimer, 1000);
        return () => window.clearInterval(interval);
    }, [isOpen, activeMissionTab]);

    if (!resetTimerStr) return null;

    return (
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-ink-muted tracking-wider shrink-0">
            <LuClock className="w-3 h-3 text-accent shrink-0" />
            <span className="text-ink-faint uppercase">Resets in</span>
            <span className="text-accent font-mono tabular-nums">{resetTimerStr}</span>
        </div>
    );
});

export default function MissionPanel({ isOpen, onClose, onSwitchTab }: MissionPanelProps) {
    const isDesktop = useIsDesktop();
    const { address, isGuest } = useCurrentUser();
    const activeAddress = !isGuest && address ? address : undefined;
    const { ensureAppSession, peekAppSession, sessionId: appSessionId } = useAppSession();
    const { guard } = useGuestWall();
    const toast = useToast();

    const [activeMissionTab, setActiveMissionTab] = useState<MissionTab>('daily');
    const [missions, setMissions] = useState<Mission[]>([]);
    const [isLoadingMissions, setIsLoadingMissions] = useState(false);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [claimingId, setClaimingId] = useState<string | null>(null);
    const { claim: claimVoucher } = useMissionVoucherClaim();
    const [missionsLocked, setMissionsLocked] = useState(false);
    const fetchAbortRef = useRef<AbortController | null>(null);

    const missionIds = useMemo(() => missions.map((m) => m.id), [missions]);
    const onChain = useMissionOnChainState(activeAddress, missionIds);

    const fetchMissions = useCallback(async () => {
        fetchAbortRef.current?.abort();
        if (!activeAddress) {
            setMissions([]);
            setMissionsLocked(false);
            setFetchError(null);
            setIsLoadingMissions(false);
            return;
        }
        const controller = new AbortController();
        fetchAbortRef.current = controller;
        setIsLoadingMissions(true);
        setFetchError(null);
        try {
            const sessionId = peekAppSession();
            if (controller.signal.aborted) return;
            if (!sessionId) {
                setMissions([]);
                setMissionsLocked(true);
                return;
            }
            setMissionsLocked(false);
            const response = await fetch(`/api/missions/list?wallet=${encodeURIComponent(activeAddress)}`, {
                headers: { Authorization: `Bearer ${sessionId}`, 'x-session-id': sessionId },
                signal: controller.signal,
            });
            if (controller.signal.aborted) return;
            if (!response.ok) {
                throw new Error(`Failed to load missions (HTTP ${response.status})`);
            }
            const data = await response.json();
            if (!controller.signal.aborted) {
                setMissions(Array.isArray(data) ? data : []);
            }
        } catch (err) {
            if (controller.signal.aborted) return;
            console.error('Failed to fetch missions:', err);
            setFetchError(err instanceof Error && err.message ? err.message : 'Unable to sync missions.');
        } finally {
            if (!controller.signal.aborted) {
                setIsLoadingMissions(false);
            }
        }
    }, [activeAddress, peekAppSession, appSessionId]);

    useEffect(() => {
        if (isOpen) {
            void fetchMissions();
        }
        return () => {
            fetchAbortRef.current?.abort();
        };
    }, [isOpen, fetchMissions]);

    useEffect(() => {
        const handleUpdate = () => {
            if (isOpen) void fetchMissions();
        };
        window.addEventListener('mission-update', handleUpdate);
        return () => window.removeEventListener('mission-update', handleUpdate);
    }, [isOpen, fetchMissions]);

    if (!isOpen) return null;

    const handleClaim = async (missionId: string) => {
        if (!activeAddress || claimingId) return;
        if (!guard('arena-claim')) return;
        setClaimingId(missionId);
        try {
            if (missionId === 'daily_bonus') {
                const oc = onChain.configured ? onChain.states['daily_bonus'] : undefined;
                if (!oc?.completed) {
                    const sessionId = await ensureAppSession({ context: 'missions' });
                    if (!sessionId) {
                        toast('Sign in to claim', 'error');
                        return;
                    }
                    const res = await fetch('/api/missions/daily-bonus', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ walletAddress: activeAddress, sessionId }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data?.error || 'Daily check-in failed');
                    if (data?.alreadyClaimed) {
                        toast('Daily bonus already claimed today.', 'info');
                        await onChain.refresh();
                        await fetchMissions();
                        return;
                    }
                    await onChain.refresh();
                }
            }

            if (isMissionSystemConfigured() || missionClaimAddress()) {
                const tx = await claimVoucher(missionId);
                if (tx) {
                    getSoundEngine().play('mission_complete');
                    window.dispatchEvent(new CustomEvent('ludo-profile-refresh'));
                    window.dispatchEvent(new CustomEvent('ludo-chips-refresh'));
                    await onChain.refresh();
                    await fetchMissions();
                    toast('Reward claimed — CHIPS are in your wallet.', 'success');
                }
                return;
            }
            getSoundEngine().play('ui_error');
            toast('Mission rewards require the CHIPS contract to be configured.', 'error');
        } catch (err) {
            getSoundEngine().play('ui_error');
            toast(err instanceof Error && err.message ? err.message : 'Claim failed — try again.', 'error');
        } finally {
            setClaimingId(null);
        }
    };

    const handleGo = (missionId: string) => {
        const key = missionId.toLowerCase();
        if (key.includes('dm') || key.includes('message') || key.includes('chat')) {
            onClose();
            onSwitchTab?.('messages');
            return;
        }
        if (key.includes('social') || key.includes('poke') || key.includes('friend')) {
            onClose();
            onSwitchTab?.('friends');
            return;
        }
        if (key.includes('predict') || key.includes('spectate') || key.includes('watch') || key.includes('arena')) {
            onClose();
            onSwitchTab?.('arena');
            return;
        }
        if (key.includes('clan') || key.includes('syndicate')) {
            onClose();
            onSwitchTab?.('clan');
            return;
        }
        onClose();
    };

    const visibleMissions =
        activeMissionTab === 'onboard'
            ? []
            : missions.filter((m) =>
                  activeMissionTab === 'daily' ? m.id.startsWith('daily') : !m.id.startsWith('daily'),
              );

    const isMissionDone = (m: Mission) => {
        const oc = onChain.configured ? onChain.states[m.id] : undefined;
        if (oc) return oc.claimed;
        return Boolean(m.is_claimed);
    };
    const dailyLeft = missions.filter((m) => m.id.startsWith('daily') && !isMissionDone(m)).length;
    const weeklyLeft = missions.filter((m) => !m.id.startsWith('daily') && !isMissionDone(m)).length;

    const renderMissionsBody = () => (
        <div className="flex flex-col gap-3 pb-2">
            {!isDesktop && (
                <HudSectionLabel
                    right={<MissionResetTimer activeMissionTab={activeMissionTab} isOpen={isOpen} />}
                >
                    {visibleMissions.length} mission{visibleMissions.length === 1 ? '' : 's'}
                </HudSectionLabel>
            )}

            {fetchError && (
                <div
                    role="alert"
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-negative/15 border border-negative/35 text-negative text-ludo-xs font-mono"
                >
                    <span className="truncate">{fetchError}</span>
                    <button
                        type="button"
                        onClick={() => void fetchMissions()}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-panel border border-negative/40 text-negative font-bold uppercase hover:bg-negative/10 cursor-pointer"
                    >
                        <LuRefreshCw className="w-3 h-3" />
                        <span>Retry</span>
                    </button>
                </div>
            )}

            {isLoadingMissions && missions.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 rounded-2xl bg-surface-recessed border border-line-soft">
                    <ThinkingOrb state="searching" size={32} tone="accent" label="Loading missions" />
                    <span className="text-ludo-xs font-mono font-bold text-ink-faint uppercase tracking-[0.2em]">
                        Syncing Directives…
                    </span>
                </div>
            ) : missionsLocked ? (
                <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-2xl bg-surface-recessed border border-line-soft">
                    <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent/35 flex items-center justify-center mb-3 text-accent">
                        <LuShieldCheck className="w-6 h-6" />
                    </div>
                    <h3 className="text-ink-strong font-extrabold text-ludo-md mb-1">
                        Session Inactive
                    </h3>
                    <p className="text-ink-muted text-ludo-xs max-w-[260px] mb-4">
                        Missions require an active session to track objectives and verify claim vouchers.
                    </p>
                    <Button
                        size="sm"
                        variant="primary"
                        onClick={async () => {
                            const sid = await ensureAppSession({ context: 'missions', force: true });
                            if (sid) {
                                void fetchMissions();
                            }
                        }}
                        className="uppercase tracking-widest"
                    >
                        Activate Session
                    </Button>
                </div>
            ) : visibleMissions.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-2xl bg-surface-recessed border border-line-soft">
                    <div className="w-12 h-12 rounded-2xl bg-surface-panel border border-line-soft flex items-center justify-center mb-3 text-ink-faint">
                        <LuShieldCheck className="w-6 h-6" />
                    </div>
                    <h3 className="text-ink-strong font-extrabold text-ludo-md mb-1">
                        {isGuest ? 'Connect wallet to track missions' : 'All Caught Up!'}
                    </h3>
                    <p className="text-ink-faint text-ludo-xs max-w-[260px] mb-4">
                        {isGuest
                            ? 'Connect a wallet to start earning daily and weekly CHIPS rewards.'
                            : 'Check back after the next reset for fresh directives.'}
                    </p>
                    {isGuest && (
                        <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                                guard('arena-claim');
                            }}
                            className="uppercase tracking-widest"
                        >
                            Connect Wallet
                        </Button>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3 items-stretch">
                    {visibleMissions.map((mission) => {
                        const oc = onChain.configured ? onChain.states[mission.id] : undefined;
                        const useOnChain = Boolean(oc);
                        const rawProgress = useOnChain ? oc!.progress : mission.progress || 0;
                        const rawTarget = typeof mission.target === 'number' ? mission.target : 1;
                        const onChainCompleted = useOnChain && oc!.completed;
                        const onChainClaimed = useOnChain && oc!.claimed;
                        const dbClaimed = Boolean(mission.is_claimed);
                        const isClaimed = useOnChain ? onChainClaimed : dbClaimed;
                        const isDailyBonus =
                            mission.id === 'daily_bonus' || mission.id.startsWith('daily_bonus');
                        const isCompleted = isDailyBonus
                            ? !isClaimed
                            : onChainCompleted || rawProgress >= rawTarget || isClaimed;

                        let targetVal: number;
                        let progressVal: number;
                        if (isDailyBonus) {
                            targetVal = 1;
                            progressVal = 1;
                        } else {
                            targetVal = rawTarget <= 0 ? 1 : rawTarget;
                            progressVal =
                                isCompleted || isClaimed
                                    ? Math.max(rawProgress, targetVal)
                                    : rawProgress;
                        }
                        const badge = missionBadgeFor(mission.id);

                        return (
                            <MissionCard
                                key={mission.id}
                                title={mission.title}
                                description={mission.description}
                                icon={MISSION_BADGE_ICON[badge.key]}
                                iconContainerClassName={`${badge.bg} ${badge.color} border-line-soft`}
                                rewardAmount={mission.rewardAmount}
                                rewardTone={mission.rewardType === 'chips' ? 'chips' : 'amber'}
                                rewardIcon={
                                    mission.rewardType === 'chips' ? (
                                        <ChipsHexIcon className="w-3 h-3 text-accent" active />
                                    ) : (
                                        <LuTrophy className="w-3 h-3 text-warn" />
                                    )
                                }
                                progress={progressVal}
                                target={targetVal}
                                isCompleted={isCompleted}
                                isClaimed={isClaimed}
                                isClaiming={claimingId === mission.id}
                                actionSlot={
                                    <Button
                                        variant={isCompleted && !isClaimed ? 'primary' : 'secondary'}
                                        size="sm"
                                        loading={claimingId === mission.id}
                                        loadingIcon={<ThinkingOrb state="solving" size={20} />}
                                        disabled={isClaimed}
                                        onClick={
                                            isClaimed
                                                ? undefined
                                                : isCompleted
                                                  ? () => void handleClaim(mission.id)
                                                  : () => handleGo(mission.id)
                                        }
                                        className={`min-w-[74px] rounded-xl ${
                                            isClaimed
                                                ? 'opacity-60 cursor-not-allowed'
                                                : isCompleted
                                                  ? 'bg-positive border-positive text-accent-ink hover:brightness-110'
                                                  : ''
                                        }`}
                                    >
                                        {isClaimed ? (
                                            <span className="inline-flex items-center gap-1 text-ink-muted">
                                                CLAIMED
                                                <CheckGlyphIcon className="w-3 h-3 text-positive" />
                                            </span>
                                        ) : isCompleted ? (
                                            'CLAIM'
                                        ) : (
                                            'GO'
                                        )}
                                    </Button>
                                }
                            />
                        );
                    })}
                </div>
            )}
        </div>
    );

    return (
        <GamePanelShell
            scopeClass="ludo-arena-scope ludo-mission-scope"
            kicker="// DIRECTIVES"
            hideOrbs
            hideWorkspaceHeader={isDesktop}
            bodyScroll={!isDesktop}
            onClose={onClose}
            title={
                <span className="flex items-center gap-2">
                    <span className="hud-chamfer-sm w-7 h-7 rounded-xl bg-accent-soft border border-accent/40 flex items-center justify-center text-accent shrink-0">
                        <DirectiveTargetIcon className="w-4 h-4" active />
                    </span>
                    <span>Missions</span>
                </span>
            }
            subtitle={
                <span className="flex items-center gap-2 px-0.5 text-ludo-xs font-mono uppercase tracking-[0.14em]">
                    <span className="font-bold text-accent tabular-nums">
                        {dailyLeft + weeklyLeft} missions left
                    </span>
                    {onChain.configured && (
                        <>
                            <span className="text-ink-faint" aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 font-bold text-ink-muted">
                                <span className="hud-status-breath w-1.5 h-1.5 rounded-full bg-accent" />
                                on-chain
                            </span>
                        </>
                    )}
                </span>
            }
        >
            {isDesktop ? (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden max-w-[1480px] mx-auto w-full">
                    {/* Single Integrated 52px Underline Toolbar */}
                    <div className="h-[52px] shrink-0 px-6 border-b border-line-soft bg-surface-panel/45 flex items-center justify-between gap-4">
                        <div role="tablist" aria-label="Mission cadence" className="flex items-center gap-6 h-full min-w-0">
                            {([
                                { value: 'daily', label: 'Daily Directives', count: dailyLeft },
                                { value: 'weekly', label: 'Weekly Ops', count: weeklyLeft },
                                { value: 'onboard', label: 'Onboarding & Referrals', count: null },
                            ] as Array<{ value: MissionTab; label: string; count: number | null }>).map((tab) => {
                                const active = activeMissionTab === tab.value;
                                return (
                                    <button
                                        key={tab.value}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        onClick={() => {
                                            if (tab.value !== activeMissionTab) {
                                                getSoundEngine().play('ui_tab_switch');
                                            }
                                            setActiveMissionTab(tab.value);
                                        }}
                                        className={`relative h-full inline-flex items-center gap-2 text-ludo-xs font-extrabold uppercase tracking-[0.12em] whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                                            active ? 'text-ink-strong' : 'text-ink-muted hover:text-ink-strong'
                                        }`}
                                    >
                                        <span>{tab.label}</span>
                                        {tab.count !== null && (
                                            <TabCount active={active}>{tab.count}</TabCount>
                                        )}
                                        {active && (
                                            <span className="absolute bottom-0 inset-x-0 h-[2px] bg-accent rounded-full" />
                                        )}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                            <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-accent tabular-nums">
                                <span>{dailyLeft + weeklyLeft} LEFT</span>
                            </span>
                            {onChain.configured && (
                                <span className="hidden 2xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-ink-muted uppercase">
                                    <span className="hud-status-breath w-1.5 h-1.5 rounded-full bg-accent" />
                                    <span>On-Chain</span>
                                </span>
                            )}
                            <MissionResetTimer activeMissionTab={activeMissionTab} isOpen={isOpen} />
                        </div>
                    </div>

                    {/* Single Scrollable Workspace Body */}
                    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-6 py-5">
                        {activeMissionTab === 'onboard' ? <OnboardingPanel /> : renderMissionsBody()}
                    </div>
                </div>
            ) : (
                <>
                    <PanelChildTabs
                        ariaLabel="Mission cadence"
                        value={activeMissionTab}
                        onPick={setActiveMissionTab}
                        options={[
                            {
                                value: 'daily',
                                label: 'daily',
                                pill: <TabCount active={activeMissionTab === 'daily'}>{dailyLeft}</TabCount>,
                            },
                            {
                                value: 'weekly',
                                label: 'weekly',
                                pill: <TabCount active={activeMissionTab === 'weekly'}>{weeklyLeft}</TabCount>,
                            },
                            { value: 'onboard', label: 'onboard' },
                        ]}
                    />

                    {activeMissionTab === 'onboard' ? <OnboardingPanel /> : renderMissionsBody()}
                </>
            )}
        </GamePanelShell>
    );
}
