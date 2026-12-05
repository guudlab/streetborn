import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing, Extrapolation, ReduceMotion, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from 'react-native-reanimated';

import { holdLoops, preloadSfx, sfxUnprompted } from '../audio/audio.ts';
import { colors } from '../theme.ts';
import { useReduceMotion } from './motion.tsx';

// The studio's logo as delivered (assets/brand/guudlab-logo.pdf), rendered 1200 x 334 in three
// layers that stack back into the logo, so the mascot can jump on its own.
const SQUARE = require('../../assets/brand/guudlab-square.png');
const MASCOT = require('../../assets/brand/guudlab-mascot.png');
const WORD = require('../../assets/brand/guudlab-word.png');
const GAME = require('../../assets/brand/logo.png');
const W = 1200;
const H = 334;
// Where the mascot and the wordmark sit in that canvas, in pixels.
const M = { x: 22, y: 76, w: 280, h: 239 };
const WORDMARK = { x: 327, y: 41, w: 852, h: 221 };
/** The studio's own backdrop; app.json's splash and the web boot screen use the same colour. */
export const STUDIO_BG = '#F2F4EF';

// The timeline in ms, taken from the studio's reference animation: the mascot crouches,
// jumps and lands, a sheen crosses the wordmark, then the game's logo fades in on ink.
const JUMP = [200, 330, 530, 670, 740, 840];
const SHEEN = [850, 1300];
const STUDIO_END = 1750;
const CROSS = 300;
const GAME_HOLD = 900;
const OUT = 250;
const END = STUDIO_END + CROSS;
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never } as const;

/**
 * The GUUDLAB logo, then StreetBorn's, over the app while it starts. It leaves once `ready`
 * is true and the timeline has played; a tap after `ready` skips the rest.
 */
export function StudioIntro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const still = useReduceMotion();
  const { width } = useWindowDimensions();
  // 260 wide like the native splash image, so the hand-over does not move the logo.
  const w = Math.min(260, width - 64);
  const k = w / W;
  const h = H * k;
  const t = useSharedValue(0);
  const out = useSharedValue(1);
  const [played, setPlayed] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    t.value = withTiming(END, { duration: END, ...LINEAR });
    const id = setTimeout(() => setPlayed(true), END + GAME_HOLD);
    // The studio's sound starts with the sheen (also under Reduce Motion, which only drops the motion).
    // The menu music waits until the intro leaves.
    holdLoops(true);
    preloadSfx(['studio_logo']);
    const sound = setTimeout(() => sfxUnprompted('studio_logo'), SHEEN[0]);
    return () => { clearTimeout(id); clearTimeout(sound); holdLoops(false); };
  }, [t]);

  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    holdLoops(false);
    out.value = withTiming(0, { duration: OUT, easing: Easing.in(Easing.cubic), reduceMotion: ReduceMotion.Never }, () => runOnJS(onDone)());
  };
  useEffect(() => { if (ready && played) leave(); });

  const root = useAnimatedStyle(() => ({ opacity: out.value }));
  const studio = useAnimatedStyle(() => ({ opacity: interpolate(t.value, [STUDIO_END, END], [1, 0], Extrapolation.CLAMP) }));
  const game = useAnimatedStyle(() => ({ opacity: interpolate(t.value, [STUDIO_END, END], [0, 1], Extrapolation.CLAMP) }));
  const mascot = useAnimatedStyle(() => {
    if (still) return {};
    const sy = interpolate(t.value, JUMP, [1, 0.88, 1.08, 1, 0.92, 1], Extrapolation.CLAMP);
    const sx = interpolate(t.value, JUMP, [1, 1.07, 0.95, 1, 1.05, 1], Extrapolation.CLAMP);
    const up = interpolate(t.value, JUMP, [0, 0, 1, 0, 0, 0], Extrapolation.CLAMP);
    // Scale about the feet: shift by half of what the scale took off the height.
    const mh = M.h * k;
    return { transform: [{ translateY: -up * 0.2 * h + (mh * (1 - sy)) / 2 }, { scaleX: sx }, { scaleY: sy }] };
  });
  const sheen = useAnimatedStyle(() => ({
    opacity: still ? 0 : 1,
    transform: [{ translateX: interpolate(t.value, SHEEN, [-0.25 * w, 0.85 * w], Extrapolation.CLAMP) }, { rotate: '20deg' }],
  }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, root]}>
      <Pressable
        style={styles.fill}
        onPress={() => { if (ready) leave(); }}
        accessibilityRole="image"
        accessibilityLabel="GUUDLAB Game Studio"
      >
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: STUDIO_BG }, studio]}>
          <View style={{ width: w, height: h }}>
            <Image source={SQUARE} style={StyleSheet.absoluteFill} />
            <Animated.View style={[{ position: 'absolute', left: M.x * k, top: M.y * k, width: M.w * k, height: M.h * k }, mascot]}>
              <Image source={MASCOT} style={{ position: 'absolute', left: -M.x * k, top: -M.y * k, width: w, height: h }} />
            </Animated.View>
            <Image source={WORD} style={StyleSheet.absoluteFill} />
            {/* The sheen: a soft band in the backdrop's colour, so it only shows on the letters. */}
            <View style={{ position: 'absolute', left: WORDMARK.x * k, top: WORDMARK.y * k, width: WORDMARK.w * k, height: WORDMARK.h * k, overflow: 'hidden' }} pointerEvents="none">
              <Animated.View style={[styles.sheen, { height: h * 1.4, top: -h * 0.4 }, sheen]}>
                {[0.18, 0.4, 0.62, 0.4, 0.18].map((o, i) => <View key={i} style={{ width: w * 0.022, backgroundColor: STUDIO_BG, opacity: o }} />)}
              </Animated.View>
            </View>
          </View>
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colors.ink }, game]}>
          <Image source={GAME} style={{ width: w * 0.85, height: (w * 0.85 * 182) / 1000 }} contentFit="contain" />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 100, backgroundColor: colors.ink },
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  sheen: { position: 'absolute', left: 0, flexDirection: 'row' },
});
