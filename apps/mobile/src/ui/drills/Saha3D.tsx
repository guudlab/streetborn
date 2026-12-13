import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Platform, View } from 'react-native';

import { sfx } from '../../audio/audio.ts';
import { DEFAULT_CHARACTER, HERO_MODEL, JERSEYS, jerseyTint, type Hero } from '../../game/character.ts';
import { useGame } from '../../game/store.ts';
import { t } from '../../i18n/index.ts';
import { assembleG } from '../../match3d/assemble.ts';
import type { SceneBridge } from '../../match3d/bridgeTypes.ts';
import { NativeSceneView } from '../../match3d/nativeScene';
import type { MatchEnv, MatchScene } from '../../match3d/scene.d.ts';
import { colors } from '../../theme.ts';
import { T } from '../kit.tsx';
import { kitTinter, loadMatchScene, loadModel } from '../Model3D.tsx';

// The training pitch: the match's 3D scene (match3d/scene.js) without the crowd, hosting a
// drill. The same code path as the match: a canvas on the web, a WebView on iOS and Android.
// The drill component owns the rules (packages/economy) and tells the scene what happened.

const MODELS = {
  keeper: require('../../../assets/models/mac/keeper.glb'),
  rival: require('../../../assets/models/mac/rival.glb'),
  ball: require('../../../assets/models/ball.glb'),
  'anim-street-idle': require('../../../assets/models/mac/anim-street-idle.glb'),
  'anim-kick': require('../../../assets/models/mac/anim-kick.glb'),
  'anim-cheer': require('../../../assets/models/mac/anim-cheer.glb'),
  'anim-run': require('../../../assets/models/mac/anim-run.glb'),
  'anim-slide': require('../../../assets/models/mac/anim-slide.glb'),
  'anim-leap': require('../../../assets/models/mac/anim-leap.glb'),
} as const;

/** Every file the training pitch loads (all of them are the match's), so Gelişim can fetch them early. */
export const pitchModels = (hero: Hero) => [HERO_MODEL[hero], ...Object.values(MODELS)];

/** What the scene tells the drill. Read through a ref, so the drill's latest state is used. */
export type PitchEvents = Partial<MatchEnv['on']>;

export function Saha3D({ events, onScene, onFail }: {
  events: RefObject<PitchEvents>;
  /** The scene is built and drawing. */
  onScene(scene: MatchScene): void;
  onFail(e: unknown): void;
}) {
  const host = useRef<ComponentRef<typeof View>>(null);
  const [bridge, setBridge] = useState<SceneBridge | null>(null);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  // What a failure means changes as the round goes on (talim.tsx: nothing played yet, or a
  // round to close with what was played), and the scene below is built once: it calls the latest.
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    const native = Platform.OS !== 'web';
    const el = host.current as unknown as HTMLElement | null;
    if (native ? !bridge : !el) return;
    let cancelled = false;
    let sc: MatchScene | null = null;
    void (async () => {
      const s = useGame.getState();
      const ch = s.character ?? DEFAULT_CHARACTER;
      const files: [string, number][] = [['hero', HERO_MODEL[ch.hero]], ...Object.entries(MODELS)];
      const tint = jerseyTint(ch.jersey);
      const board = (s.mahalle?.name ?? t('club.home')).toLocaleUpperCase('tr');
      const kit = JERSEYS.find(j => j.key === ch.jersey)?.color ?? colors.l600;
      const ev = <K extends keyof MatchEnv['on']>(name: K) => ((...a: unknown[]) => (events.current?.[name] as ((...x: unknown[]) => void) | undefined)?.(...a)) as MatchEnv['on'][K];
      const on: MatchEnv['on'] = {
        phase: ev('phase'), aimed: ev('aimed'), ring: ev('ring'), swipe: ev('swipe'), grade: ev('grade'), result: ev('result'), skipped: ev('skipped'), done: ev('done'),
        // The pitch cannot draw any more: the round ends with what was played (talim.tsx).
        failed: (why) => { if (!cancelled) fail.current(new Error(why)); },
      };
      // The drill's own rows (balls left, combo) sit over the top of the pitch: the scene keeps its gauge below them.
      const hud = { top: 44, bottom: 0 };
      if (native) {
        sc = await bridge!.start({ keys: files.map(f => f[0]), tint, board, kit, training: true, hud }, files, setProgress, { on, sfx: (id, gain) => sfx(id, gain) });
      } else {
        let n = 0;
        const [parsed, createMatch, tinter] = await Promise.all([
          Promise.all(files.map(async ([k, f]) => { const g = await loadModel(f); setProgress(++n / files.length); return [k, g] as const; })),
          loadMatchScene(),
          kitTinter(),
        ]);
        if (cancelled) return;
        sc = createMatch({
          host: el!, G: assembleG(Object.fromEntries(parsed)), board, kit, training: true, hud,
          tint: (root, tn) => tinter(root, tn === undefined ? tint : tn),
          sfx: (id, gain) => sfx(id, gain),
          on,
        });
        (window as unknown as { __pitch3d?: MatchScene }).__pitch3d = sc; // test hook (sim)
      }
      await sc.ready;
      if (cancelled) return;
      setReady(true);
      onScene(sc);
    })().catch((e: unknown) => { if (!cancelled) fail.current(e); });
    return () => { cancelled = true; sc?.dispose(); bridge?.dispose(); };
  }, [bridge]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.ink }}>
      <View ref={host} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        {Platform.OS !== 'web' && <NativeSceneView onBridge={setBridge} onFail={onFail} />}
      </View>
      {!ready && (
        <View
          accessible accessibilityRole="progressbar" accessibilityLabel={t('talim.pitchLoading')}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: colors.ink }}
        >
          <T w={600} size={15} color={colors.g200}>{t('talim.pitchLoading')}</T>
          <View style={{ width: 160, height: 6, borderRadius: 3, backgroundColor: colors.s3, overflow: 'hidden' }}>
            <View style={{ width: `${Math.round(progress * 100)}%`, height: '100%', backgroundColor: colors.l600 }} />
          </View>
        </View>
      )}
    </View>
  );
}
