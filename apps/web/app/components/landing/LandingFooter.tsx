"use client";

import React from 'react';
import { Ludo3077Emblem } from '../Ludo3077Logo';
import { PhoneLinkIcon, PlayArenaIcon } from '../icons';
import type { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';

const CONTRACT_CHIPS = '0x323565f126B4c0628E101036A49567E1e03F543C';
const CONTRACT_MATCH_POOL = '0x81507f3C289b4f6D2140aF66E7C487a55F603099';

interface LandingFooterProps {
  onEnterArena?: (config?: ArenaLaunchConfig) => void;
  onOpenQrModal?: () => void;
}

export default function LandingFooter({
  onEnterArena,
  onOpenQrModal,
}: LandingFooterProps) {
  return (
    <footer className="w-full border-t border-line-soft mt-8">
      {/* Closing Call-to-Action Section */}
      {onEnterArena && (
        <div className="max-w-7xl mx-auto px-6 lg:px-8 py-16 lg:py-20">
          <div className="landing-card p-8 sm:p-12 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
            <div className="flex flex-col gap-2 max-w-xl">
              <span className="text-ludo-xs font-mono uppercase tracking-[0.18em] text-accent">
                Ready to Deploy
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-ink-strong">
                Step onto the board in seconds.
              </h2>
              <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
                Play free practice matches immediately with zero wallet setup, or connect on Base for ranked CHIPS stakes and squad tournaments.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onEnterArena()}
                className="h-11 px-6 rounded-[10px] bg-accent text-accent-ink text-ludo-sm font-bold inline-flex items-center gap-2 hover:brightness-105 transition-opacity cursor-pointer"
              >
                <PlayArenaIcon className="w-4 h-4" active />
                <span>Launch Desktop Client</span>
              </button>

              {onOpenQrModal && (
                <button
                  type="button"
                  onClick={onOpenQrModal}
                  className="h-11 px-5 rounded-[10px] bg-surface-recessed border border-line-soft hover:border-line-strong text-ink-strong text-ludo-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <PhoneLinkIcon className="w-4 h-4 text-accent" />
                  <span>Play on Mobile</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Minimalist Legal & Contract Footer */}
      <div className="bg-surface-panel/60 border-t border-line-soft py-10">
        <div className="max-w-7xl mx-auto px-6 lg:px-8 flex flex-col gap-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="flex items-center gap-3">
              <Ludo3077Emblem size="xs" showReticle={false} animatePips={false} />
              <div className="flex flex-col">
                <span className="text-ludo-md font-extrabold uppercase tracking-widest text-ink-strong">
                  LUDO <span className="text-accent">3077</span>
                </span>
                <span className="text-ludo-xs text-ink-muted">
                  Competitive onchain Ludo on Base.
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-ludo-xs font-medium text-ink-muted">
              <a href="/terms" className="hover:text-ink-strong transition-colors">
                Terms of Service
              </a>
              <a href="/privacy" className="hover:text-ink-strong transition-colors">
                Privacy Policy
              </a>
              <a href="/burn" className="hover:text-ink-strong transition-colors">
                Burn Ledger
              </a>
              <a
                href="https://sepolia.basescan.org"
                target="_blank"
                rel="noreferrer"
                className="hover:text-accent transition-colors"
              >
                BaseScan ↗
              </a>
            </div>
          </div>

          <div className="pt-6 border-t border-line-soft flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-ludo-xs text-ink-faint">
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>CHIPS: {CONTRACT_CHIPS.slice(0, 8)}…{CONTRACT_CHIPS.slice(-6)}</span>
              <span>·</span>
              <span>MatchPool: {CONTRACT_MATCH_POOL.slice(0, 8)}…{CONTRACT_MATCH_POOL.slice(-6)}</span>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-positive" />
              <span className="text-ink-muted">All Systems Operational</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
