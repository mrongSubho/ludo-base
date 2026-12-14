"use client";

import React, { useState } from 'react';
import {
    ChipsHexIcon,
    OverdriveBoltIcon,
    SlidersIcon,
    VaultShieldIcon,
} from '../icons';

const SECURITY_PILLARS = [
    {
        Icon: OverdriveBoltIcon,
        title: 'Durable Object Authority',
        desc: 'Every online match runs inside an isolated Cloudflare MatchRoom with server-owned clocks and CSPRNG dice.',
    },
    {
        Icon: VaultShieldIcon,
        title: 'Pre-Flight Simulation',
        desc: 'Transactions run dry-run RPC simulation before your wallet opens, surfacing exact asset deltas upfront.',
    },
    {
        Icon: ChipsHexIcon,
        title: 'Passkey Smart Sessions',
        desc: 'Sign in once with biometrics or external wallets and play entire matches with zero per-turn gas popups.',
    },
    {
        Icon: SlidersIcon,
        title: 'Explicit Allowance Caps',
        desc: 'No unlimited ERC-20 approvals. Choose bounded Match Vault caps and revoke permissions in one click.',
    },
] as const;

const SIMULATOR_PRESETS = [
    {
        id: 'sig',
        label: 'Session Sign-In',
        mode: 'Signature Only',
        contract: 'Session v2 · SHA-256',
        sendDelta: '0 ETH · 0 CHIPS',
        receiveDelta: 'Authenticated Seat Session',
        revertCheck: 'Verified · Zero-gas offchain signature',
    },
    {
        id: 'budget',
        label: 'Vault Reserve (100K)',
        mode: 'Onchain Escrow',
        contract: 'MatchPool (Base 84532)',
        sendDelta: '100,000 CHIPS Cap',
        receiveDelta: 'Instant multi-match entry',
        revertCheck: 'Verified · Pre-flight RPC simulation passed',
    },
    {
        id: 'revoke',
        label: '1-Click Revoke',
        mode: 'Allowance Reset',
        contract: 'CHIPS ERC-20',
        sendDelta: '0 CHIPS Cap',
        receiveDelta: 'Spender permission cleared',
        revertCheck: 'Verified · Allowance reset to zero',
    },
] as const;

export default function LandingSecurityMatrix() {
    const [activePresetId, setActivePresetId] = useState<'sig' | 'budget' | 'revoke'>('budget');
    const preset = SIMULATOR_PRESETS.find((p) => p.id === activePresetId) || SIMULATOR_PRESETS[1];

    return (
        <section id="security" className="w-full max-w-7xl mx-auto px-6 lg:px-8 py-20 lg:py-24 border-t border-line-soft">
            <div id="fair-play" className="flex flex-col gap-2 max-w-xl mb-10">
                <span className="text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
                    Architecture &amp; Security
                </span>
                <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink-strong">
                    Non-custodial stakes. Zero blind signing.
                </h2>
                <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
                    Every wallet interaction passes through{' '}
                    <code className="font-mono text-accent">@3077/web3/txSimulator</code> on Base Sepolia.
                </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                {SECURITY_PILLARS.map((pillar) => {
                    const Icon = pillar.Icon;
                    return (
                        <div key={pillar.title} className="landing-card p-6 flex flex-col gap-4">
                            <span className="w-9 h-9 rounded-[10px] bg-surface-recessed border border-line-soft flex items-center justify-center text-accent">
                                <Icon className="w-4 h-4" active />
                            </span>
                            <div className="flex flex-col gap-1.5">
                                <h3 className="text-ludo-lg font-bold text-ink-strong">
                                    {pillar.title}
                                </h3>
                                <p className="text-ludo-sm text-ink-muted leading-relaxed">
                                    {pillar.desc}
                                </p>
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="landing-card p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <div className="lg:col-span-6 flex flex-col gap-3">
                    <span className="text-ludo-xs font-mono text-accent">
                        Wallet Guard Preview
                    </span>
                    <h3 className="text-xl font-bold text-ink-strong">
                        Inspect exact balance changes before signing.
                    </h3>
                    <p className="text-ludo-sm text-ink-muted leading-relaxed max-w-lg">
                        Switch between common game actions to see how pre-flight telemetry verifies contract calls prior to opening your wallet.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                        {SIMULATOR_PRESETS.map((p) => (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => setActivePresetId(p.id)}
                                className={`h-8 px-3 rounded-lg text-ludo-xs font-medium border cursor-pointer transition-colors ${
                                    activePresetId === p.id
                                        ? 'bg-accent text-accent-ink border-accent font-bold'
                                        : 'bg-surface-recessed text-ink-muted border-line-soft hover:border-line-strong'
                                }`}
                            >
                                {p.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="lg:col-span-6 p-5 rounded-[12px] bg-surface-page/75 border border-line-strong font-mono text-ludo-xs flex flex-col gap-2.5">
                    <div className="flex items-center justify-between border-b border-line-soft pb-2.5">
                        <span className="text-accent font-bold">{preset.mode}</span>
                        <span className="text-ink-muted">{preset.contract}</span>
                    </div>
                    <div className="flex items-center justify-between">
                        <span className="text-ink-faint">Allowance / Outflow</span>
                        <span className="text-warn font-semibold">{preset.sendDelta}</span>
                    </div>
                    <div className="flex items-center justify-between">
                        <span className="text-ink-faint">Expected Result</span>
                        <span className="text-ink-strong font-semibold">{preset.receiveDelta}</span>
                    </div>
                    <div className="pt-2 border-t border-line-soft text-positive font-semibold">
                        {preset.revertCheck}
                    </div>
                </div>
            </div>
        </section>
    );
}
