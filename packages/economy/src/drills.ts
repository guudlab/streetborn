import type { TrainingConfig } from './config.ts';
import { rng } from './random.ts';
import { STAT_NAMES, type DrillGrade, type StatName } from './training.ts';

// Burak abi's mini games, one per stat (antrenman doc, decision 1A): hedef şut
// (shooting, on the 3D pitch; it replaced teneke devirme), duvar pası (passing),
// ışık avı (pace; it replaced slalom) and dur kalk (stamina; it replaced merdiven).
// The server hands out a seed, the app plays the game with these functions and
// sends the raw inputs back, and the `train` Edge Function scores them again with
// the same code. Integer math only, so both sides agree to the point.
//
// Every game is harder at tier 1 and 2 (the stat has grown, see drillTier). Times
// are milliseconds from the moment the game starts.

export type Tier = 0 | 1 | 2;
/** Every mini game: one per stat, plus omuz oku (defense), which trains no stat (decision 2A). */
export type DrillName = StatName | 'defense';
export const DRILL_NAMES: readonly DrillName[] = [...STAT_NAMES, 'defense'];

/** The power bar uses the match engine's zones: target 750, perfect ±60, on time ±150. */
export const POWER_TARGET = 750;
export const POWER_PERFECT = 60;
export const POWER_TIMED = 150;

// ---------------------------------------------------------------------------
// Hedef şut (shooting, 3D pitch): ten balls at two targets hanging in the goal. The
// shot is the match's swipe: aim and lift in goal units (x −1000..1000 post to post,
// y 0..1000 ground to bar) and the power of the stroke. Hits in a row are a combo
// that multiplies the points (up to ×4); from the third the player is "on fire" and
// every new target is gold, worth double. A miss ends the combo. Targets shrink in
// the second half of the round and the late ones swing sideways.
// ---------------------------------------------------------------------------

export const HEDEF_BALLS = 10;
export const HEDEF_COMBO_MAX = 4;
/** Hits in a row from which new targets are gold. */
export const HEDEF_FIRE = 3;
/** Target radius in x units (1000 = 2.5 m), by tier; ×85% from the sixth ball. */
const HEDEF_R = [185, 165, 150] as const;
/** The shot index from which new targets swing, by tier. */
const HEDEF_MOVE_FROM = [6, 4, 2] as const;
const HEDEF_AMP = 200;
const HEDEF_PERIOD = 2600;
/** Six cells of the goal: three across, two up. */
const HEDEF_CELLS: readonly (readonly [number, number])[] = [[-600, 290], [0, 290], [600, 290], [-600, 740], [0, 740], [600, 740]];
/** A goal unit in tenths of a millimetre, across and up: the goal is 5 m by 2.2 m. */
const MM_X = 25, MM_Y = 22;
/** The ball's radius in x units (11 cm). A ball that touches a target has hit it: what the eye sees is what counts. */
export const HEDEF_BALL = 44;
/**
 * A ball that goes in is a whole ball inside the frame: it cannot land nearer a post, the
 * bar or the turf than this (x either side, y from and to). The 3D pitch draws the ball at
 * the point the rules give, so the two never differ.
 */
const HEDEF_IN_X = 932, HEDEF_IN_Y = [55, 922] as const;

export interface HedefTarget {
  /** Which cell it hangs in, and its centre at rest. */
  cell: number; x: number; y: number;
  r: number; gold: boolean;
  /** Sideways swing in x units (0: it hangs still) and where in the swing it starts, ms. */
  amp: number; phase: number;
}
export interface HedefShot { x: number; y: number; /** Power of the stroke, 0..1000. */ p: number; t: number }
export interface HedefState {
  targets: HedefTarget[];
  combo: number; score: number; balls: number; shots: number;
  /** Cells drawn so far: the layout is the seed's, in the order targets were needed. */
  drawn: number;
}
export interface HedefHit {
  /** Where the ball crossed the goal plane, in goal units (y above 1000 is over the bar, |x| above 1000 wide). */
  x: number; y: number;
  outcome: 'goal' | 'wide' | 'over';
  /** Index of the target it hit (in the state before the shot), or null. */
  hit: number | null;
  gold: boolean; points: number; combo: number;
  power: 'perfect' | 'timed' | 'off';
}

/** Centre x of a target at time t: a triangle wave about its resting place. */
export function hedefX(tg: HedefTarget, t: number): number {
  if (!tg.amp) return tg.x;
  const ph = (t + tg.phase) % HEDEF_PERIOD, u = ph * 2 < HEDEF_PERIOD ? ph * 2 : 2 * HEDEF_PERIOD - ph * 2;
  return tg.x - tg.amp + Math.trunc((2 * tg.amp * u) / HEDEF_PERIOD);
}

/** The n-th target the round needs: the seed picks a free cell (never `avoid`, the one just hit). */
function hedefSpawn(seed: number, tier: Tier, st: Pick<HedefState, 'targets' | 'shots' | 'drawn'>, gold: boolean, avoid: number): HedefTarget {
  const next = rng(`hedef:${seed}:${st.drawn}`);
  const free = HEDEF_CELLS.map((_, i) => i).filter((i) => i !== avoid && !st.targets.some((tg) => tg.cell === i));
  const cell = free[next(free.length)]!;
  const base = HEDEF_R[tier], r = st.shots >= HEDEF_BALLS / 2 ? Math.trunc((base * 85) / 100) : base;
  const moves = st.shots >= HEDEF_MOVE_FROM[tier];
  const [cx, cy] = HEDEF_CELLS[cell]!;
  return { cell, x: cx + next(121) - 60, y: cy + next(61) - 30, r, gold, amp: moves ? HEDEF_AMP : 0, phase: next(HEDEF_PERIOD) };
}

export function hedefStart(seed: number, tier: Tier): HedefState {
  const st: HedefState = { targets: [], combo: 0, score: 0, balls: HEDEF_BALLS, shots: 0, drawn: 0 };
  for (let i = 0; i < 2; i++) { st.targets.push(hedefSpawn(seed, tier, st, false, -1)); st.drawn++; }
  return st;
}

export const hedefOver = (s: HedefState) => s.balls <= 0;

/**
 * Whether a ball whose centre crosses the goal plane at (x, y) touches a target at time t.
 * `slack` (x units) widens the target: the screen uses it to tell a ball that went just by.
 */
export function hedefTouches(tg: HedefTarget, x: number, y: number, t: number, slack = 0): boolean {
  return hedefD2(tg, x, y, t) <= ((tg.r + HEDEF_BALL + slack) * MM_X) ** 2;
}
function hedefD2(tg: HedefTarget, x: number, y: number, t: number): number {
  const dx = (x - hedefX(tg, t)) * MM_X, dy = (y - tg.y) * MM_Y;
  return dx * dx + dy * dy;
}

/** Plays one ball. Too hard a stroke flies high, too soft a one drops short. */
export function hedefShoot(seed: number, tier: Tier, state: HedefState, shot: HedefShot): { state: HedefState; hit: HedefHit } {
  const d = shot.p - POWER_TARGET, off = Math.abs(d);
  const power = off <= POWER_PERFECT ? 'perfect' : off <= POWER_TIMED ? 'timed' : 'off';
  const flown = off <= POWER_TIMED ? shot.y : d > 0 ? shot.y + (off - POWER_TIMED) * 4 : Math.max(0, shot.y - Math.trunc(((off - POWER_TIMED) * 3) / 2));
  const outcome = flown > 1000 ? 'over' : Math.abs(shot.x) > 1000 ? 'wide' : 'goal';
  const goal = outcome === 'goal';
  const x = goal ? Math.max(-HEDEF_IN_X, Math.min(HEDEF_IN_X, shot.x)) : shot.x;
  const y = goal ? Math.max(HEDEF_IN_Y[0], Math.min(HEDEF_IN_Y[1], flown)) : flown;

  // The target the ball touches; of two, the one whose centre it is nearer.
  let hit: number | null = null, best = Infinity;
  if (goal) {
    state.targets.forEach((tg, i) => {
      const d2 = hedefD2(tg, x, y, shot.t);
      if (d2 < best && hedefTouches(tg, x, y, shot.t)) { best = d2; hit = i; }
    });
  }

  const shots = state.shots + 1, balls = state.balls - 1;
  if (hit === null) {
    // The combo is gone, and with it the gold.
    const targets = state.targets.map((tg) => ({ ...tg, gold: false }));
    return { state: { ...state, targets, combo: 0, balls, shots }, hit: { x, y, outcome, hit, gold: false, points: 0, combo: 0, power } };
  }
  const was = state.targets[hit]!;
  const combo = state.combo + 1;
  const points = Math.min(combo, HEDEF_COMBO_MAX) * (was.gold ? 2 : 1);
  const rest = state.targets.filter((_, i) => i !== hit);
  const fresh = hedefSpawn(seed, tier, { targets: rest, shots, drawn: state.drawn }, combo >= HEDEF_FIRE, was.cell);
  return {
    state: { targets: [...rest, fresh], combo, score: state.score + points, balls, shots, drawn: state.drawn + 1 },
    hit: { x, y, outcome, hit, gold: was.gold, points, combo, power },
  };
}

export function hedefScore(seed: number, tier: Tier, shots: readonly HedefShot[]): number {
  let s = hedefStart(seed, tier);
  for (const shot of shots) {
    if (hedefOver(s)) break;
    s = hedefShoot(seed, tier, s, shot).state;
  }
  return s.score;
}

// ---------------------------------------------------------------------------
// Duvar pası: the ball comes back off the wall to the left or right foot; tap that
// side on the beat. The beat speeds up and the points multiply every six passes.
// The first miss ends the run.
// ---------------------------------------------------------------------------

export const PAS_BEATS = 24;
export const PAS_FIRST = 1500;
export const PAS_PERFECT = 50;
const PAS_GOOD = [130, 115, 100] as const;

export interface Beat { t: number; /** 0 left, 1 right. */ s: 0 | 1 }
export interface Tap { t: number; s: 0 | 1 }
export type PasJudge = 'perfect' | 'good' | 'miss';

export function pasBeats(seed: number, tier: Tier): Beat[] {
  const next = rng(`pas:${seed}`);
  const beats: Beat[] = [];
  let t = PAS_FIRST;
  for (let i = 0; i < PAS_BEATS; i++) {
    beats.push({ t, s: next(2) as 0 | 1 });
    const gap = Math.max(520 - 40 * tier, 1100 - 100 * tier - 25 * i);
    t += gap + (tier > 0 ? next(121) - 60 : 0);
  }
  return beats;
}

export const pasGoodWindow = (tier: Tier) => PAS_GOOD[tier];

export function pasJudge(beat: Beat, tap: Tap, tier: Tier): PasJudge {
  if (tap.s !== beat.s) return 'miss';
  const d = Math.abs(tap.t - beat.t);
  return d <= PAS_PERFECT ? 'perfect' : d <= PAS_GOOD[tier] ? 'good' : 'miss';
}

/** Points for beat i: perfect 2, good 1, ×2 from the 7th pass, ×3 from the 13th, ×4 from the 19th. */
export const pasPoints = (i: number, judge: PasJudge) => (judge === 'perfect' ? 2 : judge === 'good' ? 1 : 0) * (1 + Math.trunc(i / 6));

export function pasScore(seed: number, tier: Tier, taps: readonly Tap[]): number {
  const beats = pasBeats(seed, tier);
  let score = 0;
  for (let i = 0; i < beats.length && i < taps.length; i++) {
    const j = pasJudge(beats[i]!, taps[i]!, tier);
    if (j === 'miss') break;
    score += pasPoints(i, j);
  }
  return score;
}

// ---------------------------------------------------------------------------
// Işık avı (pace, 3D pitch): six lamps on the turf around the player, one lights
// up at a time; tap it and he darts to it. 25 seconds. A lamp tapped quickly pays
// double, hits in a row multiply the points (×2 from the fifth, ×3 from the tenth)
// and a gold lamp pays double again but goes out sooner. Lamps stay on for less
// and less time. Later a red lamp lights up beside the right one: a tap on it, or on
// any dark lamp, ends the run of hits and locks the lamps for a moment. A lamp left
// alone goes out and ends the run of hits too.
// ---------------------------------------------------------------------------

export const ISIK_MS = 25_000;
export const ISIK_PODS = 6;
export const ISIK_FIRST = 700;
/** Dark time between two lamps, ms. */
const ISIK_GAP = 140;
/** How long the first lamp stays on, by tier; each next one 15 ms less, down to the floor. */
const ISIK_LIFE = [1300, 1150, 1000] as const;
const ISIK_LIFE_MIN = [800, 700, 620] as const;
const ISIK_LIFE_STEP = 15;
/** A tap this soon after the lamp came on is a quick one: double points. */
export const ISIK_FAST = 480;
/** Nobody reacts faster than this: such a tap was a guess, and counts as a wrong one. */
const ISIK_MIN_REACT = 100;
/** A wrong tap locks the lamps for this long. */
export const ISIK_LOCK = 450;
export const ISIK_STREAK_STEP = 5;
export const ISIK_MULT_MAX = 3;
/** The lamp index from which a red one may light up too, and how often (%), by tier. */
const ISIK_DECOY_FROM = [10, 6, 3] as const;
const ISIK_DECOY_PCT = [30, 40, 50] as const;
const ISIK_GOLD_FROM = 4;
const ISIK_GOLD_PCT = 12;

export interface IsikLight {
  /** Which lamp of the round this is, from 0. */
  k: number;
  pod: number; on: number; life: number; gold: boolean;
  /** The lamp that is red meanwhile, or −1. */
  decoy: number;
}
export interface IsikRun {
  /** The lamp that is on or comes on next; null once the round has no more. */
  light: IsikLight | null;
  streak: number; score: number; hits: number;
  /** Taps before this time are ignored (a wrong tap locked the lamps). */
  lockUntil: number;
}
export interface IsikTap { t: number; /** The lamp that was tapped, 0..5. */ i: number }
export type IsikResult = 'hit' | 'fast' | 'wrong' | 'decoy' | 'ignored';

/** The k-th lamp, coming on at `on`: never the one before it. Null when the round is over by then. */
function isikLight(seed: number, tier: Tier, k: number, on: number, prev: number): IsikLight | null {
  if (on >= ISIK_MS) return null;
  const next = rng(`isik:${seed}:${k}`);
  const free = Array.from({ length: ISIK_PODS }, (_, i) => i).filter((i) => i !== prev);
  const pod = free[next(free.length)]!;
  const gold = k >= ISIK_GOLD_FROM && next(100) < ISIK_GOLD_PCT;
  const others = free.filter((i) => i !== pod);
  const decoy = k >= ISIK_DECOY_FROM[tier] && next(100) < ISIK_DECOY_PCT[tier] ? others[next(others.length)]! : -1;
  const base = Math.max(ISIK_LIFE_MIN[tier], ISIK_LIFE[tier] - ISIK_LIFE_STEP * k);
  return { k, pod, on, life: gold ? Math.trunc((base * 7) / 10) : base, gold, decoy };
}

export const isikStart = (seed: number, tier: Tier): IsikRun => ({ light: isikLight(seed, tier, 0, ISIK_FIRST, -1), streak: 0, score: 0, hits: 0, lockUntil: 0 });

export const isikMult = (streak: number) => Math.min(ISIK_MULT_MAX, 1 + Math.trunc(streak / ISIK_STREAK_STEP));

/** Puts out every lamp whose time has run out by `now`; `expired`: how many went out. */
export function isikAdvance(seed: number, tier: Tier, run: IsikRun, now: number): { run: IsikRun; expired: number } {
  let { light, streak } = run, expired = 0;
  while (light && light.on + light.life <= now) {
    expired++; streak = 0;
    light = isikLight(seed, tier, light.k + 1, light.on + light.life + ISIK_GAP, light.pod);
  }
  return expired ? { run: { ...run, light, streak }, expired } : { run, expired };
}

export function isikTap(seed: number, tier: Tier, before: IsikRun, tap: IsikTap): { run: IsikRun; result: IsikResult; points: number } {
  const run = isikAdvance(seed, tier, before, tap.t).run, light = run.light;
  if (!light || tap.t > ISIK_MS || tap.t < run.lockUntil || tap.t < light.on) return { run, result: 'ignored', points: 0 };
  const react = tap.t - light.on;
  if (tap.i !== light.pod || react < ISIK_MIN_REACT) {
    return { run: { ...run, streak: 0, lockUntil: tap.t + ISIK_LOCK }, result: tap.i === light.decoy ? 'decoy' : 'wrong', points: 0 };
  }
  const fast = react <= ISIK_FAST;
  const points = (fast ? 2 : 1) * (light.gold ? 2 : 1) * isikMult(run.streak);
  return {
    run: { ...run, light: isikLight(seed, tier, light.k + 1, tap.t + ISIK_GAP, light.pod), streak: run.streak + 1, score: run.score + points, hits: run.hits + 1 },
    result: fast ? 'fast' : 'hit', points,
  };
}

export function isikScore(seed: number, tier: Tier, taps: readonly IsikTap[]): number {
  let run = isikStart(seed, tier);
  for (const tap of taps) run = isikTap(seed, tier, run, tap).run;
  return run.score;
}

// ---------------------------------------------------------------------------
// Dur kalk (stamina, 3D pitch): stop-start sprints on Burak abi's signal, 25
// seconds. Hold to run: he picks up speed the longer the hold lasts, so the last
// metres before a stop are the richest. Green turns amber for a short, visible
// countdown and then red; whoever is still running a moment into the red (or sets
// off before the green) is caught: he loses a life and some ground, and has to
// press again. The third time ends the round. The score is the metres covered.
// ---------------------------------------------------------------------------

export const DUR_MS = 25_000;
export const DUR_LIVES = 3;
/** Speed in mm/s as a hold begins and at full pace, and the ms it takes to get there. */
export const DUR_V0 = 2500;
export const DUR_VMAX = 10_000;
export const DUR_RAMP = 2000;
/** Ground lost when caught, mm. */
export const DUR_BACK = 5000;
/** How far into the red a hold is still forgiven (he needs a step to stop), ms, by tier. */
const DUR_GRACE = [180, 150, 120] as const;
/**
 * Every round has the same greens and reds in a different order (seven greens, amber
 * included, and the six reds between them: 25 s in all), so no seed has more running time
 * than another. The round ends as the last green would turn red.
 */
const DUR_GREENS = [1700, 1950, 2200, 2500, 2800, 3050, 3300] as const;
const DUR_REDS = [1000, 1100, 1200, 1300, 1400, 1500] as const;
/** The amber at the end of a green, ms, lowest and highest, by tier. */
const DUR_AMBER = [[600, 900], [480, 800], [380, 700]] as const;

/** One go of the signal: green from `green`, amber from `amber`, red from `red` until `end`. */
export interface DurPhase { green: number; amber: number; red: number; end: number }
/** A press (s 1) or a release (s 0) of the run button. */
export type DurTap = Tap;
export interface DurRun {
  /** Ground covered, mm. */
  dist: number;
  /** Speed right now, mm/s. */
  speed: number;
  lives: number;
  /** When he was caught, ms. */
  caught: number[];
  /** The finger is down and it counts (not cancelled by a catch). */
  running: boolean;
  /** The round ended early: the last life went. */
  over: boolean;
}

export const durGrace = (tier: Tier) => DUR_GRACE[tier];

export function durPhases(seed: number, tier: Tier): DurPhase[] {
  const next = rng(`durkalk:${seed}`);
  const shuffled = (list: readonly number[]) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) { const j = next(i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
    return a;
  };
  const greens = shuffled(DUR_GREENS), reds = shuffled(DUR_REDS), [lo, hi] = DUR_AMBER[tier];
  const out: DurPhase[] = [];
  let t = 0;
  greens.forEach((g, i) => {
    const red = t + g, end = red + (reds[i] ?? 0);
    out.push({ green: t, amber: red - (lo + next(hi - lo + 1)), red, end });
    t = end;
  });
  return out;
}

/** Ground covered by a hold of h ms, mm: the speed climbs evenly to full pace and stays there. */
export function durDist(h: number): number {
  if (h <= 0) return 0;
  const r = Math.min(h, DUR_RAMP);
  return Math.trunc((DUR_V0 * r + Math.trunc(((DUR_VMAX - DUR_V0) * r * r) / (2 * DUR_RAMP))) / 1000) + Math.trunc((DUR_VMAX * (h - r)) / 1000);
}

/** The signal at time t. `left`: how much of the amber is left, 1 → 0 (0 outside it). */
export function durSignal(phases: readonly DurPhase[], t: number): { light: 'green' | 'amber' | 'red'; left: number } {
  const p = phases.find((x) => t < x.end) ?? phases[phases.length - 1]!;
  if (t >= p.red) return { light: 'red', left: 0 };
  if (t >= p.amber) return { light: 'amber', left: Math.trunc(((p.red - t) * 1000) / (p.red - p.amber)) };
  return { light: 'green', left: 0 };
}

/** Where the run stands at `now`, from every press and release so far. */
export function durAt(phases: readonly DurPhase[], tier: Tier, taps: readonly DurTap[], now: number): DurRun {
  const until = Math.min(now, DUR_MS), grace = DUR_GRACE[tier];
  // The holds: a press up to its release (or up to now).
  const holds: [number, number][] = [];
  let down: number | null = null;
  for (const tap of taps) {
    if (tap.t >= until) break;
    if (tap.s === 1 && down === null) down = tap.t;
    else if (tap.s === 0 && down !== null) { holds.push([down, tap.t]); down = null; }
  }
  const open = down !== null;
  if (down !== null) holds.push([down, until]);

  let dist = 0, speed = 0, lives = DUR_LIVES, running = false;
  const caught: number[] = [];
  for (let n = 0; n < holds.length && lives > 0; n++) {
    const [a, b] = holds[n]!, last = open && n === holds.length - 1;
    const p = phases.find((x) => a < x.end);
    if (!p) break;
    const stop = Math.min(b, p.red);
    if (stop > a) dist += durDist(stop - a);
    const at = Math.max(a, p.red + grace);
    if (b > at) {             // still running in the red, or set off in it
      caught.push(at); lives--; dist = Math.max(0, dist - DUR_BACK);
    } else if (last) {
      running = true;
      speed = b < p.red ? Math.min(DUR_VMAX, DUR_V0 + Math.trunc(((DUR_VMAX - DUR_V0) * (b - a)) / DUR_RAMP)) : 0;
    }
  }
  return { dist, speed, lives, caught, running, over: lives <= 0 };
}

export function durScore(seed: number, tier: Tier, taps: readonly DurTap[]): number {
  return Math.trunc(durAt(durPhases(seed, tier), tier, taps, DUR_MS).dist / 1000);
}

// ---------------------------------------------------------------------------
// Shared: inputs, score, stars and the grade that pays the existing AP and XP.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Omuz oku (3D pitch): Kerem runs at you with the ball and drops a shoulder; slide
// to that side as he arrives, the match's defense moment. Five runs. Each slide is
// judged like the match judges it: the right side, and how close to the ring's
// sweet spot (750 of 0..1000) the slide began. A miss does not end the round.
// ---------------------------------------------------------------------------

export const OMUZ_REPS = 5;
/** How far from the sweet spot still counts, by tier; ±60 is a perfect read. */
const OMUZ_TIMED = [150, 130, 110] as const;
/** The forward's speed in the scene, by tier (m/s; the match's forward runs at 4.4). */
export const OMUZ_SPEED_X10 = [44, 49, 54] as const;

/** One slide: the side (0 left, 1 right) and the ring timing 0..1000 when it began. A run that was never answered is sent with q 0. */
export interface OmuzSlide { t: number; s: 0 | 1; q: number }

/** The side the forward goes on each run. */
export function omuzReps(seed: number, _tier: Tier): Beat[] {
  const next = rng(`omuz:${seed}`);
  return Array.from({ length: OMUZ_REPS }, (_, i) => ({ t: 1500 + i * 2200 + next(400), s: next(2) as 0 | 1 }));
}

export function omuzJudge(rep: Beat, slide: OmuzSlide | undefined, tier: Tier): PasJudge {
  if (!slide || slide.s !== rep.s) return 'miss';
  const d = Math.abs(slide.q - POWER_TARGET);
  return d <= POWER_PERFECT ? 'perfect' : d <= OMUZ_TIMED[tier] ? 'good' : 'miss';
}

/** 2 for a perfect read, 1 for a good one, out of 10. The n-th slide answers the n-th run. */
export function omuzScore(seed: number, tier: Tier, slides: readonly OmuzSlide[]): number {
  let score = 0;
  omuzReps(seed, tier).forEach((rep, i) => {
    const j = omuzJudge(rep, slides[i], tier);
    score += j === 'perfect' ? 2 : j === 'good' ? 1 : 0;
  });
  return score;
}

/** Omuz oku trains no stat, so it gets harder with the level instead. */
export const defenseTier = (level: number): Tier => (level >= 20 ? 2 : level >= 10 ? 1 : 0);

export type DrillInputs = HedefShot[] | Tap[] | IsikTap[] | OmuzSlide[];

const MAX_INPUTS: Record<DrillName, number> = { shooting: HEDEF_BALLS, passing: PAS_BEATS + 8, pace: 300, stamina: 200, defense: OMUZ_REPS };
const LAST_T: Record<DrillName, number> = { shooting: 180_000, passing: 40_000, pace: ISIK_MS, stamina: DUR_MS, defense: 120_000 };

const int = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/**
 * Checks the shape of the inputs the app sent for a drill. Times must not go
 * backwards (and shots come one after another). Null when anything is off.
 */
export function parseDrillInputs(stat: DrillName, raw: unknown): DrillInputs | null {
  if (!Array.isArray(raw) || raw.length > MAX_INPUTS[stat]) return null;
  let last = -1;
  const out: (HedefShot | Tap | IsikTap | OmuzSlide)[] = [];
  for (const v of raw as Record<string, unknown>[]) {
    if (typeof v !== 'object' || v === null || !int(v.t, 0, LAST_T[stat]) || (v.t as number) < last) return null;
    if (stat === 'shooting') {
      if ((v.t as number) === last || !int(v.x, -1000, 1000) || !int(v.y, 0, 1000) || !int(v.p, 0, 1000)) return null;
      out.push({ x: v.x, y: v.y, p: v.p, t: v.t as number });
    } else if (stat === 'pace') {
      if (!int(v.i, 0, ISIK_PODS - 1)) return null;
      out.push({ t: v.t as number, i: v.i });
    } else if (stat === 'defense') {
      if ((v.s !== 0 && v.s !== 1) || !int(v.q, 0, 1000)) return null;
      out.push({ t: v.t as number, s: v.s, q: v.q });
    } else {
      if (v.s !== 0 && v.s !== 1) return null;
      out.push({ t: v.t as number, s: v.s });
    }
    last = v.t as number;
  }
  return out as DrillInputs;
}

/** The last input time, for the server's "was there time to play this" check. */
export const lastInputAt = (inputs: DrillInputs) => (inputs.length ? inputs[inputs.length - 1]!.t : 0);

export function drillScore(stat: DrillName, seed: number, tier: Tier, inputs: DrillInputs): number {
  switch (stat) {
    case 'shooting': return hedefScore(seed, tier, inputs as HedefShot[]);
    case 'passing': return pasScore(seed, tier, inputs as Tap[]);
    case 'pace': return isikScore(seed, tier, inputs as IsikTap[]);
    case 'stamina': return durScore(seed, tier, inputs as DurTap[]);
    case 'defense': return omuzScore(seed, tier, inputs as OmuzSlide[]);
  }
}

/** Tier 1 and 2 make the game harder as the stat grows. */
export function drillTier(statValue: number, cfg: TrainingConfig): Tier {
  return statValue >= cfg.drillTierFrom[1] ? 2 : statValue >= cfg.drillTierFrom[0] ? 1 : 0;
}

/**
 * The scores for 1, 2 and 3 stars. Hedef şut, ışık avı and dur kalk have their own keys, so a
 * live override written for the game each one replaced cannot apply to it.
 */
export const starScores = (stat: DrillName, cfg: TrainingConfig): [number, number, number] =>
  stat === 'shooting' ? cfg.hedefStars : stat === 'pace' ? cfg.isikStars : stat === 'stamina' ? cfg.durStars : cfg.drillStars[stat];
const badgeScores = (stat: DrillName, cfg: TrainingConfig): [number, number, number] =>
  stat === 'shooting' ? cfg.hedefBadges : stat === 'pace' ? cfg.isikBadges : stat === 'stamina' ? cfg.durBadges : cfg.drillBadges[stat];

export function drillStars(stat: DrillName, score: number, cfg: TrainingConfig): 0 | 1 | 2 | 3 {
  const [one, two, three] = starScores(stat, cfg);
  return score >= three ? 3 : score >= two ? 2 : score >= one ? 1 : 0;
}

/** Stars pay what the old grades paid: 3 stars perfect, 2 good, fewer a miss. */
export const starsGrade = (stars: number): DrillGrade => (stars >= 3 ? 'perfect' : stars === 2 ? 'good' : 'miss');

/**
 * Kerem's best at this drill, the friendly target on the result screen: the
 * 2-star score at level 0, growing to the 3-star score by level 20.
 */
export function keremRecord(stat: DrillName, level: number, cfg: TrainingConfig): number {
  const [, two, three] = starScores(stat, cfg);
  return two + Math.trunc(((three - two) * Math.min(Math.max(level, 0), 20)) / 20);
}

/**
 * The coach's drill of the day (decision 3A/9A): the same for everyone on a day, on
 * the app and the server. 3 stars on it ready the player for today's mahalle match
 * and, at a club, add coach trust once.
 */
export const dailyDrill = (day: string): StatName => STAT_NAMES[rng(`gunun-talimi:${day}`)(STAT_NAMES.length)]!;

/** The drill of the week (`week`: its Monday, YYYY-MM-DD): the mahalle's weekly record race. Only for show. */
export const weeklyDrill = (week: string): DrillName => DRILL_NAMES[rng(`haftanin-antrenmani:${week}`)(DRILL_NAMES.length)]!;

/** Usta badge a best score has earned: 0 none, 1 bronze, 2 silver, 3 gold. Only for show. */
export function drillBadge(drill: DrillName, best: number | null | undefined, cfg: TrainingConfig): 0 | 1 | 2 | 3 {
  return badgeScores(drill, cfg).filter((at) => (best ?? -1) >= at).length as 0 | 1 | 2 | 3;
}
