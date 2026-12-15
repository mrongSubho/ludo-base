'use client';

/**
 * CharacterFlankTotem.tsx — Plan B (Retro & Daybreak · 4P/2v2).
 * Vertical totem card with a tinted portrait well and active-turn breakout.
 */

import React from 'react';
import type { CharacterSeatProps } from './seatTypes';
import {
    CharacterActorRig,
    CharacterDiceBay,
    CharacterEmoteBubble,
    CharacterQuickThrow,
    CharacterSpeechBubble,
    CharacterTelemetry,
} from './CharacterActorRig';
import { factionColorVar, getSeatStatuses, latestEmoteFor, teamTagFor } from './characterVisuals';
import { chatTtlMs } from '@3077/client/chat';

export function CharacterFlankTotem(seat: CharacterSeatProps) {
    const {
        player,
        visual,
        reaction,
        side,
        corner,
        isActive,
        isMe,
        timeLeft,
        hasTurnClock,
        localGameState,
        stageFeed,
        playerCount,
        gameMode,
    } = seat;

    const positions = (localGameState.positions?.[player.color] as number[]) || [];
    const isSnakes =
        localGameState.boardVariant === 'snakes10' || gameMode === 'snakes';
    const bubble = [...stageFeed.chatBubbles]
        .reverse()
        .find((entry) => entry.color === player.color);
    const freshBubble =
        bubble && Date.now() - bubble.t < chatTtlMs(bubble.text) ? bubble.text : null;
    const kicks = localGameState.matchStats?.[player.color]?.kicks ?? 0;
    const steals = localGameState.ctfState?.stealsByColor?.[player.color] ?? 0;
    const rolling = isActive && Boolean(localGameState.isRolling);
    const emote = latestEmoteFor(stageFeed, player.color);

    return (
        <div
            className="character-seat character-seat-totem"
            data-side={side}
            data-active={isActive ? 'true' : 'false'}
            data-character-anchor={corner}
            style={{ '--seat-color': factionColorVar(player.color) } as React.CSSProperties}
        >
            {freshBubble && <CharacterSpeechBubble text={freshBubble} side={side} />}
            {emote && <CharacterEmoteBubble emote={emote} side={side} />}

            <div className="character-totem-card">
                <div className="character-totem-well">
                    <CharacterActorRig
                        visual={visual}
                        color={player.color}
                        side={side}
                        isActive={isActive}
                        name={player.name}
                        reaction={reaction}
                        delayMs={corner.charCodeAt(0) * 40 + corner.charCodeAt(1) * 90}
                        className="character-actor-totem"
                        statuses={getSeatStatuses(localGameState, player.color)}
                    />
                    <CharacterDiceBay seat={seat} />
                </div>

                {isActive && (
                    <span className="character-turn-pill">
                        {rolling ? 'ROLLING' : 'YOUR TURN'}
                    </span>
                )}
            </div>

            <CharacterQuickThrow
                color={player.color}
                side={side}
                name={player.name}
                onQuickThrow={stageFeed.onQuickThrow}
                disabled={seat.spectatorMode || isMe || !stageFeed.canInteract}
            />

            <CharacterTelemetry
                name={player.name}
                level={player.level}
                color={player.color}
                isActive={isActive}
                isMe={isMe}
                timeLeft={timeLeft}
                hasTurnClock={hasTurnClock}
                playerCount={playerCount}
                positions={positions}
                gameMode={gameMode}
                isSnakes={isSnakes}
                kicks={kicks}
                steals={steals}
                teamTag={teamTagFor(player.color)}
                compact
            />
        </div>
    );
}

export default CharacterFlankTotem;
