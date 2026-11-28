import { KOS_LANES, KOS_LIVES, KOS_OBSTACLES, kosAdvance, kosObstacles, kosStart, type KosRun, type Move } from '@streetborn/economy';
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
import { Saha3D, type PitchEvents } from './Saha3D.tsx';

// Slalom (pace), on the 3D training pitch: our player runs with the ball down three lanes
// while cones, dummies, hurdles and tyres come at him; tap left or right to switch lanes in
// time. The third bump ends the run. The rules (kos* in packages/economy) and the inputs are
// the 2D game's; the scene is given the obstacles up front and runs them on the same clock.

/** After the last obstacle the finish line comes this much later, ms. */
const FINISH_MS = 700;

export const Slalom = forwardRef<DrillGameHandle, DrillGameProps>(function Slalom({ seed, tier, running, onScore, onDone, onFail }, ref) {
  const obstacles = useMemo(() => kosObstacles(seed, tier), [seed, tier]);
  const scene = useRef<MatchScene | null>(null);
  const events = useRef<PitchEvents>({});
  const [ready, setReady] = useState(false);
  const live = running && ready;
  const { now, at } = useGameClock(live);
  const [run, setRun] = useState<KosRun>(kosStart);
  const [flash, setFlash] = useState<number | null>(null);
  const moves = useRef<Move[]>([]);
  const lane = useRef(1);
  const done = useRef(false);

  useImperativeHandle(ref, () => ({ inputs: () => moves.current }), []);
  useEffect(() => { if (live) scene.current?.drill({ op: 'go', epoch: Date.now() - at() }); }, [live, at]);

  useEffect(() => {
    if (!live || run.over) return;
    const next = kosAdvance(obstacles, moves.current, run, now);
    if (next.next === run.next) return;
    if (next.hits > run.hits) {
      // The rows that were hit since the last frame, in the lane he was in.
      for (let j = run.next; j < next.next; j++) if (obstacles[j]!.lanes.includes(lane.current)) scene.current?.drill({ op: 'bump', row: j, lane: lane.current });
      sfx('crate_bump'); buzz('medium'); setFlash(Date.now());
    }
    if (next.passed > run.passed) onScore(next.passed);
    setRun(next);
    if (next.over && !done.current) {
      done.current = true;
      const won = next.hits < KOS_LIVES;
      scene.current?.drill({ op: 'end', won });
      if (won) sfx('shop_bell');
      setTimeout(() => onDone(moves.current), won ? FINISH_MS + 500 : 800);
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (d: -1 | 1) => {
    if (!live || done.current) return;
    moves.current.push({ t: at(), d });
    const to = Math.max(0, Math.min(KOS_LANES - 1, lane.current + d));
    if (to !== lane.current) sfx('lane_whoosh');
    lane.current = to;
    scene.current?.drill({ op: 'lane', lane: to });
  };

  useEffect(() => { if (flash === null) return; const id = setTimeout(() => setFlash(null), 600); return () => clearTimeout(id); }, [flash]);

  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      <Saha3D
        events={events} onFail={(e) => onFail?.(e)}
        onScene={(s) => { scene.current = s; s.drill({ op: 'setup', type: 'kos', obstacles, end: obstacles[obstacles.length - 1]!.t + FINISH_MS }); setReady(true); }}
      />
      <View pointerEvents="none" style={{ position: 'absolute', top: 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 10 }}>
          <T w={600} size={13} color={colors.g100}>{run.passed} / {KOS_OBSTACLES}</T>
        </View>
        <View style={{ flexDirection: 'row', gap: 4, backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 8 }} accessible accessibilityLabel={t('talim.lives', { n: KOS_LIVES - run.hits })}>
          {Array.from({ length: KOS_LIVES }, (_, i) => <Heart key={i} on={i < KOS_LIVES - run.hits} />)}
        </View>
      </View>
      {flash !== null && (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: '38%', alignItems: 'center' }}>
          <Pop key={flash}>
            <T w={700} size={26} color={colors.bad} accessibilityLiveRegion="polite" style={{ textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 10 }}>{t('talim.bump')}</T>
          </Pop>
        </View>
      )}
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row' }}>
        {([-1, 1] as const).map(d => (
          <Pressable
            key={d} onPressIn={() => move(d)} {...PRESS_AT_ONCE} style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 20 }}
            accessibilityRole="button" accessibilityLabel={t(d > 0 ? 'talim.right' : 'talim.left')}
          >
            <SideChip label={d > 0 ? `${t('talim.right')} ›` : `‹ ${t('talim.left')}`} />
          </Pressable>
        ))}
      </View>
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
