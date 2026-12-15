'use client';

import React, { useEffect, useRef, useState } from 'react';
import CommandDeckConsole from './CommandDeckConsole';
import CommandDeckRightWing, { CombatLogEvent } from './CommandDeckRightWing';
import { DesktopCharacterStage } from './character/DesktopCharacterStage';
import type { DesktopStageFeed } from './character/characterVisuals';
import { useDesktopHotkeys } from '@/hooks/useDesktopHotkeys';
import { Player } from '@/hooks/useGameEngine';
import { GameState, PowerType, BoardPlayer } from '@3077/engine/types';
import { ColorCorner, Corner } from '@3077/engine/boardLayout';
import { getBoardProfile, PlayerColor, resolveBoardVariant } from '@3077/engine/core';
import { ChatIcon, CloseReticleIcon } from '../icons';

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
    onOpenProfile,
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
    stageFeed,
}: CommandDeckShellProps) {
    const chatInputRef = useRef<HTMLInputElement | null>(null);
    const [commsOverlayOpen, setCommsOverlayOpen] = useState(false);
    const [hasUnreadComms, setHasUnreadComms] = useState(false);

    // Publish 2v2 team aggregate home count to DesktopTopBar (Decision 1)
    useEffect(() => {
        if (playerCount !== '2v2') return;
        const variant =
            localGameState.boardVariant ??
            resolveBoardVariant(localGameState.gameMode, '2v2');
        const finishIndex = getBoardProfile(variant).finishIndex;
        const countFor = (colors: PlayerColor[]) =>
            colors.reduce(
                (acc, c) =>
                    acc +
                    ((localGameState.positions?.[c] as number[]) || []).filter(
                        (p) => Number(p) === finishIndex,
                    ).length,
                0,
            );
        const alpha = countFor(['green', 'blue']);
        const omega = countFor(['red', 'yellow']);
        const total = ((localGameState.positions?.green as number[])?.length || 4) * 2;
        window.dispatchEvent(
            new CustomEvent('ludo-2v2-score', { detail: { alpha, omega, total } }),
        );
    }, [playerCount, localGameState.positions, localGameState.boardVariant, localGameState.gameMode]);

    // Mark unread dot on <1280px COMMS toggle pill when a chat arrives while overlay is closed
    useEffect(() => {
        const onChat = () => {
            if (!commsOverlayOpen) setHasUnreadComms(true);
        };
        window.addEventListener('ludo-chat', onChat);
        return () => window.removeEventListener('ludo-chat', onChat);
    }, [commsOverlayOpen]);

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
            setCommsOverlayOpen(true);
            setHasUnreadComms(false);
            window.setTimeout(() => chatInputRef.current?.focus(), 40);
        },
        onEscape: () => {
            if (commsOverlayOpen) {
                setCommsOverlayOpen(false);
                return;
            }
            (onOpenSettings || onExitMatch)?.();
        },
        canRoll,
        legalTokenIndices,
    });

    const consoleNode =
        !spectatorMode && onRollDice && onSelectToken ? (
            <CommandDeckConsole
                localGameState={localGameState}
                colorCorner={colorCorner}
                myPlayer={myPlayer}
                onRollDice={onRollDice}
                onSelectToken={onSelectToken}
                canRoll={canRoll}
                legalTokenIndices={legalTokenIndices}
            />
        ) : null;

    return (
        <div className="command-deck-root">
            {/* Compact < 1280px COMMS overlay trigger (keeps 1024px–1279px row math cleanly closed) */}
            <button
                type="button"
                onClick={() => {
                    setCommsOverlayOpen((prev) => !prev);
                    setHasUnreadComms(false);
                }}
                aria-expanded={commsOverlayOpen}
                aria-label={commsOverlayOpen ? 'Close match comms' : 'Open match comms'}
                className="command-deck-comms-toggle xl:hidden fixed top-[68px] right-4 z-[185] h-8 px-3 rounded-lg bg-surface-panel/90 backdrop-blur-md border border-line-strong text-ludo-xs font-mono font-bold text-ink-strong inline-flex items-center gap-1.5 shadow-lg cursor-pointer hover:border-accent transition-colors"
            >
                {commsOverlayOpen ? (
                    <CloseReticleIcon className="w-3.5 h-3.5 text-ink-muted" />
                ) : (
                    <ChatIcon className="w-3.5 h-3.5 text-accent" active={hasUnreadComms} />
                )}
                <span>{commsOverlayOpen ? 'CLOSE' : 'COMMS'}</span>
                {!commsOverlayOpen && hasUnreadComms && (
                    <span className="w-1.5 h-1.5 rounded-full bg-accent desktop-live-dot" />
                )}
            </button>

            <div className="command-deck-grid">
                {/* Reclaimed Dynamic Character Stage: [Left Flank] — [Square Board] — [Right Flank] + Console */}
                <DesktopCharacterStage
                    players={players}
                    colorCorner={colorCorner}
                    uiSlots={uiSlots}
                    localGameState={localGameState}
                    myPlayer={myPlayer}
                    playerCount={playerCount}
                    gameMode={gameMode}
                    spectatorMode={spectatorMode}
                    canRoll={canRoll}
                    onRollDice={onRollDice}
                    canUsePowers={canUsePowers}
                    targetingType={targetingType}
                    onUsePower={onUsePower}
                    onOpenProfile={onOpenProfile}
                    stageFeed={stageFeed}
                    consoleNode={consoleNode}
                >
                    {children}
                </DesktopCharacterStage>

                {/* Right Wing: Docked >= 1280px, Closed-by-Default Slide-Over Overlay < 1280px */}
                {commsOverlayOpen && (
                    <div
                        className="xl:hidden fixed inset-0 top-[var(--desktop-topbar-h)] bg-surface-page/50 z-[175]"
                        onClick={() => setCommsOverlayOpen(false)}
                        aria-hidden="true"
                    />
                )}
                <div
                    className={`command-deck-right-host ${
                        commsOverlayOpen ? 'is-overlay-open' : ''
                    }`}
                >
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
        </div>
    );
}
