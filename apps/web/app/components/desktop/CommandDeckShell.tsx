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
    const [focusChatNonce, setFocusChatNonce] = useState(0);

    // Mark unread dot on <1280px COMMS toggle pill when a chat arrives while overlay is closed
    useEffect(() => {
        const onChat = () => {
            if (!commsOverlayOpen) setHasUnreadComms(true);
        };
        window.addEventListener('ludo-chat', onChat);
        return () => window.removeEventListener('ludo-chat', onChat);
    }, [commsOverlayOpen]);

    // Allow Escape dismissal of the < 1280px COMMS overlay even in spectatorMode
    useEffect(() => {
        if (!spectatorMode || !commsOverlayOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setCommsOverlayOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [spectatorMode, commsOverlayOpen]);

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
            setFocusChatNonce((n) => n + 1);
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
            {/* Compact < 1280px COMMS overlay trigger (hidden while overlay is open to avoid header overlap) */}
            {!commsOverlayOpen && (
                <button
                    type="button"
                    onClick={() => {
                        setCommsOverlayOpen(true);
                        setHasUnreadComms(false);
                    }}
                    aria-expanded={false}
                    aria-label="Open match comms"
                    className="command-deck-comms-toggle xl:hidden fixed top-[68px] right-4 z-[185] h-8 px-3 rounded-lg bg-surface-panel/90 backdrop-blur-md border border-line-strong text-ludo-xs font-mono font-bold text-ink-strong inline-flex items-center gap-1.5 shadow-lg cursor-pointer hover:border-accent transition-colors"
                >
                    <ChatIcon className="w-3.5 h-3.5 text-accent" active={hasUnreadComms} />
                    <span>COMMS</span>
                    {hasUnreadComms && (
                        <span className="w-1.5 h-1.5 rounded-full bg-accent desktop-live-dot" />
                    )}
                </button>
            )}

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
                        focusChatNonce={focusChatNonce}
                        onCloseOverlay={commsOverlayOpen ? () => setCommsOverlayOpen(false) : undefined}
                        externalRightWing={externalRightWing}
                    />
                </div>
            </div>
        </div>
    );
}
