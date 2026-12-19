"use client";

import React, { useEffect, useState } from 'react';
import { usePreferences } from '@/hooks/usePreferences';
import { prefersReducedMotion } from '@3077/client/motion';
import {
  PhoneLinkIcon,
  PlayArenaIcon,
  Theme3077Icon,
  ThemeDaybreakIcon,
  ThemeRetroIcon,
} from '../icons';
import { Ludo3077Emblem } from '../Ludo3077Logo';

interface LandingNavbarProps {
  onEnterArena: () => void;
  onOpenQrModal: () => void;
}

export default function LandingNavbar({ onEnterArena, onOpenQrModal }: LandingNavbarProps) {
  const { preferences, updatePreference } = usePreferences();
  const [pingMs, setPingMs] = useState<number | null>(null);

  useEffect(() => {
    const start = performance.now();
    fetch('/api/presence/online?limit=1', { signal: AbortSignal.timeout(4000) })
      .then((res) => {
        if (res.ok) setPingMs(Math.max(1, Math.round(performance.now() - start)));
      })
      .catch(() => {});
  }, []);

  const scrollToSection = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  const cycleTheme = () => {
    const nextTheme =
      preferences.theme === '3077'
        ? 'light'
        : preferences.theme === 'light'
          ? 'retro'
          : '3077';
    updatePreference('ludo-theme', nextTheme);
  };

  const themeLabel =
    preferences.theme === 'retro'
      ? 'Retro'
      : preferences.theme === 'light'
        ? 'Daybreak'
        : '3077';

  const ThemeIcon =
    preferences.theme === 'retro'
      ? ThemeRetroIcon
      : preferences.theme === 'light'
        ? ThemeDaybreakIcon
        : Theme3077Icon;

  return (
    <header className="sticky top-0 z-40 w-full px-6 lg:px-8 pt-4 pointer-events-none">
      <div className="pointer-events-auto max-w-7xl mx-auto px-5 h-14 rounded-2xl bg-surface-panel/80 backdrop-blur-2xl border border-line-soft shadow-lg flex items-center justify-between gap-6">
        {/* Left: Brand Mark + Network Status */}
        <div className="flex items-center gap-3.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <Ludo3077Emblem size="xs" showReticle={false} animatePips={false} />
            <span className="text-ludo-md font-extrabold uppercase tracking-widest text-ink-strong">
              LUDO <span className="text-accent">3077</span>
            </span>
          </div>

          <div className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-surface-recessed border border-line-soft text-ludo-xs font-mono text-ink-muted">
            <span className="w-1.5 h-1.5 rounded-full bg-positive" />
            <span>Base Sepolia</span>
            {pingMs !== null && (
              <span className="text-ink-faint tabular-nums">· {pingMs}ms</span>
            )}
          </div>
        </div>

        {/* Center: Clean Editorial Navigation */}
        <nav className="hidden lg:flex items-center gap-7 text-ludo-sm font-medium text-ink-muted">
          <a
            href="#modes"
            onClick={(e) => scrollToSection(e, 'modes')}
            className="hover:text-ink-strong transition-colors"
          >
            Game Modes
          </a>
          <a
            href="#sandbox"
            onClick={(e) => scrollToSection(e, 'sandbox')}
            className="hover:text-ink-strong transition-colors"
          >
            Engine Math
          </a>
          <a
            href="#security"
            onClick={(e) => scrollToSection(e, 'security')}
            className="hover:text-ink-strong transition-colors"
          >
            Security
          </a>
          <a
            href="#leaderboard"
            onClick={(e) => scrollToSection(e, 'leaderboard')}
            className="hover:text-ink-strong transition-colors"
          >
            Live Arena
          </a>
        </nav>

        {/* Right: Theme, Mobile Handoff & Primary Client Launch */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-press="tactile"
            onClick={cycleTheme}
            className="h-9 px-3 rounded-lg bg-surface-recessed border border-line-soft text-ludo-xs font-medium text-ink-muted hover:text-ink-strong hover:border-line-strong inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            title={`Switch theme (current: ${themeLabel})`}
          >
            <ThemeIcon className="w-3.5 h-3.5 text-accent" />
            <span>{themeLabel}</span>
          </button>

          <button
            type="button"
            data-press="tactile"
            onClick={onOpenQrModal}
            className="w-9 h-9 rounded-lg bg-surface-recessed border border-line-soft text-ink-muted hover:text-ink-strong hover:border-line-strong inline-flex items-center justify-center transition-colors cursor-pointer"
            title="Play on Mobile"
            aria-label="Open mobile QR code"
          >
            <PhoneLinkIcon className="w-4 h-4" />
          </button>

          <button
            type="button"
            data-press="hero"
            onClick={onEnterArena}
            className="h-9 px-4 rounded-lg bg-accent text-accent-ink text-ludo-sm font-bold inline-flex items-center gap-2 hover:brightness-105 transition-opacity cursor-pointer"
          >
            <PlayArenaIcon className="w-4 h-4" active />
            <span>Launch Client</span>
          </button>
        </div>
      </div>
    </header>
  );
}
