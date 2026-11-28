import { OMUZ_REPS, OMUZ_SPEED_X10, omuzJudge, omuzReps, type OmuzSlide } from '@streetborn/economy';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { sfx } from '../../audio/audio.ts';
import { t } from '../../i18n/index.ts';
import type { MatchScene, SceneSwipe } from '../../match3d/scene.d.ts';
import { colors } from '../../theme.ts';
import { buzz, T } from '../kit.tsx';
import { Pop } from '../motion.tsx';
import type { DrillGameHandle, DrillGameProps } from './common.tsx';
import { Saha3D, type PitchEvents } from './Saha3D.tsx';

// Omuz oku (defense) on the 3D training pitch: Kerem runs at the player with the ball five
// times and drops a shoulder; slide to that side as he arrives. It is the match's defense
// moment, judged the same way (omuz* in packages/economy): the side, and how close to the
// ring's sweet spot the slide began.

export const Omuz = forwardRef<DrillGameHandle, DrillGameProps>(function Omuz({ seed, tier, running, onScore, onDone, onFail }, ref) {
  const reps = useMemo(() => omuzReps(seed, tier), [seed, tier]);
  const slides = useRef<OmuzSlide[]>([]);
  const score = useRef(0);
  const scene = useRef<MatchScene | null>(null);
  const [ready, setReady] = useState(false);
  const t0 = useRef<number | null>(null);
  const done = useRef(false);
  const [rep, setRep] = useState(0);
  const [ring, setRing] = useState(0);
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState<{ text: string; good: boolean; id: number } | null>(null);

  useImperativeHandle(ref, () => ({ inputs: () => slides.current }), []);

  const now = () => {
    const last = slides.current[slides.current.length - 1]?.t ?? 0;
    return Math.max(last, t0.current === null ? 0 : Date.now() - t0.current);
  };
  const next = () => {
    const sc = scene.current, i = slides.current.length;
    if (!sc || done.current) return;
    if (i >= OMUZ_REPS) { done.current = true; onDone(slides.current); return; }
    t0.current ??= Date.now();
    setRep(i);
    sc.start({ kind: 'defense', attackSide: reps[i]!.s ? 'right' : 'left', swipe: true, skip: 'survived', drill: { speed: OMUZ_SPEED_X10[tier] / 10 } });
  };

  const events = useRef<PitchEvents>({});
  events.current = {
    phase: (p) => setLive(p === 'defend'),
    ring: setRing,
    swipe: (s: SceneSwipe) => {
      const sc = scene.current, i = slides.current.length;
      if (s.kind !== 'side' || !sc || done.current || i >= OMUZ_REPS) return;
      const slide: OmuzSlide = { t: now(), s: s.side === 'right' ? 1 : 0, q: Math.max(0, Math.min(1000, Math.round(s.timing))) };
      const j = omuzJudge(reps[i]!, slide, tier);
      slides.current.push(slide);
      score.current += j === 'perfect' ? 2 : j === 'good' ? 1 : 0;
      onScore(score.current);
      sc.tackle(slide.s ? 1 : -1, slide.q, j === 'miss' ? 'survived' : 'stopped');
      const wrong = slide.s !== reps[i]!.s;
      sfx(j === 'miss' ? 'dribble_past' : j === 'perfect' ? 'unlock' : 'ball_steal');
      if (j !== 'miss') buzz(j === 'perfect' ? 'medium' : 'light');
      setFlash({
        text: j === 'perfect' ? t('talim.perfect') : j === 'good' ? t('talim.good') : wrong ? t('talim.wrongSide') : slide.q < 750 ? t('talim.early') : t('talim.lateSlide'),
        good: j !== 'miss', id: Date.now(),
      });
    },
    // He went past without a slide: the run still counts, as a miss.
    skipped: () => {
      if (done.current || slides.current.length >= OMUZ_REPS) return;
      slides.current.push({ t: now(), s: 0, q: 0 });
      sfx('dribble_past');
      setFlash({ text: t('talim.lateSlide'), good: false, id: Date.now() });
    },
    done: next,
  };

  useEffect(() => { if (running && ready && t0.current === null) next(); }, [running, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!flash) return; const id = setTimeout(() => setFlash(null), 900); return () => clearTimeout(id); }, [flash]);

  // The ring as a track: the lime stretch is when to slide, the dot is how close he is.
  const at = Math.min(1, ring / 0.9);
  return (
    <View
      style={{ flex: 1, overflow: 'hidden' }}
      accessible accessibilityLabel={`${t('drill.omuz.name')}. ${t('talim.rule.omuz')}`}
    >
      <Saha3D events={events} onScene={(s) => { scene.current = s; setReady(true); }} onFail={(e) => onFail?.(e)} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 12, left: 16, flexDirection: 'row', gap: 4, backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 8 }}>
        {Array.from({ length: OMUZ_REPS }, (_, i) => (
          <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i >= rep ? colors.g100 : 'rgba(255,255,255,.2)' }} />
        ))}
      </View>
      {flash && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: '28%', alignItems: 'center' }}>
          <Pop key={flash.id}>
            <T w={700} size={28} color={flash.good ? colors.l600 : colors.bad} accessibilityLiveRegion="polite" style={{ textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 10 }}>{flash.text}</T>
          </Pop>
        </View>
      )}
      {running && ready && live && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 20, alignItems: 'center', gap: 8 }}>
          {rep === 0 && (
            <View style={{ backgroundColor: 'rgba(13,13,13,.7)', borderRadius: 999, paddingVertical: 6, paddingHorizontal: 14 }}>
              <T w={600} size={14}>{t('talim.hint.omuz')}</T>
            </View>
          )}
          <View style={{ width: 200, height: 14, justifyContent: 'center' }}>
            <View style={{ height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,.18)' }} />
            <View style={{ position: 'absolute', left: `${(0.6 / 0.9) * 100}%`, width: `${(0.3 / 0.9) * 100}%`, height: 6, borderRadius: 3, backgroundColor: colors.l700 }} />
            <View style={{ position: 'absolute', left: `${at * 100}%`, marginLeft: -7, width: 14, height: 14, borderRadius: 7, backgroundColor: ring >= 0.6 && ring <= 0.9 ? colors.l500 : colors.g100 }} />
          </View>
        </View>
      )}
    </View>
  );
});
