/**
 * Ludo 3077: Game Constants
 * Global source of truth for board indices, game rules, and AI weights.
 */

// --- Board Indices & Metadata ---
export const BOARD_FINISH_INDEX = 57;
export const HOME_LANE_START_INDEX = 52;
export const TOTAL_PATH_CELLS = 52;
export const START_TILE_INDEX = 0;
export const BASE_INDEX = -1;

// --- 2v2 Teams (single source of truth) ---
// Lobby order is [host, teammate, opponent, opponent] → Green hosts with Blue.
// Seating (boardLayout), capture truce, assist, and win checks must all use this.
export const TEAM_PAIRINGS = {
    green: 'blue',
    blue: 'green',
    red: 'yellow',
    yellow: 'red',
} as const;

export const TEAM_ID = {
    green: 1,
    blue: 1,
    red: 2,
    yellow: 2,
} as const;

// --- Game Rules ---
export const DEFAULT_TURN_TIMER_SECS = 15;
export const TURN_TIMERS = {
    castMs: 12_000,
    moveMs: 15_000,
    maxDullMs: 30_000,
    aiStepMs: 1_000,
    bootGraceMs: 8_000,
    moveAnimPaddingMs: 1_500,
    rollAnimPaddingMs: 500,
} as const;
export const IDLE_WARNING_TIMER_SECS = 10;
export const MAX_CONSECUTIVE_SIXES = 3;
export const POWER_TILES_COUNT = 5;

// --- Power economy: rarity weights must sum to 1, expiry in ms ---
export const POWER_RARITY: { type: 'boost' | 'shield' | 'teleport' | 'nuke'; w: number }[] = [
    { type: 'boost', w: 0.4 },
    { type: 'shield', w: 0.25 },
    { type: 'teleport', w: 0.2 },
    { type: 'nuke', w: 0.15 },
];
export const POWER_EXPIRY_MS: Record<'boost' | 'shield' | 'teleport' | 'nuke', number> = {
    nuke: 3 * 60 * 1000,
    shield: 4 * 60 * 1000,
    boost: 5 * 60 * 1000,
    teleport: 5 * 60 * 1000,
};
export const NUKE_RADIUS = 3;
export const AFK_MAX_TRIGGERS = 5;
export const AFK_DISCONNECT_GRACE_MS = 5_000;
export const AFK_TURN_RECONNECT_GRACE_FIRST_MS = 10_000;
export const AFK_TURN_RECONNECT_GRACE_NEXT_MS = 5_000;
export const AFK_CLEAN_TURNS_TO_FORGIVE = 6;
export const AFK_MAX_FORGIVEN_STRIKES = 2;
export const AFK_BOT_ROLL_DELAY_MS = { min: 2_000, max: 4_000 } as const;
export const AFK_BOT_MOVE_DELAY_MS = { min: 3_000, max: 5_000 } as const;
export const AFK_RECLAIM_WINDOWS_MS = {
    under5Min: 10 * 60_000,
    under10Min: 8 * 60_000,
    under15Min: 6 * 60_000,
    from15Min: 5 * 60_000,
} as const;
export const AFK_CANCEL_REASON = 'USER_ACTIVITY';

// --- Dice ---
export const DICE_MIN = 1;
export const DICE_MAX = 6;
export const DICE_ROLL_SIX = 6;

// --- Chat / DM wire caps (single source of truth) ---
// DB CHECKs mirror these values exactly: `messages.content`
// (length 1..MAX_DM_CONTENT_LEN) and `live_chat.content`
// (length 1..MAX_CHAT_LEN). Change both sides together —
// DB-15/DB-16 closed on a shared constant, not on matching numbers.
export const MAX_DM_CONTENT_LEN = 4000;
export const MAX_CHAT_LEN = 500;
// --- AI Heuristics & Scoring ---
export const AI_SCORES = {
  REACH_FINISH: 1500,
  CAPTURE_TOKEN: 1000, // Stage 1: eatChess (Capture Priority)
  THREAT_AVOIDANCE: 600, // Stage 2: collideChessBack (Threat Avoidance)
  ENTER_SAFE_ZONE: 400, // Stage 3: missGrid (Safe-Star Seeking)
  PURSUIT_POSITION: 250, // Stage 4: collideChessBefore (Pursuit Positioning)
  PROMOTION: 150, // Entering home lane (Queen)
  POWER_TILE_HUNT: 120,
  EXIT_BASE: 80,
  REINFORCE_ALLY: 60,
  ENTER_HOME_LANE: 25,
  PROGRESSION_MULTIPLIER: 2, // Stage 5: getBestMoveIndex (Points per step forward)
  AVOID_TRAP: -1200, // Avoid known active enemy trap cells
  BREAK_PROTECTIVE_STACK: -300, // Prefer keeping a 2-token protective stack intact
};

// --- Animations & Delays ---
export const BOT_ROLL_DELAY_MIN = 150;
export const BOT_ROLL_DELAY_MAX = 1900;
export const BOT_MOVE_DELAY = 900;

// --- AI Difficulty Tiers (see ENGINE_LOGIC.md section 5.2) ---
// Rookie plays noisy and ignores power play, pro is the baseline brain,
// master plays clean with sharper capture/power weights and fast clocks.
export type BotDifficulty = 'rookie' | 'pro' | 'master';

export const DIFFICULTY_PARAMS: Record<BotDifficulty, {
    /** uniform score noise as a fraction of the raw score */
    noise: number;
    /** multiplier on power-tile attraction (0 = ignores power tiles) */
    powerHunt: number;
    /** multiplier on capture weight */
    capture: number;
    /** use powers at all (rookie sits on them) */
    usesPowers: boolean;
    /** roll delay window [min, max] ms */
    rollDelay: [number, number];
    /** move delay ms */
    moveDelay: number;
}> = {
    rookie:  { noise: 0.4, powerHunt: 0,   capture: 0.7, usesPowers: false, rollDelay: [600, 2200],  moveDelay: 1400 },
    pro:     { noise: 0,   powerHunt: 1,   capture: 1,   usesPowers: true,  rollDelay: [150, 1900],  moveDelay: 900 },
    master:  { noise: 0,   powerHunt: 1.3, capture: 1.5, usesPowers: true,  rollDelay: [150, 700],   moveDelay: 500 },
};
export const GUEST_SYNC_DELAY = 800; // ms to wait for host init
export const JOINER_SYNC_DELAY = 1500; // ms wait for Host PeerJS ID

/**
 * Numeric game mode for MatchPool.LobbyTicket.gameMode (uint8, <= 3).
 *
 * The DB stores the mode as free text while the contract needs a small integer,
 * so the mapping is declared once here rather than inlined per call site. An
 * unknown mode is deliberately absent, so callers get `undefined` and must fail
 * closed rather than silently sign a ticket claiming "classic".
 *
 * `matches.game_mode_code` (migration 202609300009) persists this at match start.
 */
export type GameMode = 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';

export const GAME_MODE_CODE: Record<string, number> = {
    classic: 0,
    power: 1,
    quicky: 2,
    snakes: 3,
    ctf: 4,
};

/** Declared pool shape -> MatchPool.PoolShape. Must match contracts/src/MatchPool.sol. */
export const MATCH_SHAPE = {
    '1v1': 0,
    '2v2': 1,
    '4P': 2,
} as const;

export type MatchShapeKey = keyof typeof MATCH_SHAPE;

/** Text shape from the DB -> MatchPool.PoolShape, or null when unset/invalid. */
export function shapeCodeFromText(text: string | null | undefined): number | null {
    if (!text) return null;
    return Object.prototype.hasOwnProperty.call(MATCH_SHAPE, text)
        ? MATCH_SHAPE[text as MatchShapeKey]
        : null;
}
