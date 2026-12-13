/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- legacy types; tracked burn-down */
 
'use client';

import React, { useEffect, useState, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import WalletConnectCard from './components/WalletConnectCard';
import GameLobby, { type PendingRematchSearch } from './components/GameLobby';
import type { RematchResolutionPlan } from './components/Board';
import { useBroadcastData } from './components/ActivityFeed';
import { PanelErrorBoundary } from './components/PanelErrorBoundary';
const AudioDriver = dynamic(() => import('./components/AudioToggle'));
import NoticeStrip from './components/NoticeStrip';
import { SessionAuthBanner } from './components/SessionAuthBanner';
import { HeaderNavPanel, TokenIcon } from './components/HeaderNavPanel';
import { HudCornerTicks } from './components/HudPrimitives';
import { SplashScreen } from './components/SplashScreen';
import { StreamToggle } from './components/StreamToggle';
import { MatchStatusStrip } from './components/MatchStatusStrip';
import { QuitMatchDialog } from './components/QuitMatchDialog';
import { BootSequence } from './components/BootSequence';
import { BurnPanel } from './components/BurnPanel';
import { FooterNavPanel } from './components/FooterNavPanel';
import { ConnectionBadge } from './components/ConnectionBadge';
import LandscapeGuard from './components/LandscapeGuard';
import { useAppSession } from '../hooks/useAppSession';
import { useActiveMatchRejoin } from '@/hooks/useActiveMatchRejoin';
import { useSpectatorController } from '@/hooks/useSpectatorController';

// ─── Phase 3 loading diet: heavy/below-fold surfaces split into lazy chunks.
// First paint ships lobby + chrome only; board and panels load on demand. ──
const BoardLoader = () => (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 py-16">
        <div className="w-10 h-10 border-[3px] border-cyan-500/20 border-t-cyan-400 rounded-full animate-spin" />
        <span className="text-ludo-xs font-black text-white/40 uppercase tracking-[0.3em]">Entering arena</span>
    </div>
);
const Board = dynamic(() => import('./components/Board'), {
    loading: () => <BoardLoader />,
});
import { derivePoolId, matchPoolAddress } from '@3077/web3/chips';
import { DEFAULT_CHAIN_ID, parseChainId } from '@3077/web3/chains';
const SettingsPanel = dynamic(() => import('./components/SettingsPanel').then(m => m.SettingsPanel));
const WalletPanel = dynamic(() => import('./components/WalletPanel'));
const UserProfilePanel = dynamic(() => import('./components/UserProfilePanel'));
const FriendsPanel = dynamic(() => import('./components/FriendsPanel'));
// REA-27: the never-rendered dynamic Leaderboard import lived here.
// RankingsPanel (already imported statically via the dashboard layer) is the
// live surface; a second lazy copy only doubled the chunk graph.
const RankingsPanel = dynamic(() => import('./components/RankingsPanel'));
const ArenaPanel = dynamic(() => import('./components/ArenaPanel'));
const MissionPanel = dynamic(() => import('./components/MissionPanel'));
const MarketplacePanel = dynamic(() => import('./components/MarketplacePanel'));
const MessagesPanel = dynamic(() => import('./components/MessagesPanel'));
const ClanPanel = dynamic(() => import('./components/ClanPanel').then(m => m.ClanPanel));
const PublicProfileModal = dynamic(() => import('./components/PublicProfileModal'));
const SpectatorHUD = dynamic(() => import('./components/SpectatorHUD').then(m => m.SpectatorHUD));
const HostMigrationPanel = dynamic(() => import('./components/HostMigrationPanel').then(m => m.HostMigrationPanel));
const DesktopLandingPage = dynamic(() => import('./components/landing/DesktopLandingPage'), { ssr: false });
import DesktopLobbyHub from './components/desktop/DesktopLobbyHub';
import { useDesktopLandingGate, type ArenaLaunchConfig } from '@/hooks/useDesktopLandingGate';
import { usePreferences } from '@/hooks/usePreferences';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { useAccount, useDisconnect, useSignMessage } from 'wagmi';
import { useWalletMode } from '@/hooks/useWalletMode';
import { showAuthPrompt } from '@/hooks/useAuthPrompt';
import { ThinkingOrb } from './components/ThinkingOrb';
import { useTeamUp } from '@/hooks/useTeamUp';
import PresenceManager from './components/PresenceManager';
import { assignCornersForShape, shufflePlayers, CORNER_TO_POSITION } from '@3077/engine/boardLayout';
import { Player } from '@/hooks/useGameEngine';
import { calculateLevel, getProgression } from '@3077/engine/progression';
import { GuestWallProvider } from '@/hooks/GuestWallContext';
import { enterGuest } from '@3077/client/guest';
import { hasOnboarded } from '@3077/client/onboarding';
import { FirstRunSetupPanel } from './components/FirstRunSetupPanel';
import { useSpectatorSync } from '@/hooks/useSpectatorSync';
import { useSpectatorPresence } from '@/hooks/useSpectatorPresence';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import { getDemoExhibitionByRoomCode } from '@3077/protocol/arena/demoArenas';
import type { ArenaDirectoryRoom } from '@3077/protocol/arena/types';
import { buildStreamMessage } from '@3077/protocol/matchProof';
import { isSeatPermanentlyLocked } from '@3077/engine/afkPolicy';
import { isTop2PodiumMode } from '@3077/engine/core';
import { clearActiveOnlineMatch, clearOfflineMatchSnapshot } from '@3077/client/activeMatchStorage';
import { RejoinMatchModal } from './components/RejoinMatchModal';
import { useToast } from './components/Toast';

// ─── User Profile Dashboard (slides in from right) ───────────────────────────

type AppState = 'dashboard' | 'game' | 'spectating';
type Tab = 'profile' | 'friends' | 'leaderboard' | 'clan' | 'mission' | 'arena' | 'marketplace' | 'settings' | 'messages' | 'wallet' | null;

/** Short brand dwell for the splash sweep; measured from hydration, never from navigation start. */
const SPLASH_MIN_DWELL_MS = 600;
/** Hard safety timeout so splash never hangs indefinitely if providers stall. */
const SPLASH_MAX_TIMEOUT_MS = 2500;

import { ArenaProviders } from './components/ArenaProviders';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useGameData } from '@/hooks/GameDataContext';
import { useNotifications } from '@/hooks/useNotifications';
import { prefersReducedMotion } from '@3077/client/motion';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';

export default function Page() {
  return (
    <ArenaProviders>
      <ArenaPageContent />
    </ArenaProviders>
  );
}

function ArenaPageContent() {
  const [appState, setAppState] = useState<AppState>('dashboard');
  const [activeTab, setActiveTab] = useState<Tab>(null);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [showQuitWarning, setShowQuitWarning] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [matchStatusReveal, setMatchStatusReveal] = useState(0);
  const [selectedProfileAddress, setSelectedProfileAddress] = useState<string | null>(null);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [arenaInitialTab, setArenaInitialTab] = useState<'arena' | 'comms'>('arena');
  const broadcastData = useBroadcastData();
  const { profile, address, isConnected, displayName: finalName, isGuest, isSessionChecking } = useCurrentUser();
  // Needed to prove the canonical host to /api/match/start (SEC-06). Best-effort:
  // offline/bot games still post the anonymous marker and are simply not settleable.
  const { ensureAppSession, peekAppSession } = useAppSession();
  const walletMode = useWalletMode();

  // Auto-bootstrap SIWE session on boot for CDP in-game wallets with autoSign
  useEffect(() => {
    if (address && !isGuest && walletMode === 'ingame' && !peekAppSession()) {
      void ensureAppSession({ context: 'general' }).catch(() => null);
    }
  }, [address, isGuest, walletMode, peekAppSession, ensureAppSession]);
  const { signMessageAsync } = useSignMessage();
  // DM unread badge reads the same GameData store the panel writes, so it
  // cleans the instant a thread opens (no second source of truth).
  const { totalUnreadCount } = useGameData();
  const prevUnreadRef = useRef<number | null>(null);
  useEffect(() => {
    if (prevUnreadRef.current !== null && totalUnreadCount > prevUnreadRef.current) {
      getSoundEngine().play('dm_received');
    }
    prevUnreadRef.current = totalUnreadCount;
  }, [totalUnreadCount]);
  const { notifCount } = useNotifications();
  const toast = useToast();
  const { gameState, broadcastAction, broadcastSocial, updateGameState, isHost, isLobbyConnected, participants, lobbyState, leaveGame, roomId, matchConnectionStatus, hasAuthoritativeSnapshot, connectRoom, allowOpenJoins, roomAuthority, roomStatus, sendRoomIntent, startLobbyMatch, roomPhase } = useTeamUp();

  // NET-07: the HOST_ELECT handshake's authority layer. The panel asks this to
  // elect; the answer must be a seat that can prove it holds the current
  // board (a verified snapshot). A candidate without one is refused by
  // returning null — which is what stops a presence-only client from
  // electing itself during a host outage. The match FSM's HOST_ELECT event
  // is fired by TeamUpContext when the elected compute host actually changes.
  const handleHostElect = useCallback(async (): Promise<string | null> => {
    if (matchConnectionStatus !== 'connected' || !gameState?.isStarted) return null;
    if (!hasAuthoritativeSnapshot) return null;
    const seated = Object.values(participants || {}).filter(p => !String(p.address || '').startsWith('bot-'));
    if (seated.length === 0) return null;
    // Seat order is deterministic (TeamUp seating), so the candidate does not
    // depend on anyone's clock. The first seated wallet with a verified
    // snapshot takes the seat.
    const elected = seated[0]?.address;
    return elected ? String(elected).toLowerCase() : null;
  }, [matchConnectionStatus, gameState?.isStarted, hasAuthoritativeSnapshot, participants]);

  const _finalAvatar = profile?.avatar_url || null;

  // Match Configuration State (Synced with GameLobby)
  const [selectedMode, setSelectedMode] = useState<'classic' | 'power' | 'quicky' | 'snakes' | 'ctf'>('power');
  const [playerCount, setPlayerCount] = useState<'1v1' | '2v2' | '4P'>('1v1');
  const [betAmount, setBetAmount] = useState<number>(0);
  const [isBotMatch, setIsBotMatch] = useState(false);
  const [botDifficulty, setBotDifficulty] = useState<import('@3077/engine/types').BotDifficulty>('pro');
  const [boardSeed, setBoardSeed] = useState<{ players: Player[]; colorCorner: any; isBotMatch: boolean } | null>(null);
  const [boardInstanceKey, setBoardInstanceKey] = useState(0);
  const [pendingRematchSearch, setPendingRematchSearch] = useState<PendingRematchSearch | null>(null);
  // First-run setup (per device): theme + tokens before the lobby.
  const [onboarded, setOnboarded] = useState<boolean>(() => hasOnboarded());

  const progression = getProgression(profile?.lxp || 0, profile?.rxp || 0);
  const { level, tier } = progression;
  const prevLevelRef = useRef(level);
  const milestoneRef = useRef<number | null>(null);

  useEffect(() => {
    if (level > prevLevelRef.current) {
      prevLevelRef.current = level;
      getSoundEngine().play('level_up');

      // Reduced motion: no level-up particles (CSS_LAYOUT_ANIMATION_PLAN §3.4).
      if (prefersReducedMotion()) return;

      void import('canvas-confetti').then(({ default: confetti }) => {
        // §3.3: confetti capped at 1.5s, single loop, auto-disposed.
        const duration = 1.5 * 1000;
        const end = Date.now() + duration;
        const colors = ['#00E5FF', '#10b981', '#f59e0b', '#ef4444', '#a855f7', '#ffffff'];
        (function frame() {
          confetti({
            particleCount: 30,
            spread: 100,
            origin: { x: 0.5, y: 0.6 },
            colors: colors.slice(0, Math.floor(Math.random() * colors.length) + 2),
            gravity: 0.6,
            scalar: 1.2,
          });
          if (Date.now() < end) requestAnimationFrame(frame);
        })();

        if (level % 5 === 0 && level !== milestoneRef.current) {
          milestoneRef.current = level;
          setTimeout(() => {
            confetti({ particleCount: 80, spread: 120, origin: { x: 0.5, y: 0.5 }, colors: ['#f59e0b', '#00E5FF', '#ffffff'], scalar: 1.5 });
          }, 400);
        }
      }).catch((error: unknown) => {
        console.error('Unable to load level-up celebration:', error);
      });
    }
  }, [level]);

  // ─── Spectator mode & demo exhibition sync ───────
  const {
    spectatingRoomCode,
    setSpectatingRoomCode,
    spectatorMatchId,
    spectatorGameState,
    activeBetWindow,
    spectatorConnected,
    spectatorCount,
    handleWatchMatch,
    handleLeaveSpectating,
  } = useSpectatorController({
    appState,
    address,
    ensureAppSession,
    peekAppSession,
    setAppState,
  });

  // Screen stays on while playing, spectating, reading DMs or watching the
  // live broadcast feed; released everywhere else.
  useScreenWakeLock(appState === 'game' || appState === 'spectating' || activeTab === 'messages' || activeTab === 'arena' || broadcastOpen);

  // Read-only spectator count for the match we're PLAYING (no wallet passed,
  // so we never track ourselves into the count — players just observe it).
  const { spectatorCount: liveSpectators } = useSpectatorPresence(
    appState === 'game' ? (lobbyState?.roomCode ?? null) : null
  );

  const [reducedMotion, setReducedMotion] = useState(false);
  const [minDwellPassed, setMinDwellPassed] = useState(false);
  const [maxTimeoutPassed, setMaxTimeoutPassed] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setReducedMotion(true);
    }
  }, []);

  useEffect(() => {
    if (!reducedMotion) return;
    let alive = true;
    const dwellTimer = setTimeout(() => {
      if (alive) setMinDwellPassed(true);
    }, SPLASH_MIN_DWELL_MS);

    const maxTimer = setTimeout(() => {
      if (alive) setMaxTimeoutPassed(true);
    }, SPLASH_MAX_TIMEOUT_MS);

    return () => {
      alive = false;
      clearTimeout(dwellTimer);
      clearTimeout(maxTimer);
    };
  }, [reducedMotion]);

  useEffect(() => {
    if (!reducedMotion) return;
    // Fail-safe timeout ensures the app never hangs on splash indefinitely
    if (maxTimeoutPassed) {
      setShowSplash(false);
      return;
    }

    // Keep splash screen visible while credentials / session are actively being restored,
    // so the sign-in modal never flashes before transitioning into the lobby.
    if (minDwellPassed && !isSessionChecking) {
      setShowSplash(false);
    }
  }, [reducedMotion, minDwellPassed, isSessionChecking, maxTimeoutPassed]);

  // Sync state to ref for back-button hardware popstate interceptor
  const stateRef = useRef({ activeTab, appState, showQuitWarning });
  useEffect(() => {
    stateRef.current = { activeTab, appState, showQuitWarning };
  }, [activeTab, appState, showQuitWarning]);

  useEffect(() => {
    // Push an initial history state so the hardware back button has something to pop instead of leaving the PWA
    window.history.pushState({ ludoState: 'active' }, '', window.location.href);

    const handlePopState = (_e: PopStateEvent) => {
      // Re-push state so the next back press is also intercepted
      window.history.pushState({ ludoState: 'active' }, '', window.location.href);

      const current = stateRef.current;

      if (current.activeTab !== null) {
        // Drawer is open -> natively close it
        setActiveTab(null);
      } else if (current.appState === 'game') {
        // In a game -> Prompt exit confirmation instead of leaving instantly
        if (!current.showQuitWarning) {
          setShowQuitWarning(true);
        } else {
          setShowQuitWarning(false);
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // --- TeamUp Game Start Sync ---
  useEffect(() => {
    if (lobbyState?.lifecycleStatus === 'forming' && !gameState?.isStarted) return;
    // A match is started if either the game engine says so OR the lobby status is 'playing'
    // This provides a robust recovery path if the primary START_GAME action is missed.
    const isActuallyStarted = gameState?.isStarted || lobbyState?.status === 'playing';

    if (isActuallyStarted && appState !== 'game') {
      console.log('🏁 TRANSITIONING TO GAME! (isStarted:', gameState?.isStarted, 'lobbyStatus:', lobbyState?.status, ')');

      // MM-15: a guest must never reach the board without the host's roster.
      const roster = gameState?.initialBoardConfig?.players;
      const cc = gameState?.initialBoardConfig?.colorCorner;
      if (!isHost) {
        if (!Array.isArray(roster) || roster.length === 0) {
          console.warn('⏳ [Page] guest start pending — waiting for the host roster before mounting the board');
          return;
        }
        setBoardSeed({
          players: roster,
          colorCorner: cc,
          isBotMatch: false,
        });
      } else {
        const activeMatchId = gameState?.matchId;
        const hasRoomMatchId = Boolean(
          activeMatchId &&
          activeMatchId !== 'local' &&
          !activeMatchId.startsWith('local-'),
        );
        if (hasRoomMatchId && gameState?.isBotMatch !== true && !hasAuthoritativeSnapshot) {
          return;
        }
        if (Array.isArray(roster) && roster.length > 0 && cc) {
          setBoardSeed({ players: roster, colorCorner: cc, isBotMatch: false });
        } else if (hasRoomMatchId && gameState?.isBotMatch !== true) {
          return;
        }
      }

      // 🔧 SYNC FIX: If we are joining a game as a Guest, reset local isBotMatch
      // based on the authoritative Host broadcast.
      if (!isHost && gameState?.isBotMatch !== undefined) {
        setIsBotMatch(gameState.isBotMatch);
      }

      setAppState('game');
    }
  }, [gameState?.isStarted, gameState?.isBotMatch, gameState?.initialBoardConfig, gameState?.matchId, lobbyState?.status, appState, isHost, hasAuthoritativeSnapshot]);

  const closeTab = () => setActiveTab(null);
  const [burnOpen, setBurnOpen] = useState(false);
  const toggle = (tab: Tab) => setActiveTab(prev => prev === tab ? null : tab);

  // Clear persisted active match ID once a match concludes.
  useEffect(() => {
    if (gameState?.matchId && (gameState?.winner || gameState?.abortReason)) {
      clearActiveOnlineMatch(gameState.matchId);
    }
  }, [gameState?.matchId, gameState?.winner, gameState?.abortReason]);

  const {
    pendingRejoinMatch,
    resumedOfflineState,
    setResumedOfflineState,
    handleRejoinActiveMatch,
    handleDismissKickedModal,
    handleExitActiveMatch,
  } = useActiveMatchRejoin({
    isConnected,
    onboarded,
    isGuest,
    appState,
    address,
    peekAppSession,
    connectRoom,
    toast,
    setSelectedMode,
    setPlayerCount,
    setIsBotMatch,
    setBotDifficulty,
    setBoardSeed,
    setBoardInstanceKey,
    setAppState,
  });

  // REA-16: re-check whenever identity flips — wallet connect, disconnect, OR
  // guest mode. The old effect fired only on `isConnected`, so a returning guest
  // (local storage already completed onboarding) was shown the setup again when
  // the flag for the current identity said otherwise, and a fresh guest never got
  // it. `isGuest` comes from the same identity source, so both paths re-resolve.
  useEffect(() => {
    setOnboarded(hasOnboarded());
  }, [isConnected, isGuest]);

   // REA-24: useCallback so memoized panels receiving these handlers (lobby,
   // arena, board chrome) don't re-render on every unrelated Page render.
   const handlePlayNow = useCallback(async (isBotOverride?: boolean, shapeOverride?: '1v1' | '2v2' | '4P') => {
    const effectiveIsBotMatch = isBotOverride ?? isBotMatch;
    let resolvedMatchId = gameState?.matchId || lobbyState?.matchId;

    if (!effectiveIsBotMatch && lobbyState?.matchId && (lobbyState.lifecycleStatus === 'forming' || roomPhase === 'forming')) {
      const started = await startLobbyMatch();
      if (!started.ok) {
        toast(started.error || 'Could not start match yet.', 'error');
        return;
      }
      resolvedMatchId = started.matchId || lobbyState.matchId;
    }

    if (!effectiveIsBotMatch && !resolvedMatchId && isLobbyConnected && isHost && lobbyState) {
      try {
        const myWallet = address?.toLowerCase();
        const sid = peekAppSession() || (myWallet ? await ensureAppSession() : null);
        const slotWallets = (lobbyState.slots || [])
          .map(s => s.playerId?.trim().toLowerCase())
          .filter((w): w is string => Boolean(w && /^0x[a-f0-9]{40}$/i.test(w)));
        const orderedParticipants = myWallet
          ? [myWallet, ...slotWallets.filter(w => w !== myWallet)]
          : slotWallets.length > 0
            ? slotWallets
            : ['anonymous'];
        const res = await fetch('/api/match/start', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(sid ? { Authorization: `Bearer ${sid}`, 'x-session-id': sid } : {}),
          },
          body: JSON.stringify({
            roomCode: lobbyState.roomCode || roomId,
            gameMode: lobbyState.gameMode || selectedMode,
            matchShape: lobbyState.matchType || playerCount,
            participants: orderedParticipants,
            walletAddress: myWallet,
            sessionId: sid,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && typeof data.matchId === 'string') {
          resolvedMatchId = data.matchId;
          updateGameState({ matchId: resolvedMatchId, isStarted: true });
        } else {
          toast((data as { error?: string })?.error || 'Could not start networked match room. Please retry.', 'error');
          return;
        }
      } catch (err) {
        console.error('❌ [Page] Custom lobby /api/match/start failed:', err);
        toast('Could not start networked match room. Please retry.', 'error');
        return;
      }
    }

    if (!effectiveIsBotMatch && isLobbyConnected && (!resolvedMatchId || resolvedMatchId === 'local' || resolvedMatchId.startsWith('local-'))) {
      toast('Waiting for authoritative networked match ID — please retry.', 'error');
      return;
    }

    const currentMatchId = resolvedMatchId;
    const isLocalMatch =
      effectiveIsBotMatch ||
      !currentMatchId ||
      currentMatchId === 'local' ||
      currentMatchId.startsWith('local-');

    if (isLocalMatch) {
      // ── ARM 1: OFFLINE / BOT / LOCAL MATCH ──
      const effectiveMatchType = shapeOverride ?? playerCount;
      const cc = assignCornersForShape(effectiveMatchType, selectedMode);
      let players = shufflePlayers(effectiveMatchType, effectiveIsBotMatch, cc) as Player[];

      const myAddr = address?.toLowerCase();
      if (myAddr && effectiveIsBotMatch) {
        const profileData = participants[myAddr];
        players = players.map(p => {
          if (p && !p.isAi && !p.walletAddress) {
            return {
              ...p,
              walletAddress: myAddr,
              name: finalName || profileData?.username || 'You',
              avatar: profileData?.avatar_url || profile?.avatar_url || p.avatar
            } as Player;
          }
          return p;
        });
      }

      clearOfflineMatchSnapshot();
      setResumedOfflineState(null);
      setBoardSeed({ players, colorCorner: cc, isBotMatch: effectiveIsBotMatch });
      setAppState('game');
      return;
    }

    // ── ARM 2: NETWORKED MATCH (Server room DO is sole authority) ──
    const roster = gameState?.initialBoardConfig?.players;
    const cc = gameState?.initialBoardConfig?.colorCorner;
    if (Array.isArray(roster) && roster.length > 0 && cc) {
      setBoardSeed({ players: roster, colorCorner: cc, isBotMatch: false });
      setAppState('game');
    }
    connectRoom(currentMatchId);
  }, [isBotMatch, gameState?.matchId, gameState?.initialBoardConfig, isLobbyConnected, isHost, lobbyState, roomId, selectedMode, playerCount, address, peekAppSession, ensureAppSession, updateGameState, broadcastAction, participants, finalName, setBoardSeed, setAppState, connectRoom, toast]);

  const myColorForExit = React.useMemo(() => {
    const players = gameState?.initialBoardConfig?.players;
    if (!Array.isArray(players)) return undefined;
    const lower = address?.toLowerCase();
    return (
      players.find((p) => lower && p.walletAddress?.toLowerCase() === lower) ||
      players.find((p) => !p.isAi)
    )?.color;
  }, [gameState?.initialBoardConfig?.players, address]);

  const mySeatAlreadyLocked = Boolean(
    myColorForExit && isSeatPermanentlyLocked(gameState?.afkStats?.[myColorForExit]),
  );
  const mySeatAlreadyPlacedTop2 = Boolean(
    myColorForExit &&
      isTop2PodiumMode(playerCount, selectedMode, gameState?.boardVariant) &&
      Array.isArray(gameState?.winners) &&
      gameState.winners.includes(myColorForExit),
  );

  const handleInspectKickedMatchInLiveArena = useCallback(() => {
    const targetRoom = lobbyState?.roomCode || roomId || gameState?.matchId;
    leaveGame();
    setBoardSeed(null);
    if (targetRoom) {
      void handleWatchMatch(targetRoom);
    } else {
      setAppState('dashboard');
    }
  }, [lobbyState?.roomCode, roomId, gameState?.matchId, leaveGame, handleWatchMatch]);

  const handleBackToSubMenu = useCallback(async () => {
    if (
      roomAuthority &&
      gameState?.isStarted &&
      !gameState?.winner &&
      !gameState?.abortReason &&
      !mySeatAlreadyLocked
    ) {
      try {
        await Promise.race([
          sendRoomIntent('CMD_LEAVE_MATCH', {}),
          new Promise((r) => setTimeout(r, 1500)),
        ]);
      } catch {
        // Explicit forfeit is best-effort before dropping local room socket.
      }
    }

    // Host leaving a live stream should drop the Live Arena row when not already replaced by stealth AI.
    if (isHost && !mySeatAlreadyLocked && !mySeatAlreadyPlacedTop2 && gameState?.matchId && lobbyState?.roomCode) {
      try {
        const issuedAt = new Date().toISOString();
        const hostAddress = String(address || '').toLowerCase();
        const message = buildStreamMessage({
          matchId: String(gameState.matchId),
          roomCode: String(lobbyState.roomCode),
          hostAddress,
          enabled: false,
          issuedAt,
        });
        let hidePrompt: (() => void) | undefined;
        try {
          hidePrompt = showAuthPrompt({
            context: 'social',
            title: 'END LIVE STREAM',
            badgeText: 'Awaiting Signature',
            statusText: 'Sign to close the match spectator broadcast before leaving.',
            explanationText: 'Zero gas fee. Authenticates host match stream closure.',
          });
          const signature = await signMessageAsync({
            account: hostAddress as `0x${string}`,
            message,
          });
          await fetch('/api/match/stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              matchId: gameState.matchId,
              roomCode: lobbyState.roomCode,
              hostAddress,
              enabled: false,
              issuedAt,
              message,
              signature,
            }),
          });
        } finally {
          hidePrompt?.();
        }
      } catch {
        // Stream cleanup is best-effort; leaving the local game must continue.
      }
    }
    leaveGame();
    clearOfflineMatchSnapshot();
    setResumedOfflineState(null);
    setBoardSeed(null);
    setAppState('dashboard');
  }, [isHost, mySeatAlreadyLocked, mySeatAlreadyPlacedTop2, roomAuthority, sendRoomIntent, gameState, lobbyState, address, signMessageAsync, leaveGame]);

  const handleBoardRematchResolved = useCallback(async (plan: RematchResolutionPlan) => {
    const myWallet = address?.toLowerCase() || '';

    const enterQuickSearch = (mode: 'solo' | 'hybrid', hybridCode?: string, slotsNeeded = plan.slotsNeeded) => {
      if (mode === 'solo') leaveGame();
      setBoardSeed(null);
      setSelectedMode(plan.gameMode);
      setPlayerCount(plan.playerCount);
      setBetAmount(plan.wager);
      setIsBotMatch(false);
      setAppState('dashboard');
      setPendingRematchSearch({
        id: Date.now(),
        mode,
        gameMode: plan.gameMode,
        matchType: plan.playerCount,
        wager: plan.wager,
        roomCode: hybridCode,
        slotsNeeded,
      });
    };

    if (plan.action === 'rematch_all') {
      if (plan.startedMatchId) {
        setBoardSeed(null);
        connectRoom(plan.startedMatchId);
        setBoardInstanceKey((k) => k + 1);
        return;
      }

      const sortedWallets = [...plan.acceptedWallets].sort();
      const iAmStarter = isHost || (!lobbyState && myWallet && sortedWallets[0] === myWallet);

      if (plan.wager === 0 && iAmStarter) {
        try {
          const sid = peekAppSession() || (myWallet ? await ensureAppSession() : null);
          const orderedParticipants = myWallet
            ? [myWallet, ...plan.acceptedWallets.filter((w) => w !== myWallet)]
            : plan.acceptedWallets.length > 0
              ? plan.acceptedWallets
              : ['anonymous'];
          const code = `RM-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
          const res = await fetch('/api/match/start', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(sid ? { Authorization: `Bearer ${sid}`, 'x-session-id': sid } : {}),
            },
            body: JSON.stringify({
              roomCode: code,
              gameMode: plan.gameMode,
              matchShape: plan.playerCount,
              participants: orderedParticipants,
              walletAddress: myWallet,
              sessionId: sid,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && typeof data.matchId === 'string') {
            const mySeatColor =
              gameState?.initialBoardConfig?.players?.find(
                (p) => p.walletAddress?.toLowerCase() === myWallet,
              )?.color || 'green';
            broadcastSocial('REMATCH', {
              kind: 'started',
              proposalId: plan.proposalId,
              matchId: gameState?.matchId,
              newMatchId: data.matchId,
              color: mySeatColor,
              wallet: myWallet,
              t: Date.now(),
            });
            updateGameState({
              matchId: data.matchId,
              isStarted: true,
              winner: null,
              winners: [],
            });
            setBoardSeed(null);
            connectRoom(data.matchId);
            setBoardInstanceKey((k) => k + 1);
            return;
          }
        } catch (err) {
          console.error('❌ [Page] Rematch /api/match/start failed:', err);
        }
        enterQuickSearch('solo');
        return;
      }

      if (plan.wager > 0) {
        // Paid pool tables re-run matchmaking / vault check with same mode & entry fee
        enterQuickSearch('solo');
      }
      return;
    }

    if (plan.action === 'hybrid_quick_search' && isHost && lobbyState) {
      const acceptedSet = new Set(plan.acceptedWallets.map((w) => w.toLowerCase()));
      const updatedSlots = (lobbyState.slots || []).map((s) =>
        s.playerId && acceptedSet.has(s.playerId.toLowerCase())
          ? s
          : {
              ...s,
              status: 'empty' as const,
              playerId: undefined,
              playerName: undefined,
              playerAvatar: undefined,
              peerId: undefined,
            },
      );
      allowOpenJoins();
      enterQuickSearch('hybrid', lobbyState.roomCode || roomId || undefined, plan.slotsNeeded);
      return;
    }

    enterQuickSearch('solo');
  }, [
    address,
    isHost,
    lobbyState,
    roomId,
    gameState?.matchId,
    gameState?.initialBoardConfig,
    peekAppSession,
    ensureAppSession,
    broadcastSocial,
    updateGameState,
    connectRoom,
    allowOpenJoins,
    leaveGame,
  ]);

  const onStartGame = useCallback((isBot?: boolean, difficulty: import('@3077/engine/types').BotDifficulty = 'pro') => {
    setIsBotMatch(!!isBot);
    setBotDifficulty(difficulty);
    handlePlayNow(!!isBot);
  }, [handlePlayNow]);

  const handleJoinDemoMatch = useCallback((room: ArenaDirectoryRoom) => {
    setSelectedMode(room.gameMode);
    setPlayerCount(room.matchShape);
    setIsBotMatch(true);
    setBotDifficulty('pro');
    void handlePlayNow(true, room.matchShape);
  }, [handlePlayNow]);

  const [lobbyRevealing, setLobbyRevealing] = useState(false);

  const handleRevealLobby = useCallback(() => {
    setLobbyRevealing(true);
  }, []);

  const handleBootComplete = useCallback(() => {
    setShowSplash(false);
    setLobbyRevealing(true);
  }, []);

  const { preferences } = usePreferences();
  const isDesktop = useIsDesktop();
  const [pendingLaunchAction, setPendingLaunchAction] = useState<{
    startBotMatch?: boolean;
    spectateRoomCode?: string;
  } | null>(null);

  const handleApplyLaunchConfig = useCallback((config: ArenaLaunchConfig) => {
    if (config.gameMode) {
      setSelectedMode(config.gameMode);
    }
    if (config.matchType) {
      setPlayerCount(config.matchType === '2v2' ? '2v2' : config.matchType === 4 ? '4P' : '1v1');
    }
    if (config.joinRoomCode && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('room', config.joinRoomCode);
      window.history.replaceState({}, '', url.toString());
    }
    if (config.spectateRoomCode) {
      if (isConnected && onboarded) {
        void handleWatchMatch(config.spectateRoomCode);
      } else {
        setPendingLaunchAction({ spectateRoomCode: config.spectateRoomCode });
      }
      return;
    }
    if (config.startBotMatch) {
      if (isConnected && onboarded) {
        onStartGame(true);
      } else {
        setPendingLaunchAction({ startBotMatch: true });
      }
    }
  }, [isConnected, onboarded, onStartGame, handleWatchMatch]);

  useEffect(() => {
    if (!pendingLaunchAction || !isConnected || !onboarded) return;
    const action = pendingLaunchAction;
    setPendingLaunchAction(null);
    if (action.spectateRoomCode) {
      void handleWatchMatch(action.spectateRoomCode);
    } else if (action.startBotMatch) {
      onStartGame(true);
    }
  }, [pendingLaunchAction, isConnected, onboarded, handleWatchMatch, onStartGame]);

  const { showLanding, enterArena, returnToLanding } = useDesktopLandingGate({
    appState,
    onApplyLaunchConfig: handleApplyLaunchConfig,
  });

  return (
    <>
      {showSplash &&
        (reducedMotion ? (
          <SplashScreen />
        ) : (
          <BootSequence
            isSessionChecking={isSessionChecking}
            onRevealLobby={handleRevealLobby}
            onComplete={handleBootComplete}
          />
        ))}

      <PresenceManager />

      {/* REA-13: the ambient-audio driver. Mounted once at the app root, next to
          the presence manager (same "app-wide, no DOM" role), so the Game Music
          preference finally plays something. */}
      <AudioDriver appState={appState} matchConnectionStatus={matchConnectionStatus} />

      <div className={`fixed inset-0 cosmic-core-bg pointer-events-none z-[-2]${appState !== 'dashboard' ? ' orbs-calm' : ''}`}>
        {/* Subdued orbs to prevent washout while keeping depth */}
        <div className="cosmic-orb cosmic-orb-1 opacity-20 scale-100" />
        <div className="cosmic-orb cosmic-orb-2 opacity-15 scale-75" />
        <div className="cosmic-orb cosmic-orb-3 opacity-10 scale-50" />

        {/* High-Contrast Dots (Cosmic Dark) */}
        <div className="boot-dot !w-[180px] !h-[180px] top-[10%] left-[5%] opacity-[0.03]" />
        <div className="boot-dot !w-[180px] !h-[180px] top-[40%] right-[15%] opacity-[0.02]" />
        <div className="boot-dot !w-[180px] !h-[180px] bottom-[20%] left-[20%] opacity-[0.03]" />
        <div className="boot-dot !w-[180px] !h-[180px] bottom-[15%] right-[5%] opacity-[0.015]" />
      </div>

      {showSplash && !lobbyRevealing ? null : showLanding ? (
        <DesktopLandingPage
          onEnterArena={enterArena}
          theme={preferences.theme}
          tokenStyle={preferences.tokenStyle === 'pawn' ? 'chess' : 'orb'}
        />
      ) : !isConnected ? (
        <div className="fixed inset-0 z-40 bg-surface-page/85 backdrop-blur-sm flex items-center justify-center">
          <WalletConnectCard onGuest={() => enterGuest()} />
        </div>
      ) : !onboarded ? (
        <FirstRunSetupPanel onDone={() => setOnboarded(true)} />
      ) : (
        <GuestWallProvider>
        <div className={`app-shell dashboard-shell no-scrollbar transition-opacity duration-500 ease-out ${showSplash && !lobbyRevealing ? 'opacity-0' : 'opacity-100'}`}>
          {/* ── Dashboard State ── */}
          {appState === 'dashboard' && (
            <div className="dashboard-container relative h-full">
              {/* Cosmic Orbs (Rendered behind content) */}


              {/* Header */}
                <HeaderNavPanel
                    finalAvatar={profile?.avatar_url || null}
                    finalName={finalName}
                    level={level}
                    tier={tier}
                    coins={profile?.coins || 0}
                    unreadCount={totalUnreadCount}
                    hasNotifications={notifCount > 0}
                    onMessagesClick={() => toggle('messages')}
                    onSettingsClick={() => toggle('settings')}
                    onFeedClick={() => { closeTab(); setBurnOpen(true); }}
                    onOpenWallet={() => toggle('wallet')}
                    onOpenProfile={() => toggle('profile')}
                    onRevealMatchStatus={() => setMatchStatusReveal(value => value + 1)}
                />

              {/* flex:1 + min-height:0 — never h-full: header + 100% main overflows the shell */}
              <main className="dash-main pb-safe-footer px-safe">
                <NoticeStrip className="mb-2" />
                <SessionAuthBanner className="mb-2" />

                {pendingRejoinMatch && (
                  <RejoinMatchModal
                    activeMatch={pendingRejoinMatch}
                    onRejoin={handleRejoinActiveMatch}
                    onExitMatch={handleExitActiveMatch}
                    onDismissKicked={handleDismissKickedModal}
                  />
                )}

                <DesktopLobbyHub onReturnToLanding={returnToLanding}>
                  <GameLobby
                    gameMode={selectedMode as any}
                    setGameMode={setSelectedMode as any}
                    matchType={playerCount as any}
                    setMatchType={setPlayerCount as any}
                    wager={betAmount}
                    setWager={setBetAmount}
                    onStartGame={onStartGame}
                    onStartPassAndPlay={() => onStartGame(false)}
                    onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                    onBroadcastOpenChange={setBroadcastOpen}
                    onOpenArena={(tab = 'arena') => {
                      setArenaInitialTab(tab);
                      if (activeTab !== 'arena') toggle('arena');
                    }}
                    pendingRematchSearch={pendingRematchSearch}
                    onConsumeRematchSearch={() => setPendingRematchSearch(null)}
                  />
                </DesktopLobbyHub>
              </main>

              {/* Footer Nav & Modals */}
              <FooterNavPanel
                activeTab={activeTab}
                onToggleTab={toggle}
                onCloseTab={closeTab}
                selectedChatId={selectedChatId}
                onSelectChat={setSelectedChatId}
                onOpenProfile={(uid) => setSelectedProfileAddress(uid)}
              />

              {/* Universal Panel Layer (Sandwich Layout) */}
              <>
                {activeTab === 'profile' && (
                <PanelErrorBoundary name="profile" onClose={closeTab}>
                    <UserProfilePanel
                      key="profile"
                      onClose={closeTab}
                      onOpenMarketplace={() => toggle('marketplace')}
                      onOpenWallet={() => toggle('wallet')}
                      onOpenProfile={(uid) => setSelectedProfileAddress(uid)}
                    />
                </PanelErrorBoundary>
              )}
                {activeTab === 'friends' && (
                <PanelErrorBoundary name="friends" onClose={closeTab}>
                    <FriendsPanel
                      key="friends"
                      onClose={closeTab}
                      onDM={(friendId: string) => {
                        setSelectedChatId(friendId);
                        toggle('messages');
                      }}
                      onSpectate={(roomCode: string) => {
                        setSpectatingRoomCode(roomCode);
                        setAppState('spectating');
                        closeTab();
                      }}
                      onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                    />
                </PanelErrorBoundary>
              )}
                {activeTab === 'leaderboard' && (
                <PanelErrorBoundary name="leaderboard" onClose={closeTab}>
                    <RankingsPanel
                      key="rankings"
                      isOpen={true}
                      onClose={closeTab}
                      onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                    />
                </PanelErrorBoundary>
              )}
                {activeTab === 'clan' && (
                <PanelErrorBoundary name="clan" onClose={closeTab}>
                    <ClanPanel
                      isOpen={true}
                      onClose={closeTab}
                      onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                    />
                </PanelErrorBoundary>
              )}
                {activeTab === 'mission' && (
                <PanelErrorBoundary name="mission" onClose={closeTab}>
                    <MissionPanel key="mission" isOpen={true} onClose={closeTab} onSwitchTab={toggle} />
                </PanelErrorBoundary>
              )}
                {activeTab === 'arena' && (
                <PanelErrorBoundary name="arena" onClose={closeTab}>
                    <ArenaPanel
                      key="arena"
                      isOpen={true}
                      onClose={closeTab}
                      onSwitchTab={toggle}
                      onWatchMatch={handleWatchMatch}
                      onJoinDemoMatch={handleJoinDemoMatch}
                      onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                      initialTab={arenaInitialTab}
                      broadcastData={broadcastData}
                    />
                </PanelErrorBoundary>
              )}
                {activeTab === 'marketplace' && (
                <PanelErrorBoundary name="marketplace" onClose={closeTab}>
                    <MarketplacePanel key="marketplace" isOpen={true} onClose={closeTab} />
                </PanelErrorBoundary>
              )}
                {activeTab === 'messages' && (
                <PanelErrorBoundary name="messages" onClose={closeTab}>
                    <MessagesPanel
                      key="messages"
                      onClose={() => {
                          closeTab();
                          setSelectedChatId(null);
                      }}
                      initialChatId={selectedChatId}
                      onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                    />
                </PanelErrorBoundary>
              )}
                {activeTab === 'settings' && (
                <PanelErrorBoundary name="settings" onClose={closeTab}>
                    <SettingsPanel key="settings" onClose={closeTab} onOpenWallet={() => toggle('wallet')} />
                </PanelErrorBoundary>
              )}
                {activeTab === 'wallet' && (
                <PanelErrorBoundary name="wallet" onClose={closeTab}>
                    <WalletPanel key="wallet" onClose={closeTab} />
                </PanelErrorBoundary>
              )}
                {burnOpen && (
                  <BurnPanel key="burn" onClose={() => setBurnOpen(false)} />
                )}
              </>

              {/* Global Public Profile Popup */}
              <PublicProfileModal
                isOpen={!!selectedProfileAddress}
                userAddress={selectedProfileAddress}
                onClose={() => setSelectedProfileAddress(null)}
                onDM={(userId) => {
                  setSelectedProfileAddress(null);
                  setSelectedChatId(userId);
                  setActiveTab('messages');
                }}
              />
            </div>
          )}


          {/* ── Spectating State ── */}
          {appState === 'spectating' && spectatingRoomCode && (
            <>
              {isDesktop ? (
                <div className="relative w-full h-full">
                  <Board
                    playerCount={spectatorGameState?.playerCount || "4P"}
                    gameMode={spectatorGameState?.gameMode || ((spectatorGameState?.powerTiles?.length ?? 0) > 0 ? "power" : "classic")}
                    isBotMatch={true}
                    spectatorMode={true}
                    externalGameState={spectatorGameState ?? undefined}
                    initialPlayers={spectatorGameState?.initialBoardConfig?.players}
                    initialColorCorner={spectatorGameState?.initialBoardConfig?.colorCorner}
                    onExitMatch={handleLeaveSpectating}
                    desktopDeck={{
                      roomCode: spectatingRoomCode,
                      spectators: spectatorCount,
                      matchConnectionStatus,
                      onReturnToLanding: returnToLanding,
                      onOpenSettings: () => toggle('settings'),
                      externalRightWing: spectatorGameState ? <div aria-hidden="true" /> : undefined,
                    }}
                  />
                  {!spectatorConnected && !spectatorGameState && (
                    <div className="fixed inset-0 z-30 flex flex-col items-center justify-center gap-3 pointer-events-none">
                      <ThinkingOrb state="connecting" size={64} />
                      <span
                        className="text-ludo-xs font-black uppercase tracking-[0.25em]"
                        style={{ color: 'var(--ludo-muted)' }}
                      >
                        Connecting to live match
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <>
              {/* Rotation failsafe: covers the portrait-built board in landscape */}
              <LandscapeGuard onExitMatch={handleLeaveSpectating} />
              <HeaderNavPanel
                finalAvatar={profile?.avatar_url || null}
                finalName={finalName}
                level={level}
                tier={tier}
                coins={profile?.coins || 0}
                unreadCount={totalUnreadCount}
                hasNotifications={notifCount > 0}
                onMessagesClick={() => toggle('messages')}
                onSettingsClick={() => toggle('settings')}
                onOpenWallet={() => toggle('wallet')}
                onOpenProfile={() => toggle('profile')}
                onRevealMatchStatus={() => setMatchStatusReveal(value => value + 1)}
              />
              <MatchStatusStrip
                modeLabel={`Live #${spectatingRoomCode}`}
                spectators={spectatorCount}
                watching
                matchConnectionStatus={matchConnectionStatus}
                revealToken={matchStatusReveal}
              />

              <main className="board-main has-top-back" style={{ position: 'relative' }}>
                <Board
                  playerCount={spectatorGameState?.playerCount || "4P"}
                  gameMode={spectatorGameState?.gameMode || ((spectatorGameState?.powerTiles?.length ?? 0) > 0 ? "power" : "classic")}
                  isBotMatch={true}
                  spectatorMode={true}
                  externalGameState={spectatorGameState ?? undefined}
                  initialPlayers={spectatorGameState?.initialBoardConfig?.players}
                  initialColorCorner={spectatorGameState?.initialBoardConfig?.colorCorner}
                  onExitMatch={handleLeaveSpectating}
                />
                {/* First paint of a spectated match: the board has no state yet
                    and `isConnected` only flips after the first snapshot (or a
                    SYNC_STATE broadcast), so this is a real wait, not a flash.
                    Gated on BOTH flags so a future reconnect can never cover a
                    board that is already live. */}
                {!spectatorConnected && !spectatorGameState && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 pointer-events-none">
                    <ThinkingOrb state="connecting" size={64} />
                    {/* Token, not `text-white/45`: the board area is light in
                        Daybreak (--ludo-bg #e6e8ec), so white ink disappears. */}
                    <span
                      className="text-ludo-xs font-black uppercase tracking-[0.25em]"
                      style={{ color: 'var(--ludo-muted)' }}
                    >
                      Connecting to live match
                    </span>
                  </div>
                )}
              </main>
                </>
              )}

              {/* Exit Watch failsafe pill while initial snapshot connects */}
              {!spectatorGameState && (
                <button
                  type="button"
                  onClick={handleLeaveSpectating}
                  className="fixed left-3 bottom-3 z-[120] h-9 px-3.5 rounded-full border border-white/15 bg-black/80 text-white text-ludo-xs font-bold uppercase tracking-wider shadow-xl hover:bg-red-500/80 transition-all"
                >
                  Exit Watch
                </button>
              )}

              {/* SpectatorHUD — overlay drawer/panel (never modifies board geometry) */}
              {spectatorGameState && (
                <SpectatorHUD
                  roomCode={spectatingRoomCode}
                  matchId={spectatorMatchId || spectatorGameState.matchId || ''}
                  playerCount={spectatorGameState.playerCount}
                  activeBetWindow={activeBetWindow}
                  positions={spectatorGameState.positions}
                  onClose={handleLeaveSpectating}
                />
              )}

              {/* ── Spectator overlays: DM + full settings work while watching ── */}
              {activeTab === 'messages' && (
                <MessagesPanel
                  key="messages-spectate"
                  onClose={() => {
                      closeTab();
                      setSelectedChatId(null);
                  }}
                  initialChatId={selectedChatId}
                  onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                />
              )}
              {activeTab === 'settings' && (
                <SettingsPanel key="settings-spectate" onClose={closeTab} onLeaveMatch={handleLeaveSpectating} onOpenWallet={() => toggle('wallet')} />
              )}
              {activeTab === 'wallet' && (
                <WalletPanel key="wallet-spectate" onClose={closeTab} />
              )}
            </>
          )}

          {/* ── Game State ── */}
          {appState === 'game' && (
            <>
              {isDesktop ? (
                <Board
                  key={`board-${boardInstanceKey}`}
                  playerCount={playerCount}
                  gameMode={selectedMode as any}
                  isBotMatch={boardSeed?.isBotMatch ?? (gameState?.initialBoardConfig?.players?.length ? gameState.isBotMatch : isBotMatch)}
                  onOpenProfile={(addr) => setSelectedProfileAddress(addr)}
                  initialPlayers={boardSeed?.players ?? gameState?.initialBoardConfig?.players}
                  initialColorCorner={boardSeed?.colorCorner ?? gameState?.initialBoardConfig?.colorCorner}
                  initialGameState={resumedOfflineState ?? undefined}
                  wager={betAmount}
                  poolId={
                    matchPoolAddress() && roomId
                      ? derivePoolId({
                          chainId:
                            parseChainId(
                              (typeof window !== 'undefined' ? (window as any).__ludoChainId : null),
                            ) ?? DEFAULT_CHAIN_ID,
                          matchId: roomId,
                          roomCode: roomId,
                        })
                      : null
                  }
                  botDifficulty={botDifficulty}
                  onExitMatch={handleBackToSubMenu}
                  onInspectInLiveArena={
                    roomAuthority && (lobbyState?.roomCode || roomId)
                      ? handleInspectKickedMatchInLiveArena
                      : undefined
                  }
                  onOpenChat={() => toggle('messages')}
                  onRematchResolved={handleBoardRematchResolved}
                  desktopDeck={{
                    roomCode: lobbyState?.roomCode || roomId || null,
                    matchId: gameState?.matchId,
                    spectators: liveSpectators,
                    matchConnectionStatus,
                    onReturnToLanding: returnToLanding,
                    onOpenSettings: () => toggle('settings'),
                    onRequestExit: () => setShowQuitWarning(true),
                    streamNode: (
                      <StreamToggle
                        matchId={gameState?.matchId}
                        roomCode={lobbyState?.roomCode || roomId || null}
                        hostAddress={address}
                        isHost={isHost}
                        small
                      />
                    ),
                  }}
                />
              ) : (
                <>
              {/* Rotation failsafe: covers the portrait-built board in landscape */}
              <LandscapeGuard onExitMatch={handleBackToSubMenu} />
              <HeaderNavPanel
                finalAvatar={profile?.avatar_url || null}
                finalName={finalName}
                level={level}
                tier={tier}
                coins={profile?.coins || 0}
                unreadCount={totalUnreadCount}
                hasNotifications={notifCount > 0}
                onMessagesClick={() => toggle('messages')}
                onSettingsClick={() => toggle('settings')}
                onOpenWallet={() => toggle('wallet')}
                onOpenProfile={() => toggle('profile')}
                onRevealMatchStatus={() => setMatchStatusReveal(value => value + 1)}
              />
              <MatchStatusStrip
                modeLabel={`${selectedMode === 'power' ? 'Power' : selectedMode === 'quicky' ? 'Quicky' : selectedMode === 'snakes' ? 'Snakes' : selectedMode === 'ctf' ? 'CTF' : 'Classic'} · ${playerCount} · ${betAmount === 0 ? 'Free' : betAmount >= 1000 ? `${parseFloat((betAmount / 1000).toFixed(1))}k` : betAmount}`}
                spectators={liveSpectators}
                matchConnectionStatus={matchConnectionStatus}
                revealToken={matchStatusReveal}
                streamNode={<StreamToggle
                  matchId={gameState?.matchId}
                  roomCode={lobbyState?.roomCode || roomId || null}
                  hostAddress={address}
                  isHost={isHost}
                  small
                />}
              />
              <main className="board-main has-top-back">
                {(
                  <Board
                    key={`board-${boardInstanceKey}`}
                    playerCount={playerCount}
                    gameMode={selectedMode as any}
                    isBotMatch={boardSeed?.isBotMatch ?? (gameState?.initialBoardConfig?.players?.length ? gameState.isBotMatch : isBotMatch)}
                    onOpenProfile={(addr) => setSelectedProfileAddress(addr)}
                    initialPlayers={boardSeed?.players ?? gameState?.initialBoardConfig?.players}
                    initialColorCorner={boardSeed?.colorCorner ?? gameState?.initialBoardConfig?.colorCorner}
                    initialGameState={resumedOfflineState ?? undefined}
                    wager={betAmount}
                    poolId={
                      matchPoolAddress() && roomId
                        ? derivePoolId({
                            chainId:
                              parseChainId(
                                (typeof window !== 'undefined' ? (window as any).__ludoChainId : null),
                              ) ?? DEFAULT_CHAIN_ID,
                            matchId: roomId,
                            roomCode: roomId,
                          })
                        : null
                    }
                    botDifficulty={botDifficulty}
                    onExitMatch={handleBackToSubMenu}
                    onInspectInLiveArena={
                      roomAuthority && (lobbyState?.roomCode || roomId)
                        ? handleInspectKickedMatchInLiveArena
                        : undefined
                    }
                    onOpenChat={() => toggle('messages')}
                    onRematchResolved={handleBoardRematchResolved}
                  />
                )}
              </main>
                </>
              )}

              {/* ── In-game overlays: DM + settings work mid-match; settings
                    carries the Leave Match exit (header strip stays pure status) ── */}
              {activeTab === 'messages' && (
                <MessagesPanel
                  key="messages-game"
                  onClose={() => {
                      closeTab();
                      setSelectedChatId(null);
                  }}
                  initialChatId={selectedChatId}
                  onOpenProfile={(uid: string) => setSelectedProfileAddress(uid)}
                />
              )}
              {activeTab === 'settings' && (
                <SettingsPanel
                  key="settings-game"
                  onClose={closeTab}
                  onLeaveMatch={() => {
                    if (mySeatAlreadyPlacedTop2) {
                      closeTab();
                      void handleBackToSubMenu();
                    } else {
                      setShowQuitWarning(true);
                    }
                  }}
                  onOpenWallet={() => toggle('wallet')}
                />
              )}
              {activeTab === 'wallet' && (
                <WalletPanel key="wallet-game" onClose={closeTab} />
              )}

              <QuitMatchDialog
                open={showQuitWarning}
                roomAuthority={roomAuthority}
                playerCount={playerCount}
                onCancel={() => setShowQuitWarning(false)}
                onConfirmQuit={() => {
                  setShowQuitWarning(false);
                  handleBackToSubMenu();
                }}
              />

              {/* ── Host Migration Overlay ── */}
              {/* Only show for Guest if connection is lost after game started.
                   `isHost` / `isLobbyConnected` are P2P-lobby concepts. A quick match
                   never opens a P2P lobby — it goes matchmaking → connectRoom(), so
                   `isLobbyConnected` is false by design while the Durable Object is
                   the authority. Gating on `roomAuthority` too means the panel only
                   appears when NOTHING authoritative is connected: the room is live
                   (no host to migrate — the room *is* the authority), or the room is
                   down and the P2P fallback genuinely has no host. */}
              {!isHost && !isLobbyConnected && !roomAuthority && roomStatus === 'idle' && gameState?.isStarted && !gameState?.winner && (
                <HostMigrationPanel onQuit={() => leaveGame()} onElect={handleHostElect} />
              )}
            </>
          )}
        </div>
        </GuestWallProvider>
      )}
    </>
  );
}
