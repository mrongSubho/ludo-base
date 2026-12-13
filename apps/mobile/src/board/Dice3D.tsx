/**
 * 120fps Skia + Reanimated Tactile 3D Die (`apps/mobile/src/board/Dice3D.tsx`).
 *
 * Uses `@3077/tokens/diceVisuals` (`DOT_POSITIONS`, `computeBreakoutTrajectory`,
 * `resolveDiceThemeId`) and `@3077/engine/audio/rollTurnNudge` for unified dice
 * physics and pip geometry across iOS, Android, and Web.
 */

import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Canvas, Circle, RoundedRect } from '@shopify/react-native-skia';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import {
  DOT_POSITIONS,
  computeBreakoutTrajectory,
  resolveDiceThemeId,
  type DiceFaceNumber,
} from '@3077/tokens/diceVisuals';
import type { Corner, PlayerColor } from '@3077/engine/types';
import { fireHaptic } from '@3077/client/haptics';
import { SEAT_PALETTE } from './BoardGrid';

export interface Dice3DProps {
  value: number | null;
  isRolling: boolean;
  canRoll: boolean;
  activeColor: PlayerColor;
  corner?: Corner;
  theme?: string;
  sizePx?: number;
  onRoll?: () => void;
}

function clampPipValue(val: number | null): DiceFaceNumber {
  if (val && val >= 1 && val <= 6) {
    return Math.trunc(val) as DiceFaceNumber;
  }
  return 6;
}

export function Dice3D({
  value,
  isRolling,
  canRoll,
  activeColor,
  corner = 'BL',
  theme = '3077',
  sizePx = 64,
  onRoll,
}: Dice3DProps) {
  const themeId = resolveDiceThemeId(theme);
  const trajectory = computeBreakoutTrajectory(corner, themeId);
  const face = clampPipValue(value);
  const pips = DOT_POSITIONS[face];
  const accentHex = SEAT_PALETTE[activeColor];

  const spinDeg = useSharedValue(0);
  const scale = useSharedValue(1);
  const offsetX = useSharedValue(0);
  const offsetY = useSharedValue(0);

  useEffect(() => {
    if (isRolling) {
      spinDeg.value = withRepeat(
        withTiming(trajectory.spinRpmDeg, {
          duration: Math.round(trajectory.flightDuration * 1000),
        }),
        -1,
        false,
      );
      scale.value = withTiming(1.18, { duration: 160 });
      offsetX.value = withTiming(trajectory.dirX * 8, { duration: 160 });
      offsetY.value = withTiming(trajectory.dirY * 8, { duration: 160 });
    } else {
      spinDeg.value = withSpring(0, trajectory.settleSpring);
      scale.value = withSequence(
        withTiming(0.92, { duration: 90 }),
        withSpring(1, trajectory.settleSpring),
      );
      offsetX.value = withSpring(0, trajectory.settleSpring);
      offsetY.value = withSpring(0, trajectory.settleSpring);
    }
  }, [isRolling, offsetX, offsetY, scale, spinDeg, trajectory]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: offsetX.value },
      { translateY: offsetY.value },
      { rotateZ: `${spinDeg.value}deg` },
      { scale: scale.value },
    ],
  }));

  const bodyColor =
    themeId === 'daybreak' ? '#F8FAFC' : themeId === '3077' ? '#0F1E32' : '#1E293B';
  const pipColor = themeId === 'daybreak' ? '#0F172A' : accentHex;

  return (
    <View style={styles.bay}>
      <Animated.View style={animatedStyle}>
        <Pressable
          disabled={!canRoll || isRolling}
          onPress={() => {
            if (!canRoll || isRolling) return;
            fireHaptic([18, 24, 28]);
            onRoll?.();
          }}
          style={[
            styles.touchBox,
            {
              width: sizePx,
              height: sizePx,
              borderColor: canRoll ? accentHex : 'rgba(148, 163, 184, 0.35)',
            },
          ]}
        >
          <Canvas style={{ width: sizePx, height: sizePx }}>
            <RoundedRect
              x={2}
              y={2}
              width={sizePx - 4}
              height={sizePx - 4}
              r={14}
              color={bodyColor}
            />
            {pips.map(([px, py], idx) => (
              <Circle
                key={`pip-${idx}`}
                cx={(px / 100) * sizePx}
                cy={(py / 100) * sizePx}
                r={sizePx * 0.085}
                color={pipColor}
              />
            ))}
          </Canvas>
        </Pressable>
      </Animated.View>
      <Text style={[styles.caption, { color: canRoll ? accentHex : '#94A3B8' }]}>
        {isRolling ? 'ROLLING…' : canRoll ? 'TAP TO ROLL' : value ? `ROLLED ${value}` : 'WAIT'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bay: {
    alignItems: 'center',
    gap: 6,
  },
  touchBox: {
    borderRadius: 16,
    borderWidth: 2,
    overflow: 'hidden',
  },
  caption: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
});
