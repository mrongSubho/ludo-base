'use client';

/**
 * seatTypes.ts — shared prop contract for the three flank units.
 * Kept separate from characterVisuals so the reaction-engine types never
 * create a runtime import cycle with the visual router.
 */

import type { GameState, PowerType } from '@3077/engine/types';
import type { Corner } from '@3077/engine/boardLayout';
import type {
    DesktopStageFeed,
    FlankSide,
    SeatCharacterVisual,
    SeatPlayer,
} from './characterVisuals';
import type { CharacterReaction } from './useCharacterReactionEngine';

export interface CharacterSeatProps {
    player: SeatPlayer;
    visual: SeatCharacterVisual;
    reaction: CharacterReaction | null;
    side: FlankSide;
    corner: Corner;
    isActive: boolean;
    isMe: boolean;
    /** Seconds left on the turn clock (0 when there is none). */
    timeLeft: number;
    hasTurnClock: boolean;
    localGameState: GameState;
    stageFeed: DesktopStageFeed;
    playerCount: string | number;
    gameMode: string;
    canRoll: boolean;
    spectatorMode: boolean;
    armoryVariant: 'strip' | 'grid';
    canUsePowers: boolean;
    targetingType: PowerType | null;
    onUsePower?: (type: PowerType) => void;
    onRollDice?: () => void;
}
