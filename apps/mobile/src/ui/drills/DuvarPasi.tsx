import { PAS_BEATS, pasBeats, pasGoodWindow, pasJudge, pasPoints, type Tap } from '@streetborn/economy';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { sfx } from '../../audio/audio.ts';
import { t } from '../../i18n/index.ts';
import type { MatchScene } from '../../match3d/scene.d.ts';
import { colors } from '../../theme.ts';
import { buzz, T } from '../kit.tsx';
import { Pop } from '../motion.tsx';
import { PRESS_AT_ONCE, useGameClock, type DrillGameHandle, type DrillGameProps } from './common.tsx';
import { Saha3D, type PitchEvents } from './Saha3D.tsx';

// Duvar pası (passing), on the 3D training pitch: the ball comes back off the rebound board
// to the left or the right foot. Tap that side as the ring closes on its spot. The beat
// speeds up and the points multiply every six passes; the first miss ends the run.
// The rules (pas* in packages/economy) and the inputs are the 2D game's; the scene is told
// the beats up front and acts them out on the same clock.

/** Taps this early are ignored instead of counting as a miss. */
const EARLY_IGNORE_MS = 400;

export const DuvarPasi = forwardRef<DrillGameHandle, DrillGameProps>(function DuvarPasi({ seed, tier, running, onScore, onDone, onFail }, ref) {
  const beats = useMemo(() => pasBeats(seed, tier), [seed, tier]);
  const good = pasGoodWindow(tier);
  const scene = useRef<MatchScene | null>(null);
  const events = useRef<PitchEvents>({});
  const [ready, setReady] = useState(false);
  const live = running && ready;
  const { now, at } = useGameClock(live);
  const [idx, setIdx] = useState(0);
  const [flash, setFlash] = useState<{ text: string; side: 0 | 1; color: string; id: number } | null>(null);
  const taps = useRef<Tap[]>([]);
  /** The beat whose bounce off the board was last heard. */
  const thud = useRef(0);
  // Taps can come faster than renders: the logic reads these.
  const state = useRef({ idx: 0, score: 0, over: false });

  useImperativeHandle(ref, () => ({ inputs: () => taps.current }), []);
  useEffect(() => { if (live) scene.current?.drill({ op: 'go', epoch: Date.now() - at() }); }, [live, at]);

  const end = (won: boolean) => {
    state.current.over = true;
    scene.current?.drill({ op: 'end', won });
    sfx(won ? 'unlock' : 'error');
    if (!won) buzz('medium');
    setTimeout(() => onDone(taps.current), 900);
  };

  // The ball hits the board halfway to the next beat; a beat left alone is a miss.
  useEffect(() => {
    const { idx: i, over } = state.current;
    if (!live || over || i >= beats.length) return;
    if (i > 0 && thud.current !== i && now >= (beats[i - 1]!.t + beats[i]!.t) / 2) {
      thud.current = i;
      sfx('wall_thud');
    }
    if (now > beats[i]!.t + good) {
      setFlash({ text: t('talim.miss'), side: beats[i]!.s, color: colors.bad, id: Date.now() });
      end(false);
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  const press = (s: 0 | 1) => {
    const { idx: i, score, over } = state.current;
    if (!live || over || i >= beats.length) return;
    const tap: Tap = { t: at(), s };
    const beat = beats[i]!;
    if (tap.t < beat.t - EARLY_IGNORE_MS) return;
    taps.current.push(tap);
    const j = pasJudge(beat, tap, tier);
    if (j === 'miss') {
      setFlash({ text: t('talim.miss'), side: s, color: colors.bad, id: Date.now() });
      end(false);
      return;
    }
    const next = score + pasPoints(i, j);
    state.current.score = next;
    state.current.idx = i + 1;
    onScore(next);
    scene.current?.drill({ op: 'kick', s, perfect: j === 'perfect' });
    sfx(j === 'perfect' ? 'kick_power' : 'kick');
    if (j === 'perfect') buzz('light');
    setFlash({ text: t(j === 'perfect' ? 'talim.perfect' : 'talim.good'), side: s, color: j === 'perfect' ? colors.l600 : colors.g100, id: Date.now() });
    setIdx(i + 1);
    if (i + 1 >= beats.length) end(true);
  };

  useEffect(() => { if (!flash) return; const id = setTimeout(() => setFlash(null), 700); return () => clearTimeout(id); }, [flash]);

  const mult = 1 + Math.trunc(Math.min(idx, PAS_BEATS - 1) / 6);
  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      <Saha3D
        events={events} onFail={(e) => onFail?.(e)}
        onScene={(s) => { scene.current = s; s.drill({ op: 'setup', type: 'pas', beats }); setReady(true); }}
      />
      <View pointerEvents="none" style={{ position: 'absolute', top: 12, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ backgroundColor: 'rgba(13,13,13,.55)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 10 }}>
          <T w={600} size={13} color={colors.g100}>{Math.min(idx, PAS_BEATS)} / {PAS_BEATS}</T>
        </View>
        {mult > 1 && (
          <Pop key={mult} from={0.7}>
            <T w={700} size={34} color={mult >= 3 ? '#FFD36A' : colors.l600} style={{ fontStyle: 'italic', lineHeight: 38, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 8 }}>×{mult}</T>
          </Pop>
        )}
      </View>
      {flash && (
        <View pointerEvents="none" style={{ position: 'absolute', top: '52%', left: flash.side ? '50%' : 0, width: '50%', alignItems: 'center' }}>
          <Pop key={flash.id}>
            <T w={700} size={24} color={flash.color} accessibilityLiveRegion="polite" style={{ textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 10 }}>{flash.text}</T>
          </Pop>
        </View>
      )}
      {/* Two big halves: the left foot and the right foot. */}
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row' }}>
        {([0, 1] as const).map(s => (
          <Pressable
            key={s} onPressIn={() => press(s)} {...PRESS_AT_ONCE} style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 20 }}
            accessibilityRole="button" accessibilityLabel={t(s ? 'talim.right' : 'talim.left')}
          >
            <SideChip label={t(s ? 'talim.right' : 'talim.left')} />
          </Pressable>
        ))}
      </View>
    </View>
  );
});

/** The word under each half of the screen, readable over the pitch. */
export function SideChip({ label, on }: { label: string; on?: boolean }) {
  return (
    <View style={{ backgroundColor: 'rgba(13,13,13,.6)', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 18, borderWidth: 1.5, borderColor: on ? colors.l600 : 'rgba(255,255,255,.14)' }}>
      <T w={600} size={15} color={on ? colors.l600 : colors.g100}>{label}</T>
    </View>
  );
}
