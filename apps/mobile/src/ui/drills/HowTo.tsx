import { Image } from 'expo-image';
import { useEffect, type ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation, Easing, Extrapolation, interpolate, ReduceMotion, useAnimatedStyle, useSharedValue, withRepeat, withTiming, type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import type { HowToKind } from '../../game/rules.ts';
import { t, type Key } from '../../i18n/index.ts';
import { colors } from '../../theme.ts';
import { Cta, T } from '../kit.tsx';
import { ICONS } from '../sade.tsx';

// "Nasıl oynanır": before a mini game's first round, a looping demo shows the
// gesture with a hand on a small copy of the scene, with two or three short
// steps under it. No paragraphs: the hand does the explaining.

const W = 280;
const H = 200;
const KEREM = require('../../../assets/meshy/hero-street-red.webp');
const STEPS: Record<HowToKind, number> = { sut: 3, pas: 2, hiz: 2, fizik: 2, omuz: 2, mSwipeShot: 3, mSwipePass: 2, mSwipeSlide: 2 };

type Frames = [number[], number[]];
/** Piecewise-linear keyframes over the loop (p runs 0 → 1). */
const kf = (p: number, [at, v]: Frames) => {
  'worklet';
  return interpolate(p, at, v, Extrapolation.CLAMP);
};

function useLoop(ms: number) {
  const p = useSharedValue(0);
  useEffect(() => {
    // The demo teaches the controls, so it plays even with Reduce Motion on (it is slow and starts on a tap).
    p.value = withRepeat(withTiming(1, { duration: ms, easing: Easing.linear, reduceMotion: ReduceMotion.Never }), -1, false, undefined, ReduceMotion.Never);
    return () => cancelAnimation(p);
  }, [p, ms]);
  return p;
}

/** Absolutely placed and moved by keyframes: x and y are the element's centre. */
function Mover({ p, x, y, size, opacity, scale, rotate, children }: {
  p: SharedValue<number>; x: Frames | number; y: Frames | number; size: { w: number; h: number };
  opacity?: Frames; scale?: Frames; rotate?: Frames; children: ReactNode;
}) {
  const style = useAnimatedStyle(() => {
    const cx = typeof x === 'number' ? x : kf(p.value, x);
    const cy = typeof y === 'number' ? y : kf(p.value, y);
    return {
      opacity: opacity ? kf(p.value, opacity) : 1,
      transform: [
        { translateX: cx - size.w / 2 }, { translateY: cy - size.h / 2 },
        { scale: scale ? kf(p.value, scale) : 1 }, { rotate: `${rotate ? kf(p.value, rotate) : 0}deg` },
      ],
    };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: size.w, height: size.h }, style]}>{children}</Animated.View>;
}

const HAND = 'M9 11.24V7.5C9 6.12 10.12 5 11.5 5S14 6.12 14 7.5v3.74c1.21-.81 2-2.18 2-3.74C16 5.01 13.99 3 11.5 3S7 5.01 7 7.5c0 1.56.79 2.93 2 3.74zm9.84 4.63l-4.54-2.26c-.17-.07-.35-.11-.54-.11H13v-6c0-.83-.67-1.5-1.5-1.5S10 6.67 10 7.5v10.74l-3.43-.72c-.08-.01-.15-.03-.24-.03-.31 0-.59.13-.79.33l-.79.8 4.94 4.94c.27.27.65.44 1.06.44h6.79c.75 0 1.33-.55 1.44-1.28l.75-5.27c.01-.07.02-.14.02-.2 0-.62-.38-1.16-.91-1.38z';
const HAND_PX = 46;
/** The hand's fingertip sits at (x, y): the path's tip is near (11.5, 5) of 24. */
function Hand({ p, x, y, opacity }: { p: SharedValue<number>; x: Frames | number; y: Frames | number; opacity?: Frames }) {
  const off = (v: Frames | number, d: number): Frames | number => (typeof v === 'number' ? v + d : [v[0], v[1].map(n => n + d)]);
  return (
    <Mover p={p} x={off(x, HAND_PX / 2 - (11.5 / 24) * HAND_PX)} y={off(y, HAND_PX / 2 - (5 / 24) * HAND_PX)} size={{ w: HAND_PX, h: HAND_PX }} opacity={opacity}>
      <Svg width={HAND_PX} height={HAND_PX} viewBox="0 0 24 24">
        <Path d={HAND} fill={colors.g100} stroke={colors.ink} strokeWidth={0.8} />
      </Svg>
    </Mover>
  );
}

/** A ring that spreads out where the finger lands. */
function Ripple({ p, x, y, at }: { p: SharedValue<number>; x: number; y: number; at: number }) {
  return (
    <Mover p={p} x={x} y={y} size={{ w: 40, h: 40 }} opacity={[[at - 0.001, at, at + 0.14], [0, 0.9, 0]]} scale={[[at, at + 0.14], [0.5, 1.7]]}>
      <View style={{ flex: 1, borderRadius: 20, borderWidth: 3, borderColor: colors.l600 }} />
    </Mover>
  );
}

/** The ring that closes on a target, like the games' timing ring. */
function Closing({ p, x, y, from, to }: { p: SharedValue<number>; x: number; y: number; from: number; to: number }) {
  return (
    <Mover p={p} x={x} y={y} size={{ w: 48, h: 48 }} opacity={[[from - 0.001, from, to, to + 0.04], [0, 1, 1, 0]]} scale={[[from, to], [2.3, 1]]}>
      <View style={{ flex: 1, borderRadius: 24, borderWidth: 2.5, borderColor: colors.l600 }} />
    </Mover>
  );
}

const Spot = ({ x, y, r = 24, children }: { x: number; y: number; r?: number; children?: ReactNode }) => (
  <View style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: r, borderWidth: 2, borderColor: colors.line, backgroundColor: 'rgba(255,255,255,.05)', alignItems: 'center', justifyContent: 'center' }}>
    {children}
  </View>
);

const img = (source: number, w: number, h = w) => <Image source={source} style={{ width: w, height: h }} contentFit="contain" />;

// Duvar pası: the ring closes on a foot, tap that side.
function PasDemo() {
  const p = useLoop(2800);
  const L = { x: 80, y: 124 }, R = { x: 200, y: 124 }, wall = { x: 140, y: 26 };
  const f = 0.76;
  return (
    <>
      <View style={{ position: 'absolute', left: 60, right: 60, top: 4, height: 22, borderRadius: 3, backgroundColor: '#12150D', borderWidth: 2, borderColor: colors.l700 }} />
      <Spot x={L.x} y={L.y} />
      <Spot x={R.x} y={R.y} />
      <Closing p={p} x={L.x} y={L.y} from={0.05} to={0.31} />
      <Closing p={p} x={R.x} y={R.y} from={0.55} to={0.81} />
      <Ripple p={p} x={L.x} y={L.y} at={0.31} />
      <Ripple p={p} x={R.x} y={R.y} at={0.81} />
      <Mover
        p={p} size={{ w: 24, h: 24 }}
        x={[[0, 0.06, 0.31, 0.56, 0.81, 1], [R.x + (wall.x - R.x) * f, wall.x, L.x, wall.x, R.x, R.x + (wall.x - R.x) * f]]}
        y={[[0, 0.06, 0.31, 0.56, 0.81, 1], [R.y + (wall.y + 12 - R.y) * f, wall.y + 12, L.y - 14, wall.y + 12, R.y - 14, R.y + (wall.y + 12 - R.y) * f]]}
      >{img(ICONS.ball, 24)}</Mover>
      <Hand
        p={p}
        x={[[0, 0.15, 0.4, 0.65, 0.9, 1], [152, L.x, L.x, R.x, R.x, 152]]}
        y={[[0, 0.27, 0.31, 0.36, 0.77, 0.81, 0.86, 1], [150, 146, L.y, 146, 146, R.y, 146, 150]]}
      />
    </>
  );
}

const AMBER = '#FFC04A';
/** A lamp of a demo: dark, and lit in `color` between two moments of the loop. */
function Lamp({ p, x, y, r = 20, on, color = colors.l600 }: { p: SharedValue<number>; x: number; y: number; r?: number; on?: [number, number][]; color?: string }) {
  return (
    <>
      <View style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: r, borderWidth: 3, borderColor: '#1A1A1A', backgroundColor: '#2B3023' }} />
      {on?.map(([from, to], i) => (
        <Mover key={i} p={p} x={x} y={y} size={{ w: r * 2, h: r * 2 }} opacity={[[from - 0.001, from, to, to + 0.02], [0, 1, 1, 0]]}>
          <View style={{ flex: 1, borderRadius: r, backgroundColor: color, borderWidth: 3, borderColor: 'rgba(255,255,255,.55)' }} />
        </Mover>
      ))}
    </>
  );
}

// Işık avı: a lamp lights up, tap it and he darts there; the red one is left alone.
function IsikDemo() {
  const p = useLoop(3800);
  const pods = [{ x: 196, y: 44 }, { x: 236, y: 104 }, { x: 196, y: 164 }, { x: 84, y: 164 }, { x: 44, y: 104 }, { x: 84, y: 44 }];
  const A = pods[0]!, B = pods[3]!, red = pods[1]!;
  return (
    <>
      {pods.map((q, i) => (
        <Lamp key={i} p={p} x={q.x} y={q.y} on={q === A ? [[0.08, 0.26]] : q === B ? [[0.44, 0.66]] : q === red ? [] : undefined} />
      ))}
      <Lamp p={p} x={red.x} y={red.y} on={[[0.44, 0.66]]} color={colors.bad} />
      <Ripple p={p} x={A.x} y={A.y} at={0.26} />
      <Ripple p={p} x={B.x} y={B.y} at={0.66} />
      <Mover p={p} x={[[0, 0.27, 0.36, 0.67, 0.78, 0.96, 1], [140, 140, A.x - 22, A.x - 22, B.x + 22, B.x + 22, 140]]} y={[[0, 0.27, 0.36, 0.67, 0.78, 0.96, 1], [100, 100, A.y + 6, A.y + 6, B.y - 10, B.y - 10, 100]]} size={{ w: 38, h: 44 }}>
        {img(ICONS.oyuncuKosu, 38, 44)}
      </Mover>
      <Hand
        p={p}
        x={[[0, 0.18, 0.3, 0.56, 0.72, 1], [150, A.x, A.x, B.x, B.x, 150]]}
        y={[[0, 0.18, 0.22, 0.26, 0.31, 0.56, 0.62, 0.66, 0.71, 1], [130, A.y + 22, A.y + 22, A.y, A.y + 20, B.y + 18, B.y + 18, B.y, B.y + 18, 130]]}
      />
    </>
  );
}

// Dur kalk: hold while the signal is green, let go as the amber runs out, stand still on red.
function DurDemo() {
  const p = useLoop(4200);
  const lamp = { x: 140, y: 30 }, btn = { x: 140, y: 162 };
  const amber = 0.4, red = 0.58, green = 0.86, let_go = 0.54;
  return (
    <>
      <View style={{ position: 'absolute', left: 24, right: 24, top: 104, height: 2, backgroundColor: colors.line }} />
      <Mover p={p} x={lamp.x} y={lamp.y} size={{ w: 96, h: 36 }} opacity={[[amber - 0.001, amber, green - 0.001, green], [1, 0, 0, 1]]}>
        <View style={{ flex: 1, borderRadius: 18, backgroundColor: colors.l600, alignItems: 'center', justifyContent: 'center' }}><T w={700} size={15} color={colors.ink}>{t('talim.signal.green')}</T></View>
      </Mover>
      <Mover p={p} x={lamp.x} y={lamp.y} size={{ w: 96, h: 36 }} opacity={[[amber - 0.001, amber, red - 0.001, red], [0, 1, 1, 0]]}>
        <View style={{ flex: 1, borderRadius: 18, backgroundColor: AMBER, overflow: 'hidden' }} />
      </Mover>
      {/* the amber runs out */}
      <Mover p={p} x={[[amber, red], [lamp.x + 96, lamp.x]]} y={lamp.y} size={{ w: 96, h: 36 }} opacity={[[amber - 0.001, amber, red - 0.001, red], [0, 1, 1, 0]]}>
        <View style={{ flex: 1, backgroundColor: 'rgba(13,13,13,.5)' }} />
      </Mover>
      <View style={{ position: 'absolute', left: lamp.x + 48, top: lamp.y - 20, width: 100, height: 40, backgroundColor: colors.s1 }} />
      <Mover p={p} x={lamp.x} y={lamp.y} size={{ w: 96, h: 36 }} opacity={[[red - 0.001, red, green - 0.001, green], [0, 1, 1, 0]]}>
        <View style={{ flex: 1, borderRadius: 18, backgroundColor: colors.bad, alignItems: 'center', justifyContent: 'center' }}><T w={700} size={15} color={colors.ink}>{t('talim.signal.red')}</T></View>
      </Mover>
      {/* he picks up speed through the hold and stands still on red */}
      <Mover p={p} x={[[0, 0.1, 0.3, let_go, let_go + 0.03, 0.95, 1], [44, 44, 104, 216, 224, 224, 44]]} y={78} opacity={[[0, 0.02, 0.95, 0.98], [0, 1, 1, 0]]} size={{ w: 44, h: 50 }}>
        {img(ICONS.oyuncuKosu, 44, 50)}
      </Mover>
      <Spot x={btn.x} y={btn.y} r={24} />
      <Ripple p={p} x={btn.x} y={btn.y} at={0.1} />
      <Mover p={p} x={btn.x} y={btn.y} size={{ w: 48, h: 48 }} opacity={[[0.1 - 0.001, 0.1, let_go, let_go + 0.02], [0, 1, 1, 0]]}>
        <View style={{ flex: 1, borderRadius: 24, borderWidth: 3, borderColor: colors.l600, backgroundColor: 'rgba(207,253,92,.16)' }} />
      </Mover>
      <Hand
        p={p}
        x={btn.x}
        y={[[0, 0.06, 0.1, let_go, let_go + 0.05, 0.95, 1], [btn.y + 26, btn.y + 22, btn.y, btn.y, btn.y + 24, btn.y + 24, btn.y + 26]]}
      />
    </>
  );
}

/**
 * The match's timing gauge, small, where the scene draws it: twelve dots that light up in
 * turn (lime, the white to let go in, red past it). It goes out once the finger has answered
 * (`until`). `children`: what the scene shows in its middle (the side to slide to).
 */
function Gauge({ p, x, y, from, step, lit, until, children }: { p: SharedValue<number>; x: number; y: number; from: number; step: number; lit: number; until: number; children?: ReactNode }) {
  const R = 16, D = 6, back = (R + 8) * 2;
  return (
    <>
      <Mover p={p} x={x} y={y} size={{ w: back, h: back }} opacity={[[until, until + 0.05, 0.96, 1], [1, 0, 0, 1]]}>
        <View style={{ flex: 1, borderRadius: back / 2, backgroundColor: 'rgba(13,13,13,.6)', alignItems: 'center', justifyContent: 'center' }}>{children}</View>
      </Mover>
      {Array.from({ length: 12 }, (_, i) => {
        const a = -Math.PI / 2 + (i / 12) * Math.PI * 2;
        const on = from + i * step;
        const color = i >= 7 && i <= 10 ? colors.g100 : i > 10 ? colors.bad : colors.l600;
        // not lit yet: the white and the red already show where they are
        const dim = i >= 7 ? 0.38 : 0.22;
        const opacity: Frames = i < lit ? [[on - 0.001, on, until, until + 0.05, 0.96, 1], [dim, 1, 1, 0, 0, dim]] : [[until, until + 0.05, 0.96, 1], [dim, 0, 0, dim]];
        return (
          <Mover key={i} p={p} x={x + Math.cos(a) * R} y={y + Math.sin(a) * R} size={{ w: D, h: D }} opacity={opacity}>
            <View style={{ flex: 1, borderRadius: D / 2, backgroundColor: color }} />
          </Mover>
        );
      })}
    </>
  );
}

/** The finger's stroke: dots that light up along it and fade once it has let go (`hold`: it stays down that long after drawing). */
function Stroke({ p, from, to, at, until, hold = until, bow = 0 }: { p: SharedValue<number>; from: { x: number; y: number }; to: { x: number; y: number }; at: number; until: number; hold?: number; bow?: number }) {
  return (
    <>
      {[0.1, 0.3, 0.5, 0.7, 0.9].map((f, i) => {
        const on = at + (until - at) * f;
        return (
          <Mover key={i} p={p} x={from.x + (to.x - from.x) * f + bow * Math.sin(Math.PI * f)} y={from.y + (to.y - from.y) * f} size={{ w: 8, h: 8 }} opacity={[[on - 0.001, on, hold + 0.06, hold + 0.12], [0, 0.85, 0.85, 0]]}>
            <View style={{ flex: 1, borderRadius: 4, backgroundColor: colors.g100 }} />
          </Mover>
        );
      })}
    </>
  );
}

// Match shot: one stroke toward the goal, let go while the gauge over the goal is white.
// Where the stroke points is the aim; when it is let go is how clean the strike is.
function MacSutDemo() {
  const p = useLoop(3800);
  const corner = { x: 88, y: 64 }, ball = { x: 150, y: 150 }, down = { x: 192, y: 190 }, up = { x: 140, y: 124 }, go = 0.52;
  return (
    <>
      <View style={{ position: 'absolute', left: 66, top: 48, width: 148, height: 60, borderWidth: 3, borderBottomWidth: 0, borderColor: colors.g100, backgroundColor: 'rgba(255,255,255,.04)' }} />
      {[0, 1, 2, 3].map(i => <View key={i} style={{ position: 'absolute', left: 69, top: 62 + i * 12, width: 142, height: 1, backgroundColor: 'rgba(255,255,255,.12)' }} />)}
      <Mover p={p} x={[[0, go + 0.1, go + 0.2], [140, 140, 166]]} y={88} rotate={[[go + 0.1, go + 0.2], [0, 40]]} size={{ w: 26, h: 40 }}>{img(ICONS.oyuncu, 26, 40)}</Mover>
      <Mover p={p} x={[[0.24, 0.4], [128, corner.x]]} y={[[0.24, 0.4], [90, corner.y]]} size={{ w: 26, h: 26 }} opacity={[[0.23, 0.24, 0.88, 0.92], [0, 1, 1, 0]]}>
        <View style={{ flex: 1, borderRadius: 13, borderWidth: 3, borderColor: colors.l600 }} />
      </Mover>
      {/* the gauge over the goal: the finger waits for the white, then lets go */}
      <Gauge p={p} x={140} y={24} from={0.1} step={0.05} lit={9} until={go + 0.02} />
      <Stroke p={p} from={down} to={up} at={0.2} until={0.4} hold={go} />
      <Mover p={p} x={[[go + 0.04, go + 0.16], [ball.x, corner.x]]} y={[[go + 0.04, go + 0.16], [ball.y, corner.y]]} scale={[[go + 0.04, go + 0.16], [1, 0.6]]} opacity={[[0, 0.88, 0.92], [1, 1, 0]]} size={{ w: 24, h: 24 }}>{img(ICONS.ball, 24)}</Mover>
      <Mover p={p} x={140} y={162} size={{ w: 120, h: 40 }} opacity={[[go + 0.18, go + 0.2, 0.9, 0.94], [0, 1, 1, 0]]} scale={[[go + 0.18, go + 0.24], [0.5, 1]]}>
        <T w={600} size={30} color={colors.l600} style={{ textAlign: 'center', fontStyle: 'italic' }}>{t('m3.big.goal')}</T>
      </Mover>
      <Ripple p={p} x={down.x} y={down.y} at={0.16} />
      <Hand
        p={p}
        x={[[0, 0.14, 0.2, 0.4, go, go + 0.1], [212, down.x, down.x, up.x, up.x, up.x - 8]]}
        y={[[0, 0.14, 0.2, 0.4, go, go + 0.1], [204, down.y, down.y, up.y, up.y, up.y - 14]]}
        opacity={[[0, 0.08, go + 0.02, go + 0.1], [0, 1, 1, 0]]}
      />
    </>
  );
}

// Match pass: the red ring is the marked mate; swipe toward the free one while the gauge over him is white.
function MacPasDemo() {
  const p = useLoop(3400);
  const L = { x: 76, y: 86 }, R = { x: 204, y: 86 }, down = { x: 150, y: 184 }, up = { x: 206, y: 152 }, go = 0.5;
  return (
    <>
      <Mover p={p} x={L.x} y={L.y} size={{ w: 30, h: 44 }}>{img(ICONS.oyuncu, 30, 44)}</Mover>
      <Mover p={p} x={L.x + 22} y={L.y + 4} size={{ w: 28, h: 40 }}>{img(KEREM, 28, 40)}</Mover>
      <View style={{ position: 'absolute', left: L.x - 30, top: L.y - 30, width: 60, height: 60, borderRadius: 30, borderWidth: 2.5, borderColor: colors.bad }} />
      <Mover p={p} x={R.x} y={R.y} size={{ w: 30, h: 44 }}>{img(ICONS.oyuncu, 30, 44)}</Mover>
      <Gauge p={p} x={R.x} y={R.y - 50} from={0.1} step={0.045} lit={9} until={go + 0.02} />
      <Mover p={p} x={[[go + 0.04, go + 0.2], [140, R.x]]} y={[[go + 0.04, go + 0.2], [140, R.y + 18]]} opacity={[[0, 0.86, 0.9], [1, 1, 0]]} size={{ w: 20, h: 20 }}>{img(ICONS.ball, 20)}</Mover>
      <Stroke p={p} from={down} to={up} at={0.42} until={go} />
      <Ripple p={p} x={down.x} y={down.y} at={0.24} />
      <Hand
        p={p}
        x={[[0, 0.22, 0.42, go, go + 0.1], [160, down.x, down.x, up.x, up.x + 6]]}
        y={[[0, 0.22, 0.42, go, go + 0.1], [204, down.y, down.y, up.y, up.y - 8]]}
        opacity={[[0, 0.14, go + 0.04, go + 0.14], [0, 1, 1, 0]]}
      />
    </>
  );
}

// Match defense: the attacker drops a shoulder; swipe that way while the gauge by his shoulder is white.
function MacSavunmaDemo() {
  const p = useLoop(3400);
  const down = { x: 150, y: 178 }, up = { x: 226, y: 174 }, go = 0.5;
  return (
    <>
      <Mover p={p} x={[[0, 0.1, 0.36, go, go + 0.12], [126, 126, 140, 140, 166]]} y={72} rotate={[[0, 0.1, 0.36, go + 0.12], [0, 0, 14, 14]]} size={{ w: 76, h: 100 }}>
        {img(KEREM, 76, 100)}
      </Mover>
      {/* the gauge on the side his shoulder drops to, with the way to slide in it */}
      <Gauge p={p} x={206} y={44} from={0.1} step={0.045} lit={9} until={go + 0.02}>
        <Svg width={18} height={18} viewBox="0 0 24 24"><Path d="M9 5l7 7-7 7" fill="none" stroke={colors.g100} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></Svg>
      </Gauge>
      <Stroke p={p} from={down} to={up} at={0.42} until={go} />
      <Ripple p={p} x={down.x} y={down.y} at={0.24} />
      <Mover p={p} x={140} y={140} size={{ w: 180, h: 40 }} opacity={[[go + 0.06, go + 0.08, 0.84, 0.9], [0, 1, 1, 0]]} scale={[[go + 0.06, go + 0.12], [0.5, 1]]}>
        <T w={600} size={26} color={colors.l600} style={{ textAlign: 'center', fontStyle: 'italic' }}>{t('m3.big.stopped')}</T>
      </Mover>
      <Hand
        p={p}
        x={[[0, 0.22, 0.42, go, go + 0.1], [150, down.x, down.x, up.x, up.x + 6]]}
        y={[[0, 0.22, 0.42, go, go + 0.1], [204, down.y, down.y, up.y, up.y]]}
        opacity={[[0, 0.14, go + 0.04, go + 0.14], [0, 1, 1, 0]]}
      />
    </>
  );
}

const DEMOS: Record<HowToKind, () => ReactNode> = {
  // Hedef şut and omuz oku are played with the match's strokes, so they show the match's demos.
  sut: MacSutDemo, pas: PasDemo, hiz: IsikDemo, fizik: DurDemo, omuz: MacSavunmaDemo, mSwipeShot: MacSutDemo, mSwipePass: MacPasDemo, mSwipeSlide: MacSavunmaDemo,
};

/** The game's two or three steps as numbered chips (the demo card and the countdown show them). */
export function HowToSteps({ drill }: { drill: HowToKind }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
      {Array.from({ length: STEPS[drill] }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingLeft: 6, paddingRight: 16, borderRadius: 20, backgroundColor: colors.s2 }}>
          {/* Grey step numbers: the lime belongs to the start button under them. */}
          <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.s3, alignItems: 'center', justifyContent: 'center' }}>
            <T w={600} size={14} color={colors.g100}>{i + 1}</T>
          </View>
          <T w={600} size={15}>{t(`howto.${drill}.${i + 1}` as Key)}</T>
        </View>
      ))}
    </View>
  );
}

/** The demo card shown before a game's first round; also opened from the "?" button. */
export function HowTo({ drill, name, onDone, style }: { drill: HowToKind; name: string; onDone(): void; style?: ViewStyle }) {
  const Demo = DEMOS[drill];
  return (
    <View style={[{ alignItems: 'center', gap: 16, paddingHorizontal: 20 }, style]}>
      <View style={{ alignItems: 'center', gap: 4 }}>
        <T w={600} size={14} color={colors.l600}>{t('howto.title')}</T>
        <T w={600} size={24} accessibilityRole="header">{name}</T>
      </View>
      <View
        accessible accessibilityRole="image" accessibilityLabel={t(`howto.${drill}` as Key)}
        style={{ width: W, height: H, borderRadius: 20, overflow: 'hidden', backgroundColor: colors.s1, borderWidth: 1, borderColor: colors.line }}
      >
        <Demo />
      </View>
      <HowToSteps drill={drill} />
      <Cta style={{ alignSelf: 'stretch', marginTop: 8 }} onPress={onDone} accessibilityLabel={t('howto.ok')}>
        <T w={600} size={17} color={colors.ink}>{t('howto.ok')}</T>
      </Cta>
    </View>
  );
}
