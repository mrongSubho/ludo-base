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
        title: 'MatchRoom Durable Objects',
        subtitle: 'Server Authority & CSPRNG Dice',
        desc: 'Single authoritative execution context for state, clock, and non-tamperable dice rolls. Mutates state atomically through Postgres RPCs.',
        badge: 'ZERO CLIENT TRUST',
    },
    {
        Icon: VaultShieldIcon,
        title: 'Dual-Modal Wallet Guard',
        subtitle: 'Pre-Flight Telemetry & Simulation',
        desc: 'Every onchain transaction runs a dry-run RPC simulation before your wallet prompts. Inspect exact gas, asset deltas, and contract signatures.',
        badge: 'NO BLIND SIGNING',
    },
    {
        Icon: ChipsHexIcon,
        title: 'CDP Passkey Smart Accounts',
        subtitle: 'Frictionless In-Game Wallets',
        desc: 'Play instantly with device biometrics or passkeys. Enjoy zero-gas session signatures without wallet popups on every dice roll.',
        badge: 'ZERO-GAS SESSIONS',
    },
    {
        Icon: SlidersIcon,
        title: 'Token Allowance Hub',
        subtitle: 'Budget Control & 1-Click Revoke',
        desc: 'Never grant unlimited token approvals. Choose explicit allowance caps (10k, 100k, 1M) or revoke any permission in one click.',
        badge: '1-CLICK REVOKE',
    },
] as const;

const SIMULATOR_PRESETS = [
    {
        id: 'sig',
        label: 'Session Auth (Zero Gas)',
        mode: 'Signature Mode',
        contract: 'Session v2 · SHA-256 Token',
        sendDelta: '0 ETH · 0 CHIPS',
        receiveDelta: 'Authenticated Seat Token',
        revertCheck: 'PASS · Zero-gas EIP-191 / Passkey check',
    },
    {
        id: 'budget',
        label: 'Ranked Budget (100k)',
        mode: 'Transaction Mode',
        contract: 'MatchPool Escrow (Verified)',
        sendDelta: '100,000 CHIPS Cap',
        receiveDelta: 'Multi-match instant entry',
        revertCheck: 'PASS · Dry-run RPC simulation OK',
    },
    {
        id: 'revoke',
        label: '1-Click Revoke (0 Cap)',
        mode: 'Transaction Mode',
        contract: 'CHIPS ERC-20 Allowance',
        sendDelta: '0 CHIPS Cap (Revoked)',
        receiveDelta: 'Allowance Reset to 0',
        revertCheck: 'SAFE · Spender permission cleared',
    },
] as const;

export default function LandingSecurityMatrix() {
    const [activePresetId, setActivePresetId] = useState<'sig' | 'budget' | 'revoke'>('budget');
    const preset = SIMULATOR_PRESETS.find((p) => p.id === activePresetId) || SIMULATOR_PRESETS[1];

    return (
        <section id="security" className="w-full max-w-7xl mx-auto px-6 py-10">
            <div id="fair-play" className="flex flex-col gap-2 max-w-2xl mb-8">
                <span className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent font-bold">
                    // SECURITY &amp; WALLET ARCHITECTURE
                </span>
                <h2 className="text-ludo-2xl font-extrabold uppercase tracking-tight text-ink-strong">
                    Audited Onchain Security. Pre-Flight Verified.
                </h2>
                <p className="text-ludo-sm text-ink-muted leading-relaxed">
                    Built on Base Sepolia (<code className="font-mono text-accent">84532</code>) with universal wallet simulation and zero custodial risk.
                </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
                {SECURITY_PILLARS.map((pillar) => {
                    const Icon = pillar.Icon;
                    return (
                        <div
                            key={pillar.title}
                            className="desktop-card p-5 flex flex-col justify-between gap-5"
                        >
                            <div className="flex flex-col gap-3.5">
                                <div className="flex items-center justify-between">
                                    <span className="w-8 h-8 rounded-lg bg-surface-recessed border border-line-soft flex items-center justify-center text-accent">
                                        <Icon className="w-4 h-4" active />
                                    </span>
                                    <span className="px-2 py-0.5 rounded text-ludo-xs font-mono font-semibold bg-surface-recessed text-accent border border-line-soft">
                                        {pillar.badge}
                                    </span>
                                </div>

                                <div>
                                    <h3 className="text-ludo-md font-bold uppercase tracking-wide text-ink-strong mb-1">
                                        {pillar.title}
                                    </h3>
                                    <span className="text-ludo-xs text-accent font-semibold block mb-1.5">
                                        {pillar.subtitle}
                                    </span>
                                    <p className="text-ludo-xs text-ink-muted leading-relaxed">
                                        {pillar.desc}
                                    </p>
                                </div>
                            </div>

                            <div className="pt-2.5 border-t border-line-soft flex items-center justify-between text-ludo-xs font-mono text-ink-faint">
                                <span>GATE</span>
                                <span className="text-positive">VERIFIED</span>
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="desktop-card p-6 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
                <div className="flex flex-col gap-2.5 max-w-md">
                    <span className="text-ludo-xs font-mono uppercase tracking-widest text-accent font-bold">
                        SignWaitModal · Pre-Flight Telemetry
                    </span>
                    <h3 className="text-ludo-lg font-bold uppercase tracking-wide text-ink-strong">
                        Preview Every Transaction Before Signing
                    </h3>
                    <p className="text-ludo-xs text-ink-muted leading-relaxed">
                        Every provider call passes through{' '}
                        <code className="font-mono text-accent">@3077/web3/txSimulator</code> before your wallet opens.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                        {SIMULATOR_PRESETS.map((p) => (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => setActivePresetId(p.id)}
                                className={`px-3 py-1.5 rounded-lg text-ludo-xs font-mono border cursor-pointer transition-colors ${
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

                <div className="w-full lg:w-[440px] p-4 rounded-xl bg-surface-recessed border border-line-strong font-mono text-ludo-xs flex flex-col gap-2">
                    <div className="flex items-center justify-between border-b border-line-soft pb-2">
                        <span className="text-accent font-bold uppercase">{preset.mode}</span>
                        <span className="px-2 py-0.5 rounded bg-surface-panel text-positive border border-line-soft">
                            {preset.contract}
                        </span>
                    </div>
                    <div className="flex items-center justify-between">
                        <span className="text-ink-faint">YOU SEND / CAP</span>
                        <span className="text-warn font-semibold">{preset.sendDelta}</span>
                    </div>
                    <div className="flex items-center justify-between">
                        <span className="text-ink-faint">OUTCOME / GRANT</span>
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
