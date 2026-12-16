'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    assignCornersForShape,
    buildPathCellsDynamic,
    type ColorCorner,
    type Corner,
} from '@3077/engine/boardLayout';
import { getBoardProfile, resolveBoardVariant, seatedColorsFor } from '@3077/engine/core';
import { INITIAL_GAME_STATE } from '@3077/engine/gameLogic';
import { SNAKES_JUMP_MAP } from '@3077/engine/engine/snakes';
import type { BoardVariant, GameState, PlayerColor, SnakesJumpEvent } from '@3077/engine/types';
import { getSoundEngine } from '@3077/client/audio/SoundEngine';
import type { Player } from '@/hooks/useGameEngine';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { BoardGrid } from '../BoardGrid';
import { HomeBlock } from '../BoardHome';
import { BoardTokens } from '../BoardTokens';
import { BoardProjectileLayer } from '../BoardProjectileLayer';
import { SnakesBoard } from '../snakes/SnakesBoard';
import type { SnakesVisualTheme } from '../snakes/SnakesOverlaySvg';
import { DiceCubeIcon, EyeSpectateIcon, OverviewCompassIcon } from '../icons';
import { BoardRadarOverlay } from './showcase/BoardRadarOverlay';
import { BoardCornerSeatsOverlay } from './showcase/BoardCornerSeatsOverlay';
import { Showcase3DInspectorLayer, type InspectableTile } from './showcase/Showcase3DInspectorLayer';
import { LiveTableCommsBar } from './showcase/LiveTableCommsBar';
import { TableSettingOverlay } from './showcase/TableSettingOverlay';
import { ShowcaseTrainingBanner } from './showcase/ShowcaseTrainingBanner';
import type {
    Showcase3DPreset,
    ShowcaseLiveOnlineConfig,
    ShowcaseLiveSquadConfig,
    ShowcasePowerKind,
    ShowcaseSocialFeed,
    ShowcaseTrainingTip,
    ShowcaseTrajectoryArc,
    ShowcaseViewMode,
    TableSettingNotice,
} from './showcase/showcaseTypes';

export interface DesktopArenaShowcaseProps {
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    matchType: '1v1' | '2v2' | '4P';
    theme?: string;
    tokenStyle?: 'orb' | 'chess';
    size?: 'compact' | 'hero';
    /** Optional real user identity shown subtly in idle tabletop mode. */
    idleSelf?: {
        name: string;
        avatarUrl?: string;
        level: number;
    } | null;
    /** Optional live Online queue / matched lock-in state rendered directly over the board. */
    liveOnline?: ShowcaseLiveOnlineConfig;
    /** Optional live Squad staging room rendered directly on the board corners. */
    liveSquad?: ShowcaseLiveSquadConfig;
    /** Optional realtime social feed (emotes, chat bubbles, projectiles) for live Online / Squad boards. */
    social?: ShowcaseSocialFeed;
    /** Optional live room setting change banner displayed over the board for host & guests. */
    settingNotice?: TableSettingNotice | null;
    /** Optional desktop popover overlays (e.g. InvitePopupSheet) anchored to the stage. */
    overlaySlot?: React.ReactNode;
    /** Monotonic counter incremented strictly on launch actions (Find Match, Create Squad, Play vs Bot) to switch 3D into Top-Down view. */
    interactionSignal?: number;
}

const ALL_COLORS: readonly PlayerColor[] = ['green', 'yellow', 'blue', 'red'];
const NOOP_TOKEN_CLICK = () => {};
const POWER_TILE_KINDS: readonly ShowcasePowerKind[] = [
    'boost',
    'shield',
    'teleport',
    'nuke',
    'boost',
    'shield',
];

const TRAINING_TIPS_BY_MODE: Record<
    DesktopArenaShowcaseProps['gameMode'],
    readonly ShowcaseTrainingTip[]
> = {
    power: [
        {
            id: 'pwr-caches',
            badge: 'POWER · CACHES',
            detail: 'Land on glowing Power Tiles to arm Boost, Shield, Teleport, or Nuke — click any tile to inspect',
            tone: 'warn',
            icon: 'power',
        },
        {
            id: 'pwr-boost',
            badge: 'POWER · BOOST',
            detail: 'Chains +6 Overdrive momentum onto your roll to sprint past rival ambushes',
            tone: 'warn',
            icon: 'power',
            powerKind: 'boost',
        },
        {
            id: 'pwr-shield',
            badge: 'POWER · SHIELD',
            detail: 'Blocks the next rival capture — save it before entering the final home stretch',
            tone: 'accent',
            icon: 'power',
            powerKind: 'shield',
        },
        {
            id: 'pwr-teleport',
            badge: 'POWER · TELEPORT',
            detail: 'Warps your token straight onto a Star Safe tile to leap over enemy blockades',
            tone: 'positive',
            icon: 'power',
            powerKind: 'teleport',
        },
        {
            id: 'pwr-nuke',
            badge: 'POWER · NUKE',
            detail: 'Blasts rivals within 3 tiles back to base — hold near contested Star exits',
            tone: 'negative',
            icon: 'power',
            powerKind: 'nuke',
        },
    ],
    classic: [
        {
            id: 'cls-safe',
            badge: 'TIP · STAR SAFE',
            detail: 'Star tiles protect tokens from rival captures — park here to stage safe advances',
            tone: 'positive',
            icon: 'classic',
        },
        {
            id: 'cls-blockade',
            badge: 'METHOD · BLOCKADE',
            detail: 'Pair two friendly tokens on one square to build an impassable blockade wall',
            tone: 'accent',
            icon: 'classic',
        },
        {
            id: 'cls-home',
            badge: 'TIP · EXACT HOME',
            detail: 'Exact roll required to extract into Home — stagger tokens to keep flexible moves',
            tone: 'warn',
            icon: 'classic',
        },
    ],
    quicky: [
        {
            id: 'qck-sprint',
            badge: 'QUICKY · 2-TOKEN SPRINT',
            detail: 'Compact 11×11 court with 2 tokens — every single capture swings match tempo',
            tone: 'accent',
            icon: 'quicky',
        },
        {
            id: 'qck-six',
            badge: 'METHOD · CHAIN 6S',
            detail: 'Rolling a 6 deploys from base and grants an immediate bonus roll',
            tone: 'warn',
            icon: 'quicky',
        },
        {
            id: 'qck-star',
            badge: 'TIP · STAR HOLD',
            detail: 'Control the Star Safe outside rival yards to punish fresh exits cleanly',
            tone: 'positive',
            icon: 'quicky',
        },
    ],
    snakes: [
        {
            id: 'snk-ladder',
            badge: 'SNAKES · WARP LADDERS',
            detail: 'Hit Ladder bases (Tile 4, 33) to rocket straight up the 100-tile serpentine track',
            tone: 'positive',
            icon: 'snakes',
        },
        {
            id: 'snk-chute',
            badge: 'SNAKES · HAZARD CHUTES',
            detail: 'Avoid Viper Chutes (Tile 43, 66) — landing on a chute head drops 20+ tiles',
            tone: 'negative',
            icon: 'snakes',
        },
        {
            id: 'snk-knock',
            badge: 'METHOD · KNOCKBACK',
            detail: 'Land directly on a rival token to knock them back — exact roll wins Tile 100',
            tone: 'warn',
            icon: 'snakes',
        },
    ],
    ctf: [
        {
            id: 'ctf-claim',
            badge: 'CTF · CLAIM BEACON',
            detail: 'Pass through or land on the center Flag Beacon to claim the neutral flag',
            tone: 'warn',
            icon: 'ctf',
        },
        {
            id: 'ctf-steal',
            badge: 'METHOD · PASS-OVER STEAL',
            detail: 'Pass directly over the flag carrier to snatch the beacon mid-sprint',
            tone: 'accent',
            icon: 'ctf',
        },
        {
            id: 'ctf-extract',
            badge: 'TIP · EXTRACTION',
            detail: 'Only the team carrying the flag unlocks their Home Extraction Lane to score',
            tone: 'positive',
            icon: 'ctf',
        },
    ],
};

const CORNER_TO_POS: Record<Corner, Player['position']> = {
    TL: 'top-left',
    TR: 'top-right',
    BL: 'bottom-left',
    BR: 'bottom-right',
};

const SEAT_CAMERA_Z: Record<Corner, number> = {
    BL: -18,
    BR: 18,
    TR: 162,
    TL: -162,
};

function snakesTileToRC(tileNum: number): { r: number; c: number } {
    const clamped = Math.max(1, Math.min(100, tileNum));
    const zero = clamped - 1;
    const rowFromBottom = Math.floor(zero / 10);
    const colInRow = zero % 10;
    const r = 9 - rowFromBottom;
    const c = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
    return { r, c };
}

function buildShowcasePlayers(
    matchType: '1v1' | '2v2' | '4P',
    colorCorner: ColorCorner,
    idleSelf?: DesktopArenaShowcaseProps['idleSelf'],
): Player[] {
    const seated = seatedColorsFor(matchType);
    const defaults: Record<PlayerColor, { name: string; level: number }> = {
        green: { name: idleSelf?.name || 'Vanguard', level: idleSelf?.level || 18 },
        yellow: { name: 'Cipher', level: 21 },
        blue: { name: 'Helios', level: 16 },
        red: { name: 'Nova', level: 19 },
    };
    return seated.map((color) => ({
        name: defaults[color].name,
        level: defaults[color].level,
        avatar: color === 'green' ? idleSelf?.avatarUrl || '' : '',
        color,
        position: CORNER_TO_POS[colorCorner[color]],
        isAi: color !== 'green' || !idleSelf,
    }));
}

function buildShowcaseUiSlots(
    matchType: '1v1' | '2v2' | '4P',
    colorCorner: ColorCorner,
): Record<Corner, PlayerColor | null> {
    const slots: Record<Corner, PlayerColor | null> = { BL: null, TL: null, TR: null, BR: null };
    for (const color of seatedColorsFor(matchType)) {
        slots[colorCorner[color]] = color;
    }
    return slots;
}

function createShowcaseState(
    gameMode: DesktopArenaShowcaseProps['gameMode'],
    matchType: DesktopArenaShowcaseProps['matchType'],
    boardVariant: BoardVariant,
    colorCorner: ColorCorner,
): GameState {
    const profile = getBoardProfile(boardVariant);
    const seated = seatedColorsFor(matchType);

    if (boardVariant === 'snakes10') {
        const positions: Record<PlayerColor, number[]> = { green: [0], yellow: [0], blue: [0], red: [0] };
        const samples = matchType === '1v1' ? [19, 34] : [19, 29, 16, 34];
        seated.forEach((c, idx) => {
            positions[c] = [samples[idx % samples.length]];
        });
        return {
            ...INITIAL_GAME_STATE,
            matchId: `showcase-snakes-${matchType}`,
            gameMode: 'snakes',
            boardVariant: 'snakes10',
            playerCount: matchType,
            status: 'playing',
            isStarted: true,
            currentPlayer: seated[0] ?? 'green',
            diceValue: null,
            gamePhase: 'rolling',
            lastSnakesJump: null,
            positions,
        };
    }

    if (boardVariant === 'mini11_1v1') {
        const isCtf = gameMode === 'ctf';
        const positions: Record<PlayerColor, number[]> = {
            green: [-1, -1],
            yellow: [-1, -1],
            blue: [-1, -1],
            red: [-1, -1],
        };
        seated.forEach((c) => {
            const startIdx = profile.cornerSlots[colorCorner[c]].startIdx;
            positions[c] = [(startIdx + 4) % profile.pathLen, -1];
        });
        return {
            ...INITIAL_GAME_STATE,
            matchId: `showcase-mini11-${gameMode}`,
            gameMode,
            boardVariant: 'mini11_1v1',
            playerCount: '1v1',
            status: 'playing',
            isStarted: true,
            currentPlayer: seated[0] ?? 'green',
            diceValue: null,
            gamePhase: 'rolling',
            positions,
            powerTiles: [],
            ctfState: isCtf
                ? {
                      tileIndex: 11,
                      carrier: null,
                      status: 'ground',
                      stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                      totalSteals: 0,
                      lastEvent: null,
                  }
                : null,
        };
    }

    // Standard 15x15 board (Power, Classic, Quicky 2v2/4P, CTF 2v2/4P)
    const isQuicky = gameMode === 'quicky';
    const isPower = gameMode === 'power';
    const isCtf = gameMode === 'ctf';
    const is1v1 = matchType === '1v1';
    const tokenCount = isQuicky ? 2 : 4;

    const positions: Record<PlayerColor, number[]> = {
        green: Array(tokenCount).fill(-1),
        yellow: Array(tokenCount).fill(-1),
        blue: Array(tokenCount).fill(-1),
        red: Array(tokenCount).fill(-1),
    };
    seated.forEach((c) => {
        const startIdx = profile.cornerSlots[colorCorner[c]].startIdx;
        if (is1v1 && !isQuicky) {
            positions[c] = [startIdx, (startIdx + 7) % profile.pathLen, -1, -1];
        } else {
            const arr = Array(tokenCount).fill(-1);
            arr[0] = startIdx;
            positions[c] = arr;
        }
    });

    const powerIndices = [4, 10, 17, 23, 30, 43];
    const powerTiles = isPower
        ? powerIndices
              .map((idx) => profile.sharedPath[idx])
              .filter((pt): pt is { r: number; c: number } => Boolean(pt))
              .map((pt) => ({ r: pt.r, c: pt.c }))
        : [];

    return {
        ...INITIAL_GAME_STATE,
        matchId: `showcase-std-${gameMode}-${matchType}`,
        gameMode,
        boardVariant: 'standard',
        playerCount: matchType,
        status: 'playing',
        isStarted: true,
        currentPlayer: seated[0] ?? 'green',
        diceValue: null,
        gamePhase: 'rolling',
        positions,
        powerTiles,
        activeShields: isPower ? [{ color: seated[0] ?? 'green', tokenIdx: 0 }] : [],
        ctfState: isCtf
            ? {
                  tileIndex: 18,
                  carrier: null,
                  status: 'ground',
                  stealsByColor: { green: 0, red: 0, yellow: 0, blue: 0 },
                  totalSteals: 0,
                  lastEvent: null,
              }
            : null,
    };
}

export function DesktopArenaShowcase({
    gameMode,
    matchType,
    theme = '3077',
    size = 'compact',
    idleSelf,
    liveOnline,
    liveSquad,
    social,
    settingNotice,
    overlaySlot,
    interactionSignal,
}: DesktopArenaShowcaseProps) {
    const reduced = useReducedMotion();
    const stageRef = useRef<HTMLDivElement>(null);
    const boardPlaneRef = useRef<HTMLDivElement>(null);
    const rollTimerRef = useRef<number | null>(null);
    const clearDiceTimerRef = useRef<number | null>(null);
    const clearArcTimerRef = useRef<number | null>(null);
    const clearEventTipTimerRef = useRef<number | null>(null);
    const clearHighlightTimerRef = useRef<number | null>(null);
    const clearNukeTimerRef = useRef<number | null>(null);
    const autoStepCountRef = useRef<number>(0);
    const dragRef = useRef<{
        active: boolean;
        startX: number;
        startY: number;
        startRx: number;
        startRz: number;
    }>({
        active: false,
        startX: 0,
        startY: 0,
        startRx: 46,
        startRz: -22,
    });

    const isInitiallyLive = Boolean(liveOnline?.active || liveSquad);
    // Default idle showpiece boards to 3D Orbit; ONLY explicit launch actions (Find Match, Create Squad, Play vs Bot) trigger Top-Down
    const [viewMode, setViewMode] = useState<ShowcaseViewMode>(() =>
        isInitiallyLive ? 'top' : '3d',
    );
    const [cameraPreset, setCameraPreset] = useState<Showcase3DPreset>('iso');
    const [orbitRx, setOrbitRx] = useState<number>(46);
    const [orbitRz, setOrbitRz] = useState<number>(-22);
    const [zoom3D, setZoom3D] = useState<number>(0.96);
    const [autoOrbit, setAutoOrbit] = useState<boolean>(() => !isInitiallyLive);
    const [isDraggingOrbit, setIsDraggingOrbit] = useState<boolean>(false);
    const [inspectEnabled, setInspectEnabled] = useState<boolean>(false);
    const [hoveredTileId, setHoveredTileId] = useState<string | null>(null);
    const [highlightedTileId, setHighlightedTileId] = useState<string | null>(null);
    const [trajectory, setTrajectory] = useState<ShowcaseTrajectoryArc | null>(null);

    const [autoPlay, setAutoPlay] = useState<boolean>(true);
    const [pageHidden, setPageHidden] = useState<boolean>(
        () => typeof document !== 'undefined' && document.hidden,
    );
    const [tipIdx, setTipIdx] = useState<number>(0);
    const [liveEventTip, setLiveEventTip] = useState<ShowcaseTrainingTip | null>(null);

    const [isRolling, setIsRolling] = useState(false);
    const [lastRoll, setLastRoll] = useState<number>(6);
    const [boardSquarePx, setBoardSquarePx] = useState<number>(size === 'hero' ? 420 : 372);
    const [tiltOffset, setTiltOffset] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });

    const prevInteractionSignalRef = useRef<number>(interactionSignal ?? 0);
    const prevLiveTableRef = useRef<boolean>(isInitiallyLive);

    const triggerTopDown = useCallback(() => {
        setViewMode('top');
        setAutoOrbit(false);
        setTiltOffset({ rx: 0, ry: 0 });
    }, []);

    // Switch 3D -> Top-Down strictly on explicit launch actions (Find Match, Create Squad, Play vs Bot)
    useEffect(() => {
        const nextSignal = interactionSignal ?? 0;
        if (nextSignal !== prevInteractionSignalRef.current) {
            prevInteractionSignalRef.current = nextSignal;
            triggerTopDown();
        }
    }, [interactionSignal, triggerTopDown]);

    // Entering an active Online queue/match or live Squad room transitions immediately to Top-Down
    useEffect(() => {
        const liveNow = Boolean(liveOnline?.active || liveSquad);
        if (liveNow && !prevLiveTableRef.current) {
            triggerTopDown();
        }
        prevLiveTableRef.current = liveNow;
    }, [liveOnline?.active, liveSquad, triggerTopDown]);

    // Pause autonomous training & orbit animations cleanly when browser tab is hidden
    useEffect(() => {
        if (typeof document === 'undefined') return;
        const onVis = () => setPageHidden(document.hidden);
        document.addEventListener('visibilitychange', onVis);
        return () => document.removeEventListener('visibilitychange', onVis);
    }, []);

    const effectiveMode = liveSquad?.lobbyState.gameMode ?? gameMode;
    const effectiveMatchType = liveSquad?.lobbyState.matchType ?? matchType;
    const modeTips = TRAINING_TIPS_BY_MODE[effectiveMode] ?? TRAINING_TIPS_BY_MODE.power;

    const boardVariant = useMemo(
        () => resolveBoardVariant(effectiveMode, effectiveMatchType),
        [effectiveMode, effectiveMatchType],
    );
    const colorCorner = useMemo<ColorCorner>(
        () => assignCornersForShape(effectiveMatchType, effectiveMode),
        [effectiveMatchType, effectiveMode],
    );
    const profile = useMemo(() => getBoardProfile(boardVariant), [boardVariant]);
    const pathCells = useMemo(
        () => (boardVariant === 'snakes10' ? [] : buildPathCellsDynamic(colorCorner, boardVariant)),
        [boardVariant, colorCorner],
    );
    const players = useMemo(
        () => buildShowcasePlayers(effectiveMatchType, colorCorner, idleSelf),
        [effectiveMatchType, colorCorner, idleSelf],
    );
    const uiSlots = useMemo(
        () => buildShowcaseUiSlots(effectiveMatchType, colorCorner),
        [effectiveMatchType, colorCorner],
    );
    const activeSeatColors = useMemo(() => players.map((p) => p.color), [players]);

    const [demoState, setDemoState] = useState<GameState>(() =>
        createShowcaseState(effectiveMode, effectiveMatchType, boardVariant, colorCorner),
    );

    const pushLiveEventTip = useCallback((tip: ShowcaseTrainingTip, durationMs = 4200) => {
        if (clearEventTipTimerRef.current) window.clearTimeout(clearEventTipTimerRef.current);
        setLiveEventTip(tip);
        clearEventTipTimerRef.current = window.setTimeout(() => {
            setLiveEventTip(null);
            clearEventTipTimerRef.current = null;
        }, durationMs);
    }, []);

    const flashTileHighlight = useCallback((tileId: string, durationMs = 2400) => {
        if (clearHighlightTimerRef.current) window.clearTimeout(clearHighlightTimerRef.current);
        setHighlightedTileId(tileId);
        clearHighlightTimerRef.current = window.setTimeout(() => {
            setHighlightedTileId(null);
            clearHighlightTimerRef.current = null;
        }, durationMs);
    }, []);

    // Sync showcase board immediately whenever ruleset or formation changes (keeps current 3D/Top-Down view!)
    useEffect(() => {
        if (rollTimerRef.current) window.clearTimeout(rollTimerRef.current);
        if (clearDiceTimerRef.current) window.clearTimeout(clearDiceTimerRef.current);
        if (clearArcTimerRef.current) window.clearTimeout(clearArcTimerRef.current);
        if (clearEventTipTimerRef.current) window.clearTimeout(clearEventTipTimerRef.current);
        if (clearHighlightTimerRef.current) window.clearTimeout(clearHighlightTimerRef.current);
        if (clearNukeTimerRef.current) window.clearTimeout(clearNukeTimerRef.current);
        setIsRolling(false);
        setTrajectory(null);
        setHoveredTileId(null);
        setHighlightedTileId(null);
        setLiveEventTip(null);
        setTipIdx(0);
        autoStepCountRef.current = 0;
        setDemoState(createShowcaseState(effectiveMode, effectiveMatchType, boardVariant, colorCorner));
    }, [effectiveMode, effectiveMatchType, boardVariant, colorCorner]);

    useEffect(() => {
        return () => {
            if (rollTimerRef.current) window.clearTimeout(rollTimerRef.current);
            if (clearDiceTimerRef.current) window.clearTimeout(clearDiceTimerRef.current);
            if (clearArcTimerRef.current) window.clearTimeout(clearArcTimerRef.current);
            if (clearEventTipTimerRef.current) window.clearTimeout(clearEventTipTimerRef.current);
            if (clearHighlightTimerRef.current) window.clearTimeout(clearHighlightTimerRef.current);
            if (clearNukeTimerRef.current) window.clearTimeout(clearNukeTimerRef.current);
        };
    }, []);

    // Gentle museum turntable Auto-Orbit in 3D mode
    useEffect(() => {
        if (viewMode !== '3d' || !autoOrbit || reduced || isDraggingOrbit || pageHidden) return;
        let raf = 0;
        let lastTs = performance.now();
        const step = (now: number) => {
            const dt = Math.min(48, now - lastTs);
            lastTs = now;
            setOrbitRz((prev) => prev + dt * 0.012);
            raf = window.requestAnimationFrame(step);
        };
        raf = window.requestAnimationFrame(step);
        return () => window.cancelAnimationFrame(raf);
    }, [viewMode, autoOrbit, reduced, isDraggingOrbit, pageHidden]);

    // Responsive square sizing so both Top-Down live rooms and tilted 3D tabletop fit cleanly
    useEffect(() => {
        const el = stageRef.current;
        if (!el) return;

        const updateSize = () => {
            const w = el.clientWidth || 540;
            const h = el.clientHeight || 440;
            const widthRatio = viewMode === 'top' ? 0.84 : 0.78;
            const heightRatio = viewMode === 'top' ? 0.86 : 0.84;
            const maxDim = Math.min(w * widthRatio, h * heightRatio);
            const cap = size === 'hero' ? 464 : 424;
            const floor = size === 'hero' ? 300 : 284;
            setBoardSquarePx(Math.round(Math.max(floor, Math.min(cap, maxDim))));
        };

        updateSize();
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
        ro?.observe(el);
        return () => ro?.disconnect();
    }, [size, viewMode]);

    const apply3DPreset = useCallback(
        (preset: Showcase3DPreset) => {
            setCameraPreset(preset);
            setAutoOrbit(false);
            if (preset === 'iso') {
                setOrbitRx(boardVariant === 'snakes10' ? 42 : 46);
                setOrbitRz(boardVariant === 'snakes10' ? -14 : -22);
                setZoom3D(0.96);
            } else if (preset === 'hero') {
                setOrbitRx(58);
                setOrbitRz(-34);
                setZoom3D(1.04);
            } else {
                const myColor: PlayerColor =
                    social?.myColor ?? liveOnline?.mySeatColor ?? 'green';
                const myCorner = colorCorner[myColor] ?? 'BL';
                setOrbitRx(38);
                setOrbitRz(SEAT_CAMERA_Z[myCorner]);
                setZoom3D(0.96);
            }
        },
        [boardVariant, social?.myColor, liveOnline?.mySeatColor, colorCorner],
    );

    const handlePointerDown = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (viewMode !== '3d') return;
            const target = e.target as HTMLElement | null;
            if (target?.closest('button, input, a, [role="dialog"]')) return;
            setAutoOrbit(false);
            setIsDraggingOrbit(true);
            setTiltOffset({ rx: 0, ry: 0 });
            dragRef.current = {
                active: true,
                startX: e.clientX,
                startY: e.clientY,
                startRx: orbitRx,
                startRz: orbitRz,
            };
            try {
                e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
                // Ignore synthetic events
            }
        },
        [viewMode, orbitRx, orbitRz],
    );

    const handlePointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (viewMode !== '3d') return;
            if (dragRef.current.active) {
                const dx = e.clientX - dragRef.current.startX;
                const dy = e.clientY - dragRef.current.startY;
                const nextRx = Math.max(22, Math.min(64, dragRef.current.startRx - dy * 0.25));
                const nextRz = dragRef.current.startRz + dx * 0.35;
                setOrbitRx(nextRx);
                setOrbitRz(nextRz);
                return;
            }
            if (reduced || autoOrbit) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
            const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
            setTiltOffset({
                rx: -ny * 5,
                ry: nx * 6,
            });
        },
        [reduced, viewMode, autoOrbit],
    );

    const endOrbitDrag = useCallback((e?: React.PointerEvent<HTMLDivElement>) => {
        if (dragRef.current.active) {
            dragRef.current.active = false;
            setIsDraggingOrbit(false);
            if (e) {
                try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                    // Ignore
                }
            }
        }
    }, []);

    const handlePointerLeave = useCallback(() => {
        if (!dragRef.current.active) {
            setTiltOffset({ rx: 0, ry: 0 });
        }
    }, []);

    const executeTrainingStep = useCallback(
        (manual: boolean) => {
            if (isRolling) return;
            if (manual) {
                getSoundEngine().play('ui_click');
            }
            setIsRolling(true);
            autoStepCountRef.current += 1;
            const stepNum = autoStepCountRef.current;

            const delay = reduced ? 60 : manual ? 220 : 180;
            rollTimerRef.current = window.setTimeout(() => {
                setDemoState((prev) => {
                    const actor = activeSeatColors.includes(prev.currentPlayer)
                        ? prev.currentPlayer
                        : activeSeatColors[0];
                    const actorIdx = activeSeatColors.indexOf(actor);
                    const nextActor = activeSeatColors[(actorIdx + 1) % activeSeatColors.length];

                    let rollVal = Math.floor(Math.random() * 6) + 1;

                    if (prev.boardVariant === 'snakes10') {
                        const currentTile = Math.max(1, Number(prev.positions[actor]?.[0] ?? 1));
                        // Occasionally steer onto a ladder or chute during training demo to illustrate mechanics
                        if (!manual && stepNum % 3 === 0) {
                            for (let d = 1; d <= 6; d++) {
                                if (SNAKES_JUMP_MAP.has(currentTile + d)) {
                                    rollVal = d;
                                    break;
                                }
                            }
                        }
                        setLastRoll(rollVal);
                        let landed = currentTile + rollVal;
                        if (landed >= 99) {
                            landed = 1 + ((landed - 99) % 18);
                        }
                        const link = SNAKES_JUMP_MAP.get(landed);
                        const finalTile = link ? link.to : landed;
                        const fromRC = snakesTileToRC(currentTile);
                        const toRC = snakesTileToRC(finalTile);
                        setTrajectory({
                            id: Date.now(),
                            color: actor,
                            fromR: fromRC.r,
                            fromC: fromRC.c,
                            toR: toRC.r,
                            toC: toRC.c,
                            rollVal,
                            landedSpecial: link ? link.kind : null,
                        });
                        if (link) {
                            pushLiveEventTip({
                                id: `snk-ev-${Date.now()}`,
                                badge:
                                    link.kind === 'ladder'
                                        ? `WARP LADDER · ${landed} → ${finalTile}`
                                        : `HAZARD CHUTE · ${landed} → ${finalTile}`,
                                detail:
                                    link.kind === 'ladder'
                                        ? `${actor.toUpperCase()} climbed a warp ladder for a huge lead`
                                        : `${actor.toUpperCase()} hit a viper chute and dropped down`,
                                tone: link.kind === 'ladder' ? 'positive' : 'negative',
                                icon: 'snakes',
                            });
                        }
                        const jumpEvent: SnakesJumpEvent = {
                            color: actor,
                            fromPos: currentTile,
                            dice: rollVal,
                            landedTile: landed,
                            finalTile,
                            kind: link ? link.kind : 'walk',
                            linkId: link?.id ?? null,
                        };
                        return {
                            ...prev,
                            currentPlayer: nextActor,
                            diceValue: rollVal,
                            lastSnakesJump: jumpEvent,
                            positions: {
                                ...prev.positions,
                                [actor]: [finalTile],
                            },
                            lastUpdate: Date.now(),
                        };
                    }

                    // Standard 15x15 & Mini 11x11 live training simulation
                    const nextProfile = getBoardProfile(prev.boardVariant);
                    const nextPositions: Record<PlayerColor, number[]> = {
                        green: [...(prev.positions.green ?? [])],
                        yellow: [...(prev.positions.yellow ?? [])],
                        blue: [...(prev.positions.blue ?? [])],
                        red: [...(prev.positions.red ?? [])],
                    };
                    const actorTokens = nextPositions[actor];
                    const activeIndices = actorTokens
                        .map((p, idx) => (p >= 0 && p < nextProfile.pathLen ? idx : -1))
                        .filter((idx) => idx >= 0);
                    const homeIndices = actorTokens
                        .map((p, idx) => (p < 0 ? idx : -1))
                        .filter((idx) => idx >= 0);

                    let targetIdx =
                        activeIndices.length > 0
                            ? activeIndices[stepNum % activeIndices.length]
                            : 0;

                    // In Power Mode, occasionally line up a real Power Tile landing so users see all 4 powers in action
                    if (prev.gameMode === 'power' && activeIndices.length > 0 && stepNum % 2 === 0) {
                        for (const candIdx of activeIndices) {
                            const p = actorTokens[candIdx];
                            for (let d = 1; d <= 6; d++) {
                                const pt = nextProfile.sharedPath[(p + d) % nextProfile.pathLen];
                                if (
                                    pt &&
                                    (prev.powerTiles || []).some((t) => t.r === pt.r && t.c === pt.c)
                                ) {
                                    targetIdx = candIdx;
                                    rollVal = d;
                                    break;
                                }
                            }
                        }
                    } else if (rollVal === 6 && homeIndices.length > 0 && activeIndices.length < 2) {
                        targetIdx = homeIndices[0];
                    }

                    setLastRoll(rollVal);

                    const currentPos = actorTokens[targetIdx];
                    const startIdx = nextProfile.cornerSlots[colorCorner[actor]].startIdx;
                    const fromPos = currentPos < 0 ? startIdx : currentPos;
                    let nextPos =
                        currentPos < 0
                            ? startIdx
                            : (currentPos + rollVal) % nextProfile.pathLen;

                    let nextShields = [...(prev.activeShields || [])];
                    let nextNukeFlash: { r: number; c: number }[] = [];
                    let nextCtfState = prev.ctfState ? { ...prev.ctfState } : null;
                    let triggeredPower: ShowcasePowerKind | null = null;
                    let capturedRival = false;

                    const landedPt = nextProfile.sharedPath[nextPos];
                    const pwrIdx =
                        prev.gameMode === 'power' && landedPt
                            ? (prev.powerTiles || []).findIndex(
                                  (pt) => pt.r === landedPt.r && pt.c === landedPt.c,
                              )
                            : -1;

                    if (pwrIdx >= 0 && landedPt) {
                        triggeredPower = POWER_TILE_KINDS[pwrIdx % POWER_TILE_KINDS.length];
                        flashTileHighlight(`pwr-${landedPt.r}-${landedPt.c}`, 2600);

                        if (triggeredPower === 'boost') {
                            nextPos = (nextPos + 6) % nextProfile.pathLen;
                            pushLiveEventTip({
                                id: `pwr-boost-${Date.now()}`,
                                badge: 'POWER · BOOST (+6)',
                                detail: `${actor.toUpperCase()} triggered Overdrive Boost and surged +6 tiles ahead`,
                                tone: 'warn',
                                icon: 'power',
                                powerKind: 'boost',
                            });
                        } else if (triggeredPower === 'shield') {
                            nextShields = [
                                ...nextShields.filter(
                                    (s) => !(s.color === actor && s.tokenIdx === targetIdx),
                                ),
                                { color: actor, tokenIdx: targetIdx },
                            ];
                            pushLiveEventTip({
                                id: `pwr-shield-${Date.now()}`,
                                badge: 'POWER · SHIELD ARMED',
                                detail: `${actor.toUpperCase()} armed a hex Shield — immune to the next rival capture`,
                                tone: 'accent',
                                icon: 'power',
                                powerKind: 'shield',
                            });
                        } else if (triggeredPower === 'teleport') {
                            // Warp onto the next forward Star Safe tile
                            for (let offset = 4; offset < nextProfile.pathLen; offset++) {
                                const cand = (nextPos + offset) % nextProfile.pathLen;
                                const candPt = nextProfile.sharedPath[cand];
                                if (
                                    candPt &&
                                    nextProfile.safePositions.some(
                                        (sp) => sp.r === candPt.r && sp.c === candPt.c,
                                    )
                                ) {
                                    nextPos = cand;
                                    break;
                                }
                            }
                            pushLiveEventTip({
                                id: `pwr-tp-${Date.now()}`,
                                badge: 'POWER · TELEPORT WARP',
                                detail: `${actor.toUpperCase()} warped directly onto a Star Safe lane`,
                                tone: 'positive',
                                icon: 'power',
                                powerKind: 'teleport',
                            });
                        } else if (triggeredPower === 'nuke') {
                            const blastCells: { r: number; c: number }[] = [];
                            for (let d = -2; d <= 2; d++) {
                                const idx =
                                    (nextPos + d + nextProfile.pathLen) % nextProfile.pathLen;
                                const bpt = nextProfile.sharedPath[idx];
                                if (bpt) blastCells.push({ r: bpt.r, c: bpt.c });
                                for (const rival of activeSeatColors) {
                                    if (rival === actor) continue;
                                    nextPositions[rival] = nextPositions[rival].map((rp) =>
                                        rp === idx ? -1 : rp,
                                    );
                                }
                            }
                            nextNukeFlash = blastCells;
                            if (clearNukeTimerRef.current) {
                                window.clearTimeout(clearNukeTimerRef.current);
                            }
                            clearNukeTimerRef.current = window.setTimeout(() => {
                                setDemoState((cur) => ({ ...cur, nukeFlash: [] }));
                            }, 900);
                            pushLiveEventTip({
                                id: `pwr-nuke-${Date.now()}`,
                                badge: 'POWER · NUKE BLAST',
                                detail: `${actor.toUpperCase()} detonated a 3-tile shockwave clearing nearby rivals`,
                                tone: 'negative',
                                icon: 'power',
                                powerKind: 'nuke',
                            });
                        }
                    }

                    // Rival capture check on non-safe squares
                    const finalPt = nextProfile.sharedPath[nextPos];
                    const isFinalSafe = Boolean(
                        finalPt &&
                            nextProfile.safePositions.some(
                                (sp) => sp.r === finalPt.r && sp.c === finalPt.c,
                            ),
                    );
                    if (!isFinalSafe && finalPt) {
                        for (const rival of activeSeatColors) {
                            if (rival === actor) continue;
                            nextPositions[rival] = nextPositions[rival].map((rp, rIdx) => {
                                if (rp !== nextPos) return rp;
                                const shielded = nextShields.some(
                                    (s) => s.color === rival && s.tokenIdx === rIdx,
                                );
                                if (shielded) {
                                    nextShields = nextShields.filter(
                                        (s) => !(s.color === rival && s.tokenIdx === rIdx),
                                    );
                                    return rp;
                                }
                                capturedRival = true;
                                return -1;
                            });
                        }
                    }

                    if (capturedRival && !triggeredPower) {
                        pushLiveEventTip({
                            id: `cap-${Date.now()}`,
                            badge: 'TACTIC · RIVAL CAPTURE',
                            detail: `${actor.toUpperCase()} captured an exposed rival token and sent it back to base`,
                            tone: 'positive',
                            icon: prev.gameMode === 'quicky' ? 'quicky' : 'classic',
                        });
                    }

                    // CTF Flag Beacon demo when passing/landing near center beacon
                    if (prev.gameMode === 'ctf' && nextCtfState) {
                        if (
                            nextCtfState.status === 'ground' &&
                            Math.abs(nextPos - nextCtfState.tileIndex) <= 3
                        ) {
                            nextCtfState = {
                                ...nextCtfState,
                                status: 'carried',
                                carrier: actor,
                                tileIndex: nextPos,
                            };
                            pushLiveEventTip({
                                id: `ctf-claim-${Date.now()}`,
                                badge: 'CTF · FLAG CLAIMED',
                                detail: `${actor.toUpperCase()} secured the Flag Beacon — escort home to score`,
                                tone: 'warn',
                                icon: 'ctf',
                            });
                        } else if (nextCtfState.status === 'carried' && nextCtfState.carrier === actor) {
                            nextCtfState = { ...nextCtfState, tileIndex: nextPos };
                        }
                    }

                    const fromPt = nextProfile.sharedPath[fromPos];
                    if (fromPt && finalPt) {
                        setTrajectory({
                            id: Date.now(),
                            color: actor,
                            fromR: fromPt.r,
                            fromC: fromPt.c,
                            toR: finalPt.r,
                            toC: finalPt.c,
                            rollVal,
                            landedSpecial:
                                triggeredPower !== null
                                    ? 'power'
                                    : isFinalSafe
                                      ? 'safe'
                                      : null,
                            powerKind: triggeredPower,
                            captured: capturedRival,
                        });
                    }

                    actorTokens[targetIdx] = nextPos;
                    nextPositions[actor] = actorTokens;
                    return {
                        ...prev,
                        currentPlayer: nextActor,
                        diceValue: rollVal,
                        positions: nextPositions,
                        activeShields: nextShields,
                        nukeFlash: nextNukeFlash,
                        ctfState: nextCtfState,
                        lastUpdate: Date.now(),
                    };
                });

                setIsRolling(false);
                if (clearDiceTimerRef.current) window.clearTimeout(clearDiceTimerRef.current);
                if (clearArcTimerRef.current) window.clearTimeout(clearArcTimerRef.current);
                clearDiceTimerRef.current = window.setTimeout(() => {
                    setDemoState((cur) => ({ ...cur, diceValue: null }));
                }, 1350);
                clearArcTimerRef.current = window.setTimeout(() => {
                    setTrajectory(null);
                }, 1650);
            }, delay);
        },
        [isRolling, reduced, activeSeatColors, colorCorner, pushLiveEventTip, flashTileHighlight],
    );

    const handleTestRoll = useCallback(() => {
        executeTrainingStep(true);
    }, [executeTrainingStep]);

    const handleSelectInspectTile = useCallback(
        (tile: InspectableTile) => {
            getSoundEngine().play('ui_select');
            const tone: ShowcaseTrainingTip['tone'] =
                tile.kind === 'power'
                    ? tile.powerKind === 'nuke'
                        ? 'negative'
                        : tile.powerKind === 'teleport'
                          ? 'positive'
                          : tile.powerKind === 'shield'
                            ? 'accent'
                            : 'warn'
                    : tile.kind === 'snake'
                      ? 'negative'
                      : tile.kind === 'ctf'
                        ? 'warn'
                        : 'positive';
            pushLiveEventTip(
                {
                    id: `inspect-${tile.id}-${Date.now()}`,
                    badge: tile.title,
                    detail: tile.detail,
                    tone,
                    icon: effectiveMode,
                    powerKind: tile.powerKind,
                },
                4800,
            );
        },
        [effectiveMode, pushLiveEventTip],
    );

    const snakesTheme: SnakesVisualTheme =
        theme === 'light' || theme === 'daybreak'
            ? 'daybreak'
            : theme === 'retro'
              ? 'retro'
              : '3077';

    const planeTransform =
        viewMode === '3d'
            ? `rotateX(${(orbitRx + tiltOffset.rx).toFixed(2)}deg) rotateY(${tiltOffset.ry.toFixed(2)}deg) rotateZ(${orbitRz.toFixed(2)}deg) scale(${zoom3D.toFixed(2)})`
            : 'rotateX(0deg) rotateY(0deg) rotateZ(0deg) scale(0.95)';

    const isLiveOnlineActive = Boolean(liveOnline?.active);
    const isOnlineMatched = Boolean(
        liveOnline?.active && (liveOnline.mmStatus === 'matched' || liveOnline.isLockInActive),
    );
    const isLiveSquadActive = Boolean(liveSquad);
    const isTrainingIdle = !isLiveSquadActive && !isLiveOnlineActive;

    // Continuous silent autonomous training loop (paused in live rooms, hidden tabs, dragging, or reduced motion)
    useEffect(() => {
        if (!isTrainingIdle || !autoPlay || reduced || pageHidden || isDraggingOrbit) return;
        const iv = window.setInterval(() => {
            executeTrainingStep(false);
        }, 2350);
        return () => window.clearInterval(iv);
    }, [isTrainingIdle, autoPlay, reduced, pageHidden, isDraggingOrbit, executeTrainingStep]);

    // Gentle rotation of curated mode tips when no live event callout is showing
    useEffect(() => {
        if (!isTrainingIdle || !autoPlay || pageHidden || liveEventTip) return;
        const iv = window.setInterval(() => {
            setTipIdx((idx) => (idx + 1) % modeTips.length);
        }, 5600);
        return () => window.clearInterval(iv);
    }, [isTrainingIdle, autoPlay, pageHidden, liveEventTip, modeTips.length]);

    const activeTrainingTip = liveEventTip ?? modeTips[tipIdx % modeTips.length] ?? modeTips[0];

    const opponentsForSocial = useMemo(() => {
        const myColor = social?.myColor ?? 'green';
        if (liveSquad) {
            return (liveSquad.lobbyState.slots || [])
                .filter((s) => s.status === 'joined' && s.color !== myColor)
                .map((s) => ({
                    color: s.color,
                    name: s.playerName || s.color.toUpperCase(),
                }));
        }
        if (liveOnline && liveOnline.matchedPlayers.length > 0) {
            return liveOnline.matchedPlayers
                .filter((p) => p.color !== myColor)
                .map((p) => ({ color: p.color, name: p.username }));
        }
        return [];
    }, [liveSquad, liveOnline, social?.myColor]);

    const heightClass =
        size === 'hero' ? 'min-h-[450px] lg:min-h-[520px]' : 'min-h-[410px] xl:min-h-[470px]';

    return (
        <div className="relative w-full flex flex-col items-center gap-3">
            {/* Dedicated Overhead Lane: Live Setting Telemetry (Squad/Online) OR Interactive Training Tip Ticker (Idle) */}
            <div className="relative w-full min-h-[38px] flex items-center justify-center z-30 pointer-events-none">
                {isLiveSquadActive || isLiveOnlineActive || Boolean(settingNotice) ? (
                    <TableSettingOverlay notice={settingNotice ?? null} />
                ) : (
                    activeTrainingTip && (
                        <ShowcaseTrainingBanner
                            tip={activeTrainingTip}
                            tipIndex={tipIdx % modeTips.length}
                            tipCount={modeTips.length}
                            autoPlay={autoPlay && !reduced}
                            onPrevTip={() => {
                                getSoundEngine().play('ui_select');
                                setLiveEventTip(null);
                                setTipIdx((idx) => (idx - 1 + modeTips.length) % modeTips.length);
                            }}
                            onNextTip={() => {
                                getSoundEngine().play('ui_select');
                                setLiveEventTip(null);
                                setTipIdx((idx) => (idx + 1) % modeTips.length);
                            }}
                        />
                    )
                )}
            </div>

            <div
                ref={stageRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={endOrbitDrag}
                onPointerCancel={endOrbitDrag}
                onPointerLeave={handlePointerLeave}
                className={`arena-3d-viewport relative w-full ${heightClass} flex flex-col items-center justify-center select-none ${
                    viewMode === '3d'
                        ? isDraggingOrbit
                            ? 'cursor-grabbing'
                            : 'cursor-grab'
                        : ''
                }`}
            >
                {/* Ambient Studio Tabletop Under-Glow */}
                <div className="arena-3d-ambient-glow" aria-hidden="true" />

                {/* Hardware-Accelerated CSS 3D / Top-Down Stage */}
                <div className="arena-3d-stage" data-view-mode={viewMode}>
                    <div
                        ref={boardPlaneRef}
                        className="arena-3d-board-plane arena-showcase-realistic"
                        data-view-mode={viewMode}
                        data-board-variant={boardVariant}
                        data-dragging={isDraggingOrbit ? 'true' : 'false'}
                        data-auto-orbit={autoOrbit ? 'true' : 'false'}
                        style={{
                            width: `${boardSquarePx}px`,
                            height: `${boardSquarePx}px`,
                            transform: planeTransform,
                        }}
                    >
                        {/* Physical Extruded 3D Ceramic/Obsidian Slab Rim (3D Mode Only) */}
                        {viewMode === '3d' && (
                            <div className="arena-3d-slab-extrusion" aria-hidden="true" />
                        )}

                        {boardVariant === 'snakes10' ? (
                            <SnakesBoard
                                squarePx={boardSquarePx}
                                players={players}
                                uiSlots={uiSlots}
                                gameState={demoState}
                                spectatorMode
                                playerCount={effectiveMatchType}
                                canInteract={false}
                                theme={snakesTheme}
                                onTokenClick={NOOP_TOKEN_CLICK}
                            />
                        ) : (
                            <BoardGrid
                                squarePx={boardSquarePx}
                                pathCells={pathCells}
                                colorCorner={colorCorner}
                                localGameState={demoState}
                                players={players}
                                activeColor={demoState.currentPlayer}
                                counterRotationDeg={0}
                                boardVariant={boardVariant}
                                playerCount={effectiveMatchType}
                            >
                                {ALL_COLORS.map((color) => {
                                    const corner = colorCorner[color];
                                    if (!profile.activeCorners.includes(corner)) return null;
                                    const isActivePlayer = players.some((p) => p.color === color);
                                    if (effectiveMatchType === '1v1' && !isActivePlayer) return null;

                                    const rawPositions = demoState.positions[color] ?? [];
                                    const tokensInHome = rawPositions
                                        .map((pos, idx) => (Number(pos) === -1 ? idx : -1))
                                        .filter((idx) => idx !== -1);
                                    const cornerSlot = profile.cornerSlots[corner];

                                    return (
                                        <HomeBlock
                                            key={color}
                                            color={color}
                                            corner={corner}
                                            gridRow={cornerSlot.gridRow}
                                            gridCol={cornerSlot.gridCol}
                                            tokensInHome={tokensInHome}
                                            finishedTokens={[]}
                                            positions={rawPositions}
                                            colorCorner={colorCorner}
                                            viewerColor="green"
                                            onTokenClick={NOOP_TOKEN_CLICK}
                                            isDraggable={false}
                                            counterRotationDeg={0}
                                            diceValue={demoState.diceValue}
                                            gamePhase={demoState.gamePhase}
                                            currentPlayer={demoState.currentPlayer}
                                            showHotkeys={false}
                                            boardVariant={boardVariant}
                                            hasChamferedChassis
                                        />
                                    );
                                })}
                                <BoardTokens
                                    players={players}
                                    localGameState={demoState}
                                    colorCorner={colorCorner}
                                    address={undefined}
                                    spectatorMode
                                    canInteract={false}
                                    playerCount={effectiveMatchType}
                                    handleTokenClick={NOOP_TOKEN_CLICK}
                                    counterRotationDeg={0}
                                />
                            </BoardGrid>
                        )}

                        {/* Interactive Training Tabletop Layer (Clickable Power/Special Tile Inspector + Jump-Arc Trajectory + 3D Orbit Ring) */}
                        {isTrainingIdle && (
                            <Showcase3DInspectorLayer
                                viewMode={viewMode}
                                boardVariant={boardVariant}
                                gameMode={effectiveMode}
                                gameState={demoState}
                                inspectEnabled={inspectEnabled}
                                hoveredTileId={hoveredTileId}
                                highlightedTileId={highlightedTileId}
                                onHoverTile={setHoveredTileId}
                                onSelectTile={handleSelectInspectTile}
                                trajectory={trajectory}
                                isDraggingOrbit={isDraggingOrbit}
                                orbitZDeg={orbitRz}
                            />
                        )}

                        {/* Live Corner Seats: Squad Live Room, Online Queue/Matched Seating, or Quiet Idle Pilot */}
                        <BoardCornerSeatsOverlay
                            colorCorner={colorCorner}
                            activeCorners={profile.activeCorners}
                            matchType={effectiveMatchType}
                            viewMode={viewMode}
                            idleSelf={idleSelf}
                            liveOnline={liveOnline}
                            liveSquad={liveSquad}
                            emotes={social?.emotes}
                            chats={social?.chats}
                        />

                        {/* Tactical Online Matchmaking Radar Overlay */}
                        {isLiveOnlineActive && liveOnline && (
                            <BoardRadarOverlay
                                mmStatus={liveOnline.mmStatus}
                                searchTime={liveOnline.searchTime}
                                gameMode={liveOnline.gameMode}
                                matchType={liveOnline.matchType}
                                lockInSecondsLeft={liveOnline.lockInSecondsLeft}
                                isLockInActive={liveOnline.isLockInActive}
                                secondsToJoin={liveOnline.secondsToJoin}
                                seatedCount={liveOnline.matchedPlayers.length}
                                totalSeats={liveOnline.matchType === '1v1' ? 2 : 4}
                            />
                        )}

                        {/* Live Social Projectiles Flying Between Seated Corner Yards */}
                        {social && social.projectiles.length > 0 && (
                            <BoardProjectileLayer
                                projectiles={social.projectiles}
                                uiSlots={uiSlots}
                                anchorRootRef={boardPlaneRef}
                            />
                        )}
                    </div>
                </div>

                {/* Desktop Popover Slot (InvitePopupSheet) */}
                {overlaySlot}
            </div>

            {/* Live Comms / Quick-React Bar (Squad Room or Online Matched Lock-In) */}
            {social && isLiveSquadActive && (
                <LiveTableCommsBar
                    mode="squad"
                    matchType={effectiveMatchType}
                    social={social}
                    opponents={opponentsForSocial}
                />
            )}
            {social && isOnlineMatched && liveOnline && (
                <LiveTableCommsBar
                    mode="online-matched"
                    matchType={effectiveMatchType}
                    social={social}
                    opponents={opponentsForSocial}
                    lockInSecondsLeft={liveOnline.lockInSecondsLeft}
                    onEnterNow={liveOnline.onEnterNow}
                />
            )}

            {/* Floating Camera + Interactive Training Command Dock */}
            <div className="z-20 flex flex-wrap items-center justify-center gap-1 px-2 py-1 rounded-full bg-surface-panel/90 backdrop-blur-md border border-line-soft shadow-lg">
                {(
                    [
                        { id: 'top', label: 'Top-Down' },
                        { id: '3d', label: '3D Tilt' },
                    ] as const
                ).map((mode) => (
                    <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                            setViewMode(mode.id);
                            if (mode.id === 'top') {
                                setTiltOffset({ rx: 0, ry: 0 });
                                setAutoOrbit(false);
                            }
                        }}
                        aria-pressed={viewMode === mode.id}
                        className={`px-2.5 py-0.5 rounded-full text-ludo-xs font-semibold transition-colors cursor-pointer ${
                            viewMode === mode.id
                                ? 'bg-surface-recessed text-ink-strong border border-line-soft'
                                : 'text-ink-faint hover:text-ink-muted'
                        }`}
                    >
                        {mode.label}
                    </button>
                ))}

                {viewMode === '3d' && (
                    <>
                        <span className="w-px h-3 bg-line-soft mx-0.5" aria-hidden="true" />
                        {(
                            [
                                { id: 'iso', label: 'Iso 45' },
                                { id: 'hero', label: 'Low Hero' },
                                { id: 'seat', label: 'My Seat' },
                            ] as const
                        ).map((preset) => (
                            <button
                                key={preset.id}
                                type="button"
                                onClick={() => apply3DPreset(preset.id)}
                                aria-pressed={cameraPreset === preset.id && !autoOrbit}
                                className={`px-2 py-0.5 rounded-full text-ludo-xs font-medium transition-colors cursor-pointer ${
                                    cameraPreset === preset.id && !autoOrbit
                                        ? 'bg-accent-soft text-accent'
                                        : 'text-ink-faint hover:text-ink-strong'
                                }`}
                            >
                                {preset.label}
                            </button>
                        ))}

                        <button
                            type="button"
                            onClick={() => setAutoOrbit((v) => !v)}
                            aria-pressed={autoOrbit}
                            title="Toggle gentle 3D turntable auto-orbit"
                            className={`px-2 py-0.5 rounded-full text-ludo-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                autoOrbit
                                    ? 'bg-accent-soft text-accent'
                                    : 'text-ink-faint hover:text-ink-strong'
                            }`}
                        >
                            <OverviewCompassIcon className="w-3 h-3" active={autoOrbit} />
                            <span>Orbit</span>
                        </button>

                        <div className="inline-flex items-center gap-0.5 px-1">
                            <button
                                type="button"
                                onClick={() => setZoom3D((z) => Math.max(0.82, Number((z - 0.08).toFixed(2))))}
                                aria-label="Zoom out 3D board"
                                className="w-5 h-5 rounded-full text-ludo-xs font-mono font-bold text-ink-faint hover:text-ink-strong hover:bg-surface-recessed cursor-pointer"
                            >
                                -
                            </button>
                            <button
                                type="button"
                                onClick={() => setZoom3D((z) => Math.min(1.24, Number((z + 0.08).toFixed(2))))}
                                aria-label="Zoom in 3D board"
                                className="w-5 h-5 rounded-full text-ludo-xs font-mono font-bold text-ink-faint hover:text-ink-strong hover:bg-surface-recessed cursor-pointer"
                            >
                                +
                            </button>
                        </div>
                    </>
                )}

                {isTrainingIdle && (
                    <>
                        <span className="w-px h-3 bg-line-soft mx-0.5" aria-hidden="true" />
                        <button
                            type="button"
                            onClick={() => {
                                getSoundEngine().play('ui_select');
                                setInspectEnabled((v) => {
                                    const next = !v;
                                    if (!next) setHoveredTileId(null);
                                    return next;
                                });
                            }}
                            aria-pressed={inspectEnabled}
                            title="Highlight Power Tiles, Safe Zones, and special squares"
                            className={`px-2 py-0.5 rounded-full text-ludo-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                inspectEnabled
                                    ? 'bg-accent-soft text-accent'
                                    : 'text-ink-faint hover:text-ink-strong'
                            }`}
                        >
                            <EyeSpectateIcon className="w-3 h-3" active={inspectEnabled} />
                            <span>Inspect</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                getSoundEngine().play('ui_select');
                                setAutoPlay((v) => !v);
                            }}
                            aria-pressed={autoPlay}
                            title={autoPlay ? 'Pause live training demo' : 'Resume live training demo'}
                            className={`px-2 py-0.5 rounded-full text-ludo-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                autoPlay
                                    ? 'bg-positive/15 text-positive'
                                    : 'text-ink-faint hover:text-ink-strong'
                            }`}
                        >
                            <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                    autoPlay ? 'bg-positive desktop-live-dot' : 'bg-ink-faint'
                                }`}
                                aria-hidden="true"
                            />
                            <span>{autoPlay ? 'Auto' : 'Paused'}</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleTestRoll}
                            disabled={isRolling}
                            className="px-2.5 py-0.5 rounded-full text-ludo-xs font-semibold text-accent hover:bg-surface-hover inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        >
                            <DiceCubeIcon className="w-3.5 h-3.5" active />
                            <span className="tabular-nums">
                                {isRolling ? 'Rolling' : `Roll · ${lastRoll}`}
                            </span>
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

export default DesktopArenaShowcase;
