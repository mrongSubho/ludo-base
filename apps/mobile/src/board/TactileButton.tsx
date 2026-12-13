/**
 * 120fps Tactile Spring Button (`apps/mobile/src/board/TactileButton.tsx`).
 *
 * Powered by `@3077/engine/tactilePress` (`TactileGestureController`,
 * `TACTILE_PROFILES`) + `react-native-reanimated` + `@3077/client/haptics`.
 */

import React, { useMemo, useRef } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import {
  TACTILE_PROFILES,
  TactileGestureController,
  type Rect,
  type TactilePressProfile,
} from '@3077/engine/tactilePress';
import { triggerPressHaptic } from '@3077/client/haptics';

export interface TactileButtonProps {
  label?: string;
  children?: React.ReactNode;
  profile?: Exclude<TactilePressProfile, 'none'>;
  disabled?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
}

export function TactileButton({
  label,
  children,
  profile = 'tactile',
  disabled = false,
  onPress,
  style,
  textStyle,
  testID,
}: TactileButtonProps) {
  const scale = useSharedValue(1);
  const layoutRectRef = useRef<Rect>({ left: 0, top: 0, right: 200, bottom: 56 });
  const controller = useMemo(() => new TactileGestureController<string>(), []);
  const cfg = TACTILE_PROFILES[profile];

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handleLayout = (ev: LayoutChangeEvent) => {
    const { width, height } = ev.nativeEvent.layout;
    layoutRectRef.current = {
      left: 0,
      top: 0,
      right: Math.max(1, width),
      bottom: Math.max(1, height),
    };
  };

  const handlePressIn = (ev: GestureResponderEvent) => {
    if (disabled) return;
    const { locationX, locationY } = ev.nativeEvent;
    const effect = controller.pointerDown({
      target: testID ?? label ?? 'btn',
      pointerId: 1,
      profile,
      restingRect: layoutRectRef.current,
      clientX: locationX,
      clientY: locationY,
    });
    if (effect === 'press-in') {
      scale.value = withTiming(cfg.scale, { duration: cfg.pressInMs });
    }
  };

  const handlePressOut = (ev: GestureResponderEvent) => {
    const { locationX, locationY } = ev.nativeEvent;
    const res = controller.pointerUp(1, locationX, locationY);
    scale.value = withSpring(1, { stiffness: 460, damping: 22 });
    if (!disabled && res.effect === 'spring-out') {
      triggerPressHaptic(profile, undefined, 'touch');
      onPress?.();
    }
  };

  return (
    <Animated.View style={[animatedStyle, disabled ? styles.disabled : null]}>
      <Pressable
        testID={testID}
        disabled={disabled}
        onLayout={handleLayout}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        style={[styles.base, style]}
      >
        {children ?? <Text style={[styles.label, textStyle]}>{label}</Text>}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 46,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#00E5FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    color: '#02090D',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  disabled: {
    opacity: 0.45,
  },
});
