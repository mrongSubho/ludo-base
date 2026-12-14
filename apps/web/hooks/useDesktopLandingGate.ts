"use client";

import { useEffect, useState, useCallback } from 'react';

export type DesktopArenaMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';

export interface ArenaLaunchConfig {
  matchType?: 2 | 4 | '1v1' | '2v2' | '4P';
  gameMode?: DesktopArenaMode;
  joinRoomCode?: string;
  spectateRoomCode?: string;
  startBotMatch?: boolean;
}

export interface DesktopLandingGateOptions {
  appState: 'dashboard' | 'game' | 'spectating';
  onApplyLaunchConfig?: (config: ArenaLaunchConfig) => void;
}

/**
 * useDesktopLandingGate — Desktop UI v2 entry router.
 *
 * Locked Decision 1:
 * Fresh desktop visits to `/` boot straight into the playable Desktop Client
 * (`showLanding = false` by default). The Overview showcase lives inside the
 * DesktopAppShell ('overview' rail tab) and only opens automatically if the
 * URL explicitly requests `?view=overview` while idle.
 */
export function useDesktopLandingGate({ appState, onApplyLaunchConfig }: DesktopLandingGateOptions) {
  const [showLanding, setShowLanding] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    setIsHydrated(true);
    if (typeof window === 'undefined') return;

    const isDesktop = window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches;
    if (!isDesktop || appState !== 'dashboard') {
      setShowLanding(false);
      return;
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'overview') {
      setShowLanding(true);
      return;
    }

    setShowLanding(false);
  }, [appState]);

  const enterArena = useCallback((config?: ArenaLaunchConfig) => {
    if (config && onApplyLaunchConfig) {
      onApplyLaunchConfig(config);
    }
    setShowLanding(false);
  }, [onApplyLaunchConfig]);

  const returnToLanding = useCallback(() => {
    setShowLanding(true);
  }, []);

  return {
    showLanding,
    isHydrated,
    enterArena,
    returnToLanding,
  };
}
