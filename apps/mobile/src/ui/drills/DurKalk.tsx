import { DUR_BACK, DUR_LIVES, DUR_MS, DUR_RAMP, DUR_V0, DUR_VMAX, durAt, durPhases, durSignal, type DurTap } from '@streetborn/economy';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { sfx } from '../../audio/audio.ts';
import { t } from '../../i18n/index.ts';
import type { MatchScene } from '../../match3d/scene.d.ts';
import { colors } from '../../theme.ts';
import { buzz, T } from '../kit.tsx';
import { Pop } from '../motion.tsx';
import { PRESS_AT_ONCE, useGameClock, type DrillGameHandle, type DrillGameProps } from './common.tsx';
import { SideChip } from './DuvarPasi.tsx';
import { Clock } from './Isik.tsx';
import { Saha3D, type PitchEvents } from './Saha3D.tsx';

// Dur kalk (stamina), on the 3D training pitch: stop-start sprints on the signal. Hold to
// run (he picks up speed the longer the hold lasts), let go before the amber runs out and
// the signal turns red. Still running in the red, or off before the green: caught, a life and
// some ground gone. The rules are dur* in packages/economy; the inputs are the presses and
// the releases.

const AMBER = '#FFC04A';
const SIGNAL = { green: colors.l600, amber: AMBER, red: colors.bad } as const;

export const DurKalk = forwardRef<DrillGameHandle, DrillGameProps>(function DurKalk({ seed, tier, running, onScore, onDone, onFail }, ref) {
  const phases = useMemo(() => durPhases(seed, tier), [seed, tier]);
  const scene = useRef<MatchScene | null>(null);
  const events = useRef<PitchEvents>({});
  const [ready, setReady] = useState(false);
  const live = running && ready;
  const { now, at } = useGameClock(live);
  const [flash, setFlash] = useState<number | null>(null);
  const [down, setDown] = useState(false);
  const taps = useRef<DurTap[]>([]);
  const state = useRef({ done: false, caught: 0, metres: 0, light: 'green' as 'green' | 'amber' | 'red' });

  useImperativeHandle(ref, () => ({ inputs: () => taps.current }), []);
  const run = durAt(phases, tier, taps.current, now);
  const signal = durSignal(phases, Math.min(now, DUR_MS - 1));

  useEffect(() => {
    const st = state.current;
    if (!live || st.done) return;
    const metres = Math.trunc(run.dist / 1000);
    if (metres !== st.metres) { st.metres = metres; onScore(metres); }
    if (signal.light !== st.light) {
      st.light = signal.light;
      sfx(signal.light === 'red' ? 'whistle_start' : signal.light === 'amber' ? 'count_tick' : 'lane_whoosh', signal.light === 'red' ? 0.6 : 1);
    }
    if (run.caught.length > st.caught) {
      st.caught = run.caught.length;
      scene.current?.drill({ op: 'caught', back: DUR_BACK / 1000 });
      sfx('crate_bump'); buzz('medium'); setFlash(Date.now());
    }
    if (run.over || now >= DUR_MS) {
      st.done = true;
      scene.current?.drill({ op: 'end', won: !run.over && metres > 0 });
      sfx('whistle_end');
      setTimeout(() => onDone(taps.current), 900);
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  // A press and its release can come within one frame: the finger is read from a ref.
  const finger = useRef(false);
  const send = (on: boolean) => {
    const tap: DurTap = { t: Math.min(DUR_MS, at()), s: on ? 1 : 0 };
    taps.current.push(tap);
    scene.current?.drill({ op: 'hold', on, t: tap.t });
  };
  const press = (on: boolean) => {
    if (on === finger.current) return;
    finger.current = on; setDown(on);
    if (live && !state.current.done) send(on);
  };

  // A finger already down through the countdown is a start on the whistle.
  useEffect(() => {
    if (!live) return;
    scene.current?.drill({ op: 'go', epoch: Date.now() - at() });
    if (finger.current && !taps.current.length) send(true);
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (flash === null) return; const id = setTimeout(() => setFlash(null), 700); return () => clearTimeout(id); }, [flash]);

  const left = Math.max(0, Math.ceil((DUR_MS - now) / 1000));
  const color = SIGNAL[signal.light];
  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      <Saha3D
        events={events} onFail={(e) => onFail?.(e)}
        onScene={(s) => { scene.current = s; s.drill({ op: 'setup', type: 'dur', phases, v0: DUR_V0 / 1000, vmax: DUR_VMAX / 1000, ramp: DUR_RAMP }); setReady(true); }}
      />
      {/* The signal is everywhere he looks: the frame, the lamp up top and the ring round the player's feet. */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderWidth: signal.light === 'green' ? 0 : 5, borderColor: color, opacity: signal.light === 'red' ? 0.9 : 0.6 }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Clock left={left} of={DUR_MS / 1000} />
        <View style={{ flexDirection: 'row', gap: 4, backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 8 }} accessible accessibilityLabel={t('talim.lives', { n: run.lives })}>
          {Array.from({ length: DUR_LIVES }, (_, i) => <Heart key={i} on={i < run.lives} />)}
        </View>
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 60, alignItems: 'center' }}>
        <View
          accessible accessibilityLiveRegion="assertive" accessibilityLabel={t(`talim.signal.${signal.light}`)}
          style={{ minWidth: 132, height: 52, borderRadius: 26, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: color, overflow: 'hidden' }}
        >
          {/* the amber runs out from right to left */}
          {signal.light === 'amber' && <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: `${100 - signal.left / 10}%`, backgroundColor: 'rgba(13,13,13,.45)' }} />}
          <T w={700} size={22} color={colors.ink} style={{ fontStyle: 'italic' }}>{t(signal.light === 'red' ? 'talim.signal.red' : 'talim.signal.green')}</T>
        </View>
      </View>
      {flash !== null && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: '34%', alignItems: 'center' }}>
          <Pop key={flash}>
            <T w={700} size={26} color={colors.bad} accessibilityLiveRegion="polite" style={{ textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 10 }}>{t('talim.caught')}</T>
          </Pop>
        </View>
      )}
      <Pressable
        onPressIn={() => press(true)} onPressOut={() => press(false)} {...PRESS_AT_ONCE}
        accessibilityRole="button" accessibilityLabel={t('talim.hold')}
        style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 20 }}
      >
        <SideChip label={t('talim.hold')} on={down && run.running} />
      </Pressable>
    </View>
  );
});

function Heart({ on }: { on: boolean }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.5 3 4.5 6.8 4.5c2.1 0 3.6 1.2 5.2 3 1.6-1.8 3.1-3 5.2-3 3.8 0 5.9 4 4.4 7.3C19.5 16.4 12 21 12 21z" fill={on ? colors.bad : '#3A3A3A'} />
    </Svg>
  );
}
