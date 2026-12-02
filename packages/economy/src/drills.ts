import type { TrainingConfig } from './config.ts';
import { rng } from './random.ts';
import { STAT_NAMES, type DrillGrade, type StatName } from './training.ts';

// Burak abi's mini games, one per stat (antrenman doc, decision 1A): hedef şut
// (shooting, on the 3D pitch; it replaced teneke devirme), duvar pası (passing),
// bakkala koş (pace) and merdiven (stamina).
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
// Bakkala koş: run down the mahalle in three lanes and dodge what comes (crates,
// a cat, a parked bike). A switch takes KOS_SWITCH_MS, so it has to start that
// early. The third bump ends the run; the score is how many were passed.
// ---------------------------------------------------------------------------

export const KOS_OBSTACLES = 24;
export const KOS_FIRST = 1800;
export const KOS_SWITCH_MS = 80;
export const KOS_LIVES = 3;
export const KOS_LANES = 3;

export interface Obstacle { t: number; /** Blocked lanes, 0..2. */ lanes: number[]; /** Which picture, 0..3. */ look: number }
export interface Move { t: number; d: -1 | 1 }
export interface KosRun { lane: number; passed: number; hits: number; /** Index of the next obstacle. */ next: number; over: boolean }

export function kosObstacles(seed: number, tier: Tier): Obstacle[] {
  const next = rng(`kos:${seed}`);
  const out: Obstacle[] = [];
  for (let j = 0; j < KOS_OBSTACLES; j++) {
    const t = KOS_FIRST + j * (800 - 100 * tier) + (tier > 0 ? next(161) - 80 : 0);
    let lanes: number[];
    if (next(100) < 25 + 10 * tier) {
      const free = next(3);
      lanes = [0, 1, 2].filter(l => l !== free);
    } else {
      lanes = [next(3)];
    }
    out.push({ t, lanes, look: next(4) });
  }
  return out;
}

export const kosStart = (): KosRun => ({ lane: 1, passed: 0, hits: 0, next: 0, over: false });

/** Lane after the moves made up to time t (the starting lane is the middle one). */
export function kosLane(moves: readonly Move[], t: number): number {
  let lane = 1;
  for (const m of moves) {
    if (m.t > t) break;
    lane = Math.max(0, Math.min(KOS_LANES - 1, lane + m.d));
  }
  return lane;
}

/** Resolves every obstacle that has arrived by time `now`. */
export function kosAdvance(obstacles: readonly Obstacle[], moves: readonly Move[], run: KosRun, now: number): KosRun {
  let { passed, hits, next, over } = run;
  while (!over && next < obstacles.length && obstacles[next]!.t <= now) {
    const o = obstacles[next]!;
    if (o.lanes.includes(kosLane(moves, o.t - KOS_SWITCH_MS))) hits++; else passed++;
    next++;
    if (hits >= KOS_LIVES || next >= obstacles.length) over = true;
  }
  return { lane: kosLane(moves, now), passed, hits, next, over };
}

export function kosScore(seed: number, tier: Tier, moves: readonly Move[]): number {
  const obstacles = kosObstacles(seed, tier);
  return kosAdvance(obstacles, moves, kosStart(), Number.MAX_SAFE_INTEGER).passed;
}

// ---------------------------------------------------------------------------
// Merdiven: climb the stairs for 20 seconds with alternating feet. Every step adds
// breath load, which comes back down by itself. The same foot twice is a short
// stumble; a full breath bar stops the player for a while, without recovery.
// ---------------------------------------------------------------------------

export const MERDIVEN_MS = 20_000;
export const BREATH_MAX = 1000;
export const MERDIVEN_SAME_FOOT_MS = 400;
export const MERDIVEN_OUT_OF_BREATH_MS = 1500;
const STEP_LOAD = [70, 72, 74] as const;

export interface MerdivenRun {
  steps: number; breath: number;
  /** Time breath was last brought up to date. */
  at: number;
  /** The last foot, or −1 after a stumble. */
  foot: -1 | 0 | 1;
  /** No steps before this time, and no recovery before `pausedUntil`. */
  stumbleUntil: number; pausedUntil: number;
}
export type StepResult = 'step' | 'same_foot' | 'out_of_breath' | 'ignored';

export const merdivenStart = (): MerdivenRun => ({ steps: 0, breath: 0, at: 0, foot: -1, stumbleUntil: 0, pausedUntil: 0 });
export const stepLoad = (tier: Tier) => STEP_LOAD[tier];

/** Breath at time t (for the bar): it falls by 1 every 5 ms, except while out of breath. */
export function breathAt(run: MerdivenRun, t: number): number {
  const from = Math.max(run.at, run.pausedUntil);
  return t <= from ? run.breath : Math.max(0, run.breath - Math.trunc((t - from) / 5));
}

export function merdivenStep(run: MerdivenRun, tap: Tap, tier: Tier): { run: MerdivenRun; result: StepResult } {
  if (tap.t > MERDIVEN_MS) return { run, result: 'ignored' };
  const breath = breathAt(run, tap.t);
  const r: MerdivenRun = { ...run, breath, at: Math.max(run.at, tap.t) };
  if (tap.t < run.stumbleUntil) return { run: r, result: 'ignored' };
  if (tap.s === run.foot) return { run: { ...r, foot: -1, stumbleUntil: tap.t + MERDIVEN_SAME_FOOT_MS }, result: 'same_foot' };
  const load = breath + STEP_LOAD[tier];
  if (load >= BREATH_MAX) {
    const until = tap.t + MERDIVEN_OUT_OF_BREATH_MS;
    return { run: { ...r, steps: r.steps + 1, breath: BREATH_MAX, foot: -1, stumbleUntil: until, pausedUntil: until }, result: 'out_of_breath' };
  }
  return { run: { ...r, steps: r.steps + 1, breath: load, foot: tap.s }, result: 'step' };
}

export function merdivenScore(_seed: number, tier: Tier, taps: readonly Tap[]): number {
  let run = merdivenStart();
  for (const tap of taps) run = merdivenStep(run, tap, tier).run;
  return run.steps;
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

export type DrillInputs = HedefShot[] | Tap[] | Move[] | OmuzSlide[];

const MAX_INPUTS: Record<DrillName, number> = { shooting: HEDEF_BALLS, passing: PAS_BEATS + 8, pace: 200, stamina: 400, defense: OMUZ_REPS };
const LAST_T: Record<DrillName, number> = { shooting: 180_000, passing: 40_000, pace: 30_000, stamina: MERDIVEN_MS + 2000, defense: 120_000 };

const int = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/**
 * Checks the shape of the inputs the app sent for a drill. Times must not go
 * backwards (and shots come one after another). Null when anything is off.
 */
export function parseDrillInputs(stat: DrillName, raw: unknown): DrillInputs | null {
  if (!Array.isArray(raw) || raw.length > MAX_INPUTS[stat]) return null;
  let last = -1;
  const out: (HedefShot | Tap | Move | OmuzSlide)[] = [];
  for (const v of raw as Record<string, unknown>[]) {
    if (typeof v !== 'object' || v === null || !int(v.t, 0, LAST_T[stat]) || (v.t as number) < last) return null;
    if (stat === 'shooting') {
      if ((v.t as number) === last || !int(v.x, -1000, 1000) || !int(v.y, 0, 1000) || !int(v.p, 0, 1000)) return null;
      out.push({ x: v.x, y: v.y, p: v.p, t: v.t as number });
    } else if (stat === 'pace') {
      if (v.d !== -1 && v.d !== 1) return null;
      out.push({ t: v.t as number, d: v.d });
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
    case 'pace': return kosScore(seed, tier, inputs as Move[]);
    case 'stamina': return merdivenScore(seed, tier, inputs as Tap[]);
    case 'defense': return omuzScore(seed, tier, inputs as OmuzSlide[]);
  }
}

/** Tier 1 and 2 make the game harder as the stat grows. */
export function drillTier(statValue: number, cfg: TrainingConfig): Tier {
  return statValue >= cfg.drillTierFrom[1] ? 2 : statValue >= cfg.drillTierFrom[0] ? 1 : 0;
}

/** The scores for 1, 2 and 3 stars. Hedef şut has its own key, so a live override written for teneke cannot apply to it. */
export const starScores = (stat: DrillName, cfg: TrainingConfig): [number, number, number] => (stat === 'shooting' ? cfg.hedefStars : cfg.drillStars[stat]);
const badgeScores = (stat: DrillName, cfg: TrainingConfig): [number, number, number] => (stat === 'shooting' ? cfg.hedefBadges : cfg.drillBadges[stat]);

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
