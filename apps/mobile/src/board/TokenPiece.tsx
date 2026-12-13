/**
 * 120fps Reanimated Token Piece (`apps/mobile/src/board/TokenPiece.tsx`).
 *
 * Driven directly by `@3077/engine` (`getBoardCoordinate`, `getBoardProfile`,
 * `computeYardSlotCoord`, `computeHopCadence`, `computeStackPlacement`,
 * `tileToGridCoord`) so multi-piece stacking, hop timing, and yard coordinates
 * match Web & MatchRoom DO authority identically.
 */

import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { BASE_INDEX } from '@3077/engine/constants';
import { getBoardCoordinate, getBoardProfile, type PlayerColor } from '@3077/engine/core';
import { SNAKES_GRID_SIZE, tileToGridCoord } from '@3077/engine/engine/snakes';
import { computeHopCadence, computeYardSlotCoord } from '@3077/engine/tokenMovement';
import { computeStackPlacement, type StackMember } from '@3077/engine/stackLayout';
import type { BoardVariant, ColorCorner, DiceThemeId } from '@3077/engine/types';
import { fireHaptic } from '@3077/client/haptics';
import { SEAT_PALETTE } from './BoardGrid';

export interface TokenPieceProps {
  color: PlayerColor;
  tokenIndex: number;
  position: number;
  boardSizePx: number;
  variant?: BoardVariant;
  gameMode?: 'classic' | 'power' | 'quicky' | 'snakes' | 'ctf';
  colorCorner: ColorCorner;
  stackMembers?: readonly StackMember[];
  controllableColor?: PlayerColor | null;
  isLegalMove?: boolean;
  isShielded?: boolean;
  carryingFlag?: boolean;
  themeId?: DiceThemeId;
  tokenCount?: number;
  onSelect?: (color: PlayerColor, tokenIndex: number) => void;
}

export function TokenPiece({
  color,
  tokenIndex,
  position,
  boardSizePx,
  variant = 'standard',
  gameMode = 'classic',
  colorCorner,
  stackMembers = [{ color, index: tokenIndex }],
  controllableColor = null,
  isLegalMove = false,
  isShielded = false,
  carryingFlag = false,
  themeId = '3077',
  tokenCount = 4,
  onSelect,
}: TokenPieceProps) {
  const isSnakes = gameMode === 'snakes' || variant === 'snakes10';
  const profile = getBoardProfile(variant);
  const gridDim = isSnakes ? SNAKES_GRID_SIZE : profile.gridSize;
  const cellPx = boardSizePx / gridDim;
  const pieceSize = Math.max(18, cellPx * 0.76);

  const corner = colorCorner[color] ?? 'BL';
  let gridPt: { r: number; c: number };
  if (isSnakes) {
    gridPt =
      position <= 0
        ? { r: SNAKES_GRID_SIZE, c: Math.min(SNAKES_GRID_SIZE, tokenIndex + 1) }
        : tileToGridCoord(position);
  } else if (position === BASE_INDEX || position < 0) {
    gridPt = computeYardSlotCoord(corner, tokenIndex, variant, tokenCount);
  } else {
    gridPt =
      getBoardCoordinate(position, color, colorCorner, variant) ??
      computeYardSlotCoord(corner, tokenIndex, variant, tokenCount);
  }

  const stack = computeStackPlacement(
    stackMembers,
    { color, index: tokenIndex },
    { controllableColor, counterRotationDeg: 0 },
  );

  const targetX =
    (gridPt.c - 0.5) * cellPx + (stack.offset.xPct / 100) * cellPx - pieceSize / 2;
  const targetY =
    (gridPt.r - 0.5) * cellPx + (stack.offset.yPct / 100) * cellPx - pieceSize / 2;

  const translateX = useSharedValue(targetX);
  const translateY = useSharedValue(targetY);
  const scale = useSharedValue(stack.scale);
  const pulse = useSharedValue(1);

  useEffect(() => {
    const cadence = computeHopCadence(1, false, themeId);
    translateX.value = withTiming(targetX, { duration: cadence.totalWalkMs });
    translateY.value = withSequence(
      withTiming(targetY - cellPx * 0.28, { duration: Math.round(cadence.upSec * 1000) }),
      withSpring(targetY, { stiffness: 420, damping: 24 }),
    );
    scale.value = withSpring(stack.scale, { stiffness: 420, damping: 24 });
  }, [cellPx, scale, stack.scale, targetX, targetY, themeId, translateX, translateY]);

  useEffect(() => {
    if (isLegalMove) {
      pulse.value = withRepeat(
        withSequence(
          withTiming(1.14, { duration: 360 }),
          withTiming(1.0, { duration: 360 }),
        ),
        -1,
        true,
      );
    } else {
      pulse.value = withTiming(1, { duration: 140 });
    }
  }, [isLegalMove, pulse]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value * pulse.value },
    ],
    zIndex: (isLegalMove ? 50 : 10) + stack.zIndex,
  }));

  const fillHex = SEAT_PALETTE[color];

  return (
    <Animated.View
      style={[
        styles.wrapper,
        { width: pieceSize, height: pieceSize },
        animatedStyle,
      ]}
    >
      <Pressable
        disabled={!isLegalMove}
        onPress={() => {
          if (!isLegalMove) return;
          fireHaptic(14);
          onSelect?.(color, tokenIndex);
        }}
        style={[
          styles.disc,
          {
            width: pieceSize,
            height: pieceSize,
            borderRadius: pieceSize / 2,
            backgroundColor: fillHex,
            borderColor: isLegalMove
              ? '#FFFFFF'
              : isShielded
                ? '#38BDF8'
                : 'rgba(255,255,255,0.65)',
            borderWidth: isLegalMove ? 2.5 : 1.5,
          },
        ]}
      >
        {carryingFlag ? <Text style={styles.flagBadge}>⚑</Text> : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  disc: {
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 4,
    elevation: 4,
  },
  flagBadge: {
    color: '#02090D',
    fontSize: 11,
    fontWeight: '900',
  },
});
