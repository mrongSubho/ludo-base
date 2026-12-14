'use client';

import React from 'react';
import LandingCombatModes from '../landing/LandingCombatModes';
import LandingRulesSandbox from '../landing/LandingRulesSandbox';
import LandingSecurityMatrix from '../landing/LandingSecurityMatrix';
import { Button } from '../Button';
import { Ludo3077Emblem } from '../Ludo3077Logo';
import { PlayArenaIcon, SimBotIcon } from '../icons';
import type { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';

interface DesktopOverviewWorkspaceProps {
    onLaunchConfig: (config?: ArenaLaunchConfig) => void;
}

export function DesktopOverviewWorkspace({
    onLaunchConfig,
}: DesktopOverviewWorkspaceProps) {
    return (
        <div className="flex-1 min-h-0 w-full overflow-y-auto pb-12">
            {/* Compact Minimalist Hero Header */}
            <section className="w-full max-w-7xl mx-auto px-6 pt-8 pb-6">
                <div className="desktop-card p-7 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
                    <div className="flex items-start sm:items-center gap-5 max-w-2xl">
                        <Ludo3077Emblem size="md" showReticle />
                        <div className="flex flex-col gap-1.5">
                            <span className="text-ludo-xs font-mono uppercase tracking-[0.2em] text-accent font-bold">
                                // PROTOCOL OVERVIEW &amp; ENGINE GUIDE
                            </span>
                            <h1 className="text-ludo-2xl font-extrabold uppercase tracking-tight text-ink-strong">
                                Competitive Onchain Ludo on Base
                            </h1>
                            <p className="text-ludo-sm text-ink-muted leading-relaxed">
                                Authoritative Cloudflare Durable Object rooms, zero-gas Match Vault stakes, live spectator prediction pools, and deterministic rule verification.
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <Button
                            variant="primary"
                            size="md"
                            leftIcon={<PlayArenaIcon className="w-4 h-4" active />}
                            onClick={() => onLaunchConfig()}
                        >
                            Open Play Center
                        </Button>
                        <Button
                            variant="secondary"
                            size="md"
                            leftIcon={<SimBotIcon className="w-4 h-4 text-accent" />}
                            onClick={() => onLaunchConfig({ startBotMatch: true })}
                        >
                            Practice vs Bots
                        </Button>
                    </div>
                </div>
            </section>

            {/* 5 Combat Modes */}
            <LandingCombatModes onEnterArena={onLaunchConfig} />

            {/* Live Deterministic Engine Rules Sandbox */}
            <LandingRulesSandbox onEnterArena={onLaunchConfig} />

            {/* Onchain Security & Pre-Flight Simulation */}
            <LandingSecurityMatrix />
        </div>
    );
}

export default DesktopOverviewWorkspace;
