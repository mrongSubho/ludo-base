import type { ChatEvent } from '@3077/client/chat';
import type { EmoteEvent, ProjectileEvent, ProjectileId } from '@3077/tokens/emotes';
import type { BotDifficulty, LobbySlot, LobbyState, PlayerColor } from '@3077/engine/types';
import type { MatchmakingStatus } from '@/hooks/useMatchmaking';
import type { MatchedSeatProfile } from '@/hooks/MatchQueueContext';

export type ShowcaseViewMode = 'top' | '3d';
export type Showcase3DPreset = 'iso' | 'hero' | 'seat';

export interface TableSettingNotice {
    id: string;
    badge: string;
    detail: string;
    tone: 'accent' | 'positive' | 'warn' | 'muted';
    icon: 'public' | 'inspect' | 'betting' | 'timer' | 'bots' | 'stake' | 'broadcast';
}

export type ShowcasePowerKind = 'boost' | 'shield' | 'teleport' | 'nuke';

export interface ShowcaseTrainingTip {
    id: string;
    badge: string;
    detail: string;
    tone: 'accent' | 'positive' | 'warn' | 'negative';
    icon: 'power' | 'classic' | 'quicky' | 'snakes' | 'ctf';
    powerKind?: ShowcasePowerKind;
}

export interface ShowcaseTrajectoryArc {
    id: number;
    color: PlayerColor;
    fromR: number;
    fromC: number;
    toR: number;
    toC: number;
    rollVal: number;
    landedSpecial?: 'power' | 'safe' | 'ctf' | 'ladder' | 'snake' | null;
    powerKind?: ShowcasePowerKind | null;
    captured?: boolean;
}

export interface ShowcaseLiveOnlineConfig {
    active: boolean;
    mmStatus: MatchmakingStatus;
    searchTime: number;
    activeWager: number;
    matchType: '1v1' | '2v2' | '4P';
    gameMode: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
    matchedPlayers: MatchedSeatProfile[];
    mySeatColor: PlayerColor | null;
    lockInSecondsLeft: number | null;
    isLockInActive: boolean;
    secondsToJoin: number | null;
    onEnterNow: () => void;
    onOpenProfile?: (address: string) => void;
}

export interface ShowcaseLiveSquadConfig {
    lobbyState: LobbyState;
    isHost: boolean;
    myAddress?: string;
    isHunting: boolean;
    botFillBusy: boolean;
    onInviteSlot: (slot: LobbySlot) => void;
    onSwapSeats: (fromIdx: number, toIdx: number) => void;
    onKickSlot: (slotIndex: number) => void;
    onToggleReady: (ready: boolean) => void;
    onFillSeatWithBot?: (slotIndex: number, diff: BotDifficulty) => void;
    onOpenProfile?: (address: string) => void;
}

export interface ShowcaseSocialFeed {
    myColor: PlayerColor;
    emotes: EmoteEvent[];
    chats: Array<ChatEvent & { senderName?: string }>;
    projectiles: ProjectileEvent[];
    teamChatOnly: boolean;
    onSendEmote: (event: EmoteEvent) => void;
    onSendQuickChat: (text: string) => void;
    onThrowProjectile: (projectileId: ProjectileId, toColor: PlayerColor) => void;
    onToggleTeamChat: () => void;
}
