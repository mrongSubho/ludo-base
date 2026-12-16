'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useConnect, type Connector } from 'wagmi';
import { useIsSignedIn, useCurrentUser } from '@coinbase/cdp-hooks';
import { ACTIVE_CHAIN_ID } from '@3077/web3/chains';
import { acceptTos } from '@3077/client/onboarding';
import { isInGameWalletEnabled, readWalletMode, writeWalletMode } from '@3077/client/walletMode';
import { hasSeenWalletReady } from '@3077/client/walletOnboarding';
import { resolvePlayerIdentity } from '@3077/tokens/playerIdentity';
import { useWalletMode } from '@/hooks/useWalletMode';
import { markExternalConnectPending } from '@/hooks/useAppSession';
import { Ludo3077Emblem } from './Ludo3077Logo';
import { ArenaInfoPanel } from './ArenaInfoPanel';
import type { ArenaDocTab } from './ArenaDocContent';
import InGameWalletPanel from './InGameWalletPanel';
import {
    CheckGlyphIcon,
    ChevronGlyphIcon,
    ChipsHexIcon,
    CloseReticleIcon,
    LiveRadarIcon,
    OverdriveBoltIcon,
} from './icons';

export interface DesktopSignInPanelProps {
    onClose: () => void;
    onGuest: () => void;
}

const VALUE_HIGHLIGHTS = [
    {
        id: 'smart-account',
        title: 'Instant Smart Account',
        desc: 'Gasless Base wallet via Email, Google, Apple, X, or Telegram',
        Icon: OverdriveBoltIcon,
    },
    {
        id: 'vault',
        title: 'Self-Custody & Match Vault',
        desc: 'Connect Base Passkey, MetaMask, Phantom, or WalletConnect',
        Icon: ChipsHexIcon,
    },
    {
        id: 'ranked',
        title: 'Cross-Device Ranked Arena',
        desc: 'Synced progression, Clan Wars, and instant onchain settlement',
        Icon: LiveRadarIcon,
    },
] as const;

const WALLET_BADGE_ICONS = {
    base: (
        <svg viewBox="0 0 48 48" className="w-6 h-6 rounded-[7px] shrink-0" aria-hidden="true">
            <rect width="48" height="48" rx="10" fill="#0052ff" />
            <circle cx="24" cy="24" r="11" fill="#ffffff" />
            <circle cx="24" cy="24" r="5" fill="#0052ff" />
        </svg>
    ),
    metamask: (
        <img
            src="/metamask.svg"
            alt=""
            width={24}
            height={24}
            loading="lazy"
            decoding="async"
            className="w-6 h-6 object-contain shrink-0"
        />
    ),
    phantom: (
        <span
            className="w-6 h-6 rounded-[7px] flex items-center justify-center shrink-0"
            style={{ backgroundColor: '#AB9FF2' }}
            aria-hidden="true"
        >
            <img
                src="/phantom.svg"
                alt=""
                width={15}
                height={15}
                loading="lazy"
                decoding="async"
                className="w-[15px] h-[15px] object-contain"
            />
        </span>
    ),
    walletconnect: (
        <svg viewBox="0 0 24 24" className="w-6 h-6 shrink-0" fill="none" aria-hidden="true">
            <path
                d="M5.2 9.8c3.75-3.7 9.85-3.7 13.6 0l.95.94a.75.75 0 0 1 0 1.06l-1.3 1.28a.38.38 0 0 1-.54 0l-1.32-1.3a6.3 6.3 0 0 0-9.18 0l-1.32 1.3a.38.38 0 0 1-.54 0l-1.3-1.28a.75.75 0 0 1 0-1.06l.95-.94Z"
                fill="#3B99FC"
            />
            <path
                d="m8.1 14.1 1.35-1.32a.38.38 0 0 1 .54 0l1.04 1.02a1.38 1.38 0 0 0 1.94 0l1.04-1.02a.38.38 0 0 1 .54 0l1.35 1.32a.38.38 0 0 1 0 .54l-1.93 1.9a2.8 2.8 0 0 1-3.94 0l-1.93-1.9a.38.38 0 0 1 0-.54Z"
                fill="#3B99FC"
            />
        </svg>
    ),
    email: (
        <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <path d="M4 8l8 6 8-6" />
        </svg>
    ),
};

const MINI_SOCIAL_GLYPHS = (
    <span className="inline-flex items-center gap-2 text-ink-muted" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <path d="M4 8l8 6 8-6" />
        </svg>
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5">
            <path fill="currentColor" d="M12 10.2v3.6h5.1c-.2 1.2-1.5 3.5-5.1 3.5-3.1 0-5.6-2.5-5.6-5.6S8.9 6.1 12 6.1c1.8 0 2.9.7 3.6 1.4l2.4-2.4C16.7 3.8 14.6 3 12 3 6.9 3 2.8 7.1 2.8 12S6.9 21 12 21c5.4 0 9-3.8 9-9.1 0-.6-.1-1.1-.2-1.7H12z" />
        </svg>
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="currentColor">
            <path d="M16.4 12.7c0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.7.8-3.4.8-.7 0-1.8-.8-2.9-.8-1.5 0-2.9.9-3.7 2.2-1.6 2.7-.4 6.8 1.1 9 .8 1.1 1.7 2.3 2.9 2.2 1.2 0 1.6-.7 3-.7s1.8.7 3 .7 2-1.1 2.8-2.2c.9-1.2 1.2-2.4 1.2-2.5-.1 0-2.4-.9-2.7-3.6zM14.5 5.9c.6-.8 1-1.8.9-2.9-.9 0-2 .6-2.6 1.4-.6.7-1.1 1.8-.9 2.8 1 .1 2-.5 2.6-1.3z" />
        </svg>
        <svg viewBox="0 0 24 24" className="w-3 h-3" fill="currentColor">
            <path d="M17.5 3h3l-6.6 7.5L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7-8L2 3h6.3l4.4 5.8L17.5 3zm-1.1 16.2h1.7L7.7 4.7H5.9l10.5 14.5z" />
        </svg>
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="currentColor">
            <path d="M21.7 4.2 3.9 10.9c-1.2.5-1.2 1.1-.2 1.4l4.5 1.4 1.7 5.2c.2.6.1.8.7.8.5 0 .7-.2 1-.5l2.2-2.1 4.5 3.3c.8.5 1.4.2 1.6-.8l2.9-13.5c.3-1.2-.4-1.7-1.2-1.4zM8.7 13.7l9.2-5.8c.4-.3.8-.1.5.2l-7.6 6.9-.3 3-1.8-4.3z" />
        </svg>
    </span>
);

export function DesktopSignInPanel({ onClose, onGuest }: DesktopSignInPanelProps) {
    const { connect, connectors, error: connectError, isPending: connectPending } = useConnect();
    const { isSignedIn } = useIsSignedIn();
    const { currentUser } = useCurrentUser();
    const walletMode = useWalletMode();

    // Explicit user ToS + Privacy consent — never auto-accepted on mount.
    const [agreed, setAgreed] = useState(false);
    const [consentWarning, setConsentWarning] = useState(false);
    const [showInGame, setShowInGame] = useState(false);
    const [docTab, setDocTab] = useState<ArenaDocTab | null>(null);

    // First-time OAuth return: land directly on the in-place Ready / Passkey stage.
    useEffect(() => {
        const id = resolvePlayerIdentity(currentUser);
        if (
            walletMode === 'ingame' &&
            isSignedIn &&
            id.address &&
            !hasSeenWalletReady(id.address)
        ) {
            setShowInGame(true);
        }
    }, [isSignedIn, currentUser, walletMode]);

    // Returning in-game user who already completed Wallet Ready: close cleanly.
    useEffect(() => {
        const id = resolvePlayerIdentity(currentUser);
        if (
            isSignedIn &&
            walletMode === 'ingame' &&
            id.address &&
            readWalletMode() === 'ingame' &&
            hasSeenWalletReady(id.address)
        ) {
            onClose();
        }
    }, [isSignedIn, currentUser, walletMode, onClose]);

    const toggleAgreed = () => {
        setAgreed((prev) => {
            const next = !prev;
            if (next) {
                acceptTos();
                setConsentWarning(false);
            }
            return next;
        });
    };

    const requireConsent = (): boolean => {
        if (agreed) {
            acceptTos();
            return true;
        }
        setConsentWarning(true);
        return false;
    };

    /** Runs synchronously inside onClick to preserve popup user-activation on desktop browsers. */
    const handleSignInWithBase = (e: React.MouseEvent) => {
        e.preventDefault();
        if (!requireConsent()) return;
        const baseConn =
            connectors.find((c) => c.id === 'baseAccount' || c.type === 'baseAccount') ||
            connectors.find((c) => c.name.toLowerCase().includes('coinbase'));
        if (baseConn) {
            markExternalConnectPending();
            connect(
                { connector: baseConn, chainId: ACTIVE_CHAIN_ID },
                {
                    onSuccess: () => {
                        markExternalConnectPending();
                        writeWalletMode('external');
                    },
                },
            );
        }
    };

    const handleConnectExternal = (connector: Connector | undefined) => {
        if (!requireConsent()) return;
        if (!connector) return;
        markExternalConnectPending();
        connect(
            { connector, chainId: ACTIVE_CHAIN_ID },
            {
                onSuccess: () => {
                    markExternalConnectPending();
                    writeWalletMode('external');
                },
                onError: () => {
                    if (typeof window === 'undefined') return;
                    const sdkConn = connectors.find((c) => c.id === 'metaMaskSDK');
                    const eip6963Mm = connectors.find((c) => c.id === 'io.metamask');
                    const injectedConn = connectors.find((c) => c.id === 'injected');
                    const fallbackConn =
                        connector.id === 'io.metamask'
                            ? (sdkConn ?? injectedConn)
                            : connector.id === 'metaMaskSDK'
                              ? (eip6963Mm ?? injectedConn)
                              : injectedConn;
                    if (!fallbackConn || fallbackConn.id === connector.id) return;
                    connect(
                        { connector: fallbackConn, chainId: ACTIVE_CHAIN_ID },
                        {
                            onSuccess: () => {
                                markExternalConnectPending();
                                writeWalletMode('external');
                            },
                        },
                    );
                },
            },
        );
    };

    const eip6963MetaMask = connectors.find((c) => c.id === 'io.metamask');
    const metamaskConnector =
        eip6963MetaMask ||
        connectors.find((c) => c.name.toLowerCase().includes('metamask'));
    const phantomConnector = connectors.find((c) => c.name.toLowerCase().includes('phantom'));
    const walletConnectConnector = connectors.find(
        (c) =>
            c.id.toLowerCase().includes('walletconnect') ||
            c.name.toLowerCase().includes('walletconnect'),
    );

    const visibleExternalCount =
        1 + (metamaskConnector ? 1 : 0) + (phantomConnector ? 1 : 0) + 1;
    const spanWalletConnect = visibleExternalCount % 2 === 1;

    return (
        <>
            <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 8 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="desktop-signin-shell relative w-full max-w-[860px] rounded-[20px] border border-line-strong bg-surface-panel shadow-2xl overflow-hidden grid grid-cols-1 md:grid-cols-[356px_minmax(0,1fr)]"
            >
                {/* ── LEFT COLUMN: Atmospheric Brand & Trust Dossier ── */}
                <aside className="desktop-signin-brand-bg relative p-8 flex flex-col justify-between gap-7 border-b md:border-b-0 md:border-r border-line-soft">
                    <div className="flex flex-col items-center md:items-start gap-5">
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-surface-recessed/90 border border-line-soft">
                            <span className="w-1.5 h-1.5 rounded-full bg-accent desktop-live-dot" />
                            <span className="text-ludo-xs font-mono font-bold uppercase tracking-[0.2em] text-ink-strong">
                                Onchain Access · Base
                            </span>
                        </div>

                        <div className="flex flex-col items-center md:items-start gap-3">
                            <Ludo3077Emblem size="lg" showReticle />
                            <div className="text-center md:text-left">
                                <h2 className="text-3xl font-extrabold uppercase tracking-[0.06em] text-ink-strong leading-none">
                                    LUDO <span className="text-accent">3077</span>
                                </h2>
                                <p className="mt-1.5 font-mono text-ludo-xs font-bold uppercase tracking-[0.22em] text-accent">
                                    {'// THE ONCHAIN ARENA //'}
                                </p>
                                <p className="mt-2.5 text-ludo-sm text-ink-muted leading-relaxed">
                                    One identity across Ranked arenas, Clan Wars, and instant CHIPS settlement.
                                </p>
                            </div>
                        </div>

                        <div className="w-full flex flex-col gap-3 pt-1">
                            {VALUE_HIGHLIGHTS.map(({ id, title, desc, Icon }) => (
                                <div key={id} className="flex items-start gap-3">
                                    <span className="w-8 h-8 rounded-lg bg-surface-recessed border border-line-soft flex items-center justify-center shrink-0 text-accent mt-0.5">
                                        <Icon className="w-4 h-4" active />
                                    </span>
                                    <div className="flex flex-col gap-0.5 min-w-0">
                                        <span className="text-ludo-xs font-bold text-ink-strong leading-tight">
                                            {title}
                                        </span>
                                        <span className="text-ludo-xs text-ink-muted leading-snug">
                                            {desc}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Legal Links & Base Security Stamp */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-line-soft text-ludo-xs">
                        <div className="flex items-center gap-2.5 font-semibold text-ink-muted">
                            <button
                                type="button"
                                onClick={() => setDocTab('about')}
                                className="hover:text-accent transition-colors cursor-pointer"
                            >
                                About
                            </button>
                            <span className="text-line-strong" aria-hidden="true">·</span>
                            <button
                                type="button"
                                onClick={() => setDocTab('terms')}
                                className="hover:text-accent transition-colors cursor-pointer"
                            >
                                Terms
                            </button>
                            <span className="text-line-strong" aria-hidden="true">·</span>
                            <button
                                type="button"
                                onClick={() => setDocTab('privacy')}
                                className="hover:text-accent transition-colors cursor-pointer"
                            >
                                Privacy
                            </button>
                        </div>
                        <span className="font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                            Safe &amp; Secure · Base
                        </span>
                    </div>
                </aside>

                {/* ── RIGHT COLUMN: Unified Single-Stage Sign-In Console ── */}
                <div className="relative p-7 md:p-8 flex flex-col justify-between bg-surface-panel min-h-[520px]">
                    {/* Single Integrated Close Button (zero detached or duplicate X) */}
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close sign-in modal"
                        className="absolute top-5 right-5 z-20 w-8 h-8 rounded-full bg-surface-recessed border border-line-soft text-ink-muted hover:text-ink-strong hover:border-line-strong flex items-center justify-center transition-colors cursor-pointer"
                    >
                        <CloseReticleIcon className="w-3.5 h-3.5" />
                    </button>

                    <AnimatePresence mode="wait" initial={false}>
                        {showInGame && isInGameWalletEnabled() ? (
                            <motion.div
                                key="desktop-signin-ingame"
                                initial={{ opacity: 0, x: 14 }}
                                animate={{ opacity: 1, x: 0 }}
                                exit={{ opacity: 0, x: -12 }}
                                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                                className="ludo-walletsheet-scope desktop-signin-ingame-wrap flex-1 flex flex-col justify-center"
                            >
                                <InGameWalletPanel
                                    desktopEmbedded
                                    onBack={() => setShowInGame(false)}
                                    onDone={() => {
                                        setShowInGame(false);
                                        onClose();
                                    }}
                                />
                            </motion.div>
                        ) : (
                            <motion.div
                                key="desktop-signin-methods"
                                initial={{ opacity: 0, x: -12 }}
                                animate={{ opacity: 1, x: 0 }}
                                exit={{ opacity: 0, x: 14 }}
                                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                                className="flex-1 flex flex-col justify-between gap-5"
                            >
                                <div className="flex flex-col gap-5">
                                    {/* Console Heading */}
                                    <div className="pr-10">
                                        <h1 className="text-ludo-2xl font-extrabold tracking-tight text-ink-strong">
                                            Sign in to Arena
                                        </h1>
                                        <p className="mt-1 text-ludo-sm text-ink-muted">
                                            Choose instant social access or connect your Web3 wallet.
                                        </p>
                                    </div>

                                    {/* Explicit Terms of Service & Privacy Consent Row */}
                                    <div
                                        className={`rounded-xl border px-3.5 py-2.5 transition-colors ${
                                            consentWarning && !agreed
                                                ? 'border-warn/75 bg-warn/10'
                                                : agreed
                                                  ? 'border-accent/40 bg-accent-soft/35'
                                                  : 'border-line-soft bg-surface-recessed/70'
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={toggleAgreed}
                                            aria-pressed={agreed}
                                            className="w-full flex items-start gap-2.5 text-left cursor-pointer"
                                        >
                                            <span
                                                className={`mt-0.5 w-4 h-4 flex-none rounded border flex items-center justify-center transition-colors ${
                                                    agreed
                                                        ? 'bg-accent border-accent text-accent-ink'
                                                        : 'bg-surface-panel border-line-strong text-transparent'
                                                }`}
                                                aria-hidden="true"
                                            >
                                                <CheckGlyphIcon className="w-3 h-3" />
                                            </span>
                                            <span className="text-ludo-xs font-medium text-ink-muted leading-relaxed">
                                                I agree to the{' '}
                                                <span
                                                    role="link"
                                                    tabIndex={0}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setDocTab('terms');
                                                    }}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            e.stopPropagation();
                                                            setDocTab('terms');
                                                        }
                                                    }}
                                                    className="text-accent font-semibold underline underline-offset-2 hover:brightness-110 cursor-pointer"
                                                >
                                                    Terms of Service
                                                </span>{' '}
                                                and{' '}
                                                <span
                                                    role="link"
                                                    tabIndex={0}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setDocTab('privacy');
                                                    }}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            e.stopPropagation();
                                                            setDocTab('privacy');
                                                        }
                                                    }}
                                                    className="text-accent font-semibold underline underline-offset-2 hover:brightness-110 cursor-pointer"
                                                >
                                                    Privacy Policy
                                                </span>
                                                .
                                            </span>
                                        </button>
                                        {consentWarning && !agreed && (
                                            <p
                                                role="alert"
                                                className="mt-1.5 pl-6 text-ludo-xs font-semibold text-warn"
                                            >
                                                Please accept Terms of Service and Privacy Policy to continue.
                                            </p>
                                        )}
                                    </div>

                                    {/* 1 · Featured In-Game Smart Wallet Hero Card */}
                                    {isInGameWalletEnabled() && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!requireConsent()) return;
                                                setShowInGame(true);
                                            }}
                                            className={`group w-full p-4 rounded-xl border text-left flex items-center justify-between gap-3.5 transition-all cursor-pointer ${
                                                agreed
                                                    ? 'border-accent/55 bg-accent-soft/45 hover:bg-accent-soft/75 hover:border-accent shadow-[0_0_24px_color-mix(in_srgb,var(--accent)_16%,transparent)]'
                                                    : 'border-line-soft bg-surface-recessed/70 opacity-75 hover:opacity-95'
                                            }`}
                                        >
                                            <div className="flex items-center gap-3.5 min-w-0">
                                                <span className="w-10 h-10 rounded-xl bg-surface-panel border border-accent/40 text-accent flex items-center justify-center shrink-0">
                                                    {WALLET_BADGE_ICONS.email}
                                                </span>
                                                <div className="flex flex-col gap-1 min-w-0">
                                                    <span className="text-ludo-sm font-bold text-ink-strong leading-tight">
                                                        Continue with In-Game Wallet
                                                    </span>
                                                    <div className="flex items-center gap-2">
                                                        {MINI_SOCIAL_GLYPHS}
                                                        <span className="text-ludo-xs text-ink-faint truncate">
                                                            Email &amp; Socials
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                            <ChevronGlyphIcon
                                                direction="right"
                                                className="w-4 h-4 text-accent shrink-0 transition-transform group-hover:translate-x-0.5"
                                            />
                                        </button>
                                    )}

                                    {/* Divider */}
                                    <div className="flex items-center gap-3">
                                        <span className="h-px flex-1 bg-line-soft" aria-hidden="true" />
                                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-[0.14em] text-ink-faint">
                                            Or connect Web3 wallet
                                        </span>
                                        <span className="h-px flex-1 bg-line-soft" aria-hidden="true" />
                                    </div>

                                    {/* 2 · 2x2 Tactile Web3 Wallet Grid */}
                                    <div className="grid grid-cols-2 gap-2.5">
                                        <button
                                            type="button"
                                            onClick={handleSignInWithBase}
                                            className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                                                agreed
                                                    ? 'border-line-soft bg-surface-recessed/80 hover:border-accent/55 hover:bg-surface-hover'
                                                    : 'border-line-soft bg-surface-recessed/55 opacity-75 hover:opacity-95'
                                            }`}
                                        >
                                            {WALLET_BADGE_ICONS.base}
                                            <span className="flex flex-col min-w-0">
                                                <span className="text-ludo-sm font-bold text-ink-strong truncate">
                                                    Base Account
                                                </span>
                                                <span className="text-ludo-xs text-ink-faint truncate">
                                                    Base app · Passkey
                                                </span>
                                            </span>
                                        </button>

                                        {metamaskConnector && (
                                            <button
                                                type="button"
                                                onClick={() => handleConnectExternal(metamaskConnector)}
                                                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                                                    agreed
                                                        ? 'border-line-soft bg-surface-recessed/80 hover:border-accent/55 hover:bg-surface-hover'
                                                        : 'border-line-soft bg-surface-recessed/55 opacity-75 hover:opacity-95'
                                                }`}
                                            >
                                                {WALLET_BADGE_ICONS.metamask}
                                                <span className="flex flex-col min-w-0">
                                                    <span className="text-ludo-sm font-bold text-ink-strong truncate">
                                                        MetaMask
                                                    </span>
                                                    <span className="text-ludo-xs text-ink-faint inline-flex items-center gap-1.5 truncate">
                                                        {eip6963MetaMask ? (
                                                            <>
                                                                <span className="w-1.5 h-1.5 rounded-full bg-positive shrink-0" />
                                                                <span className="text-positive font-semibold">Detected</span>
                                                            </>
                                                        ) : (
                                                            'Browser · Passkey'
                                                        )}
                                                    </span>
                                                </span>
                                            </button>
                                        )}

                                        {phantomConnector && (
                                            <button
                                                type="button"
                                                onClick={() => handleConnectExternal(phantomConnector)}
                                                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                                                    agreed
                                                        ? 'border-line-soft bg-surface-recessed/80 hover:border-accent/55 hover:bg-surface-hover'
                                                        : 'border-line-soft bg-surface-recessed/55 opacity-75 hover:opacity-95'
                                                }`}
                                            >
                                                {WALLET_BADGE_ICONS.phantom}
                                                <span className="flex flex-col min-w-0">
                                                    <span className="text-ludo-sm font-bold text-ink-strong truncate">
                                                        Phantom
                                                    </span>
                                                    <span className="text-ludo-xs text-ink-faint inline-flex items-center gap-1.5 truncate">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-positive shrink-0" />
                                                        <span className="text-positive font-semibold">Detected</span>
                                                    </span>
                                                </span>
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            onClick={() => handleConnectExternal(walletConnectConnector)}
                                            className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                                                spanWalletConnect ? 'col-span-2' : ''
                                            } ${
                                                agreed
                                                    ? 'border-line-soft bg-surface-recessed/80 hover:border-accent/55 hover:bg-surface-hover'
                                                    : 'border-line-soft bg-surface-recessed/55 opacity-75 hover:opacity-95'
                                            }`}
                                        >
                                            {WALLET_BADGE_ICONS.walletconnect}
                                            <span className="flex flex-col min-w-0">
                                                <span className="text-ludo-sm font-bold text-ink-strong truncate">
                                                    WalletConnect
                                                </span>
                                                <span className="text-ludo-xs text-ink-faint truncate">
                                                    {walletConnectConnector
                                                        ? '500+ mobile & desktop wallets'
                                                        : 'WalletConnect not configured'}
                                                </span>
                                            </span>
                                        </button>
                                    </div>

                                    {connectPending && (
                                        <p className="text-ludo-xs font-mono text-accent text-center">
                                            Waiting for wallet approval…
                                        </p>
                                    )}
                                    {connectError && !connectPending && (
                                        <p
                                            role="alert"
                                            className="px-3 py-2 rounded-lg bg-negative/10 border border-negative/35 text-ludo-xs text-negative text-center"
                                        >
                                            Connection failed:{' '}
                                            {connectError.message?.split('\n')[0] || 'unknown error'}. Click again to retry.
                                        </p>
                                    )}
                                </div>

                                {/* 3 · Quiet Guest Practice Footer Bar (Gated behind ToS consent) */}
                                <div className="pt-4 border-t border-line-soft flex items-center justify-between gap-3">
                                    <span className="text-ludo-xs font-mono text-ink-faint">
                                        No wallet needed · Practice vs AI
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!requireConsent()) return;
                                            onGuest();
                                        }}
                                        className={`px-4 h-9 rounded-full border text-ludo-xs font-bold uppercase tracking-[0.12em] transition-colors cursor-pointer shrink-0 ${
                                            agreed
                                                ? 'border-line-strong bg-surface-recessed text-ink-strong hover:border-accent hover:text-accent'
                                                : 'border-line-soft bg-surface-recessed/60 text-ink-muted opacity-75 hover:opacity-95'
                                        }`}
                                    >
                                        Continue as Guest
                                    </button>
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            </motion.div>

            <ArenaInfoPanel
                isOpen={docTab !== null}
                initialTab={docTab ?? 'about'}
                overlay
                onClose={() => setDocTab(null)}
            />
        </>
    );
}

export default DesktopSignInPanel;
