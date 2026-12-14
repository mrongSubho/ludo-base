"use client";

import React, { useState } from 'react';
import LandingNavbar from './LandingNavbar';
import LandingHero from './LandingHero';
import LandingTelemetryStrip from './LandingTelemetryStrip';
import LandingCombatModes from './LandingCombatModes';
import LandingRulesSandbox from './LandingRulesSandbox';
import LandingSecurityMatrix from './LandingSecurityMatrix';
import LandingArenaRadar from './LandingArenaRadar';
import LandingFooter from './LandingFooter';
import LandingQrModal from './LandingQrModal';
import { ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';

interface DesktopLandingPageProps {
  onEnterArena: (config?: ArenaLaunchConfig) => void;
  theme?: string;
  tokenStyle?: 'orb' | 'chess';
}

export default function DesktopLandingPage({
  onEnterArena,
  theme = '3077',
  tokenStyle = 'orb',
}: DesktopLandingPageProps) {
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);

  return (
    <div className="ludo-landing-viewport">
      <LandingNavbar
        onEnterArena={() => onEnterArena()}
        onOpenQrModal={() => setIsQrModalOpen(true)}
      />

      <main className="relative flex flex-col">
        <LandingHero
          onEnterArena={onEnterArena}
          onOpenQrModal={() => setIsQrModalOpen(true)}
          tokenStyle={tokenStyle}
          theme={theme}
        />

        <LandingTelemetryStrip />

        <LandingCombatModes onEnterArena={onEnterArena} />

        <LandingRulesSandbox onEnterArena={onEnterArena} />

        <LandingSecurityMatrix />

        <LandingArenaRadar onEnterArena={onEnterArena} />
      </main>

      <LandingFooter
        onEnterArena={onEnterArena}
        onOpenQrModal={() => setIsQrModalOpen(true)}
      />

      <LandingQrModal
        isOpen={isQrModalOpen}
        onClose={() => setIsQrModalOpen(false)}
      />
    </div>
  );
}
