'use client';

import React from 'react';
import { HudCornerTicks } from './HudPrimitives';
import { Ludo3077Emblem } from './Ludo3077Logo';

export const SplashScreen = () => (
    <div
        className="ludo-splash-scope fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-surface-page text-ink-strong overflow-hidden"
        style={{
            backgroundImage:
                'linear-gradient(color-mix(in srgb, var(--accent) 6%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--accent) 6%, transparent) 1px, transparent 1px), radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--accent) 14%, transparent) 0%, transparent 60%)',
            backgroundSize: '32px 32px, 32px 32px, 100% 100%',
        }}
    >
        <HudCornerTicks className="m-4" />

        <div className="flex flex-col items-center relative z-10 px-6">
            {/* Official 3077 Hatch-Dial Emblem + Orbiting Reticles */}
            <Ludo3077Emblem size="lg" showReticle className="mb-5" />

            <h1 className="text-4xl md:text-5xl font-extrabold tracking-wider mb-1.5 text-center uppercase">
                <span className="text-ink-strong">LUDO </span>
                <span className="text-accent">3077</span>
            </h1>
            <p className="font-mono text-accent font-bold tracking-[0.32em] uppercase text-ludo-xs mb-10 text-center">
                {'// THE ONCHAIN ARENA //'}
            </p>

            {/* Compositor-only segmented boot rail (scaleX, zero layout animation) */}
            <div className="w-64 flex flex-col gap-2">
                <div className="relative w-full h-1.5 bg-surface-recessed border border-line-strong rounded-sm overflow-hidden">
                    <div className="h-full w-full bg-accent shadow-[0_0_10px_color-mix(in_srgb,var(--accent)_70%,transparent)] animate-hud-boot-bar" />
                    <div
                        className="pointer-events-none absolute inset-0"
                        style={{
                            backgroundImage:
                                'repeating-linear-gradient(90deg, transparent, transparent 10px, color-mix(in srgb, var(--surface-page) 80%, transparent) 10px, color-mix(in srgb, var(--surface-page) 80%, transparent) 12px)',
                        }}
                    />
                </div>
                <div className="flex items-center justify-between font-mono text-ludo-xs tracking-[0.2em] uppercase text-ink-muted">
                    <span>INITIATING ARENA LINK</span>
                    <span className="text-accent">SYS.OK</span>
                </div>
            </div>
        </div>
    </div>
);
