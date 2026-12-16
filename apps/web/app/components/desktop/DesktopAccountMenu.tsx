'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useDisconnect } from 'wagmi';
import { useSignOut } from '@coinbase/cdp-hooks';
import { getProgression } from '@3077/engine/progression';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppSession } from '@/hooks/useAppSession';
import { useWalletMode } from '@/hooks/useWalletMode';
import { PilotAvatar } from '../PilotAvatar';
import { RankTierIcon } from '../RankTierIcon';
import {
    CheckGlyphIcon,
    ChipsHexIcon,
    OverviewCompassIcon,
    PilotAvatarFallbackIcon,
    SlidersIcon,
    SquadLinkIcon,
} from '../icons';

export type AccountProfileTab = 'overview' | 'performance' | 'history';

interface DesktopAccountMenuProps {
    open: boolean;
    onClose: () => void;
    anchorRef: React.RefObject<HTMLButtonElement | null>;
    finalAvatar: string | null;
    finalName: string;
    level: number;
    tier: string;
    balanceDisplay: string;
    inMatchOrSpectating: boolean;
    onOpenProfile: (tab?: AccountProfileTab) => void;
    onOpenWallet: () => void;
    onOpenFriends: () => void;
    onOpenSettings: () => void;
    onOpenOverview: () => void;
}

function CopyGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden="true"
        >
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
    );
}

function HistoryGlyph({ className = 'w-4 h-4' }: { className?: string }) {
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden="true"
        >
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
            <path d="M12 7v5l3 2" />
        </svg>
    );
}

function SignOutGlyph({ className = 'w-4 h-4' }: { className?: string }) {
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden="true"
        >
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
        </svg>
    );
}

function ChevronRightGlyph({ className = 'w-3.5 h-3.5' }: { className?: string }) {
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden="true"
        >
            <polyline points="9 18 15 12 9 6" />
        </svg>
    );
}

export function DesktopAccountMenu({
    open,
    onClose,
    anchorRef,
    finalAvatar,
    finalName,
    level,
    tier,
    balanceDisplay,
    inMatchOrSpectating,
    onOpenProfile,
    onOpenWallet,
    onOpenFriends,
    onOpenSettings,
    onOpenOverview,
}: DesktopAccountMenuProps) {
    const menuRef = useRef<HTMLDivElement | null>(null);
    const { profile, address, isGuest } = useCurrentUser();
    const walletMode = useWalletMode();
    const { disconnect } = useDisconnect();
    const { signOut: cdpSignOut } = useSignOut();
    const { clearAppSession, peekAppSession } = useAppSession();
    const [copied, setCopied] = useState(false);
    const [signingOut, setSigningOut] = useState(false);

    const progression = getProgression(profile?.lxp || 0, profile?.rxp || 0);
    const displayLevel = progression.level || level;
    const displayTier = progression.tier || tier;
    const xpPct = Math.max(0, Math.min(100, progression.progressPercentage || 0));
    const providerLabel = walletMode === 'ingame' ? 'In-Game Wallet' : 'Web3 Wallet';

    useEffect(() => {
        if (!open) return;

        const onPointerDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (!target) return;
            if (menuRef.current?.contains(target)) return;
            if (anchorRef.current?.contains(target)) return;
            onClose();
        };

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                onClose();
                anchorRef.current?.focus();
            }
        };

        window.addEventListener('mousedown', onPointerDown);
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.removeEventListener('mousedown', onPointerDown);
            window.removeEventListener('keydown', onKeyDown, true);
        };
    }, [open, onClose, anchorRef]);

    if (!open) return null;

    const handleCopyAddress = async () => {
        if (!address || isGuest) return;
        try {
            await navigator.clipboard.writeText(address);
            getSoundEngine().play('ui_click');
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        } catch {
            /* ignore clipboard restrictions */
        }
    };

    const runAction = (fn: () => void) => {
        getSoundEngine().play('ui_select');
        onClose();
        fn();
    };

    const handleSignOut = async () => {
        if (signingOut || inMatchOrSpectating) return;
        setSigningOut(true);
        getSoundEngine().play('ui_click');
        try {
            const sid = peekAppSession();
            await fetch('/api/auth/logout', {
                method: 'POST',
                headers: sid ? { Authorization: `Bearer ${sid}` } : undefined,
            });
        } catch {
            /* best-effort server revocation */
        }
        clearAppSession();
        void cdpSignOut().catch(() => undefined);
        try {
            disconnect();
        } catch {
            /* not connected */
        }
        setSigningOut(false);
        onClose();
    };

    return (
        <div
            ref={menuRef}
            role="menu"
            aria-label="Account menu"
            className="desktop-account-popover"
        >
            {/* Identity Header */}
            <div className="p-3.5 border-b border-line-soft bg-surface-recessed/65">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl overflow-hidden bg-surface-panel border border-line-strong flex items-center justify-center shrink-0">
                        {finalAvatar ? (
                            <PilotAvatar
                                avatarUrl={finalAvatar}
                                name={finalName}
                                size="sm"
                                tier={progression.tier}
                                className="!w-full !h-full !rounded-none !border-0 !ring-0"
                            />
                        ) : (
                            <PilotAvatarFallbackIcon className="w-5 h-5 text-accent" active />
                        )}
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-ludo-sm font-extrabold text-ink-strong truncate">
                                {finalName}
                            </span>
                            {profile?.clan_tag && (
                                <span className="px-1.5 py-0.5 rounded bg-accent-soft border border-accent/35 text-ludo-xs font-mono font-bold text-accent shrink-0">
                                    [{profile.clan_tag}]
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 text-ludo-xs font-mono text-ink-muted">
                            <RankTierIcon tier={displayTier} size={11} className="shrink-0" />
                            <span className="font-bold text-accent uppercase truncate">
                                {displayTier} {progression.subRank}
                            </span>
                            <span className="text-ink-faint" aria-hidden="true">·</span>
                            <span className="tabular-nums shrink-0">LV.{displayLevel}</span>
                        </div>
                    </div>
                </div>

                {/* Compact Level XP Bar */}
                <div className="mt-2.5 flex flex-col gap-1">
                    <div className="h-1.5 w-full rounded-full bg-surface-panel border border-line-soft overflow-hidden">
                        <div
                            className="h-full w-full bg-accent origin-left transition-transform duration-300"
                            style={{ transform: `scaleX(${xpPct / 100})` }}
                        />
                    </div>
                    <div className="flex items-center justify-between text-ludo-xs font-mono text-ink-faint tabular-nums">
                        <span>{progression.currentLxp.toLocaleString()} XP</span>
                        <span>{progression.lxpToNextLevel.toLocaleString()} XP</span>
                    </div>
                </div>

                {/* Provider + Copyable Wallet Address */}
                {address && !isGuest && (
                    <div className="mt-2.5 pt-2.5 border-t border-line-soft/70 flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-surface-panel border border-line-soft text-ludo-xs font-mono font-semibold text-ink-muted truncate">
                            {providerLabel}
                        </span>
                        <button
                            type="button"
                            onClick={() => void handleCopyAddress()}
                            title="Copy wallet address"
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface-panel border border-line-soft hover:border-accent/50 text-ludo-xs font-mono font-semibold text-ink-strong transition-colors cursor-pointer shrink-0"
                        >
                            <span>
                                {copied ? 'Copied' : `${address.slice(0, 6)}…${address.slice(-4)}`}
                            </span>
                            {copied ? (
                                <CheckGlyphIcon className="w-3 h-3 text-positive" />
                            ) : (
                                <CopyGlyph className="w-3 h-3 text-ink-muted" />
                            )}
                        </button>
                    </div>
                )}
            </div>

            {/* Primary Account Actions */}
            <div className="p-1.5 flex flex-col gap-0.5">
                <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onOpenProfile('overview'))}
                    className="desktop-account-menu-item"
                >
                    <span className="w-7 h-7 rounded-lg bg-accent-soft/80 text-accent flex items-center justify-center shrink-0">
                        <PilotAvatarFallbackIcon className="w-4 h-4" active />
                    </span>
                    <span className="flex-1 min-w-0 text-left">
                        <span className="block text-ludo-sm font-bold text-ink-strong leading-tight">
                            My Profile &amp; Stats
                        </span>
                        <span className="block text-ludo-xs text-ink-faint leading-tight mt-0.5">
                            Dossier, rank progression &amp; loadout
                        </span>
                    </span>
                    <ChevronRightGlyph className="w-3.5 h-3.5 text-ink-faint shrink-0" />
                </button>

                <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onOpenProfile('history'))}
                    className="desktop-account-menu-item"
                >
                    <span className="w-7 h-7 rounded-lg bg-surface-recessed border border-line-soft text-ink-muted flex items-center justify-center shrink-0">
                        <HistoryGlyph className="w-4 h-4" />
                    </span>
                    <span className="flex-1 min-w-0 text-left">
                        <span className="block text-ludo-sm font-bold text-ink-strong leading-tight">
                            Match History
                        </span>
                        <span className="block text-ludo-xs text-ink-faint leading-tight mt-0.5">
                            Recent tables &amp; onchain receipts
                        </span>
                    </span>
                    <ChevronRightGlyph className="w-3.5 h-3.5 text-ink-faint shrink-0" />
                </button>

                <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(onOpenWallet)}
                    className="desktop-account-menu-item"
                >
                    <span className="w-7 h-7 rounded-lg bg-surface-recessed border border-line-soft text-accent flex items-center justify-center shrink-0">
                        <ChipsHexIcon className="w-4 h-4" active />
                    </span>
                    <span className="flex-1 min-w-0 text-left">
                        <span className="block text-ludo-sm font-bold text-ink-strong leading-tight">
                            Wallet &amp; Match Vault
                        </span>
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-surface-recessed border border-line-soft text-ludo-xs font-mono font-bold text-accent tabular-nums shrink-0">
                        {balanceDisplay}
                    </span>
                </button>
            </div>

            <div className="h-px bg-line-soft mx-2" />

            {/* Workspace Utilities */}
            <div className="p-1.5 flex flex-col gap-0.5">
                <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(onOpenFriends)}
                    className="desktop-account-menu-item"
                >
                    <span className="w-7 h-7 rounded-lg bg-surface-recessed border border-line-soft text-ink-muted flex items-center justify-center shrink-0">
                        <SquadLinkIcon className="w-4 h-4" />
                    </span>
                    <span className="flex-1 min-w-0 text-left text-ludo-sm font-semibold text-ink-strong">
                        Friends &amp; Squads
                    </span>
                </button>

                <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(onOpenSettings)}
                    className="desktop-account-menu-item"
                >
                    <span className="w-7 h-7 rounded-lg bg-surface-recessed border border-line-soft text-ink-muted flex items-center justify-center shrink-0">
                        <SlidersIcon className="w-4 h-4" />
                    </span>
                    <span className="flex-1 min-w-0 text-left text-ludo-sm font-semibold text-ink-strong">
                        Settings &amp; Security
                    </span>
                </button>

                {!inMatchOrSpectating && (
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => runAction(onOpenOverview)}
                        className="desktop-account-menu-item"
                    >
                        <span className="w-7 h-7 rounded-lg bg-surface-recessed border border-line-soft text-ink-muted flex items-center justify-center shrink-0">
                            <OverviewCompassIcon className="w-4 h-4" />
                        </span>
                        <span className="flex-1 min-w-0 text-left text-ludo-sm font-semibold text-ink-strong">
                            Rules &amp; Arena Overview
                        </span>
                    </button>
                )}
            </div>

            <div className="h-px bg-line-soft mx-2" />

            {/* Footer Sign Out */}
            <div className="p-1.5">
                {inMatchOrSpectating ? (
                    <div className="px-3 py-2 text-ludo-xs font-mono text-ink-faint text-center">
                        Leave active table to sign out
                    </div>
                ) : (
                    <button
                        type="button"
                        role="menuitem"
                        disabled={signingOut}
                        onClick={() => void handleSignOut()}
                        className="desktop-account-menu-item text-negative hover:!bg-negative/10 disabled:opacity-50"
                    >
                        <span className="w-7 h-7 rounded-lg bg-negative/10 border border-negative/25 text-negative flex items-center justify-center shrink-0">
                            <SignOutGlyph className="w-4 h-4" />
                        </span>
                        <span className="flex-1 min-w-0 text-left text-ludo-sm font-bold text-negative">
                            {signingOut ? 'Signing out…' : 'Sign Out'}
                        </span>
                    </button>
                )}
            </div>
        </div>
    );
}

export default DesktopAccountMenu;
