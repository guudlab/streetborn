import { skippedDefense, TIMED_WINDOW, TIMING_TARGET, type ChanceOutcome, type Moment, type Side, type Tactic } from '@streetborn/engine';
import { BlurView } from 'expo-blur';
import { Redirect, router } from 'expo-router';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { duckMusic, preloadSfx, setAmbience, setMusic, sfx } from '../audio/audio.ts';
import { crestCode } from '../game/career.ts';
import { DEFAULT_CHARACTER, HERO_MODEL, JERSEYS, jerseyTint, STARTERS, type Hero } from '../game/character.ts';
import { markHint, useHints } from '../game/hints.ts';
import { eventsBetween, myLine, sideMate } from '../game/live.ts';
import type { HowToKind } from '../game/rules.ts';
import { liveScore, useGame, type LiveMatch } from '../game/store.ts';
import { colors } from '../theme.ts';
import { AssistToggle } from '../ui/AssistToggle.tsx';
import { HowTo } from '../ui/drills/HowTo.tsx';
import { Icon } from '../ui/Icon.tsx';
import { buzz, Caps, Cta, Ghost, H3, T } from '../ui/kit.tsx';
import { kitTinter, loadMatchScene, loadModel } from '../ui/Model3D.tsx';
import { useReduceMotion } from '../ui/motion.tsx';
import { closeSheet, openSheet, SheetText, toast, useOverlay } from '../ui/overlay.tsx';
import { Commentary, feedLine, type FeedLine } from '../ui/live/Commentary.tsx';
import { Decision, Halftime } from '../ui/live/Picks.tsx';
import { Bubble } from '../ui/sade.tsx';
import { SoundToggles } from '../ui/settings.tsx';
import { arrivalLine } from '../ui/yasam.tsx';
import { t, type Key } from '../i18n/index.ts';
import { assembleG } from './assemble.ts';
import type { SceneBridge } from './bridgeTypes.ts';
import { NativeSceneView } from './nativeScene';
import { RingButton, type RingHandle } from './RingButton.tsx';
import type { DefenseGrade, Gltf, MatchEnv, MatchScene, SceneMoment, SceneResult, ScenePhase, SceneSwipe, ShotGrade } from './scene.d.ts';

// The 3D match screen (web, and iOS/Android through a WebView). The scene (scene.js) acts each moment out; this screen
// owns the HUD and the engine: it sends the player's input to the engine through the
// store, then tells the scene the outcome. The scene never decides anything.
// Controls: every moment is one stroke of the finger on the pitch: a shot is drawn toward
// the goal, a pass or a slide to one side. The buttons stay for the assisted shot, for
// screen readers and for the keyboard on the web.
// One way in: whatever the player did (a stroke, a button, a key), the scene reads it, with
// its own aim and timing at that instant, and reports it once as a `swipe`. Only that reaches
// the engine. (The buttons used to read the scene's phase and timing from here; on a phone
// those are a WebView bridge behind, so answers were dropped or sent twice.)

const MODELS = {
  keeper: require('../../assets/models/mac/keeper.glb'),
  rival: require('../../assets/models/mac/rival.glb'),
  // their other players (Meshy R1-R3, lime kit; the scene puts them in graphite): G.opps
  opp0: require('../../assets/models/mac/rival2.glb'),
  opp1: require('../../assets/models/mac/rival3.glb'),
  opp2: require('../../assets/models/mac/rival4.glb'),
  ball: require('../../assets/models/ball.glb'),
  'anim-street-idle': require('../../assets/models/mac/anim-street-idle.glb'),
  'anim-kick': require('../../assets/models/mac/anim-kick.glb'),
  'anim-cheer': require('../../assets/models/mac/anim-cheer.glb'),
  'anim-run': require('../../assets/models/mac/anim-run.glb'),
  'anim-slide': require('../../assets/models/mac/anim-slide.glb'),
  'anim-leap': require('../../assets/models/mac/anim-leap.glb'),
  // the crowd (Meshy T1-T4): G.fans
  fan0: require('../../assets/models/mac/fan1.glb'),
  fan1: require('../../assets/models/mac/fan2.glb'),
  fan2: require('../../assets/models/mac/fan3.glb'),
  fan3: require('../../assets/models/mac/fan4.glb'),
  stand: require('../../assets/models/mac/stand.glb'),
  floodlight: require('../../assets/models/mac/floodlight.glb'),
} as const;

/** Our two teammates in pass moments: the starters the player did not pick. */
const matesOf = (hero: Hero) => STARTERS.filter(h => h !== hero).slice(0, 2);

/** Every file the 3D match loads, so the hub can fetch them before kick-off. */
export const matchModels = (hero: Hero) => [HERO_MODEL[hero], ...matesOf(hero).map(h => HERO_MODEL[h]), ...Object.values(MODELS)];

/** The teammate on one side of the current pass moment, named as the commentary named him. */
function mateName(side: Side): string {
  const m = useGame.getState().match;
  return sideMate(m?.names ?? [], m?.plan.moments[m.i], side);
}

type Dot = 'good' | 'bad' | 'meh';
type Tone = 'lime' | 'white' | 'red' | 'muted';
const TONE: Record<Tone, string> = { lime: colors.l600, white: colors.g100, red: colors.bad, muted: colors.g200 };
const SHOT_GRADE: Record<ShotGrade, Tone> = { perfect: 'lime', good: 'white', over: 'red', weak: 'muted' };

const BANNER: Record<Moment['kind'], Key> = {
  shot: 'm3.banner.shot', freekick: 'm3.banner.freekick', pass: 'm3.banner.pass', defense: 'm3.banner.defense',
  penalty: 'm3.banner.penalty', decision: 'm3.banner.decision', halftime: 'm3.banner.halftime',
};

/** The feed line after the player's own moment: lime when it went well. */
function mineLine(o: ChanceOutcome | null, mo: Moment, mate: string, shown: Shown | null): FeedLine {
  const good = !!o && (o.outcome === 'goal' || o.outcome === 'assist' || o.outcome === 'stopped');
  const conceded = mo.kind === 'defense' && (!o || o.outcome === 'conceded');
  return feedLine(mo.minute, myLine(o, mo, mate, shown ?? undefined), good ? 'me' : conceded ? 'them' : 'info', good ? 'star' : conceded ? 'ball' : 'x');
}

/**
 * What the scene wants the hand to feel (ms, or a pattern), as the phone's own haptics: the
 * WebView cannot vibrate an iPhone. A long pattern is a goal, a short one a block or a post.
 */
function feel(ms: number | number[]) {
  if (Array.isArray(ms)) buzz(Math.max(...ms) >= 50 ? 'success' : 'medium');
  else buzz(ms >= 25 ? 'medium' : 'light');
}

interface Pop { text: string; tone: Tone; id: number }
/** What the scene showed for the player's shot. */
type Shown = 'goal' | 'save' | 'post' | 'miss';

export function Match3D({ onFail }: { onFail(e: unknown): void }) {
  const insets = useSafeAreaInsets();
  const match = useGame(s => s.match);
  const assisted = useGame(s => s.assisted);
  const career = useGame(s => s.career);
  const mahalleName = useGame(s => s.mahalle?.name);
  const sheetOpen = useOverlay(s => s.sheet !== null);

  const host = useRef<React.ComponentRef<typeof View>>(null);
  const scene = useRef<MatchScene | null>(null);
  const shootRing = useRef<RingHandle>(null);
  const reader = useScreenReader();
  const readerRef = useRef(reader);
  readerRef.current = reader;
  // The player ran out of time on a drawn shot: the coach says so if it does not go in.
  const lateShot = useRef(false);
  const leftRing = useRef<RingHandle>(null);
  const rightRing = useRef<RingHandle>(null);
  // The moment the scene is acting out, from startScene() until its `done`: what an event of the scene belongs to.
  const playing = useRef<{ i: number; kind: SceneMoment['kind'] } | null>(null);
  const lastTiming = useRef(0);
  const lastSide = useRef<Side | null>(null);
  const latePass = useRef(false);
  const lastShown = useRef<Shown | null>(null);
  const leaving = useRef(false);
  // The whistle went (or the player simulated the rest): no more moments or inputs.
  const ended = useRef(false);
  // A pick screen (decision, half-time) takes one pick: a second tap before it is gone must not move the match on twice.
  const picking = useRef(false);

  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<ScenePhase>('menu');
  const [aimed, setAimed] = useState(false);
  const [dots, setDots] = useState<Dot[]>([]);
  const [banner, setBanner] = useState<{ text: string; def: boolean; id: number } | null>(null);
  // The banner's opacity: the row of dots fades out under it and comes back.
  const bannerA = useRef(new Animated.Value(0)).current;
  const [coach, setCoach] = useState<{ text: string; id: number } | null>(null);
  const [big, setBig] = useState<Pop | null>(null);
  const [grade, setGrade] = useState<Pop | null>(null);
  const [nudge, setNudge] = useState(false);
  const [finishing, setFinishing] = useState<'no' | 'sending' | 'failed'>('no');
  const [demo, setDemo] = useState<{ howto: HowToKind; kind: SceneMoment['kind'] } | null>(null);
  // The live match: commentary runs between `from` and `to`; a pick screen for decision and half-time moments.
  const [between, setBetween] = useState<{ from: number; to: number } | null>(null);
  const [clock, setClock] = useState(0);
  const [feed, setFeed] = useState<FeedLine[]>([]);
  const [pickMode, setPickMode] = useState<'decision' | 'halftime' | null>(null);
  // What the scene acts out for the current moment: a decision becomes a shot or a pass, a penalty a shot.
  const [playKind, setPlayKind] = useState<SceneMoment['kind'] | null>(null);
  const addLine = useCallback((l: FeedLine) => setFeed(f => [...f.slice(-30), l]), []);

  const say = useCallback((key: Key, vars?: Record<string, string | number>) => setCoach({ text: t(key, vars), id: Date.now() }), []);
  const pop = useCallback((key: Key, tone: Tone) => setBig({ text: t(key), tone, id: Date.now() }), []);
  const mark = useCallback((i: number, d: Dot) => setDots(prev => { const n = prev.slice(); n[i] = d; return n; }), []);

  // Match atmosphere: crowd bed + match music. The scene blows the whistle for each moment.
  useEffect(() => {
    preloadSfx(['kick', 'kick_power', 'net', 'post', 'save', 'crowd_cheer', 'crowd_groan', 'whistle_start', 'whistle_end']);
    setMusic('match');
    setAmbience('crowd');
    return () => setAmbience(null);
  }, []);

  // Any sheet (pause, settings) stops the game clock.
  useEffect(() => { scene.current?.setPaused(sheetOpen || ended.current); }, [sheetOpen]);

  const finish = useCallback(async () => {
    ended.current = true;
    scene.current?.setPaused(true);
    setFinishing('sending');
    sfx('whistle_end');
    setAmbience(null);
    try {
      await useGame.getState().finishMatch();
      leaving.current = true;
      router.replace('/mac-sonu');
    } catch (e) {
      console.warn('match-finish failed', e);
      setFinishing('failed');
      toast(t('match.sendFailed'), 'error');
    }
  }, []);

  /** Acts the current moment out in the scene as `kind`. */
  const startScene = useCallback((kind: SceneMoment['kind']) => {
    const m = useGame.getState().match;
    const sc = scene.current;
    if (!m || !sc || ended.current) return;
    const mo = m.plan.moments[m.i]!;
    // The first shot, pass and defense moment of a player's life opens with a short hand demo.
    const howto: HowToKind = kind === 'pass' ? 'mSwipePass' : kind === 'defense' ? 'mSwipeSlide' : 'mSwipeShot';
    if (!useHints.getState().seen[`howto_${howto}`]) {
      sc.setPaused(true);
      setDemo({ howto, kind });
      return;
    }
    sc.setPaused(false);
    setPlayKind(kind);
    playing.current = { i: m.i, kind };
    lastSide.current = null; lastTiming.current = 0; lastShown.current = null; lateShot.current = false; latePass.current = false;
    setAimed(false); setNudge(false); setBig(null); setGrade(null);
    setBanner({ text: t(BANNER[mo.kind], { minute: mo.minute }), def: kind === 'defense', id: Date.now() });
    const shots = m.plan.moments.slice(0, m.i).filter(x => x.kind === 'shot').length;
    if (kind === 'defense') say('m3.coach.defense');
    else if (mo.kind === 'decision') say(kind === 'pass' ? 'm3.coach.decidedPass' : 'm3.coach.decidedShot');
    else if (kind === 'pass') say('m3.coach.pass');
    else if (kind === 'freekick') say('m3.coach.freekick');
    else if (kind === 'penalty') say('m3.coach.penalty');
    else if (useGame.getState().assisted) say('match.coach.assisted');
    // (the far corner is only wider when he really is to one side of the goal)
    else say(shots === 0 ? 'm3.coach.first' : mo.spot && mo.spot !== 'center' && shots % 3 !== 0 ? 'm3.coach.angle' : 'm3.coach.shot');
    sc.start({
      kind, attackSide: mo.attackSide, openSide: mo.openSide, spot: mo.spot,
      skip: kind === 'defense' ? skippedDefense(m.setup, m.i) : undefined,
      swipe: !readerRef.current && !((kind === 'shot' || kind === 'freekick' || kind === 'penalty') && useGame.getState().assisted),
    });
  }, [say]);

  /** Starts the store's current moment: a pick screen, or straight into the scene. */
  const begin = useCallback(() => {
    const m = useGame.getState().match;
    if (!m || !scene.current || ended.current) return;
    const mo = m.plan.moments[m.i]!;
    if (mo.kind === 'halftime' || mo.kind === 'decision') {
      scene.current.setPaused(true);
      picking.current = true;
      setPickMode(mo.kind);
      return;
    }
    startScene(mo.kind);
  }, [startScene]);

  /** After a moment: its line in the feed, then the commentary runs on to the next one (or to full time). */
  const next = useCallback(() => {
    playing.current = null;
    const m = useGame.getState().match;
    if (ended.current || !m) return;
    const mo = m.plan.moments[m.i];
    if (!mo) return;
    if (mo.kind !== 'halftime') addLine(mineLine(m.outcomes[m.i] ?? null, mo, mateName(lastSide.current ?? mo.openSide ?? 'left'), lastShown.current));
    const n = useGame.getState().advance();
    setPlayKind(null);
    scene.current?.setPaused(true);
    setBetween({ from: n.from, to: n.to });
  }, [addLine]);

  const arrive = useCallback(() => {
    const m = useGame.getState().match;
    setBetween(null);
    if (!m || m.i >= m.plan.moments.length) {
      addLine(feedLine(90, t('live.fulltime'), 'info', 'whistle'));
      void finish();
      return;
    }
    begin();
  }, [addLine, begin, finish]);

  const decide = useCallback((kind: 'shot' | 'pass') => {
    if (!picking.current) return;
    picking.current = false;
    markHint('liveDecide');
    setPickMode(null);
    startScene(kind);
  }, [startScene]);

  const halftime = useCallback((tactic: Tactic | null) => {
    const m = useGame.getState().match;
    if (!m || !picking.current) return;
    picking.current = false;
    if (tactic) useGame.getState().play({ chance: m.i, tactic });
    setPickMode(null);
    addLine(feedLine(45, t('live.halftime'), 'info', 'whistle'));
    addLine(feedLine(46, t('live.secondHalf'), 'info', 'whistle'));
    next();
  }, [addLine, next]);

  const onResult = useCallback((r: SceneResult) => {
    const m = useGame.getState().match;
    if (!m) return;
    const i = m.i;
    // What the coach says is about what the player did: a clean answer that the dice turned
    // down is not called a mistake (it used to blame the timing of every lost pass).
    const timed = Math.abs(lastTiming.current - TIMING_TARGET) <= TIMED_WINDOW;
    const read = lastSide.current !== null && lastSide.current === m.plan.moments[i]?.attackSide;
    if (r.kind === 'stopped') {
      pop('m3.big.stopped', 'lime'); mark(i, 'good');
      say(read && timed ? 'm3.coach.stoppedTimed' : read || !lastSide.current ? 'm3.coach.stoppedLucky' : 'm3.coach.stoppedWrong');
    } else if (r.kind === 'lost') {
      pop('m3.big.lost', 'red'); mark(i, 'bad');
      if (latePass.current) say('m3.coach.passLate');
      else if (r.marked) say('m3.coach.passMarked', { name: mateName(lastSide.current ?? 'left') });
      else say(timed ? 'match.coach.passUnlucky' : 'm3.coach.passLost');
    } else if (r.by === 'mate') {
      pop('m3.big.assist', 'lime'); mark(i, 'good'); duckMusic(2000);
      say('m3.coach.assist', { name: mateName(lastSide.current ?? 'left') });
    } else if (r.by === 'us') {
      lastShown.current = r.kind;
      mark(i, r.kind === 'goal' ? 'good' : 'bad');
      if (r.kind === 'goal') { pop('m3.big.goal', 'lime'); duckMusic(2400); say(r.perfect ? 'm3.coach.goalPerfect' : 'm3.coach.goal'); }
      else if (r.kind === 'save') { pop('m3.big.save', 'white'); say(lateShot.current ? 'm3.coach.shotLate' : r.central ? 'm3.coach.saveCentral' : r.q === 'perfect' ? 'm3.coach.saveKeeper' : 'm3.coach.saveTiming'); }
      else if (r.kind === 'post') { pop('m3.big.post', 'white'); say('m3.coach.post'); }
      else { pop('m3.big.miss', 'red'); say(lateShot.current ? 'm3.coach.shotLate' : r.q === 'over' ? 'm3.coach.missOver' : 'm3.coach.miss'); }
      if (r.kind !== 'goal' && !useGame.getState().assisted && r.q !== 'perfect') setNudge(true);
    } else {
      // their forward got past: the engine already said whether he scores
      const mo = m.plan.moments[i]!;
      mark(i, r.kind === 'goal' ? 'bad' : 'meh');
      if (r.kind === 'goal') {
        pop('m3.big.conceded', 'red');
        const side = lastSide.current, timing = lastTiming.current;
        if (!side) say('m3.coach.skipped');
        else if (side !== mo.attackSide) say('m3.coach.wrongSide');
        else if (timing < TIMING_TARGET - TIMED_WINDOW) say('m3.coach.early');
        else if (timing > TIMING_TARGET + TIMED_WINDOW) say('m3.coach.late');
        else say('m3.coach.beaten');
      } else if (r.kind === 'save') { pop('m3.big.keeper', 'white'); say('m3.coach.theirSave'); }
      else if (r.kind === 'post') { pop('m3.big.post', 'white'); say('m3.coach.theirPost'); }
      else { pop('m3.big.miss', 'white'); say(!lastSide.current ? 'm3.coach.skipped' : read && timed ? 'm3.coach.beaten' : 'm3.coach.theirMiss'); }
    }
  }, [mark, pop, say]);

  // Load the models, build the scene, kick off. Once: the scene lives as long as the screen.
  // The browser draws into a canvas here; iOS and Android host the same scene in a WebView
  // (nativeScene.native.tsx), which hands over its bridge once its page is ready.
  const handlers = useRef({ next, onResult, onSwipe: (_s: SceneSwipe) => {}, kickoff: () => {} });
  handlers.current = {
    next, onResult, onSwipe: handlers.current.onSwipe,
    // The match opens with the commentary up to the player's first moment.
    kickoff: () => {
      const m = useGame.getState().match;
      if (!m) return;
      const arrival = arrivalLine();
      if (arrival) addLine(arrival);
      addLine(feedLine(0, t('live.kickoff'), 'info', 'whistle'));
      scene.current?.setPaused(true);
      setBetween({ from: 0, to: m.plan.moments[0]!.minute });
    },
  };
  const [bridge, setBridge] = useState<SceneBridge | null>(null);
  useEffect(() => {
    const native = Platform.OS !== 'web';
    const el = host.current as unknown as HTMLElement | null;
    if (native ? !bridge : !el) return;
    let cancelled = false;
    let sc: MatchScene | null = null;
    void (async () => {
      const s = useGame.getState();
      const ch = s.character ?? DEFAULT_CHARACTER;
      const files: [string, number][] = [
        ['hero', HERO_MODEL[ch.hero]],
        ...matesOf(ch.hero).map((h, i): [string, number] => [`mate${i}`, HERO_MODEL[h]]),
        ...Object.entries(MODELS),
      ];
      const tint = jerseyTint(ch.jersey);
      const kind = s.match?.kind;
      const board = ((kind === 'league' ? s.career?.contract?.clubName : s.mahalle?.name) ?? t('club.home')).toLocaleUpperCase('tr');
      const away = s.match?.opponentName?.toLocaleUpperCase('tr');
      const kit = JERSEYS.find(j => j.key === ch.jersey)?.color ?? colors.l600;
      const on: MatchEnv['on'] = {
        phase: setPhase,
        aimed: () => setAimed(true),
        // (tap controls only: with strokes the scene draws the gauge itself)
        ring: (p) => { leftRing.current?.set(p); rightRing.current?.set(p); },
        swipe: (s) => handlers.current.onSwipe(s),
        grade: (q: ShotGrade | DefenseGrade) => {
          const tone: Tone = q in SHOT_GRADE ? SHOT_GRADE[q as ShotGrade] : q === 'perfect' || q === 'timed' ? 'lime' : q === 'wrong' ? 'red' : 'muted';
          setGrade({ text: t(`m3.grade.${q}` as Key), tone, id: Date.now() });
        },
        result: (r) => handlers.current.onResult(r),
        // (the store records it for a defense moment that has no answer yet, and for nothing else)
        skipped: () => { const m = useGame.getState().match, cur = playing.current; if (m && cur && cur.i === m.i && cur.kind === 'defense') useGame.getState().skip(m.i); },
        // Once per moment: an echo, or one from a moment the screen has left, must not move the match on.
        done: () => { if (playing.current) handlers.current.next(); },
        failed: (why) => { if (!cancelled) onFail(new Error(why)); },
      };
      // The scene keeps its gauge clear of the rows up here (score, moments, the coach's line) and of the hint at the bottom.
      const hud = { top: insets.top + 146, bottom: insets.bottom + 104 };
      if (native) {
        sc = await bridge!.start({ keys: files.map(f => f[0]), tint, board, kit, away, hud }, files, setProgress, { on, sfx: (id, gain) => sfx(id, gain), buzz: feel });
      } else {
        let n = 0;
        const [parsed, createMatch, tinter] = await Promise.all([
          Promise.all(files.map(async ([k, f]) => { const g = await loadModel(f); setProgress(++n / files.length); return [k, g] as const; })),
          loadMatchScene(),
          kitTinter(),
        ]);
        if (cancelled) return;
        sc = createMatch({
          host: el!, G: assembleG(Object.fromEntries(parsed)), board, kit, away, hud,
          tint: (root, t) => tinter(root, t === undefined ? tint : t),
          sfx: (id, gain) => sfx(id, gain),
          on,
        });
        (window as unknown as { __match3d?: MatchScene }).__match3d = sc; // test hook (sim)
      }
      scene.current = sc;
      // The loading bar stays up while the shaders compile, so no frame stalls mid-match.
      await sc.ready;
      if (cancelled) return;
      setReady(true);
      handlers.current.kickoff();
    })().catch((e: unknown) => { if (!cancelled) onFail(e); });
    return () => { cancelled = true; sc?.dispose(); bridge?.dispose(); scene.current = null; };
  }, [bridge]); // eslint-disable-line react-hooks/exhaustive-deps

  const moment = match ? match.plan.moments[match.i] : undefined;
  const live = !!moment && finishing === 'no' && !between && !pickMode && !!playKind;

  // --- the player's answer: read by the scene, sent to the engine here, and the verdict goes back to the scene
  const kindRef = useRef(playKind);
  kindRef.current = playKind;
  handlers.current.onSwipe = (s) => {
    const m = useGame.getState().match, sc = scene.current, cur = playing.current;
    if (!m || !sc || !cur || ended.current || cur.i !== m.i) return;
    const mo = m.plan.moments[m.i];
    if (!mo) return;
    // The engine refuses what does not fit the moment. It must never get that far, and if it
    // does the scene ends the moment on its own (no verdict): the match goes on either way.
    try {
      if (s.kind === 'shot') {
        if (cur.kind !== 'shot' && cur.kind !== 'freekick' && cur.kind !== 'penalty') return;
        lateShot.current = s.late;
        const o = useGame.getState().play({
          chance: m.i,
          shot: { aim: s.aim, lift: s.lift, ...(s.assisted ? { power: TIMING_TARGET, assisted: true } : { power: s.power }) },
        });
        if (o.kind !== 'shot' && o.kind !== 'freekick' && o.kind !== 'penalty') return;
        setNudge(false);
        sc.shoot({ power: (s.assisted ? TIMING_TARGET : s.power) / 1000, outcome: o.outcome, x: o.x, y: o.y, perfect: !!o.perfect, assisted: !!s.assisted, curl: s.curl });
      } else if (s.kind === 'side' && cur.kind === 'pass') {
        lastSide.current = s.side; lastTiming.current = s.timing; latePass.current = !!s.late;
        const o = useGame.getState().play({ chance: m.i, pass: s.side, timing: s.timing });
        if (o.kind === 'pass') sc.passTo(s.side, o.outcome);
      } else if (s.kind === 'side' && cur.kind === 'defense') {
        lastSide.current = s.side; lastTiming.current = s.timing;
        const o = useGame.getState().play({ chance: m.i, defense: s.side, timing: s.timing });
        if (o.kind === 'defense') sc.tackle(s.side === 'right' ? 1 : -1, s.timing, o.outcome);
      }
    } catch (e) {
      console.warn('match input refused', e);
    }
  };
  // Keyboard on the web: space charges the shot (tap controls), arrows slide or pass.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const down = (e: KeyboardEvent) => {
      const k = kindRef.current;
      if (e.code === 'Space' && !e.repeat && (k === 'shot' || k === 'freekick' || k === 'penalty')) { e.preventDefault(); shootRing.current?.press(); }
      if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !e.repeat && (k === 'defense' || k === 'pass')) {
        e.preventDefault();
        scene.current?.act({ kind: 'side', side: e.code === 'ArrowLeft' ? 'left' : 'right' });
      }
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') shootRing.current?.release(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  // The assisted shot has its own controls (tap a corner, tap the button), so the switch sets the moment up again.
  const switchAssist = () => {
    const m = useGame.getState().match;
    // (not once the shot is on its way: the moment has its answer)
    if (!m || !playKind || (phase !== 'aim' && phase !== 'intro') || m.outcomes[m.i]) return;
    setNudge(false);
    useGame.getState().setAssisted(!assisted);
    startScene(playKind);
  };

  const pause = () => openSheet(
    <>
      <H3>{t('match.pauseTitle')}</H3>
      <SheetText>{t('match.pauseText')}</SheetText>
      <SoundToggles />
      <Cta onPress={closeSheet}>{t('match.resume')}</Cta>
      <Ghost onPress={() => { closeSheet(); void finish(); }}>{t('match.simulate')}</Ghost>
    </>,
  );

  if (leaving.current) return null;
  if (!match && finishing === 'no') return <Redirect href="/" />;

  const m = match;
  const minute = between ? clock : moment ? moment.minute : 90;
  // The engine has the outcome the instant the player answers; the score waits for the picture
  // (it used to count the goal while the ball was still on its way).
  const score = m ? liveScore(m, between ? clock + 1 : minute, live && !dots[m.i] ? m.i : undefined) : { us: 0, them: 0 };
  const homeName = m?.kind === 'league' ? career?.contract?.clubName : m?.kind === 'mahalle' ? mahalleName : undefined;
  const homeCode = homeName ? crestCode(homeName) : t('club.home.code');
  const awayCode = m?.opponentName ? crestCode(m.opponentName) : t('club.away.code');
  const shooting = playKind === 'shot' || playKind === 'freekick' || playKind === 'penalty';
  // Drawn controls, unless the buttons are needed: the assisted shot, a screen reader.
  const drawnShot = shooting && !assisted && !reader;
  const drawnSide = (playKind === 'defense' || playKind === 'pass') && !reader;
  const replaying = live && phase === 'replay';
  const hint = !live ? '' : replaying ? t('m3.hint.replay')
    : phase === 'aim' ? (drawnShot ? t('m3.hint.swipe') : assisted ? t('m3.hint.assisted') : aimed ? t('m3.hint.charge') : t('m3.hint.aim'))
    : phase === 'pass' ? t(drawnSide ? 'm3.hint.swipePass' : 'm3.hint.pass') : phase === 'defend' ? t(drawnSide ? 'm3.hint.swipeSlide' : 'm3.hint.defend') : '';

  return (
    <View style={{ flex: 1, backgroundColor: colors.ink, overflow: 'hidden' }}>
      <View ref={host} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        {Platform.OS !== 'web' && <NativeSceneView onBridge={setBridge} onFail={onFail} />}
      </View>

      {/* The live match between moments: commentary, or a pick screen. The HUD's top row stays above it. */}
      {m && finishing === 'no' && (between || pickMode) && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, paddingTop: insets.top + 72, paddingBottom: insets.bottom + 20, paddingHorizontal: 16, backgroundColor: 'rgba(13,13,13,.95)' }}>
          {between ? (
            <Commentary
              key={`${between.from}-${between.to}`} match={m} from={between.from} to={between.to}
              next={m.plan.moments[m.i] ?? null} feed={feed} paused={sheetOpen}
              onLine={addLine} onClock={setClock} onArrive={arrive} codes={[homeCode, awayCode]}
            />
          ) : pickMode === 'halftime' ? (
            <Halftime us={score.us} them={score.them} codes={[homeCode, awayCode]} shots={halfShots(m)} onPick={halftime} />
          ) : moment ? (
            <Decision
              key={m.i} moment={moment} mate={sideMate(m.names, moment, moment.openSide ?? 'left')}
              first={!useHints.getState().seen.liveDecide} onPick={decide}
            />
          ) : null}
        </View>
      )}

      {/* HUD: the canvas under it still gets the taps that aim */}
      <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20, paddingHorizontal: 16 }}>
        <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('match.pause')} onPress={pause} disabled={finishing !== 'no' || !ready} style={{ width: 44, height: 44, borderRadius: 22, overflow: 'hidden' }}>
            <BlurView intensity={20} tint="dark" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(13,13,13,.6)' }}>
              <Icon name="pause" color={colors.g100} />
            </BlurView>
          </Pressable>
          <View pointerEvents="none" style={{ flex: 1, alignItems: 'center' }}>
            <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: 20, backgroundColor: 'rgba(21,21,21,.78)', borderWidth: 1, borderColor: 'rgba(255,255,255,.08)' }}>
              <T w={600} size={15} color={colors.l600}>{homeCode}</T>
              <T w={600} size={19} style={{ fontVariant: ['tabular-nums'] }}>{score.us} – {score.them}</T>
              <T w={600} size={15} color={colors.g200}>{awayCode}</T>
              <View style={{ width: 1, height: 16, backgroundColor: colors.g400 }} />
              <T w={600} size={15} color={colors.l600}>{minute}'</T>
            </View>
          </View>
          <View style={{ width: 44 }} />
        </View>

        {m && (
          <Animated.View pointerEvents="none" accessibilityLabel={t('match.momentA11y', { i: plays(m.plan.moments.slice(0, m.i + 1)), n: plays(m.plan.moments) })} style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 10, opacity: replaying ? 0 : bannerA.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}>
            {m.plan.moments.map((mo, i) => {
              if (mo.kind === 'halftime') return null;
              const d = dots[i];
              const now = i === m.i && !d;
              return (
                <View key={i} style={{
                  width: now ? 22 : 10, height: 10, borderRadius: 5,
                  backgroundColor: d === 'good' ? colors.l600 : d === 'bad' ? colors.bad : d === 'meh' ? '#6B6F66' : now ? (mo.kind === 'defense' ? colors.bad : colors.g100) : 'rgba(255,255,255,.16)',
                }} />
              );
            })}
          </Animated.View>
        )}

        {/* The moment's name takes the place of the dots for a breath (it used to push the coach's line down into the picture). */}
        {banner && <Banner key={banner.id} a={bannerA} text={banner.text} def={banner.def} top={insets.top + 54} />}
        {replaying && <ReplayMark top={insets.top + 53} />}
        {coach && live && <Coach key={coach.id} text={coach.text} />}

        <View pointerEvents="none" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {big && <BigText key={big.id} pop={big} />}
          {grade && <GradePop key={grade.id} pop={grade} />}
        </View>

        {/* Controls: one area, the buttons of the current moment */}
        <View pointerEvents="box-none" style={{ alignItems: 'center', gap: 10, minHeight: 172, justifyContent: 'flex-end' }}>
          {hint ? (
            <View pointerEvents="none" style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(13,13,13,.55)' }}>
              <T w={600} size={13} color={colors.g200}>{hint}</T>
            </View>
          ) : null}
          {live && ready && shooting && !drawnShot && (
            <RingButton
              ref={shootRing} mode={assisted ? 'tap' : 'charge'} enabled={phase === 'aim'}
              label={assisted ? t('m3.shootAssistedA11y') : t('m3.shootA11y')}
              onCharge={() => scene.current?.setCharging(true)}
              onFire={(power) => scene.current?.act(assisted ? { kind: 'shot', power: TIMING_TARGET, assisted: true } : { kind: 'shot', power: Math.round(power * 1000) })}
            >
              <T w={700} size={24} color={colors.ink} style={{ fontStyle: 'italic' }}>{t('m3.shoot')}</T>
            </RingButton>
          )}
          {live && ready && (playKind === 'defense' || playKind === 'pass') && !drawnSide && (
            <View style={{ flexDirection: 'row', gap: 28 }}>
              {(['left', 'right'] as const).map(side => (
                <RingButton
                  key={side} ref={side === 'left' ? leftRing : rightRing} mode="tap" size={116} dark
                  enabled={phase === (playKind === 'defense' ? 'defend' : 'pass')}
                  label={playKind === 'defense' ? t(side === 'left' ? 'm3.leftA11y' : 'm3.rightA11y') : t('m3.passA11y', { name: sideMate(m?.names ?? [], moment, side) })}
                  onFire={() => scene.current?.act({ kind: 'side', side })}
                >
                  {playKind === 'defense' && <Icon name={side === 'left' ? 'back' : 'chev'} size={26} color={colors.g100} />}
                  <T w={600} size={17}>{playKind === 'defense' ? t(side === 'left' ? 'm3.left' : 'm3.right') : sideMate(m?.names ?? [], moment, side)}</T>
                </RingButton>
              ))}
            </View>
          )}
          {live && ready && shooting && (
            <View style={{ alignSelf: 'flex-start' }}>
              <AssistToggle on={assisted} nudge={nudge} onPress={switchAssist} />
            </View>
          )}
        </View>
      </View>

      {demo && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: 'rgba(13,13,13,.96)' }}>
          <HowTo
            drill={demo.howto} name={t(`howto.${demo.howto}.title` as Key)}
            onDone={() => {
              markHint(`howto_${demo.howto}`);
              setDemo(null);
              startScene(demo.kind);
            }}
          />
        </View>
      )}
      {!ready && finishing === 'no' && <Loading progress={progress} />}
      {finishing !== 'no' && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, backgroundColor: 'rgba(13,13,13,.86)' }}>
          <Caps>{t('match.end')}</Caps>
          <H3>{finishing === 'sending' ? t('match.calculating') : t('match.notSent')}</H3>
          {finishing === 'failed' && <Cta style={{ width: 170, height: 48, minHeight: 48 }} onPress={finish}>{t('match.retry')}</Cta>}
        </View>
      )}
    </View>
  );
}

/** Shots of each side in the first half, for the half-time summary. */
function halfShots(m: LiveMatch): [number, number] {
  const shots = eventsBetween(m.plan, 0, 46).filter(e => e.kind === 'goal' || e.kind === 'save' || e.kind === 'miss' || e.kind === 'post');
  return [shots.filter(e => e.team === 'us').length, shots.filter(e => e.team === 'them').length];
}

/** Moments the player plays (the half-time call is not one). */
const plays = (moments: readonly Moment[]) => moments.filter(mo => mo.kind !== 'halftime').length;

/** A screen reader is on (never on the web, where react-native-web always says yes): the match keeps its buttons. */
function useScreenReader() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled().then(v => { if (alive) setOn(v); }, () => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => { alive = false; sub.remove(); };
  }, []);
  return on;
}

function Loading({ progress }: { progress: number }) {
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 32, backgroundColor: colors.ink }}>
      <Caps color={colors.l600}>{t('m3.loading')}</Caps>
      <View style={{ width: '100%', maxWidth: 280, height: 6, borderRadius: 3, backgroundColor: colors.s2, overflow: 'hidden' }}>
        <View style={{ width: `${Math.round(progress * 100)}%`, height: '100%', backgroundColor: colors.l600 }} />
      </View>
    </View>
  );
}

/** Fades in, holds, fades out. `shared`: a value that something else follows too. */
function useFlash(holdMs: number, shared?: Animated.Value) {
  const own = useRef(new Animated.Value(0)).current, a = shared ?? own;
  useEffect(() => {
    a.setValue(0);
    const anim = Animated.sequence([
      Animated.timing(a, { toValue: 1, duration: 280, useNativeDriver: false }),
      Animated.delay(holdMs),
      Animated.timing(a, { toValue: 0, duration: 320, useNativeDriver: false }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [a, holdMs]);
  return a;
}

/** The moment's name, over the row of dots (which fades out under it: `a` is the screen's, shared with the dots). */
function Banner({ a, text, def, top }: { a: Animated.Value; text: string; def: boolean; top: number }) {
  useFlash(1300, a);
  return (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', top, left: 0, right: 0, alignItems: 'center', opacity: a, transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }] }}>
      <View style={{ paddingVertical: 5, paddingHorizontal: 14, borderRadius: 999, backgroundColor: def ? colors.bad : colors.l600 }}>
        <T w={600} size={14} color={colors.ink}>{text}</T>
      </View>
    </Animated.View>
  );
}

/**
 * The mark of a replay, where the row of dots is, for as long as the goal runs again. (It was a
 * small grey "Tekrar" in a dark pill that nobody saw.) The rewind sign blinks like a broadcast's.
 */
function ReplayMark({ top }: { top: number }) {
  const reduce = useReduceMotion();
  const a = useRef(new Animated.Value(0)).current, blink = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const anims = [Animated.spring(a, { toValue: 1, friction: 7, tension: 150, useNativeDriver: false })];
    if (!reduce) anims.push(Animated.loop(Animated.sequence([
      Animated.timing(blink, { toValue: 0.3, duration: 450, useNativeDriver: false }),
      Animated.timing(blink, { toValue: 1, duration: 450, useNativeDriver: false }),
    ])));
    anims.forEach(x => x.start());
    return () => anims.forEach(x => x.stop());
  }, [a, blink, reduce]);
  return (
    <Animated.View pointerEvents="none" accessibilityLiveRegion="polite" accessibilityLabel={t('m3.replay')} style={{ position: 'absolute', top, left: 0, right: 0, alignItems: 'center', opacity: a.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }), transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }] }}>
      <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, paddingRight: 13, borderRadius: 14, backgroundColor: colors.l600 }}>
        <Animated.View style={{ opacity: blink }}><Icon name="rewind" size={16} color={colors.ink} /></Animated.View>
        <T w={700} size={15} color={colors.ink} style={{ letterSpacing: 1 }}>{t('m3.replay')}</T>
      </View>
    </Animated.View>
  );
}

function Coach({ text }: { text: string }) {
  const a = useFlash(3000);
  return (
    <Animated.View pointerEvents="none" style={{ marginTop: 10, alignSelf: 'flex-start', maxWidth: 320, opacity: a, transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }] }}>
      <Bubble text={text} size={40} />
    </Animated.View>
  );
}

function BigText({ pop }: { pop: Pop }) {
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.sequence([
      Animated.spring(a, { toValue: 1, friction: 5, tension: 140, useNativeDriver: false }),
      Animated.delay(900),
      Animated.timing(a, { toValue: 0, duration: 300, useNativeDriver: false }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [a]);
  const size = pop.text.length > 8 ? 56 : pop.text.length > 5 ? 72 : 104;
  return (
    <Animated.View accessibilityLiveRegion="polite" style={{ opacity: a.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }), transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }, { rotate: '-4deg' }] }}>
      <T w={700} size={size} color={TONE[pop.tone]} style={{ fontStyle: 'italic', letterSpacing: -size * 0.04, lineHeight: size * 0.95, textAlign: 'center', textShadowColor: pop.tone === 'lime' ? 'rgba(207,253,92,.55)' : 'rgba(0,0,0,.45)', textShadowRadius: 28 }}>
        {pop.text}
      </T>
    </Animated.View>
  );
}

function GradePop({ pop }: { pop: Pop }) {
  const a = useFlash(500);
  return (
    <Animated.View style={{ opacity: a, transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }}>
      <View style={{ paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999, backgroundColor: 'rgba(13,13,13,.7)' }}>
        <T w={700} size={20} color={TONE[pop.tone]} style={{ letterSpacing: 1.2 }}>{pop.text}</T>
      </View>
    </Animated.View>
  );
}

