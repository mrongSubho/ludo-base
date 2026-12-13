/**
 * Live Match Screen (`apps/mobile/app/match/[matchId].tsx`).
 *
 * Connects to Cloudflare `MatchRoom` DO via `exchangeMatchTicket` + `createMobileRoomClient`
 * (or runs deterministic `@3077/engine` offline bot turns for `local-practice`),
 * rendering 120fps Skia `BoardGrid` + Reanimated `TokenPiece`s + `Dice3D`.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { INITIAL_GAME_STATE } from '@3077/engine/gameLogic';
import { assignCornersForShape } from '@3077/engine/boardLayout';
import {
  createInitialPositions,
  getLegalTokenIndices,
  resolveBoardVariant,
  resolveNetworkedMove,
  resolveRollWithBoost,
  rollUnbiasedDie,
  type EngineGameState,
  type PlayerColor,
} from '@3077/engine/core';
import type { ColorCorner, GameState } from '@3077/engine/types';
import type { StackMember } from '@3077/engine/stackLayout';
import type { RoomClient, RoomConnectionStatus } from '@3077/client/netcode/roomClient';
import { BoardGrid } from '../../src/board/BoardGrid';
import { Dice3D } from '../../src/board/Dice3D';
import { TactileButton } from '../../src/board/TactileButton';
import { TokenPiece } from '../../src/board/TokenPiece';
import {
  createMobileRoomClient,
  exchangeMatchTicket,
} from '../../src/wallet/mobileSession';
import { useMobileWallet } from '../../src/wallet/WalletContext';

const ALL_COLORS: readonly PlayerColor[] = ['green', 'yellow', 'blue', 'red'];

function buildPracticeState(): GameState {
  const cc = assignCornersForShape('1v1', 'classic');
  const variant = resolveBoardVariant('classic', '1v1');
  return {
    ...INITIAL_GAME_STATE,
    matchId: 'local-practice',
    playerCount: '1v1',
    gameMode: 'classic',
    boardVariant: variant,
    positions: createInitialPositions(cc, 'classic', variant),
    currentPlayer: 'green',
    status: 'playing',
    isStarted: true,
    isBotMatch: true,
    initialBoardConfig: {
      players: [
        { name: 'You', level: 1, avatar: '', color: 'green', position: 'bottom-left', isAi: false },
        { name: 'Rival Bot', level: 3, avatar: '', color: 'yellow', position: 'top-right', isAi: true },
      ],
      colorCorner: cc,
    },
  };
}

export default function MatchScreen() {
  const params = useLocalSearchParams<{ matchId?: string }>();
  const matchId = String(params.matchId || 'local-practice');
  const isPractice = matchId === 'local-practice';

  const { width } = useWindowDimensions();
  const boardSizePx = Math.min(420, Math.max(280, Math.floor(width - 28)));

  const { ensureAuthenticatedSession } = useMobileWallet();
  const roomRef = useRef<RoomClient | null>(null);

  const [gameState, setGameState] = useState<GameState>(() =>
    isPractice ? buildPracticeState() : INITIAL_GAME_STATE,
  );
  const [connStatus, setConnStatus] = useState<RoomConnectionStatus>(
    isPractice ? 'connected' : 'disconnected',
  );
  const [seatColor, setSeatColor] = useState<PlayerColor>('green');
  const [roomErrText, setRoomErrText] = useState<string | null>(null);

  useEffect(() => {
    if (isPractice) return;

    let cancelled = false;
    void (async () => {
      try {
        const sess = await ensureAuthenticatedSession();
        const creds = await exchangeMatchTicket({
          appToken: sess.token,
          matchId,
          as: 'match',
        });
        if (cancelled) return;
        if (creds.seatColor) {
          setSeatColor(creds.seatColor as PlayerColor);
        }

        const client = createMobileRoomClient({
          matchId,
          inBandToken: creds.token,
          ticket: creds.ticket,
          as: 'seat',
          onStatusChange: (next) => setConnStatus(next),
          onState: (nextState) => {
            setGameState(nextState);
          },
          onRejected: (err) => {
            setRoomErrText(
              err.upgradeRequired
                ? 'App update required to join this MatchRoom.'
                : err.reason,
            );
          },
        });
        roomRef.current = client;
        client.connect();
      } catch (err) {
        if (!cancelled) {
          setRoomErrText((err as Error).message);
        }
      }
    })();

    return () => {
      cancelled = true;
      roomRef.current?.disconnect();
      roomRef.current = null;
    };
  }, [ensureAuthenticatedSession, isPractice, matchId]);

  const colorCorner = useMemo<ColorCorner>(
    () =>
      (gameState.initialBoardConfig?.colorCorner as ColorCorner | undefined) ?? {
        green: 'BL',
        yellow: 'BR',
        blue: 'TR',
        red: 'TL',
      },
    [gameState.initialBoardConfig?.colorCorner],
  );

  const activeColors = useMemo<PlayerColor[]>(() => {
    const players = gameState.initialBoardConfig?.players;
    if (players && players.length > 0) {
      return players.map((p) => p.color);
    }
    return [...ALL_COLORS];
  }, [gameState.initialBoardConfig?.players]);

  const legalIndices = useMemo(() => {
    if (gameState.gamePhase !== 'moving' || typeof gameState.diceValue !== 'number') {
      return [];
    }
    return getLegalTokenIndices(
      gameState.positions,
      gameState.currentPlayer,
      gameState.diceValue,
      colorCorner,
    );
  }, [colorCorner, gameState]);

  const cellStacks = useMemo(() => {
    const map = new Map<string, StackMember[]>();
    for (const c of activeColors) {
      const posArr = gameState.positions[c] ?? [];
      posArr.forEach((pos, idx) => {
        if (pos < 0) return;
        const key = `${c}:${pos}`;
        const list = map.get(key) ?? [];
        list.push({ color: c, index: idx });
        map.set(key, list);
      });
    }
    return map;
  }, [activeColors, gameState.positions]);

  const handleRoll = useCallback(() => {
    if (isPractice) {
      const roll = rollUnbiasedDie();
      const resolved = resolveRollWithBoost({
        state: gameState as unknown as EngineGameState,
        color: gameState.currentPlayer,
        rollValue: roll,
        cc: colorCorner,
        playerCount: gameState.playerCount,
        activeColors,
        now: Date.now(),
      });
      setGameState(resolved.state as unknown as GameState);
      return;
    }
    void roomRef.current?.sendIntent('REQUEST_ROLL', {}).catch((err: unknown) => {
      setRoomErrText((err as Error).message);
    });
  }, [activeColors, colorCorner, gameState, isPractice]);

  const handleSelectToken = useCallback(
    (color: PlayerColor, tokenIndex: number) => {
      if (isPractice) {
        if (typeof gameState.diceValue !== 'number') return;
        const moved = resolveNetworkedMove({
          state: gameState as unknown as EngineGameState,
          color,
          tokenIndex,
          dice: gameState.diceValue,
          cc: colorCorner,
          playerCount: gameState.playerCount,
          activeColors,
          now: Date.now(),
        });
        if (moved.ok) {
          setGameState(moved.state as unknown as GameState);
        }
        return;
      }
      void roomRef.current
        ?.sendIntent('REQUEST_MOVE', { tokenIndex })
        .catch((err: unknown) => {
          setRoomErrText((err as Error).message);
        });
    },
    [activeColors, colorCorner, gameState, isPractice],
  );

  const isMyTurn = isPractice || gameState.currentPlayer === seatColor;
  const canRoll = isMyTurn && gameState.gamePhase === 'rolling' && !gameState.winner;

  return (
    <View style={styles.screen}>
      <View style={styles.hudTop}>
        <Text style={styles.badge}>
          {isPractice ? 'OFFLINE BOT PRACTICE' : `ROOM · ${connStatus.toUpperCase()}`}
        </Text>
        <Text style={styles.turnText}>
          {gameState.winner
            ? `WINNER: ${String(gameState.winner).toUpperCase()}`
            : `TURN: ${gameState.currentPlayer.toUpperCase()}`}
        </Text>
      </View>

      <BoardGrid
        sizePx={boardSizePx}
        variant={gameState.boardVariant}
        gameMode={gameState.gameMode}
        colorCorner={colorCorner}
        powerTiles={gameState.powerTiles}
        ctfState={gameState.ctfState}
      >
        {activeColors.flatMap((c) => {
          const arr = gameState.positions[c] ?? [];
          return arr.map((pos, idx) => {
            const legal =
              isMyTurn &&
              c === gameState.currentPlayer &&
              gameState.gamePhase === 'moving' &&
              legalIndices.includes(idx);
            const stack = cellStacks.get(`${c}:${pos}`) ?? [{ color: c, index: idx }];
            return (
              <TokenPiece
                key={`${c}-${idx}`}
                color={c}
                tokenIndex={idx}
                position={pos}
                boardSizePx={boardSizePx}
                variant={gameState.boardVariant}
                gameMode={gameState.gameMode}
                colorCorner={colorCorner}
                stackMembers={stack}
                controllableColor={seatColor}
                isLegalMove={legal}
                tokenCount={arr.length}
                onSelect={handleSelectToken}
              />
            );
          });
        })}
      </BoardGrid>

      <View style={styles.bottomDeck}>
        <Dice3D
          value={gameState.diceValue}
          isRolling={Boolean(gameState.isRolling)}
          canRoll={canRoll}
          activeColor={gameState.currentPlayer}
          corner={colorCorner[seatColor] ?? 'BL'}
          onRoll={handleRoll}
        />

        {!isPractice ? (
          <TactileButton
            label="SEND GG EMOTE"
            profile="subtle"
            onPress={() => {
              roomRef.current?.sendSocial('EMOTE', { emoteId: 'gg' });
            }}
            style={styles.emoteBtn}
            textStyle={styles.emoteText}
          />
        ) : null}
      </View>

      {roomErrText ? <Text style={styles.errBanner}>{roomErrText}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  hudTop: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  badge: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  turnText: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '800',
  },
  bottomDeck: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  emoteBtn: {
    backgroundColor: '#16263B',
  },
  emoteText: {
    color: '#E2E8F0',
    fontSize: 12,
  },
  errBanner: {
    color: '#FCA5A5',
    fontSize: 12,
    textAlign: 'center',
  },
});
