export type PlayerColor = 'green' | 'red' | 'yellow' | 'blue';
export type PowerType = 'shield' | 'boost' | 'nuke' | 'teleport';
export type Corner = 'BL' | 'BR' | 'TR' | 'TL';
export type ColorCorner = Record<PlayerColor, Corner>;
export type BoardVariant = 'standard' | 'mini11_1v1' | 'snakes10';
export type FreeTurnTimerSecs = 10 | 15 | 20;

/** Authoritative 2-phase animation & commentary record for a Snakes & Ladders move. */
export interface SnakesJumpEvent {
    color: PlayerColor;
    fromPos: number;
    dice: number;
    landedTile: number;
    finalTile: number;
    kind: 'walk' | 'ladder' | 'snake';
    linkId?: string | null;
}

/** Authoritative Capture the Flag telemetry & steal/extraction state. */
export interface CtfFlagEvent {
    kind: 'pickup' | 'steal' | 'handoff' | 'extract' | 'star_shielded';
    actor: PlayerColor;
    victim?: PlayerColor | null;
    tileIndex: number;
    seq: number;
}

export interface CtfFlagState {
    /** Global outer-track index [0..pathLen-1] while on ground (or carrier position when carried). */
    tileIndex: number;
    /** Current flag carrier color, or null while neutral on ground. */
    carrier: PlayerColor | null;
    /** 'ground' = un-captured beacon; 'carried' = attached to carrier token 0. */
    status: 'ground' | 'carried';
    /** Per-color steal counters for live ledger & post-match MVP stats. */
    stealsByColor: Record<PlayerColor, number>;
    /** Total steals this match. */
    totalSteals: number;
    /** Last tactical event for feed callouts, SFX timing, and steal camera shake. */
    lastEvent?: CtfFlagEvent | null;
}
export type DiceThemeId = '3077' | 'retro' | 'daybreak';
import type { BotDifficulty } from './constants';
import type { RematchSignalPayload } from './rematch';
export type { BotDifficulty };
// One held power item. expiresAt (ms epoch) refreshes on re-pickup of the
// same type; expiry sweeps run on every game transition.
export interface PowerItem {
    type: PowerType;
    expiresAt: number;
}

/** Per-color combat counters for the post-match sheet (tokens sent home). */
export interface MatchCaptureStat {
    /** Tokens this color sent to base. */
    kicks: number;
    /** Tokens of this color that were sent to base. */
    gotKicked: number;
}
export type MatchCaptureStats = Record<PlayerColor, MatchCaptureStat>;

export type GameActionType = 'ROLL_DICE' | 'MOVE_TOKEN' | 'SYNC_STATE' | 'TURN_SWITCH' | 'SYNC_PROFILE' | 'START_GAME' | 'DICE_COMMIT' | 'DICE_REVEAL' | 'DICE_REVEAL_SIGNAL' | 'BET_WINDOW_OPEN' | 'BET_WINDOW_CLOSED' | 'ENGINE_STATE' | 'CMD_REQUEST_TRUST' | 'POWER_HAND' | 'EMOTE' | 'CHAT' | 'REMATCH' | 'PROJECTILE';
export type GameIntentType = 'REQUEST_ROLL' | 'REQUEST_MOVE' | 'REQUEST_POWER';

export interface GameIntentPayloads {
    // A client may REQUEST a roll; it may never name the face. The dice value
    // only ever comes from the host's authoritative state (or Edge RNG for the
    // host's own seat). `Record<string, never>` makes a face unrepresentable
    // at the type level, not merely ignored at runtime.
    REQUEST_ROLL: Record<string, never>;
    REQUEST_MOVE: { color: PlayerColor; tokenIndex: number };
    /**
     * PW-3: a guest asks the host to spend one of ITS held powers. The host is
     * the authority for inventory, so it re-checks that the colour actually
     * holds the type and that `powerSpentThisTurn` is still false before
     * applying anything. No expiry, no state, no position is accepted here.
     */
    REQUEST_POWER: { color: PlayerColor; power: PowerType; tokenIndex?: number };
}

export type GameIntent = {
    [T in GameIntentType]: {
        type: T;
        payload: GameIntentPayloads[T];
        sender?: string;
        intentId: string;
    };
}[GameIntentType];

export interface GameActionPayloads {
    ROLL_DICE: { isRolling?: boolean; diceValue?: number | null; rollId?: string | null };
    MOVE_TOKEN: { payload: { color: PlayerColor; tokenIndex: number; steps: number; targetPosition: number } };
    SYNC_STATE: unknown;
    TURN_SWITCH: { nextPlayer: PlayerColor | null };
    SYNC_PROFILE: unknown;
    START_GAME: StartGamePayload;
    DICE_COMMIT: { sender: string; hash: string };
    DICE_REVEAL: { sender: string; nonce: string };
    DICE_REVEAL_SIGNAL: unknown;
    BET_WINDOW_OPEN: BetWindowPayload;
    BET_WINDOW_CLOSED: BetWindowClosedPayload;
    ENGINE_STATE: unknown;
    CMD_REQUEST_TRUST: { color: PlayerColor; isBotTrusted: boolean; isKicked: boolean };
    /**
     * PW-3: host → one guest, over that guest's own DataConnection. Carries only
     * that seat's hand, so a shared broadcast never exposes opponent powers.
     */
    POWER_HAND: { color: PlayerColor; hand: PowerItem[]; matchId?: string };
    /** G5 preset emote float (not a DM — no encryption required). */
    EMOTE: { emoteId: string; color: PlayerColor; actor?: string; customText?: string; assetUrl?: string; t?: number };
    /** In-match lobby chat bubble (seat-local, not a DM). */
    CHAT: { text: string; color: PlayerColor; actor?: string; audience?: 'all' | 'team'; t?: number };
    /** Post-match rematch handshake (never mutates active game state). */
    REMATCH: RematchSignalPayload;
    /** Seat-to-seat social throwable projectile (visual only, never mutates state). */
    PROJECTILE: { id?: string; projectileId: string; fromColor: PlayerColor; toColor: PlayerColor; actor?: string; t?: number };
}

export type GameActionPayload<T extends GameActionType> = GameActionPayloads[T];

// ─── Spectator & Betting Types ───
export type BetType = 'winner' | 'dice_roll' | 'elimination' | 'custom';

export interface BetWindowPayload {
    windowId: string;
    betType: BetType;
    expiresAt: number;           // epoch ms — spectators close UI at this time
    matchId?: string;
}

export interface BetWindowClosedPayload {
    windowId: string;
    windowClosedAt: string;      // ISO — bets after this are invalid server-side
}

export interface SpectatorBet {
    match_id: string;
    bet_type: BetType;
    bet_value: string;
    amount: number;
    odds?: number;
    potential_payout?: number;
    window_closed_at: string;    // snapshot from BET_WINDOW_CLOSED event
}

/** Wire form of a power tile — type is authority-only until pickup. */
export interface PowerTilePublic {
    r: number;
    c: number;
}
export interface PowerTile extends PowerTilePublic {
    type: PowerType;
}

export type SeatPresenceState = 'active' | 'window_blurred' | 'tab_hidden' | 'disconnected';
export type SeatControlMode = 'human' | 'afk_random_bot' | 'kicked_smart_bot' | 'left_forfeited';
export type KickReason = 'afk_timeout' | 'afk_limit_5' | 'disconnect_timeout' | 'explicit_leave';

export interface AfkPlayerStats {
    mode?: SeatControlMode;
    isAutoPlaying: boolean;
    consecutiveTurns: number;
    totalTriggers: number;
    afkTriggers?: number;
    isKicked: boolean;
    afkSinceAt?: number | null;
    afkDeadlineAt?: number | null;
    afkWindowMs?: number | null;
    presence?: SeatPresenceState;
    presenceUpdatedAt?: number | null;
    kickReason?: KickReason | null;
    kickedAt?: number | null;
    /** Soft-nudge warning flag: 1 free auto-played turn for active connected players before Strike 1. */
    warnedLastTurn?: boolean;
    /** Consecutive clean human turns since last timeout/strike (used for bounded strike forgiveness). */
    cleanTurnsSinceLastAfk?: number;
    /** Total strikes forgiven this match via clean play (capped at AFK_MAX_FORGIVEN_STRIKES). */
    forgivenStrikes?: number;
    /** Monotonic lifetime AFK trigger count for audit/anti-abuse (never decays). */
    lifetimeAfkEvents?: number;
    /** Number of turn-arrival disconnect graces consumed (1st gets 10s, subsequent get 5s). */
    disconnectGraceCount?: number;
}

export interface BoardPlayer {
    name: string;
    level: number;
    lxp?: number;
    rxp?: number;
    avatar: string;
    color: PlayerColor;
    position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
    isAi?: boolean;
    walletAddress?: string;
}

export interface GameState {
    positions: Record<PlayerColor, number[]>;
    currentPlayer: PlayerColor;
    diceValue: number | null;
    isRolling: boolean;
    gamePhase: 'rolling' | 'moving' | 'landing';
    status: 'waiting' | 'playing' | 'finished';
    winner: string | null;
    winners: string[];
    captureMessage: string | null;
    timeLeft: number;
    /** Server-authoritative turn deadline epoch timestamp (ms). */
    deadlineAt?: number | null;
    /** Server-authoritative duration of the active turn phase (ms). */
    turnDurationMs?: number | null;
    /** Free-entry custom turn timer preset selected by room host (10 | 15 | 20 seconds). */
    turnTimerSecs?: FreeTurnTimerSecs | null;
    /** Current server timer phase kind. */
    turnPhaseKind?: 'cast' | 'move' | 'ai_roll' | 'ai_move' | 'ai_turn' | null;
    /** Epoch timestamp (ms) when gameplay started, used for AFK reclaim scaling. */
    matchStartedAt?: number | null;
    /** Server-only list of lowercased wallets that were kicked or explicitly forfeited. */
    forfeitedWallets?: string[];
    /** Server-only audit map of permanently kicked / forfeited seats. */
    kickedSeats?: Partial<Record<PlayerColor, { wallet?: string; reason: KickReason; at: number }>>;
    /** Set when the match room aborts a dead match under the 30s SLO. */
    abortReason?: string | null;
    strikes: Record<PlayerColor, number>;
    /** Authority keeps `type`; wire/sanitized copies may omit it. */
    powerTiles: (PowerTile | PowerTilePublic)[];
    playerPowers: Record<PlayerColor, PowerItem[]>;
    powerSpentThisTurn: boolean;
    /** Ruleset mode ('classic' | 'power' | 'quicky' | 'snakes' | 'ctf'). Optional for older snapshots. */
    gameMode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    /** Board geometry variant ('standard' 15x15 | 'mini11_1v1' 11x11 Quicky/CTF 1v1 | 'snakes10' 10x10 Snakes). */
    boardVariant?: BoardVariant;
    /** Last committed Snakes & Ladders transition for 2-phase hop + Bézier climb/slide animation & feed. */
    lastSnakesJump?: SnakesJumpEvent | null;
    /** Authoritative Capture the Flag state (ground beacon, carrier, steals, last tactical event). */
    ctfState?: CtfFlagState | null;
    /** Active boost owner — next roll plays a bonus 6 first, then the rolled die. */
    activeBoost: PlayerColor | null;
    /** Queued rolled die (1..6) waiting for Boost Step 1 (6) to finish. */
    boostPendingDice?: number | null;
    /** Preserves capture/finish streak-break & bonus roll from Boost Step 1 to Step 2. */
    boostSubMoveBonus?: boolean;
    nukeFlash: { r: number; c: number }[];
    boostTrail: PlayerColor | null;
    activeTraps: { r: number, c: number, owner: PlayerColor }[];
    activeShields: { color: PlayerColor, tokenIdx: number }[];
    consecutiveSixes: number;
    afkStats: Record<PlayerColor, AfkPlayerStats>;
    /** Post-match combat counters (kicks / got-kicked). Safe to broadcast. */
    matchStats?: MatchCaptureStats;
    idleWarning: { player: PlayerColor; timeLeft: number } | null;
    participantPeers: Record<string, string>; // walletAddress -> peerId
    isStarted: boolean;
    isBotMatch: boolean;
    botDifficulty: BotDifficulty;
    lastUpdate: number;
    playerCount: '1v1' | '4P' | '2v2';
    matchId?: string;
    roomId?: string;
    /**
     * ENG-11: match-committed power-tile respawn seed. Minted once at match
     * start, covered by the seed signature digest, and the sole entropy for
     * replacement-tile spawns (never Date.now()). Optional on older states.
     */
    powerTileSeed?: number;
    /** Edge `match_rolls.id` for the last networked face (audit / settlement). */
    lastRollId?: string | null;
    lastAction?: { type: GameActionType; payload: unknown };
    initialBoardConfig?: {
        players: BoardPlayer[];
        colorCorner: ColorCorner;
    };
}

export type GameStateSetter = (value: GameState | ((prev: GameState) => GameState)) => void;

export interface StartGamePayload {
    initialBoardConfig: {
        players: BoardPlayer[];
        colorCorner: ColorCorner;
    };
    playerCount: '1v1' | '2v2' | '4P';
    isBotMatch: boolean;
    matchId?: string;
}

// --- Lobby System Types ---

export interface LobbySlot {
    slotIndex: number;           // 0-3
    role: 'host' | 'teammate' | 'opponent';
    color: PlayerColor;
    status: 'empty' | 'invited' | 'joined';
    playerId?: string;           // wallet address
    playerName?: string;
    playerAvatar?: string;
    peerId?: string;             // PeerJS peer ID for this connection (legacy)
    invitedAt?: number;          // Timestamp for expiration
    ready?: boolean;             // Server-owned ready flag
    /** Self-reported balance at join — host badges low-balance seats. */
    playerCoins?: number | null;
    /** True when this seat is filled by a server-authoritative AI bot (free rooms only). */
    isBot?: boolean;
}

export interface LobbyState {
    matchId?: string;            // Server matches.id UUID
    roomCode: string;
    hostId: string;
    matchType: '1v1' | '2v2' | '4P';
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    entryFee: number;
    joinPolicy?: 'open' | 'invite' | 'matchmaking' | 'clan_war';
    allowInspect?: boolean;
    allowBetting?: boolean;
    /** Free-entry-only custom turn timer preset (10 | 15 | 20 seconds). */
    turnTimerSecs?: FreeTurnTimerSecs;
    /** Free-entry-only AI bot tier for bot-filled seats. */
    botDifficulty?: BotDifficulty;
    origin?: string;
    lifecycleStatus?: string;
    joinDeadlineAt?: string | null;
    roomSecret?: string;
    slots: LobbySlot[];
    status: 'forming' | 'ready' | 'quickmatch' | 'starting' | 'playing';
    createdAt: number;
}

export interface InvitePayload {
    roomCode: string;
    hostName: string;
    hostAvatar?: string;
    matchType: '1v1' | '2v2' | '4P';
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    entryFee: number;
}

export type LobbyActionType =
    | 'LOBBY_SYNC'
    | 'LOBBY_JOIN'
    | 'LOBBY_LEAVE'
    | 'LOBBY_SWAP'
    | 'LOBBY_KICK'
    | 'LOBBY_QUICKMATCH_START'
    | 'LOBBY_QUICKMATCH_FOUND'
    | 'INVITE_SEND'
    | 'INVITE_ACCEPT'
    | 'INVITE_REJECT';
