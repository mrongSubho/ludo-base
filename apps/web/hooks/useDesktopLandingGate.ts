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

const SESSION_ENTERED_KEY = 'ludo-3077-entered-client';

function shouldShowDesktopLanding(): boolean {
  if (typeof window === 'undefined') return false;
  const isDesktop = window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches;
  if (!isDesktop) return false;

  const params = new URLSearchParams(window.location.search);
  // Explicit request for landing / overview
  if (params.get('landing') === '1' || params.get('view') === 'landing') {
    return true;
  }

  // Deep-links into rooms, spectating, or direct client tabs bypass the landing page
  if (
    params.has('room') ||
    params.has('spectate') ||
    params.has('invite') ||
    params.has('tab') ||
    params.get('play') === '1' ||
    params.get('view') === 'overview'
  ) {
    return false;
  }

  try {
    if (window.sessionStorage.getItem(SESSION_ENTERED_KEY) === '1') {
      return false;
    }
  } catch {
    /* ignore restricted storage */
  }

  return true;
}

function syncLandingUrl(mode: 'landing' | 'client') {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (mode === 'landing') {
      url.searchParams.delete('play');
      url.searchParams.delete('tab');
      url.searchParams.delete('landing');
      url.searchParams.set('view', 'landing');
    } else {
      url.searchParams.delete('landing');
      if (url.searchParams.get('view') === 'landing') {
        url.searchParams.delete('view');
      }
      if (
        !url.searchParams.has('room') &&
        !url.searchParams.has('spectate') &&
        !url.searchParams.has('tab') &&
        url.searchParams.get('view') !== 'overview'
      ) {
        url.searchParams.set('play', '1');
      }
    }
    window.history.replaceState({ ludoState: mode === 'landing' ? 'landing' : 'active' }, '', url.toString());
  } catch {
    /* ignore restricted history environments */
  }
}

/**
 * useDesktopLandingGate — Desktop entry router.
 *
 * Fresh desktop visits to `/` present the dedicated Ludo 3077 Landing Page
 * (`showLanding = true`), while deep-links (`?room=`, `?spectate=`, `?play=1`)
 * jump straight into the playable Desktop Client. Once the player clicks
 * "Play in Browser" / "Launch Client", `enterArena` transitions into the
 * playable DesktopAppShell for the session; `returnToLanding` returns anytime
 * and keeps URL parameters predictable across reloads.
 */
export function useDesktopLandingGate({ appState, onApplyLaunchConfig }: DesktopLandingGateOptions) {
  const [showLanding, setShowLanding] = useState<boolean>(() =>
    appState === 'dashboard' ? shouldShowDesktopLanding() : false,
  );
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    setIsHydrated(true);
    if (appState !== 'dashboard') {
      setShowLanding(false);
      return;
    }
    setShowLanding(shouldShowDesktopLanding());
  }, [appState]);

  const enterArena = useCallback(
    (config?: ArenaLaunchConfig) => {
      try {
        window.sessionStorage.setItem(SESSION_ENTERED_KEY, '1');
      } catch {
        /* ignore */
      }
      syncLandingUrl('client');
      if (config && onApplyLaunchConfig) {
        onApplyLaunchConfig(config);
      }
      setShowLanding(false);
    },
    [onApplyLaunchConfig],
  );

  const returnToLanding = useCallback(() => {
    try {
      window.sessionStorage.removeItem(SESSION_ENTERED_KEY);
    } catch {
      /* ignore */
    }
    syncLandingUrl('landing');
    setShowLanding(true);
  }, []);

  return {
    showLanding,
    isHydrated,
    enterArena,
    returnToLanding,
  };
}
