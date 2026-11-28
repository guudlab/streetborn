import {
  HEDEF_BALLS, HEDEF_COMBO_MAX, HEDEF_FIRE, hedefOver, hedefShoot, hedefStart, hedefX, type HedefShot, type HedefState,
} from '@streetborn/economy';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { View } from 'react-native';

import { sfx } from '../../audio/audio.ts';
import { t } from '../../i18n/index.ts';
import type { MatchScene, SceneSwipe } from '../../match3d/scene.d.ts';
import { colors } from '../../theme.ts';
import { buzz, T } from '../kit.tsx';
import { Pop } from '../motion.tsx';
import type { DrillGameHandle, DrillGameProps } from './common.tsx';
import { Saha3D, type PitchEvents } from './Saha3D.tsx';

// Hedef şut (shooting): ten balls at the rings hanging in the goal, on the 3D training
// pitch. The stroke is the match's shot (direction aims, length lifts, speed is power), so
// what the hand learns here is what it needs in a match. Hits in a row are a combo; from
// the third the player is on fire and new rings are gold. Rules: hedef* in packages/economy.

/** Where each ball is struck from, in turn: straight on, then from either side. */
const SPOTS = ['center', 'right', 'left'] as const;
/** One swing of a moving ring, ms (HEDEF_PERIOD in the rules). */
const PERIOD = 2600;

type Tone = 'lime' | 'gold' | 'bad';
const TONE: Record<Tone, string> = { lime: colors.l600, gold: '#FFD36A', bad: colors.bad };

export const Hedef = forwardRef<DrillGameHandle, DrillGameProps>(function Hedef({ seed, tier, running, onScore, onDone, onFail }, ref) {
  const st = useRef<HedefState>(hedefStart(seed, tier));
  const shots = useRef<HedefShot[]>([]);
  const scene = useRef<MatchScene | null>(null);
  const [ready, setReady] = useState(false);
  const t0 = useRef<number | null>(null);
  /** What the ball in the air did, shown when it lands. */
  const landing = useRef<{ text: string; tone: Tone; sound: 'can_hit' | 'unlock' | 'error' | null } | null>(null);
  const [hud, setHud] = useState({ combo: 0, balls: HEDEF_BALLS });
  const [flash, setFlash] = useState<{ text: string; tone: Tone; id: number } | null>(null);
  const [time, setTime] = useState(1);
  const [drawing, setDrawing] = useState(false);
  const done = useRef(false);

  useImperativeHandle(ref, () => ({ inputs: () => shots.current }), []);

  const now = () => (t0.current === null ? 0 : Date.now() - t0.current);
  const next = () => {
    const sc = scene.current, s = st.current;
    if (!sc || done.current) return;
    if (hedefOver(s)) { done.current = true; onDone(shots.current); return; }
    t0.current ??= Date.now();
    sc.start({
      kind: 'shot', spot: SPOTS[s.shots % SPOTS.length], swipe: true,
      drill: { now: now(), fire: s.combo >= HEDEF_FIRE, targets: s.targets.map(tg => ({ x: tg.x, y: tg.y, r: tg.r, gold: tg.gold, amp: tg.amp, phase: tg.phase, period: PERIOD })) },
    });
  };

  const events = useRef<PitchEvents>({});
  events.current = {
    phase: (p) => setDrawing(p === 'aim'),
    ring: setTime,
    swipe: (s: SceneSwipe) => {
      const sc = scene.current;
      if (s.kind !== 'shot' || !sc || done.current) return;
      const last = shots.current[shots.current.length - 1]?.t ?? -1;
      const shot: HedefShot = { x: s.aim, y: s.lift, p: s.power, t: Math.max(s.t ?? now(), last + 1) };
      const before = st.current;
      const r = hedefShoot(seed, tier, before, shot);
      shots.current.push(shot);
      st.current = r.state;
      const h = r.hit;
      // Just past the edge of a ring: the ball goes by in slow motion.
      const near = h.hit === null && h.outcome === 'goal' && before.targets.some((tg) => {
        const dx = (h.x - hedefX(tg, shot.t)) * 25, dy = (h.y - tg.y) * 22;
        return Math.hypot(dx, dy) <= tg.r * 25 * 1.6;
      });
      landing.current = h.hit !== null
        ? { text: h.combo === HEDEF_FIRE ? t('talim.fire') : `+${h.points}`, tone: h.gold ? 'gold' : 'lime', sound: h.gold || h.combo >= HEDEF_FIRE ? 'unlock' : 'can_hit' }
        : { text: before.combo >= 2 ? t('talim.comboLost') : h.outcome === 'over' ? t('talim.over') : near ? t('talim.near') : s.late ? t('talim.late') : t('talim.miss'), tone: 'bad', sound: before.combo >= 2 ? 'error' : null };
      sc.shoot({
        power: s.power / 1000, outcome: h.outcome, x: h.x, y: h.y, perfect: h.power === 'perfect', assisted: false, curl: s.curl,
        drill: { hit: h.hit, gold: h.gold, combo: h.combo, near },
      });
    },
    result: () => {
      const l = landing.current, s = st.current;
      landing.current = null;
      onScore(s.score);
      setHud({ combo: s.combo, balls: s.balls });
      if (!l) return;
      if (l.sound) sfx(l.sound);
      if (l.tone !== 'bad') buzz(s.combo >= HEDEF_FIRE ? 'medium' : 'light');
      setFlash({ ...l, id: Date.now() });
    },
    done: next,
  };

  // The first ball waits for the countdown and for the pitch.
  useEffect(() => { if (running && ready && t0.current === null) next(); }, [running, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!flash) return; const id = setTimeout(() => setFlash(null), 900); return () => clearTimeout(id); }, [flash]);

  const fire = hud.combo >= HEDEF_FIRE;
  return (
    <View
      style={{ flex: 1, overflow: 'hidden' }}
      accessible accessibilityLabel={`${t('drill.sut.name')}. ${t('talim.rule.sut')} ${t('talim.ballsLeft', { n: hud.balls })}`}
    >
      <Saha3D events={events} onScene={(s) => { scene.current = s; setReady(true); }} onFail={(e) => onFail?.(e)} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        {/* The balls left, as dots: no number to read. */}
        <View style={{ flexDirection: 'row', gap: 4, backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 8 }}>
          {Array.from({ length: HEDEF_BALLS }, (_, i) => (
            <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i < hud.balls ? colors.g100 : 'rgba(255,255,255,.2)' }} />
          ))}
        </View>
        {hud.combo >= 2 && (
          <Pop key={hud.combo} from={0.7}>
            <View style={{ alignItems: 'flex-end' }}>
              <T w={700} size={34} color={fire ? TONE.gold : colors.l600} style={{ fontStyle: 'italic', lineHeight: 38, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 8 }}>
                ×{Math.min(hud.combo, HEDEF_COMBO_MAX)}
              </T>
              {fire && <T w={700} size={13} color={TONE.gold} style={{ textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 6 }}>{t('talim.fireOn')}</T>}
            </View>
          </Pop>
        )}
      </View>
      {flash && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: '30%', alignItems: 'center' }}>
          <Pop key={flash.id}>
            <T w={700} size={30} color={TONE[flash.tone]} accessibilityLiveRegion="polite" style={{ textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 10 }}>{flash.text}</T>
          </Pop>
        </View>
      )}
      {/* While the stroke is being drawn: the hint (first ball) and the time left. */}
      {running && ready && drawing && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 20, alignItems: 'center', gap: 8 }}>
          {hud.balls === HEDEF_BALLS && (
            <View style={{ backgroundColor: 'rgba(13,13,13,.7)', borderRadius: 999, paddingVertical: 6, paddingHorizontal: 14 }}>
              <T w={600} size={14}>{t('talim.hint.sut')}</T>
            </View>
          )}
          <View style={{ width: 180, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,.18)', overflow: 'hidden' }}>
            <View style={{ width: `${Math.round(time * 100)}%`, height: '100%', backgroundColor: time < 0.25 ? colors.bad : colors.l600 }} />
          </View>
        </View>
      )}
    </View>
  );
});
