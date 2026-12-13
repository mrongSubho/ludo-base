/**
 * Spectator & Parimutuel Betting Screen (`apps/mobile/app/spectate/[roomCode].tsx`).
 *
 * Joins `MatchRoom` DO in read-only `spectator` scope and exposes parimutuel
 * CHIPS betting while the spectator betting window is open.
 */

import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { INITIAL_GAME_STATE } from '@3077/engine/gameLogic';
import type { GameState, PlayerColor } from '@3077/engine/types';
import type { RoomClient, RoomConnectionStatus } from '@3077/client/netcode/roomClient';
import { BoardGrid } from '../../src/board/BoardGrid';
import { TactileButton } from '../../src/board/TactileButton';
import { createMobileRoomClient } from '../../src/wallet/mobileSession';
import {
  isSpectatorBetWindowOpen,
  placeMobileSpectatorBet,
} from '../../src/wallet/onchainActions';
import { useMobileWallet } from '../../src/wallet/WalletContext';

const SEAT_COLORS: readonly PlayerColor[] = ['green', 'yellow', 'blue', 'red'];

export default function SpectateScreen() {
  const params = useLocalSearchParams<{ roomCode?: string }>();
  const roomCode = String(params.roomCode || '');
  const { width } = useWindowDimensions();
  const boardSizePx = Math.min(380, Math.max(260, Math.floor(width - 36)));

  const { ensureAuthenticatedSession } = useMobileWallet();
  const clientRef = useRef<RoomClient | null>(null);

  const [state, setState] = useState<GameState>(INITIAL_GAME_STATE);
  const [status, setStatus] = useState<RoomConnectionStatus>('disconnected');
  const [betWindowDeadline, setBetWindowDeadline] = useState<number | null>(null);
  const [pickedColor, setPickedColor] = useState<PlayerColor>('green');
  const [wager, setWager] = useState<number>(50);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!roomCode) return;
    const client = createMobileRoomClient({
      matchId: roomCode,
      as: 'spectator',
      onStatusChange: (next) => setStatus(next),
      onState: (next) => setState(next),
      onTimer: (timer) => {
        if (timer.kind === 'bet_window' || timer.kind === 'BET_TIMEOUT') {
          setBetWindowDeadline(timer.deadlineAt ?? Date.now() + timer.remainingMs);
        }
      },
    });
    clientRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      clientRef.current = null;
    };
  }, [roomCode]);

  const windowOpen = isSpectatorBetWindowOpen(
    betWindowDeadline,
    clientRef.current?.getServerNow() ?? Date.now(),
  );

  const handlePlaceBet = async () => {
    setFeedback(null);
    try {
      const sess = await ensureAuthenticatedSession();
      const res = await placeMobileSpectatorBet({
        appToken: sess.token,
        matchId: state.matchId || roomCode,
        roomCode,
        predictedColor: pickedColor,
        wagerChips: wager,
      });
      if (!res.ok) {
        setFeedback(res.error || 'Bet placement rejected');
        return;
      }
      setFeedback(`Placed ${wager} CHIPS on ${pickedColor.toUpperCase()}!`);
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.rowBetween}>
        <Text style={styles.kicker}>SPECTATOR FEED · {roomCode}</Text>
        <Text style={styles.status}>{status.toUpperCase()}</Text>
      </View>

      <BoardGrid
        sizePx={boardSizePx}
        variant={state.boardVariant}
        gameMode={state.gameMode}
        colorCorner={state.initialBoardConfig?.colorCorner}
        powerTiles={state.powerTiles}
        ctfState={state.ctfState}
      />

      <View style={styles.betCard}>
        <Text style={styles.sectionTitle}>
          PARIMUTUEL SPECTATOR POOL ({windowOpen ? 'WINDOW OPEN' : 'LIVE ODDS'})
        </Text>
        <View style={styles.rowWrap}>
          {SEAT_COLORS.map((c) => (
            <TactileButton
              key={c}
              label={c.toUpperCase()}
              profile="subtle"
              onPress={() => setPickedColor(c)}
              style={[styles.pill, pickedColor === c ? styles.pillActive : null]}
              textStyle={pickedColor === c ? styles.pillTextActive : styles.pillText}
            />
          ))}
        </View>
        <View style={styles.rowWrap}>
          {[50, 100, 250, 500].map((amt) => (
            <TactileButton
              key={amt}
              label={`${amt} CHIPS`}
              profile="subtle"
              onPress={() => setWager(amt)}
              style={[styles.pill, wager === amt ? styles.pillActive : null]}
              textStyle={wager === amt ? styles.pillTextActive : styles.pillText}
            />
          ))}
        </View>
        <TactileButton
          label={`BACK ${pickedColor.toUpperCase()} (${wager} CHIPS)`}
          profile="hero"
          onPress={() => {
            void handlePlaceBet();
          }}
        />
        {feedback ? <Text style={styles.feedback}>{feedback}</Text> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 18,
    alignItems: 'center',
    gap: 16,
  },
  rowBetween: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  kicker: {
    color: '#00E5FF',
    fontSize: 11,
    fontWeight: '800',
  },
  status: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  betCard: {
    width: '100%',
    backgroundColor: '#0B1726',
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  sectionTitle: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '800',
  },
  rowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    backgroundColor: '#16263B',
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillActive: {
    backgroundColor: '#00E5FF',
  },
  pillText: {
    color: '#E2E8F0',
    fontSize: 12,
  },
  pillTextActive: {
    color: '#02090D',
    fontSize: 12,
  },
  feedback: {
    color: '#7CEFFF',
    fontSize: 12,
  },
});
