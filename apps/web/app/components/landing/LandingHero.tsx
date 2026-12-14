"use client";

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';
import {
  EyeSpectateIcon,
  PhoneLinkIcon,
  PlayArenaIcon,
  SimBotIcon,
} from '../icons';

const DesktopArenaShowcase = dynamic(
  () => import('../desktop/DesktopArenaShowcase'),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-[420px] lg:h-[460px] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-accent/25 border-t-accent animate-spin" />
      </div>
    ),
  },
);

interface LandingHeroProps {
  onEnterArena: (config?: ArenaLaunchConfig) => void;
  onOpenQrModal: () => void;
  tokenStyle?: 'orb' | 'chess';
  theme?: string;
}

export default function LandingHero({
  onEnterArena,
  onOpenQrModal,
  tokenStyle = 'orb',
  theme = '3077',
}: LandingHeroProps) {
  const [roomCode, setRoomCode] = useState('');

  const handleQuickJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = roomCode.trim().replace(/^#/, '').toUpperCase();
    if (!cleanCode) return;
    onEnterArena({ joinRoomCode: cleanCode });
  };

  return (
    <section className="relative w-full max-w-7xl mx-auto px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
      {/* Left 6 Columns: Editorial Value Prop & Launch Actions */}
      <div className="lg:col-span-6 flex flex-col gap-7">
        {/* Quiet Status Pill */}
        <div className="inline-flex items-center gap-2.5 px-3 py-1 rounded-full bg-surface-recessed border border-line-soft w-fit text-ludo-xs font-mono text-ink-muted">
          <span className="w-1.5 h-1.5 rounded-full bg-accent" />
          <span>Season 01 · Live on Base</span>
        </div>

        {/* Clean Display Headline & Copy */}
        <div className="flex flex-col gap-4">
          <h1 className="text-4xl sm:text-5xl xl:text-6xl font-extrabold tracking-tight text-ink-strong leading-[1.06]">
            Tactical Ludo, built for{' '}
            <span className="text-accent">onchain competition.</span>
          </h1>
          <p className="text-base sm:text-lg text-ink-muted max-w-xl leading-relaxed">
            Five deterministic game engines powered by Cloudflare Durable Object rooms, zero-gas passkey sessions, and non-custodial CHIPS escrow pools.
          </p>
        </div>

        {/* Focused Primary & Secondary Actions */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-press="hero"
            onClick={() => onEnterArena()}
            className="h-12 px-6 rounded-[10px] bg-accent text-accent-ink text-ludo-md font-bold inline-flex items-center gap-2.5 hover:brightness-105 transition-opacity cursor-pointer"
          >
            <PlayArenaIcon className="w-4 h-4" active />
            <span>Play in Browser</span>
          </button>

          <button
            type="button"
            data-press="tactile"
            onClick={() => onEnterArena({ startBotMatch: true })}
            className="h-12 px-5 rounded-[10px] bg-surface-recessed hover:bg-surface-hover border border-line-soft hover:border-line-strong text-ink-strong text-ludo-md font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <SimBotIcon className="w-4 h-4 text-accent" />
            <span>Practice vs AI</span>
          </button>

          <button
            type="button"
            data-press="tactile"
            onClick={() => onEnterArena({ spectateRoomCode: 'ARENA-POWER-4P' })}
            className="h-12 px-4 rounded-[10px] text-ink-muted hover:text-ink-strong text-ludo-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <EyeSpectateIcon className="w-4 h-4 text-accent" />
            <span>Watch Live</span>
          </button>
        </div>

        {/* Quiet Inline Squad Invite Code + Mobile Handoff */}
        <div className="pt-4 border-t border-line-soft flex flex-wrap items-center justify-between gap-4 max-w-xl">
          <form
            onSubmit={handleQuickJoin}
            className="flex items-center p-1 rounded-[10px] bg-surface-recessed border border-line-soft focus-within:border-accent transition-colors"
          >
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="Enter Room Code"
              maxLength={12}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-44 h-8 px-2.5 bg-transparent focus:outline-none text-ludo-xs font-mono text-ink-strong placeholder:text-ink-faint"
            />
            <button
              type="submit"
              disabled={!roomCode.trim()}
              className="h-8 px-3 rounded-lg bg-surface-panel border border-line-soft hover:border-accent text-ludo-xs font-semibold text-ink-strong disabled:opacity-40 transition-colors cursor-pointer"
            >
              Enter
            </button>
          </form>

          <button
            type="button"
            onClick={onOpenQrModal}
            className="inline-flex items-center gap-1.5 text-ludo-xs text-ink-muted hover:text-ink-strong transition-colors cursor-pointer"
          >
            <PhoneLinkIcon className="w-3.5 h-3.5 text-accent" />
            <span>Mobile &amp; Base App</span>
          </button>
        </div>
      </div>

      {/* Right 6 Columns: Frameless Interactive 3D Exact 15×15 Power Arena */}
      <div className="lg:col-span-6 w-full">
        <DesktopArenaShowcase
          gameMode="power"
          matchType="4P"
          theme={theme}
          tokenStyle={tokenStyle}
          size="hero"
        />
      </div>
    </section>
  );
}
