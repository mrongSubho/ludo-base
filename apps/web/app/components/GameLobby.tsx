"use client";

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ActionDice } from './ActionDice';
import { PanelErrorBoundary } from './PanelErrorBoundary';
import { LiveBroadcastCard } from './ActivityFeed';
import dynamic from 'next/dynamic';
const TeamUpMatchPanel = dynamic(() => import('./TeamUpMatchPanel').then(m => m.TeamUpMatchPanel));
const OfflineMatchPanel = dynamic(() => import('./OfflineMatchPanel').then(m => m.OfflineMatchPanel));
const QuickMatchPanel = dynamic(() => import('./QuickMatchPanel').then(m => m.QuickMatchPanel));
import { useSoundEffects } from '../hooks/useSoundEffects';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import SecurityLadderChip from './SecurityLadderChip';
import ThemeNudge from './ThemeNudge';
import { usePreferences } from '@/hooks/usePreferences';
import { useChipsBalance } from '@/hooks/useChipsBalance';
import { formatUnits } from 'viem';
import { Button } from './Button';
import {
    CheckGlyphIcon,
    ChevronGlyphIcon,
    ChipsHexIcon,
    VaultShieldIcon,
    WarningHexIcon,
} from './icons';
import { DaybreakFeePicker } from './DaybreakFeePicker';
import { DAYBREAK_PALETTES, DaybreakStudioDeck } from './DaybreakStudioDeck';
import { EntryFeeKnob } from './EntryFeeKnob';
import { LobbyCommandDeck } from './LobbyCommandDeck';
import { OrbitalCanopyDeck } from './OrbitalCanopyDeck';
import { OrbitalFeeDock } from './OrbitalFeeDock';
import { RetroSynthFeeFader } from './RetroSynthFeeFader';
import { useDeployTheme } from '@/lib/deployTheme';
import ComplianceGateModal from './ComplianceGateModal';
import { HUNT_TIMEOUT_S, useLobbyLaunch } from '@/hooks/useLobbyLaunch';
import { LobbyJoinModals } from './lobby/LobbyJoinModals';

const RETRO_FEE_PALETTES = {
    arena: { hex: '#5CE1FF', rgb: '92, 225, 255', bright: '#A5F3FC' },
    team: { hex: '#FBBF24', rgb: '251, 191, 36', bright: '#FDE68A' },
    offline: { hex: '#34D399', rgb: '52, 211, 153', bright: '#A7F3D0' },
} as const;

/**
 * Suggested default fee from balance:
 * ≥100k → 10k · ≥10k → 1k · ≥1k → 500 · else Free
 */
export function suggestedEntryFee(chips: number): number {
    if (chips >= 10_000_000) return 100_000;
    if (chips >= 1_000_000) return 10_000;
    if (chips >= 100_000) return 1_000;
    if (chips >= 1_000) return 500;
    return 0;
}

export function formatEntryFee(val: number): string {
    if (val === 0) return 'Free';
    if (val >= 1_000_000) {
        const m = val / 1_000_000;
        return Number.isInteger(m) ? `${m} M` : `${m.toFixed(1)} M`;
    }
    if (val >= 1_000) return `${val / 1_000} k`;
    return String(val);
}

export interface PendingRematchSearch {
    id: number;
    mode: 'solo' | 'hybrid';
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    matchType: '1v1' | '2v2' | '4P';
    wager: number;
    roomCode?: string;
    slotsNeeded?: number;
}

interface GameLobbyProps {
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    setGameMode: (mode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf') => void;
    matchType: '1v1' | '2v2' | '4P';
    setMatchType: (type: '1v1' | '2v2' | '4P') => void;
    wager: number;
    setWager: (wager: number) => void;
    onStartGame: (isBotMatch?: boolean, difficulty?: import('@3077/engine/types').BotDifficulty) => void;
    /** G2 — pass-and-play (all-human hot-seat). */
    onStartPassAndPlay?: () => void;
    onOpenProfile?: (address: string) => void;
    onBroadcastOpenChange?: (open: boolean) => void;
    onOpenArena?: (tab?: 'arena' | 'comms') => void;
    pendingRematchSearch?: PendingRematchSearch | null;
    onConsumeRematchSearch?: () => void;
}

export default function GameLobby({
    gameMode,
    setGameMode,
    matchType,
    setMatchType,
    wager,
    setWager,
    onStartGame,
    onStartPassAndPlay,
    onOpenProfile,
    onBroadcastOpenChange,
    onOpenArena,
    pendingRematchSearch,
    onConsumeRematchSearch,
}: GameLobbyProps) {
    const { address, profile } = useCurrentUser();
    const coins = profile?.coins ?? 0;
    const chipsBal = useChipsBalance();
    const { preferences } = usePreferences();
    const is3077 = preferences.theme === '3077';
    const isRetro = preferences.theme === 'retro';
    const { theme: deployTheme } = useDeployTheme();
    const { playSelect } = useSoundEffects();

    const launch = useLobbyLaunch({
        address,
        gameMode,
        setGameMode,
        matchType,
        setMatchType,
        wager,
        setWager,
        playSelect,
        onStartGame,
        pendingRematchSearch,
        onConsumeRematchSearch,
    });
    const { vault, compliance, lobbyState } = launch;

    const walletChips =
        chipsBal.balance !== undefined ? Math.floor(Number(formatUnits(chipsBal.balance, 18))) : 0;
    const playableChips =
        chipsBal.balance !== undefined || vault.availableChips > 0
            ? walletChips + vault.availableChips
            : coins;

    const setupRef = useRef<HTMLDivElement | null>(null);
    const [lobbyCompact, setLobbyCompact] = useState(false);
    useEffect(() => {
        const el = setupRef.current;
        if (!el) return;
        const check = () => setLobbyCompact(el.scrollHeight > el.clientHeight + 2);
        check();
        const t = setTimeout(check, 600);
        window.addEventListener('resize', check);
        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(check);
            ro.observe(el);
        }
        return () => {
            clearTimeout(t);
            window.removeEventListener('resize', check);
            ro?.disconnect();
        };
    }, []);

    const [showFee, setShowFee] = useState(false);
    const [dialWager, setDialWager] = useState(wager);
    const [dialWarning, setDialWarning] = useState<string | null>(null);
    const feeTierRef = useRef<HTMLDivElement | null>(null);
    const feeInitRef = useRef(false);

    const openFeeSelector = useCallback(() => {
        playSelect();
        setShowFee((prev) => {
            const next = !prev;
            if (next) {
                setDialWager(wager);
                setDialWarning(null);
            }
            return next;
        });
    }, [playSelect, wager]);

    useEffect(() => {
        if (!showFee) return;
        const handlePointerDown = (e: PointerEvent) => {
            const el = feeTierRef.current;
            if (el && !el.contains(e.target as Node)) {
                setShowFee(false);
                setDialWarning(null);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setShowFee(false);
                setDialWarning(null);
            }
        };
        document.addEventListener('pointerdown', handlePointerDown);
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [showFee]);

    useEffect(() => {
        if (playableChips <= 0) return;
        if (!feeInitRef.current) {
            feeInitRef.current = true;
            const suggested = suggestedEntryFee(playableChips);
            if (wager === 0 || wager > playableChips) setWager(suggested);
            return;
        }
        if (wager > 0 && wager > playableChips) {
            setWager(suggestedEntryFee(playableChips));
        }
    }, [playableChips, setWager, wager]);

    return (
        <div className={`ludo-lobby-scope relative isolate w-full max-w-4xl mx-auto ${isRetro ? 'px-1 sm:px-2' : 'px-3 sm:px-4'} py-2 sm:py-4 min-h-0 h-full flex flex-col items-center justify-start ${showFee ? 'fee-open overflow-visible' : 'overflow-hidden'}${lobbyCompact ? ' lobby-compact' : ''}`}>
            <div className="lobby-backdrop" aria-hidden />

            {(!launch.isQuickMatchActive && lobbyState?.status !== 'quickmatch') && (
                <div
                    key="setup"
                    ref={setupRef}
                    className={`w-full ${isRetro ? 'max-w-[480px]' : 'max-w-[420px]'} mx-auto flex flex-col gap-2 sm:gap-3 min-h-0 h-full setup-tier ${showFee ? 'overflow-visible' : 'overflow-hidden'}`}
                >
                    {is3077 ? (
                        <div className="relative z-50 w-full flex flex-col items-center">
                            <div className="flex justify-center w-full mb-1.5 mt-0.5">
                                <SecurityLadderChip />
                            </div>
                            <div className="flex justify-center w-full mb-1.5">
                                <ThemeNudge />
                            </div>
                            <OrbitalCanopyDeck
                                themeVariant="3077"
                                gameMode={gameMode}
                                onChangeGameMode={setGameMode}
                                matchType={matchType}
                                onChangeMatchType={setMatchType}
                                sfxEnabled={preferences.sfx}
                                hapticsEnabled={preferences.haptics}
                                feeDock={
                                    <OrbitalFeeDock
                                        themeVariant="3077"
                                        circular
                                        expandedClassName="fee-tier-expanded-3077"
                                        wager={wager}
                                        dialWager={dialWager}
                                        playableChips={playableChips}
                                        showFee={showFee}
                                        dialWarning={dialWarning}
                                        feeTierRef={feeTierRef}
                                        onToggleOpen={openFeeSelector}
                                        onClose={() => {
                                            playSelect();
                                            setShowFee(false);
                                            setDialWarning(null);
                                        }}
                                        onConfirm={() => {
                                            if (dialWager > playableChips) {
                                                playSelect();
                                                setDialWarning(
                                                    `Insufficient CHIPS · Balance: ${formatEntryFee(playableChips)}`,
                                                );
                                                return;
                                            }
                                            playSelect();
                                            setWager(dialWager);
                                            setDialWarning(null);
                                            setShowFee(false);
                                        }}
                                        formatFee={formatEntryFee}
                                        expandedBody={
                                            <EntryFeeKnob
                                                circular
                                                wager={dialWager}
                                                playableChips={playableChips}
                                                onChange={(next) => {
                                                    setDialWager(next);
                                                    setDialWarning(null);
                                                }}
                                                sfxEnabled={preferences.sfx}
                                                formatBalance={formatEntryFee}
                                            />
                                        }
                                    />
                                }
                            />
                        </div>
                    ) : isRetro ? (() => {
                        const retroFee = RETRO_FEE_PALETTES[deployTheme.id] ?? RETRO_FEE_PALETTES.arena;
                        return (
                            <div className="relative z-50 w-full flex flex-col items-center">
                                <div className="flex justify-center w-full mb-1.5 mt-0.5">
                                    <SecurityLadderChip />
                                </div>
                                <div className="flex justify-center w-full mb-1.5">
                                    <ThemeNudge />
                                </div>
                                <LobbyCommandDeck
                                    themeVariant="retro"
                                    gameMode={gameMode}
                                    onChangeGameMode={setGameMode}
                                    matchType={matchType}
                                    onChangeMatchType={setMatchType}
                                    sfxEnabled={preferences.sfx}
                                    hapticsEnabled={preferences.haptics}
                                    feeDock={
                                        <div
                                            ref={feeTierRef}
                                            className="fee-tier relative z-40 w-full rounded-xl flex flex-col items-center border"
                                            style={{
                                                background: 'rgba(6, 11, 20, 0.78)',
                                                borderColor:
                                                    wager > playableChips
                                                        ? 'rgba(251, 113, 133, 0.58)'
                                                        : `rgba(${retroFee.rgb}, 0.42)`,
                                                boxShadow:
                                                    wager > playableChips
                                                        ? undefined
                                                        : `0 0 14px rgba(${retroFee.rgb}, 0.14)`,
                                            }}
                                        >
                                            <button
                                                type="button"
                                                onClick={openFeeSelector}
                                                aria-expanded={showFee}
                                                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl hover:bg-surface-hover active:scale-[0.99] transition-[background-color,transform] cursor-pointer"
                                            >
                                                <span
                                                    className="inline-flex items-center gap-2 text-ludo-xs label-chrome font-bold uppercase tracking-[0.2em]"
                                                    style={{ color: retroFee.bright }}
                                                >
                                                    <ChipsHexIcon
                                                        className="w-4 h-4 shrink-0"
                                                        active={wager > 0}
                                                    />
                                                    <span>Entry Fee</span>
                                                </span>
                                                <span className="inline-flex items-center gap-2">
                                                    <span
                                                        className={`text-ludo-sm font-mono font-bold tracking-wide tabular-nums ${
                                                            wager > playableChips
                                                                ? 'text-negative animate-knob-alert-blink'
                                                                : ''
                                                        }`}
                                                        style={wager > playableChips ? undefined : { color: retroFee.bright }}
                                                    >
                                                        {formatEntryFee(wager)}
                                                    </span>
                                                    <ChevronGlyphIcon
                                                        direction="down"
                                                        className={`w-3.5 h-3.5 transition-transform duration-200 ${showFee ? 'rotate-180' : ''}`}
                                                    />
                                                </span>
                                            </button>

                                            <AnimatePresence initial={false}>
                                                {showFee && (
                                                    <motion.div
                                                        key="fee-synth-dropdown"
                                                        initial={{ opacity: 0, y: -4, scaleY: 0.94 }}
                                                        animate={{ opacity: 1, y: 0, scaleY: 1 }}
                                                        exit={{ opacity: 0, y: -4, scaleY: 0.94 }}
                                                        transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
                                                        style={{
                                                            transformOrigin: 'top center',
                                                            background: 'rgba(6, 11, 20, 0.98)',
                                                            borderColor:
                                                                dialWager > playableChips
                                                                    ? 'rgba(251, 113, 133, 0.85)'
                                                                    : `rgba(${retroFee.rgb}, 0.80)`,
                                                            boxShadow:
                                                                dialWager > playableChips
                                                                    ? '0 0 22px rgba(251, 113, 133, 0.25), var(--panel-shadow)'
                                                                    : `0 0 24px rgba(${retroFee.rgb}, 0.24), var(--panel-shadow)`,
                                                        }}
                                                        className="fee-tier fee-tier-expanded-retro absolute top-0 left-0 right-0 z-50 rounded-2xl border backdrop-blur-2xl flex flex-col items-center overflow-hidden"
                                                    >
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                playSelect();
                                                                setShowFee(false);
                                                                setDialWarning(null);
                                                            }}
                                                            aria-expanded={true}
                                                            className="relative z-10 w-full flex items-center justify-between px-3 py-2 rounded-t-2xl hover:bg-surface-hover active:scale-[0.99] transition-[background-color,transform] cursor-pointer"
                                                        >
                                                            <span
                                                                className="inline-flex items-center gap-2 text-ludo-xs label-chrome font-bold uppercase tracking-[0.2em]"
                                                                style={{ color: retroFee.bright }}
                                                            >
                                                                <ChipsHexIcon
                                                                    className="w-4 h-4 shrink-0"
                                                                    active={dialWager > 0}
                                                                />
                                                                <span>Entry Fee</span>
                                                            </span>
                                                            <span
                                                                className="inline-flex items-center gap-2"
                                                                style={{ color: retroFee.bright }}
                                                            >
                                                                <span
                                                                    className={`text-ludo-sm font-mono font-bold tracking-wide tabular-nums ${
                                                                        dialWager > playableChips
                                                                            ? 'text-negative animate-knob-alert-blink'
                                                                            : ''
                                                                    }`}
                                                                >
                                                                    {formatEntryFee(dialWager)}
                                                                </span>
                                                                <ChevronGlyphIcon
                                                                    direction="down"
                                                                    className="w-3.5 h-3.5 rotate-180 transition-transform duration-200"
                                                                />
                                                            </span>
                                                        </button>

                                                        <div className="relative z-10 w-full px-2.5 pb-3 pt-1 flex flex-col items-center gap-2.5">
                                                            <RetroSynthFeeFader
                                                                wager={dialWager}
                                                                playableChips={playableChips}
                                                                onChange={(next) => {
                                                                    setDialWager(next);
                                                                    setDialWarning(null);
                                                                }}
                                                                sfxEnabled={preferences.sfx}
                                                                formatBalance={formatEntryFee}
                                                            />
                                                            {dialWarning && (
                                                                <div
                                                                    role="alert"
                                                                    className="w-full px-3 py-1.5 rounded-xl bg-negative/15 border border-negative/40 text-negative flex items-center justify-center gap-1.5 text-ludo-xs font-mono font-bold"
                                                                >
                                                                    <WarningHexIcon className="w-3.5 h-3.5 shrink-0" />
                                                                    <span className="truncate">{dialWarning}</span>
                                                                </div>
                                                            )}
                                                            <Button
                                                                variant={dialWager > playableChips ? 'danger' : 'primary'}
                                                                size="md"
                                                                fullWidth
                                                                onClick={() => {
                                                                    if (dialWager > playableChips) {
                                                                        playSelect();
                                                                        setDialWarning(
                                                                            `Insufficient CHIPS · Balance: ${formatEntryFee(playableChips)}`,
                                                                        );
                                                                        return;
                                                                    }
                                                                    playSelect();
                                                                    setWager(dialWager);
                                                                    setDialWarning(null);
                                                                    setShowFee(false);
                                                                }}
                                                                className="uppercase tracking-[0.18em] font-extrabold"
                                                            >
                                                                Confirm · {formatEntryFee(dialWager)}
                                                            </Button>
                                                        </div>
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                        </div>
                                    }
                                />
                            </div>
                        );
                    })() : (() => {
                        const daybreakPalette =
                            DAYBREAK_PALETTES[deployTheme.id] ?? DAYBREAK_PALETTES.arena;
                        const isOverBalance = wager > playableChips;
                        const isDialOverBalance = dialWager > playableChips;
                        return (
                            <div className="relative z-50 w-full flex flex-col items-center">
                                <div className="flex justify-center w-full mb-1.5 mt-0.5">
                                    <SecurityLadderChip />
                                </div>
                                <div className="flex justify-center w-full mb-1.5">
                                    <ThemeNudge />
                                </div>
                                <DaybreakStudioDeck
                                    gameMode={gameMode}
                                    onChangeGameMode={setGameMode}
                                    matchType={matchType}
                                    onChangeMatchType={setMatchType}
                                    sfxEnabled={preferences.sfx}
                                    hapticsEnabled={preferences.haptics}
                                    feeDock={
                                        <div
                                            ref={feeTierRef}
                                            className="fee-tier daybreak-fee-capsule relative z-40 w-full rounded-xl flex flex-col items-center border"
                                            style={{
                                                background: '#F7F4EE',
                                                borderColor: isOverBalance
                                                    ? 'rgba(185, 28, 28, 0.45)'
                                                    : wager > 0
                                                      ? `rgba(${daybreakPalette.rgb}, 0.36)`
                                                      : 'rgba(28, 25, 23, 0.11)',
                                                boxShadow:
                                                    'inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 1px 3px rgba(28, 25, 23, 0.06)',
                                            }}
                                        >
                                            <button
                                                type="button"
                                                onClick={openFeeSelector}
                                                aria-expanded={showFee}
                                                className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-surface-hover active:scale-[0.99] transition-[background-color,transform] cursor-pointer"
                                            >
                                                <span
                                                    className="inline-flex items-center gap-2 text-ludo-xs label-chrome font-bold uppercase tracking-[0.2em]"
                                                    style={{
                                                        color:
                                                            wager > 0
                                                                ? daybreakPalette.deep
                                                                : 'var(--ink-strong)',
                                                    }}
                                                >
                                                    <ChipsHexIcon
                                                        className="w-4 h-4 shrink-0"
                                                        active={wager > 0}
                                                    />
                                                    <span>Entry Fee</span>
                                                </span>
                                                <span className="inline-flex items-center gap-2">
                                                    <span
                                                        className={`text-ludo-sm font-mono font-bold tracking-wide tabular-nums ${
                                                            isOverBalance ? 'text-negative' : ''
                                                        }`}
                                                        style={
                                                            isOverBalance
                                                                ? undefined
                                                                : {
                                                                      color:
                                                                          wager > 0
                                                                              ? daybreakPalette.deep
                                                                              : 'var(--ink-muted)',
                                                                  }
                                                        }
                                                    >
                                                        {formatEntryFee(wager)}
                                                    </span>
                                                    <ChevronGlyphIcon
                                                        direction="down"
                                                        className={`w-3.5 h-3.5 text-ink-muted transition-transform duration-200 ${
                                                            showFee ? 'rotate-180' : ''
                                                        }`}
                                                    />
                                                </span>
                                            </button>

                                            <AnimatePresence initial={false}>
                                                {showFee && (
                                                    <motion.div
                                                        key="daybreak-fee-vernier"
                                                        initial={{ opacity: 0, y: -6, scale: 0.96 }}
                                                        animate={{ opacity: 1, y: 0, scale: 1 }}
                                                        exit={{ opacity: 0, y: -4, scale: 0.97 }}
                                                        transition={{
                                                            duration: 0.16,
                                                            ease: [0.22, 1, 0.36, 1],
                                                        }}
                                                        style={{
                                                            transformOrigin: 'top center',
                                                            background:
                                                                'linear-gradient(180deg, #FFFFFF 0%, #FAF8F3 100%)',
                                                            borderColor: isDialOverBalance
                                                                ? 'rgba(185, 28, 28, 0.55)'
                                                                : `rgba(${daybreakPalette.rgb}, 0.42)`,
                                                            boxShadow:
                                                                '0 20px 44px -12px rgba(28, 25, 23, 0.22), inset 0 1px 0 #FFFFFF',
                                                        }}
                                                        className="fee-tier daybreak-fee-drawer absolute -top-2 left-0 right-0 z-40 rounded-2xl border flex flex-col items-center overflow-hidden"
                                                    >
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                playSelect();
                                                                setShowFee(false);
                                                                setDialWarning(null);
                                                            }}
                                                            aria-expanded={true}
                                                            className="relative z-10 w-full flex items-center justify-between px-3.5 py-2.5 rounded-t-2xl hover:bg-surface-hover active:scale-[0.99] transition-[background-color,transform] cursor-pointer"
                                                        >
                                                            <span
                                                                className="inline-flex items-center gap-2 text-ludo-xs label-chrome font-bold uppercase tracking-[0.2em]"
                                                                style={{ color: daybreakPalette.deep }}
                                                            >
                                                                <ChipsHexIcon
                                                                    className="w-4 h-4 shrink-0"
                                                                    active={dialWager > 0}
                                                                />
                                                                <span>Entry Fee</span>
                                                            </span>
                                                            <span className="inline-flex items-center gap-2">
                                                                <span
                                                                    className={`text-ludo-sm font-mono font-bold tracking-wide tabular-nums ${
                                                                        isDialOverBalance
                                                                            ? 'text-negative'
                                                                            : ''
                                                                    }`}
                                                                    style={
                                                                        isDialOverBalance
                                                                            ? undefined
                                                                            : {
                                                                                  color: daybreakPalette.deep,
                                                                              }
                                                                    }
                                                                >
                                                                    {formatEntryFee(dialWager)}
                                                                </span>
                                                                <ChevronGlyphIcon
                                                                    direction="down"
                                                                    className="w-3.5 h-3.5 rotate-180 text-ink-muted"
                                                                />
                                                            </span>
                                                        </button>

                                                        <div className="relative z-10 w-full px-3 pb-3 pt-1 flex flex-col items-center gap-2.5">
                                                            <DaybreakFeePicker
                                                                wager={dialWager}
                                                                playableChips={playableChips}
                                                                onChange={(next) => {
                                                                    setDialWager(next);
                                                                    setDialWarning(null);
                                                                }}
                                                                sfxEnabled={preferences.sfx}
                                                                hapticsEnabled={preferences.haptics}
                                                                formatBalance={formatEntryFee}
                                                            />
                                                            {(vault.availableChips > 0 || dialWager > 0) && (
                                                                <div className="w-full px-3 py-1.5 rounded-xl bg-surface-recessed border border-line-soft flex items-center justify-between gap-2 text-ludo-xs font-mono">
                                                                    <span className="inline-flex items-center gap-1.5 text-accent font-bold shrink-0">
                                                                        <VaultShieldIcon
                                                                            className="w-3.5 h-3.5 shrink-0"
                                                                            active
                                                                        />
                                                                        <span>
                                                                            Vault:{' '}
                                                                            {formatEntryFee(
                                                                                vault.availableChips,
                                                                            )}
                                                                        </span>
                                                                    </span>
                                                                    <span className="text-ink-muted truncate">
                                                                        {dialWager === 0 ? (
                                                                            'Safe for next match'
                                                                        ) : vault.availableChips >=
                                                                          dialWager ? (
                                                                            <span className="inline-flex items-center gap-1 text-positive font-semibold">
                                                                                <CheckGlyphIcon className="w-3 h-3 shrink-0" />
                                                                                <span>Covered (0 gas)</span>
                                                                            </span>
                                                                        ) : vault.availableChips > 0 ? (
                                                                            `Top up ${formatEntryFee(
                                                                                dialWager -
                                                                                    vault.availableChips,
                                                                            )}`
                                                                        ) : (
                                                                            '1-step top-up'
                                                                        )}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            {dialWarning && (
                                                                <div
                                                                    role="alert"
                                                                    className="w-full px-3 py-1.5 rounded-xl bg-negative/10 border border-negative/35 text-negative flex items-center justify-center gap-1.5 text-ludo-xs font-mono font-bold"
                                                                >
                                                                    <WarningHexIcon className="w-3.5 h-3.5 shrink-0" />
                                                                    <span className="truncate">
                                                                        {dialWarning}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            <Button
                                                                variant={
                                                                    isDialOverBalance
                                                                        ? 'danger'
                                                                        : 'primary'
                                                                }
                                                                size="md"
                                                                fullWidth
                                                                onClick={() => {
                                                                    if (isDialOverBalance) {
                                                                        playSelect();
                                                                        setDialWarning(
                                                                            `Insufficient CHIPS · Balance: ${formatEntryFee(
                                                                                playableChips,
                                                                            )}`,
                                                                        );
                                                                        return;
                                                                    }
                                                                    playSelect();
                                                                    setWager(dialWager);
                                                                    setDialWarning(null);
                                                                    setShowFee(false);
                                                                }}
                                                                className="uppercase tracking-[0.16em] font-extrabold rounded-full"
                                                            >
                                                                Confirm · {formatEntryFee(dialWager)}
                                                            </Button>
                                                        </div>
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                        </div>
                                    }
                                />
                            </div>
                        );
                    })()}

                    <div className={`w-full flex-1 flex items-center justify-center relative isolate z-10 min-h-0 transition-opacity duration-150 ${showFee ? 'pointer-events-none opacity-25' : 'opacity-100'}`}>
                        <ActionDice
                            onSelectQuickMatch={() => launch.handleStartQuickMatch()}
                            onSelectTeamUp={launch.handleStartTeamUp}
                            onSelectOfflineMatch={() => launch.setShowOfflineOptions(true)}
                        />
                    </div>

                    <div className="broadcast-anchor w-full mt-auto pt-2">
                        <LiveBroadcastCard
                            onOpenProfile={onOpenProfile}
                            onOpenChange={onBroadcastOpenChange}
                            onOpenArena={onOpenArena}
                        />
                    </div>
                </div>
            )}

            <LobbyJoinModals
                pendingJoin={launch.pendingJoin}
                joinError={launch.joinError}
                canRetry={Boolean(launch.lastJoinRef.current)}
                onDismissError={() => launch.setJoinError(null)}
                onRetryJoin={() => {
                    const j = launch.lastJoinRef.current;
                    launch.setJoinError(null);
                    if (j) void launch.startPartyJoin(j.code, j.seat, j.secret);
                }}
            />

            {launch.showTeamUpOptions && !launch.pendingJoin && (
                <PanelErrorBoundary
                    name="teamup"
                    onClose={() => {
                        launch.leaveGame();
                        launch.setShowTeamUpOptions(false);
                    }}
                >
                    <TeamUpMatchPanel
                        key="teamup"
                        onClose={launch.handleCloseTeamUp}
                        onJoin={(code: string, secret?: string) => void launch.startPartyJoin(code, undefined, secret || null)}
                        onHost={launch.handleHostTeamUp}
                        currentRoomId={launch.roomId}
                        isHost={launch.isHost}
                        isLobbyConnected={launch.isLobbyConnected}
                        lobbyState={lobbyState}
                        onStartMatch={launch.handleStartTeamUpMatch}
                        onSwapPlayers={launch.swapPlayers}
                        onKickPlayer={launch.kickPlayer}
                        onSendInvite={launch.sendInvite}
                        onQuickMatch={launch.handleFillWithQuickMatch}
                        onLowerFee={launch.handleLowerTeamUpFee}
                        hunting={launch.embeddedHunt}
                        huntExpired={launch.huntExpired}
                        huntTimeoutS={HUNT_TIMEOUT_S}
                        onCancelHunt={launch.handleCancelQuickMatch}
                        matchType={matchType}
                        gameMode={gameMode}
                        entryFee={wager}
                    />
                </PanelErrorBoundary>
            )}

            {launch.showOfflineOptions && (
                <OfflineMatchPanel
                    key="offline"
                    gameMode={gameMode}
                    matchType={matchType}
                    onClose={() => launch.setShowOfflineOptions(false)}
                    onStartOfflineGame={(difficulty) => {
                        launch.setShowOfflineOptions(false);
                        onStartGame(true, difficulty);
                    }}
                    onStartPassAndPlay={() => {
                        launch.setShowOfflineOptions(false);
                        onStartPassAndPlay?.();
                    }}
                />
            )}

            {(launch.isQuickMatchActive || lobbyState?.status === 'quickmatch') && (
                <QuickMatchPanel
                    key={`quickmatch-${launch.searchId}`}
                    gameMode={gameMode}
                    matchType={matchType}
                    wager={wager}
                    onStartGame={onStartGame}
                    onCancel={launch.handleCancelQuickMatch}
                    isHybrid={Boolean(launch.hybridParams) || lobbyState?.status === 'quickmatch'}
                    roomCode={launch.hybridParams?.roomCode || launch.roomId}
                    slotsNeeded={
                        launch.hybridParams?.slotsNeeded ??
                        lobbyState?.slots.filter(s => s.status === 'empty').length
                    }
                    partyWallets={
                        launch.hybridParams?.partyWallets ??
                        lobbyState?.slots
                            .filter(s => s.status === 'joined' && s.playerId)
                            .map(s => String(s.playerId).toLowerCase())
                    }
                />
            )}

            {launch.embeddedHunt && launch.hybridParams && (
                <div className="hidden" aria-hidden>
                    <QuickMatchPanel
                        key={`quickmatch-${launch.searchId}`}
                        gameMode={gameMode}
                        matchType={launch.hybridParams.matchType}
                        wager={wager}
                        onStartGame={onStartGame}
                        onCancel={launch.handleCancelQuickMatch}
                        isHybrid
                        roomCode={launch.hybridParams.roomCode}
                        slotsNeeded={launch.hybridParams.slotsNeeded}
                        partyWallets={launch.hybridParams.partyWallets}
                    />
                </div>
            )}

            <ComplianceGateModal
                open={compliance.modalOpen}
                status={compliance.status}
                isSubmitting={compliance.isSubmitting}
                error={compliance.error}
                onSubmit={compliance.submitConsent}
                onClose={compliance.closeModal}
                contextLabel={wager > 0 ? `${wager.toLocaleString()} CHIPS Paid Match` : 'Paid Arena Match'}
            />
        </div>
    );
}
