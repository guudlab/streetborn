import { ISIK_LOCK, ISIK_MS, isikAdvance, isikMult, isikStart, isikTap, type IsikRun, type IsikTap } from '@streetborn/economy';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { View } from 'react-native';

import { sfx } from '../../audio/audio.ts';
import { t } from '../../i18n/index.ts';
import type { MatchScene } from '../../match3d/scene.d.ts';
import { colors } from '../../theme.ts';
import { buzz, T } from '../kit.tsx';
import { Pop } from '../motion.tsx';
import { useGameClock, type DrillGameHandle, type DrillGameProps } from './common.tsx';
import { Saha3D, type PitchEvents } from './Saha3D.tsx';

// Işık avı (pace), on the 3D training pitch: six lamps on the turf, one lights up at a time.
// Tap it and our player darts to it; a quick tap pays double and hits in a row multiply the
// points. A red lamp or a dark one ends the run of hits and locks the lamps for a moment.
// The rules are isik* in packages/economy; the scene reads the taps (they land on the pitch,
// not on a button) and is told which lamp is on.

const POP = ['star_pop_1', 'star_pop_2', 'star_pop_3'] as const;

export const Isik = forwardRef<DrillGameHandle, DrillGameProps>(function Isik({ seed, tier, running, onScore, onDone, onFail }, ref) {
  const scene = useRef<MatchScene | null>(null);
  const events = useRef<PitchEvents>({});
  const [ready, setReady] = useState(false);
  const live = running && ready;
  const { now, at } = useGameClock(live);
  const [run, setRun] = useState<IsikRun>(() => isikStart(seed, tier));
  const [flash, setFlash] = useState<{ text: string; color: string; id: number } | null>(null);
  const taps = useRef<IsikTap[]>([]);
  // Taps can come faster than renders: the logic reads these.
  const state = useRef({ run, done: false, shown: -2 });

  useImperativeHandle(ref, () => ({ inputs: () => taps.current }), []);

  /** Tells the scene which lamp is on, once per lamp. */
  const show = (r: IsikRun) => {
    const l = r.light, k = l ? l.k : -1;
    if (k === state.current.shown) return;
    state.current.shown = k;
    scene.current?.drill({ op: 'light', pod: l ? l.pod : -1, gold: !!l?.gold, decoy: l ? l.decoy : -1, on: l?.on ?? 0, life: l?.life ?? 0 });
  };
  const say = (text: string, color: string) => setFlash({ text, color, id: Date.now() });

  useEffect(() => { if (live) { scene.current?.drill({ op: 'go', epoch: Date.now() - at() }); show(state.current.run); } }, [live, at]); // eslint-disable-line react-hooks/exhaustive-deps

  // A lamp left alone goes out; the whistle ends the round.
  useEffect(() => {
    const st = state.current;
    if (!live || st.done) return;
    const r = isikAdvance(seed, tier, st.run, now);
    if (r.expired) { st.run = r.run; setRun(r.run); say(t('talim.miss'), colors.g200); }
    show(st.run);
    if (now >= ISIK_MS) {
      st.done = true;
      scene.current?.drill({ op: 'end', won: st.run.score > 0 });
      sfx('whistle_end');
      setTimeout(() => onDone(taps.current), 900);
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  events.current.swipe = (s) => {
    const st = state.current;
    if (s.kind !== 'pod' || !live || st.done) return;
    // The scene stamped the touch on the shared clock; times sent to the server never go backwards.
    const last = taps.current[taps.current.length - 1];
    const tap: IsikTap = { t: Math.max(last ? last.t : 0, Math.min(ISIK_MS, Math.round(s.t))), i: s.pod };
    const r = isikTap(seed, tier, st.run, tap);
    if (r.result === 'ignored') return;
    taps.current.push(tap);
    const mult = isikMult(st.run.streak), gold = !!st.run.light?.gold;
    st.run = r.run; setRun(r.run);
    if (r.result === 'hit' || r.result === 'fast') {
      onScore(r.run.score);
      scene.current?.drill({ op: 'hit', pod: tap.i, fast: r.result === 'fast', gold });
      sfx(gold ? 'unlock' : POP[mult - 1] ?? 'star_pop_3');
      if (r.result === 'fast') { buzz('light'); say(t('talim.fast'), gold ? '#FFD36A' : colors.l600); }
      show(r.run);
    } else {
      scene.current?.drill({ op: 'wrong', ms: ISIK_LOCK });
      sfx('error'); buzz('medium');
      say(t(r.result === 'decoy' ? 'talim.redLamp' : 'talim.wrongLamp'), colors.bad);
    }
  };

  useEffect(() => { if (!flash) return; const id = setTimeout(() => setFlash(null), 600); return () => clearTimeout(id); }, [flash]);

  const left = Math.max(0, Math.ceil((ISIK_MS - now) / 1000));
  const mult = isikMult(run.streak);
  return (
    <View style={{ flex: 1, overflow: 'hidden' }} accessible accessibilityLabel={`${t('drill.hiz.name')}. ${t('howto.hiz')}`}>
      <Saha3D
        events={events} onFail={(e) => onFail?.(e)}
        onScene={(s) => { scene.current = s; s.drill({ op: 'setup', type: 'isik' }); setReady(true); }}
      />
      <View pointerEvents="none" style={{ position: 'absolute', top: 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Clock left={left} of={ISIK_MS / 1000} />
        {mult > 1 && (
          <Pop key={mult} from={0.7}>
            <T w={700} size={34} color={mult >= 3 ? '#FFD36A' : colors.l600} style={{ fontStyle: 'italic', lineHeight: 38, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 8 }}>×{mult}</T>
          </Pop>
        )}
      </View>
      {flash && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 64, alignItems: 'center' }}>
          <Pop key={flash.id}>
            <T w={700} size={24} color={flash.color} accessibilityLiveRegion="polite" style={{ textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 10 }}>{flash.text}</T>
          </Pop>
        </View>
      )}
    </View>
  );
});

/** The seconds left, with a bar that runs down. */
export function Clock({ left, of }: { left: number; of: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 10 }} accessible accessibilityLabel={t('talim.seconds', { n: left })}>
      <View style={{ width: 56, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,.16)', overflow: 'hidden' }}>
        <View style={{ width: `${(left / of) * 100}%`, height: '100%', borderRadius: 3, backgroundColor: left <= 5 ? colors.bad : colors.l600 }} />
      </View>
      <T w={600} size={15} color={colors.g100} style={{ minWidth: 20, textAlign: 'right' }}>{left}</T>
    </View>
  );
}
