'use client';

import React, { useEffect, useRef, useState } from 'react';
import CommandDeckConsole from './CommandDeckConsole';
import CommandDeckRightWing, { CombatLogEvent } from './CommandDeckRightWing';
import DesktopCharacterStage from './character/DesktopCharacterStage';
import type { DesktopStageFeed } from './character/characterVisuals';
import { PowerArmory } from './PowerArmory';
import { useDesktopHotkeys } from '@/hooks/useDesktopHotkeys';
import { usePreferences } from '@/hooks/usePreferences';
import { Player } from '@/hooks/useGameEngine';
import { GameState, PowerType, BoardPlayer } from '@3077/engine/types';
import { ColorCorner, Corner } from '@3077/engine/boardLayout';
import { PlayerColor } from '@3077/engine/core';
import { ChatIcon } from '../icons';

interface CommandDeckShellProps {
    children: React.ReactNode;
    players: (Player | BoardPlayer)[];
    colorCorner: ColorCorner;
    uiSlots?: Partial<Record<Corner, PlayerColor | null>>;
    localGameState: GameState;
    myPlayer?: Player | BoardPlayer | null;
    playerCount: string | number;
    gameMode?: string;
    roomCode?: string | null;
    matchId?: string | null;
    wager?: number;
    spectators?: number;
    spectatorMode?: boolean;
    matchConnectionStatus?: string;
    onExitMatch?: () => void;
    onReturnToLanding?: () => void;
    onOpenSettings?: () => void;
    onOpenProfile?: (address: string) => void;
    onRollDice?: () => void;
    onSelectToken?: (tokenIndex: number) => void;
    onUsePower?: (type: PowerType) => void;
    onSendChat?: (text: string, audience: 'all' | 'team') => void;
    onSendEmote?: (stickerId: string, glyph: string, assetUrl?: string) => void;
    streamNode?: React.ReactNode;
    canRoll?: boolean;
    legalTokenIndices?: number[];
    canUsePowers?: boolean;
    targetingType?: PowerType | null;
    combatEvents?: CombatLogEvent[];
    externalRightWing?: React.ReactNode;
    stageFeed?: DesktopStageFeed;
}

const EMPTY_STAGE_FEED: DesktopStageFeed = {
    turnRolls: [],
    bustState: null,
    chatBubbles: [],
    emoteFloats: [],
    projectiles: [],
    powerVfxEvents: [],
    canInteract: false,
};

export default function CommandDeckShell({
    children,
    players,
    colorCorner,
    uiSlots,
    localGameState,
    myPlayer,
    playerCount,
    gameMode = 'classic',
    spectatorMode = false,
    onExitMatch,
    onOpenSettings,
    onRollDice,
    onSelectToken,
    onUsePower,
    onSendChat,
    onSendEmote,
    canRoll = false,
    legalTokenIndices = [],
    canUsePowers = false,
    targetingType = null,
    combatEvents,
    externalRightWing,
    stageFeed = EMPTY_STAGE_FEED,
}: CommandDeckShellProps) {
    const chatInputRef = useRef<HTMLInputElement | null>(null);
    const seenCommsAtRef = useRef(0);
    const { preferences } = usePreferences();
    const [commsOpen, setCommsOpen] = useState(false);
    const [isWide, setIsWide] = useState(false);

    useEffect(() => {
        if (commsOpen) seenCommsAtRef.current = Date.now();
    }, [commsOpen]);

    // Unread badge counts chat bubbles newer than the last time COMMS was open.
    const unreadComms = commsOpen
        ? 0
        : stageFeed.chatBubbles.filter((entry) => entry.t > seenCommsAtRef.current).length;

    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return;
        const mq = window.matchMedia('(min-width: 1280px)');
        const update = () => setIsWide(mq.matches);
        update();
        mq.addEventListener('change', update);
        return () => mq.removeEventListener('change', update);
    }, []);

    useDesktopHotkeys({
        enabled: !spectatorMode,
        onRollDice,
        onSelectToken,
        onUsePower: (slotIdx) => {
            const types: PowerType[] = ['boost', 'shield', 'teleport', 'nuke'];
            if (types[slotIdx] && onUsePower) {
                onUsePower(types[slotIdx]);
            }
        },
        onOpenChat: () => {
            setCommsOpen(true);
            requestAnimationFrame(() => chatInputRef.current?.focus());
        },
        onEscape: onOpenSettings || onExitMatch,
        canRoll,
        legalTokenIndices,
    });

    const is1v1 = playerCount === '1v1' || playerCount === 2;
    const armoryVariant: 'strip' | 'grid' = is1v1 && isWide ? 'grid' : 'strip';
    const myColor = myPlayer?.color as PlayerColor | undefined;
    const myPowers =
        gameMode === 'power' && myColor
            ? (localGameState.playerPowers?.[myColor] ?? [])
            : [];

    return (
        <div
            className="command-deck-root"
            data-spectating={spectatorMode ? 'true' : 'false'}
            data-comms-open={commsOpen ? 'true' : 'false'}
        >
            <div className="command-deck-grid">
                {/* Stage: character flanks around the board, armory, console */}
                <div className="command-deck-stage">
                    <DesktopCharacterStage
                        players={players}
                        colorCorner={colorCorner}
                        uiSlots={uiSlots}
                        localGameState={localGameState}
                        myPlayer={myPlayer}
                        playerCount={playerCount}
                        gameMode={gameMode}
                        stageFeed={stageFeed}
                        theme={preferences?.theme}
                        canRoll={canRoll}
                        spectatorMode={spectatorMode}
                        canUsePowers={canUsePowers}
                        targetingType={targetingType}
                        onUsePower={onUsePower}
                        onRollDice={onRollDice}
                        armoryVariant={armoryVariant}
                    >
                        {children}
                    </DesktopCharacterStage>

                    {stageFeed.afkReclaimNode && (
                        <div className="w-full max-w-xl mx-auto shrink-0">
                            {stageFeed.afkReclaimNode}
                        </div>
                    )}

                    {gameMode === 'power' && armoryVariant === 'strip' && (
                        <PowerArmory
                            variant="strip"
                            powers={myPowers}
                            canUsePowers={canUsePowers}
                            targetingType={targetingType}
                            onUsePower={onUsePower}
                            color={myColor}
                        />
                    )}

                    {!spectatorMode && onRollDice && onSelectToken && (
                        <CommandDeckConsole
                            localGameState={localGameState}
                            colorCorner={colorCorner}
                            myPlayer={myPlayer}
                            onRollDice={onRollDice}
                            onSelectToken={onSelectToken}
                            canRoll={canRoll}
                            legalTokenIndices={legalTokenIndices}
                        />
                    )}

                    <button
                        type="button"
                        className="command-comms-toggle"
                        onClick={() => setCommsOpen((prev) => !prev)}
                        aria-expanded={commsOpen}
                        title="Toggle communications"
                    >
                        <ChatIcon className="w-3.5 h-3.5" active={commsOpen} />
                        <span>COMMS</span>
                        {unreadComms > 0 && (
                            <span className="command-comms-badge" aria-label={`${unreadComms} unread`}>
                                {unreadComms > 9 ? '9+' : unreadComms}
                            </span>
                        )}
                        <span className="keycap-badge">C</span>
                    </button>
                </div>

                {commsOpen && !isWide && (
                    <button
                        type="button"
                        aria-label="Close communications"
                        className="command-comms-backdrop"
                        onClick={() => setCommsOpen(false)}
                    />
                )}

                {/* Right Wing: Tactical Comms / Feed OR Docked Spectator Broadcast Desk */}
                <CommandDeckRightWing
                    onSendChat={onSendChat}
                    onSendEmote={onSendEmote}
                    playerCount={playerCount}
                    isTeamMatch={playerCount === '2v2'}
                    myColor={myPlayer?.color}
                    combatEvents={combatEvents}
                    chatInputRef={chatInputRef}
                    externalRightWing={externalRightWing}
                />
            </div>
        </div>
    );
}
