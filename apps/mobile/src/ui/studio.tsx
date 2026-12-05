import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { colors, radius } from '../theme.ts';
import { useReduceMotion } from './motion.tsx';

// The studio's logo as delivered (assets/brand/guudlab-logo.pdf), rendered 1200 px wide.
const LOGO = require('../../assets/brand/guudlab-logo.png');
const RATIO = 611.25 / 170.25;
// The logo's wordline and outlines are near-black, so it sits on a light plate.
const PLATE = colors.g100;
const IN = 220;
const OUT = 260;
/** Shortest time the logo stays up; the app loads behind it, so this is rarely extra waiting. */
const HOLD = 1300;

/**
 * The GUUDLAB logo over the app while it starts. It leaves once `ready` is true and
 * HOLD has passed; a tap after `ready` skips the rest.
 */
export function StudioIntro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const still = useReduceMotion();
  const { width } = useWindowDimensions();
  const w = Math.min(280, width - 96);
  const k = useSharedValue(0);
  const [held, setHeld] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    k.value = withTiming(1, { duration: IN, easing: Easing.out(Easing.cubic) });
    const id = setTimeout(() => setHeld(true), HOLD);
    return () => clearTimeout(id);
  }, [k]);

  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    k.value = withTiming(2, { duration: OUT, easing: Easing.in(Easing.cubic) }, () => runOnJS(onDone)());
  };
  useEffect(() => { if (ready && held) leave(); });

  // k: 0 hidden, 1 shown, 2 gone. The backdrop only fades on the way out.
  const backdrop = useAnimatedStyle(() => ({ opacity: k.value <= 1 ? 1 : 2 - k.value }));
  const plate = useAnimatedStyle(() => {
    const shown = k.value <= 1 ? k.value : 2 - k.value;
    return { opacity: shown, transform: [{ scale: still ? 1 : 0.94 + 0.06 * Math.min(k.value, 1) }] };
  });

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdrop]}>
      <Pressable
        style={styles.fill}
        onPress={() => { if (ready) leave(); }}
        accessibilityRole="image"
        accessibilityLabel="GUUDLAB Game Studio"
      >
        <Animated.View style={[styles.plate, plate]}>
          <Image source={LOGO} style={{ width: w, height: w / RATIO }} contentFit="contain" />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: colors.ink, zIndex: 100 },
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  plate: { backgroundColor: PLATE, borderRadius: radius.lg, paddingHorizontal: 24, paddingVertical: 20 },
});
