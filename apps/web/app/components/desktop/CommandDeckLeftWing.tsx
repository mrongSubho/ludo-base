'use client';

import React, { useEffect, useState } from 'react';
import { Player } from '@/hooks/useGameEngine';
import { GameState, PowerType, PowerItem, BoardPlayer } from '@3077/engine/types';
import { ColorCorner, Corner } from '@3077/engine/boardLayout';
import {
    PlayerColor,
    getBoardProfile,
    resolveBoardVariant,
    type EngineGameMode,
} from '@3077/engine/core';
import {
    POWER_META,
    formatPowerCountdown,
    getPowerExpiryRingState,
} from '@3077/engine/powerDockLogic';
import { PowerEmblem } from '../PowerInventoryDock';
import { PilotAvatar } from '../PilotAvatar';
import { HudCornerTicks } from '../HudPrimitives';
import {
    CtfFlagBeaconIcon,
    OverdriveBoltIcon,
    PilotAvatarFallbackIcon,
    SimBotIcon,
} from '../icons';

interface CommandDeckLeftWingProps {
    players: (Player | BoardPlayer)[];
    colorCorner: ColorCorner;
    uiSlots?: Partial<Record<Corner, PlayerColor | null>>;
    localGameState: GameState;
    myPlayer?: Player | BoardPlayer | null;
    playerCount: string | number;
    gameMode?: string;
    onUsePower?: (type: PowerType) => void;
    onOpenProfile?: (address: string) => void;
    canUsePowers?: boolean;
    targetingType?: PowerType | null;
}

const COLOR_ACCENTS: Record<
    PlayerColor,
    { text: string; dot: string; border: string; name: string }
> = {
    green: {
        text: 'text-positive',
        dot: 'bg-positive',
        border: 'border-positive/40',
        name: 'GREEN',
    },
    blue: {
        text: 'text-accent',
        dot: 'bg-accent',
        border: 'border-accent/40',
        name: 'BLUE',
    },
    red: {
        text: 'text-negative',
        dot: 'bg-negative',
        border: 'border-negative/40',
        name: 'RED',
    },
    yellow: {
        text: 'text-warn',
        dot: 'bg-warn',
        border: 'border-warn/40',
        name: 'YELLOW',
    },
};

const POWER_SLOTS: ReadonlyArray<{ type: PowerType; keycap: string }> = [
    { type: 'boost', keycap: 'Q' },
    { type: 'shield', keycap: 'W' },
    { type: 'teleport', keycap: 'E' },
    { type: 'nuke', keycap: 'R' },
];

export default function CommandDeckLeftWing({
    players,
    colorCorner,
    uiSlots,
    localGameState,
    myPlayer,
    playerCount,
    gameMode = 'classic',
    onUsePower,
    onOpenProfile,
    canUsePowers = false,
    targetingType = null,
}: CommandDeckLeftWingProps) {
    const is2v2 = playerCount === '2v2';
    const ownColor = myPlayer?.color;
    const activeColor = localGameState.currentPlayer as PlayerColor;
    const timeLeft =
        typeof localGameState.timeLeft === 'number'
            ? Math.max(0, Math.ceil(localGameState.timeLeft))
            : 15;

    const normalizedShape =
        playerCount === '2v2'
            ? '2v2'
            : playerCount === '1v1' || playerCount === 2
              ? '1v1'
              : '4P';
    const variant =
        localGameState.boardVariant ??
        resolveBoardVariant(gameMode as EngineGameMode, normalizedShape);
    const finishIndex = getBoardProfile(variant).finishIndex;
    const isSnakes = variant === 'snakes10' || gameMode === 'snakes';
    const isCtf = gameMode === 'ctf';

    const [now, setNow] = useState(() => Date.now());
    const rawPowers: PowerItem[] =
        gameMode === 'power' && ownColor
            ? localGameState.playerPowers?.[ownColor] || []
            : [];

    useEffect(() => {
        if (gameMode !== 'power' || rawPowers.length === 0) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [gameMode, rawPowers.length]);

    const myPowers = rawPowers.filter((p) => p.expiresAt > now);

    const visualCornerFor = (c: PlayerColor): string => {
        if (uiSlots) {
            const match = (
                Object.entries(uiSlots) as [Corner, PlayerColor | null | undefined][]
            ).find(([, val]) => val === c);
            if (match) return match[0];
        }
        return colorCorner[c] || 'BL';
    };

    const renderPlayerCard = (player: Player | BoardPlayer) => {
        const color = player.color as PlayerColor;
        const isTurn = activeColor === color && !localGameState.winner;
        const corner = visualCornerFor(color);
        const positions =
            (localGameState.positions?.[color] as number[]) || [-1, -1, -1, -1];

        const totalPawns = positions.length || 4;
        const inYard = isSnakes
            ? 0
            : positions.filter((p) => Number(p) === -1).length;
        const home = positions.filter((p) => Number(p) === finishIndex).length;
        const onTrack = isSnakes
            ? Math.max(1, Number(positions[0] ?? 1))
            : positions.filter((p) => Number(p) >= 0 && Number(p) < finishIndex)
                  .length;

        const styling = COLOR_ACCENTS[color] || COLOR_ACCENTS.green;
        const isMe = ownColor === color;
        const walletAddr = player.walletAddress;
        const canInspect =
            Boolean(onOpenProfile && walletAddr && !player.isAi && walletAddr.startsWith('0x'));
        const carryingFlag =
            isCtf && localGameState.ctfState?.carrier === color;
        const steals = isCtf
            ? localGameState.ctfState?.stealsByColor?.[color] ?? 0
            : 0;

        return (
            <div
                key={color}
                className={`p-3 rounded-xl border transition-colors ${
                    isTurn
                        ? 'bg-surface-panel border-accent'
                        : 'bg-surface-recessed/75 border-line-soft'
                }`}
            >
                {/* Top Row: Avatar, Callsign, Badges & Turn Clock */}
                <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                        <div
                            className={`relative w-7 h-7 rounded-lg bg-surface-panel border ${styling.border} flex items-center justify-center overflow-hidden shrink-0`}
                        >
                            {player.isAi ? (
                                <SimBotIcon className={`w-4 h-4 ${styling.text}`} />
                            ) : player.avatar && (player.avatar.startsWith('http') || player.avatar.startsWith('/')) ? (
                                <PilotAvatar
                                    avatarUrl={player.avatar}
                                    name={player.name}
                                    size="xs"
                                    className="!w-full !h-full !rounded-none !border-0 !ring-0"
                                />
                            ) : (
                                <PilotAvatarFallbackIcon
                                    className={`w-4 h-4 ${styling.text}`}
                                    active={isTurn}
                                />
                            )}
                            <span
                                className={`absolute bottom-0 right-0 w-2 h-2 rounded-tl ${styling.dot}`}
                                aria-hidden="true"
                            />
                        </div>

                        <div className="min-w-0 flex flex-col">
                            <div className="flex items-center gap-1.5 min-w-0">
                                {canInspect && walletAddr ? (
                                    <button
                                        type="button"
                                        onClick={() => onOpenProfile?.(walletAddr)}
                                        className={`font-bold text-ludo-xs truncate hover:underline cursor-pointer ${styling.text}`}
                                    >
                                        {player.name}
                                    </button>
                                ) : (
                                    <span className={`font-bold text-ludo-xs truncate ${styling.text}`}>
                                        {player.name}
                                    </span>
                                )}
                                {isMe && (
                                    <span className="px-1.5 py-0.5 rounded text-ludo-xs font-mono font-semibold bg-surface-panel text-accent border border-accent/35 leading-none">
                                        YOU
                                    </span>
                                )}
                            </div>
                            <span className="text-ludo-xs font-mono text-ink-faint uppercase leading-tight mt-0.5">
                                {player.isAi ? 'AI Operator' : `${corner} Seat`}
                            </span>
                        </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                        {carryingFlag && (
                            <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warn/15 border border-warn/40 text-warn text-ludo-xs font-mono font-bold"
                                title="Carrying Flag"
                            >
                                <CtfFlagBeaconIcon className="w-3 h-3" active />
                            </span>
                        )}
                        {isTurn ? (
                            <span
                                className={`px-2 py-0.5 rounded text-ludo-xs font-mono font-bold tabular-nums ${
                                    timeLeft <= 5
                                        ? 'bg-warn text-accent-ink'
                                        : 'bg-accent text-accent-ink'
                                }`}
                            >
                                {timeLeft}s
                            </span>
                        ) : (
                            <span className="px-1.5 py-0.5 rounded text-ludo-xs font-mono font-semibold bg-surface-panel text-ink-faint border border-line-soft">
                                {corner}
                            </span>
                        )}
                    </div>
                </div>

                {/* Progress Strip: Snakes 1-100 Bar OR Pawn Pips + Counters */}
                {isSnakes ? (
                    <div className="flex flex-col gap-1.5 pt-2 border-t border-line-soft">
                        <div className="flex items-center justify-between text-ludo-xs font-mono">
                            <span className="text-ink-faint">TILE PROGRESS</span>
                            <span className="font-bold text-ink-strong tabular-nums">
                                {onTrack} / {finishIndex}
                            </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-surface-panel overflow-hidden">
                            <div
                                className={`h-full w-full rounded-full origin-left ${styling.dot} transition-transform duration-200`}
                                style={{
                                    transform: `scaleX(${Math.max(0.02, Math.min(1, onTrack / finishIndex))})`,
                                }}
                            />
                        </div>
                    </div>
                ) : (
                    <div className="pt-2 border-t border-line-soft flex items-center justify-between gap-2">
                        {/* Visual Pawn Status Pips */}
                        <div className="flex items-center gap-1.5" aria-label="Token statuses">
                            {positions.map((posRaw, idx) => {
                                const pos = Number(posRaw);
                                const isHome = pos === finishIndex;
                                const isActive = pos >= 0 && pos < finishIndex;
                                return (
                                    <span
                                        key={idx}
                                        title={
                                            isHome
                                                ? `Token ${idx + 1}: Home`
                                                : isActive
                                                  ? `Token ${idx + 1}: On Track`
                                                  : `Token ${idx + 1}: In Yard`
                                        }
                                        className={`w-2.5 h-2.5 rounded-full border ${
                                            isHome
                                                ? 'bg-positive border-positive'
                                                : isActive
                                                  ? `${styling.dot} border-transparent`
                                                  : 'bg-surface-panel border-line-strong opacity-45'
                                        }`}
                                    />
                                );
                            })}
                        </div>

                        <div className="flex items-center gap-2 text-ludo-xs font-mono tabular-nums">
                            <span className="text-ink-faint">
                                Y:<strong className="text-ink-muted ml-0.5">{inYard}</strong>
                            </span>
                            <span className="text-ink-faint">
                                T:<strong className="text-accent ml-0.5">{onTrack}</strong>
                            </span>
                            <span className="text-ink-faint">
                                H:<strong className="text-positive ml-0.5">{home}/{totalPawns}</strong>
                            </span>
                            {isCtf && steals > 0 && (
                                <span className="text-warn font-bold" title="Flag steals">
                                    F:{steals}
                                </span>
                            )}
                        </div>
                    </div>
                )}
            </div>
        );
    };

    const teamAlphaPlayers = players.filter(
        (p) => p.color === 'green' || p.color === 'blue',
    );
    const teamOmegaPlayers = players.filter(
        (p) => p.color === 'red' || p.color === 'yellow',
    );

    const countHomeFor = (group: (Player | BoardPlayer)[]) =>
        group.reduce((acc, p) => {
            const pos =
                (localGameState.positions?.[p.color as PlayerColor] as number[]) || [];
            return acc + pos.filter((x) => Number(x) === finishIndex).length;
        }, 0);

    const teamAlphaHome = countHomeFor(teamAlphaPlayers);
    const teamOmegaHome = countHomeFor(teamOmegaPlayers);

    return (
        <aside className="command-deck-wing-left">
            {is2v2 ? (
                <div className="flex flex-col gap-3">
                    {/* Team Alpha */}
                    <div className="desktop-card p-3 flex flex-col gap-2.5">
                        <div className="flex items-center justify-between border-b border-line-soft pb-2">
                            <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-accent">
                                Team Alpha (GB)
                            </span>
                            <span className="text-ludo-xs font-mono font-bold text-positive tabular-nums">
                                {teamAlphaHome}/8 HOME
                            </span>
                        </div>
                        <div className="flex flex-col gap-2">
                            {teamAlphaPlayers.map(renderPlayerCard)}
                        </div>
                    </div>

                    {/* Team Omega */}
                    <div className="desktop-card p-3 flex flex-col gap-2.5">
                        <div className="flex items-center justify-between border-b border-line-soft pb-2">
                            <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-warn">
                                Team Omega (RY)
                            </span>
                            <span className="text-ludo-xs font-mono font-bold text-positive tabular-nums">
                                {teamOmegaHome}/8 HOME
                            </span>
                        </div>
                        <div className="flex flex-col gap-2">
                            {teamOmegaPlayers.map(renderPlayerCard)}
                        </div>
                    </div>
                </div>
            ) : (
                <div className="desktop-card p-3 flex flex-col gap-2.5">
                    <HudCornerTicks />
                    <div className="flex items-center justify-between border-b border-line-soft pb-2">
                        <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong">
                            Operators
                        </span>
                        <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                            {players.length} SEATED
                        </span>
                    </div>
                    <div className="flex flex-col gap-2">
                        {players.map(renderPlayerCard)}
                    </div>
                </div>
            )}

            {/* SVG Power Armory (Power Arena Mode Only — Zero Emojis) */}
            {gameMode === 'power' && (
                <div className="desktop-card p-3 flex flex-col gap-2.5">
                    <HudCornerTicks />
                    <div className="flex items-center justify-between border-b border-line-soft pb-2">
                        <div className="flex items-center gap-1.5">
                            <OverdriveBoltIcon className="w-4 h-4 text-accent" active />
                            <span className="text-ludo-xs font-mono font-bold uppercase tracking-wider text-ink-strong">
                                Power Armory
                            </span>
                        </div>
                        <span className="text-ludo-xs font-mono text-accent tabular-nums">
                            {targetingType
                                ? `ARMED: ${targetingType.toUpperCase()}`
                                : `${myPowers.length} HELD`}
                        </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                        {POWER_SLOTS.map(({ type, keycap }) => {
                            const matching = myPowers.filter((p) => p.type === type);
                            const count = matching.length;
                            const soonest =
                                count > 0
                                    ? Math.min(...matching.map((p) => p.expiresAt))
                                    : 0;
                            const ringState =
                                count > 0
                                    ? getPowerExpiryRingState(type, soonest, now)
                                    : null;
                            const isArmed = targetingType === type;
                            const hasCard = count > 0;
                            const eligible = hasCard && canUsePowers;
                            const meta = POWER_META[type];

                            return (
                                <button
                                    key={type}
                                    type="button"
                                    disabled={!eligible}
                                    onClick={() => onUsePower?.(type)}
                                    title={`${meta.title}: ${meta.summary}`}
                                    className={`p-2 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                                        isArmed
                                            ? 'bg-warn/15 border-warn cursor-pointer'
                                            : eligible
                                              ? 'bg-surface-recessed border-accent hover:bg-surface-hover cursor-pointer'
                                              : 'bg-surface-recessed/40 border-line-soft opacity-45 cursor-not-allowed'
                                    }`}
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className="w-6 h-6 flex items-center justify-center shrink-0">
                                            <PowerEmblem type={type} size="dock" />
                                        </span>
                                        <div className="flex flex-col items-start min-w-0">
                                            <span className="text-ludo-xs font-bold uppercase text-ink-strong truncate">
                                                {type}
                                            </span>
                                            <span className="text-ludo-xs font-mono text-ink-faint tabular-nums">
                                                {hasCard && ringState
                                                    ? `x${count} · ${formatPowerCountdown(ringState.remainingMs)}`
                                                    : `x${count}`}
                                            </span>
                                        </div>
                                    </div>
                                    <span
                                        className={`keycap-badge shrink-0 ${
                                            eligible ? 'keycap-badge-active' : ''
                                        }`}
                                    >
                                        {keycap}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </aside>
    );
}
