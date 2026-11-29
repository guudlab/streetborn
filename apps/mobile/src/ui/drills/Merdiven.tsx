import { BREATH_MAX, MERDIVEN_MS, MERDIVEN_OUT_OF_BREATH_MS, breathAt, merdivenStart, merdivenStep, type MerdivenRun, type Tap } from '@streetborn/economy';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { sfx } from '../../audio/audio.ts';
import { t } from '../../i18n/index.ts';
import type { MatchScene } from '../../match3d/scene.d.ts';
import { colors } from '../../theme.ts';
import { buzz, T } from '../kit.tsx';
import { Pop } from '../motion.tsx';
import { PRESS_AT_ONCE, useGameClock, type DrillGameHandle, type DrillGameProps } from './common.tsx';
import { Saha3D, type PitchEvents } from './Saha3D.tsx';

// Merdiven (stamina), on the 3D training pitch: 20 seconds through the agility ladder, left
// foot, right foot. Every step fills the breath bar and it empties by itself; the same foot
// twice is a stumble, and a full bar stops the player for a moment. Pace beats mashing.
// The rules (merdiven* in packages/economy) and the inputs are the 2D game's.

export const Merdiven = forwardRef<DrillGameHandle, DrillGameProps>(function Merdiven({ tier, running, onScore, onDone, onFail }, ref) {
  const scene = useRef<MatchScene | null>(null);
  const events = useRef<PitchEvents>({});
  const [ready, setReady] = useState(false);
  const live = running && ready;
  const { now, at } = useGameClock(live);
  const [run, setRun] = useState<MerdivenRun>(merdivenStart);
  const [flash, setFlash] = useState<{ text: string; id: number; ms: number } | null>(null);
  const taps = useRef<Tap[]>([]);
  const state = useRef({ run: merdivenStart(), done: false });

  useImperativeHandle(ref, () => ({ inputs: () => taps.current }), []);
  useEffect(() => { if (live) scene.current?.drill({ op: 'go', epoch: Date.now() - at() }); }, [live, at]);

  useEffect(() => {
    if (!live || state.current.done || now < MERDIVEN_MS) return;
    state.current.done = true;
    scene.current?.drill({ op: 'end', won: state.current.run.steps > 0 });
    sfx('whistle_end');
    setTimeout(() => onDone(taps.current), 900);
  }, [now, live, onDone]);

  const press = (s: 0 | 1) => {
    if (!live || state.current.done) return;
    const tap: Tap = { t: at(), s };
    if (tap.t > MERDIVEN_MS) return;
    taps.current.push(tap);
    const r = merdivenStep(state.current.run, tap, tier);
    state.current.run = r.run;
    setRun(r.run);
    if (r.result === 'step' || r.result === 'out_of_breath') {
      onScore(r.run.steps);
      scene.current?.drill({ op: 'step', s });
      sfx('stair_step');
    }
    if (r.result === 'same_foot') { scene.current?.drill({ op: 'stumble' }); setFlash({ text: t('talim.sameFoot'), id: Date.now(), ms: 500 }); buzz('medium'); }
    if (r.result === 'out_of_breath') { scene.current?.drill({ op: 'gasp', ms: MERDIVEN_OUT_OF_BREATH_MS }); setFlash({ text: t('talim.outOfBreath'), id: Date.now(), ms: 1200 }); sfx('out_of_breath'); buzz('medium'); }
  };

  useEffect(() => { if (!flash) return; const id = setTimeout(() => setFlash(null), flash.ms); return () => clearTimeout(id); }, [flash]);

  const breath = breathAt(run, now) / BREATH_MAX;
  const left = Math.max(0, Math.ceil((MERDIVEN_MS - now) / 1000));
  const nextFoot = run.foot === -1 ? null : ((1 - run.foot) as 0 | 1);

  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      <Saha3D
        events={events} onFail={(e) => onFail?.(e)}
        onScene={(s) => { scene.current = s; s.drill({ op: 'setup', type: 'merdiven' }); setReady(true); }}
      />
      {/* Breath bar and the clock. */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, top: 12, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 16, paddingVertical: 8, paddingHorizontal: 12 }}>
        <View style={{ flex: 1, gap: 6 }} accessible accessibilityLabel={`${t('talim.breath')} ${Math.round(breath * 100)}%`}>
          <T w={600} size={12} color={colors.g100}>{t('talim.breath')}</T>
          <View style={{ height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,.16)', overflow: 'hidden' }}>
            <View style={{ width: `${breath * 100}%`, height: '100%', borderRadius: 6, backgroundColor: breath >= 0.75 ? colors.bad : colors.l600 }} />
          </View>
        </View>
        <T w={600} size={28} accessibilityLabel={t('talim.seconds', { n: left })}>{left}</T>
      </View>
      {flash && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: '30%', alignItems: 'center' }}>
          <Pop key={flash.id}>
            <T w={700} size={26} color={colors.bad} accessibilityLiveRegion="polite" style={{ textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 10 }}>{flash.text}</T>
          </Pop>
        </View>
      )}
      <View style={{ position: 'absolute', left: 16, right: 16, bottom: 16, flexDirection: 'row', gap: 12 }}>
        {([0, 1] as const).map(s => (
          <Pressable
            key={s} onPressIn={() => press(s)} {...PRESS_AT_ONCE}
            accessibilityRole="button" accessibilityLabel={t(s ? 'talim.right' : 'talim.left')}
            style={{
              flex: 1, height: 96, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
              backgroundColor: 'rgba(22,22,22,.78)', borderWidth: 1.5, borderColor: nextFoot === s ? colors.l600 : 'rgba(255,255,255,.14)',
            }}
          >
            <T w={600} size={18} color={nextFoot === s ? colors.l600 : colors.g100}>{t(s ? 'talim.right' : 'talim.left')}</T>
          </Pressable>
        ))}
      </View>
    </View>
  );
});
