'use client';

/**
 * DuelCommanderRig.tsx — Plan C (1v1 · all 3 themes).
 * Full-height flank commander with the local Power Armory grid when the flank
 * is wide enough (otherwise the strip above the console owns it).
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
import { PowerArmory } from '../PowerArmory';
import { chatTtlMs } from '@3077/client/chat';

export function DuelCommanderRig(seat: CharacterSeatProps) {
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
        armoryVariant,
        canUsePowers,
        targetingType,
        onUsePower,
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
    const powers = localGameState.playerPowers?.[player.color] ?? [];
    const showGridArmory =
        isMe && gameMode === 'power' && armoryVariant === 'grid';
    const emote = latestEmoteFor(stageFeed, player.color);

    return (
        <div
            className="character-seat character-seat-commander"
            data-side={side}
            data-active={isActive ? 'true' : 'false'}
            data-character-anchor={corner}
            style={{ '--seat-color': factionColorVar(player.color) } as React.CSSProperties}
        >
            {freshBubble && <CharacterSpeechBubble text={freshBubble} side={side} />}
            {emote && <CharacterEmoteBubble emote={emote} side={side} />}

            <div className="commander-frame">
                <div className="commander-floor-ring" aria-hidden="true" />
                <CharacterActorRig
                    visual={visual}
                    color={player.color}
                    side={side}
                    isActive={isActive}
                    name={player.name}
                    reaction={reaction}
                    delayMs={corner.charCodeAt(0) * 40 + corner.charCodeAt(1) * 90}
                    className="character-actor-commander"
                    statuses={getSeatStatuses(localGameState, player.color)}
                />
                <CharacterDiceBay seat={seat} />

                {showGridArmory && (
                    <div className="commander-armory">
                        <PowerArmory
                            powers={powers}
                            canUsePowers={canUsePowers}
                            targetingType={targetingType}
                            onUsePower={onUsePower}
                            variant="grid"
                            color={player.color}
                        />
                    </div>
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
            />
        </div>
    );
}

export default DuelCommanderRig;
