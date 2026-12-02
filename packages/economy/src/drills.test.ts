import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  drillScore,
  drillStars,
  drillTier,
  keremRecord,
  dailyDrill,
  drillBadge,
  omuzReps,
  omuzScore,
  lastInputAt,
  parseDrillInputs,
  pasBeats,
  pasJudge,
  pasScore,
  starsGrade,
  type Tap,
  HEDEF_BALL,
  hedefOver,
  hedefScore,
  hedefShoot,
  hedefStart,
  hedefTouches,
  hedefX,
  omuzJudge,
  type HedefShot,
  type HedefState,
  DUR_BACK,
  DUR_LIVES,
  DUR_MS,
  DUR_RAMP,
  DUR_V0,
  DUR_VMAX,
  ISIK_FAST,
  ISIK_LOCK,
  ISIK_MS,
  ISIK_PODS,
  durAt,
  durDist,
  durGrace,
  durPhases,
  durScore,
  durSignal,
  isikAdvance,
  isikMult,
  isikScore,
  isikStart,
  isikTap,
  type DurTap,
  type IsikLight,
  type IsikTap,
} from './index.ts';

const tc = DEFAULT_CONFIG.training;

describe('hedef şut', () => {
  const start = hedefStart(42, 0);
  /** A clean shot at target i of a state. */
  const at = (st: HedefState, i: number, t: number, p = 750): HedefShot => ({ x: hedefX(st.targets[i]!, t), y: st.targets[i]!.y, p, t });
  /** Plays shots chosen from the live state; returns every hit and the last state. */
  const play = (pick: (st: HedefState, n: number) => HedefShot, tier: 0 | 1 | 2 = 0) => {
    let st = hedefStart(42, tier); const shots: HedefShot[] = [], hits = [];
    for (let n = 0; !hedefOver(st); n++) { const shot = pick(st, n); shots.push(shot); const r = hedefShoot(42, tier, st, shot); st = r.state; hits.push(r.hit); }
    return { st, shots, hits };
  };

  it('hangs the same two targets for the same seed, in different cells', () => {
    expect(hedefStart(42, 0)).toEqual(start);
    expect(hedefStart(43, 0)).not.toEqual(start);
    expect(start.targets).toHaveLength(2);
    expect(start.targets[0]!.cell).not.toBe(start.targets[1]!.cell);
    expect(hedefStart(42, 2).targets[0]!.r).toBeLessThan(start.targets[0]!.r);
  });

  it('multiplies hits in a row up to ×4 and turns new targets gold from the third', () => {
    const { st, shots, hits } = play((s, n) => at(s, 0, 1000 * (n + 1)));
    expect(hits.slice(0, 4).map(h => h.points)).toEqual([1, 2, 3, 4]);
    expect(hits.every(h => h.hit === 0)).toBe(true);
    // Always the older target: the first gold one (hung after hit 3) is reached on ball 5.
    expect(hits.map(h => h.gold)).toEqual([false, false, false, false, true, true, true, true, true, true]);
    expect(st.score).toBe(1 + 2 + 3 + 4 + 6 * 8);
    expect(hedefScore(42, 0, shots)).toBe(st.score);
    expect(hedefScore(42, 0, [...shots, shots[0]!])).toBe(st.score);
  });

  it('never hangs the new target in the cell that was just hit or one that is taken', () => {
    let st = start;
    for (let n = 0; n < 10; n++) {
      const cell = st.targets[0]!.cell, other = st.targets[1]!.cell;
      st = hedefShoot(42, 0, st, at(st, 0, 500 * (n + 1))).state;
      expect(st.targets[1]!.cell).not.toBe(cell);
      expect(st.targets[1]!.cell).not.toBe(other);
    }
  });

  it('ends the combo and the gold on a miss', () => {
    let st = start;
    for (let n = 0; n < 3; n++) st = hedefShoot(42, 0, st, at(st, 0, 1000 * (n + 1))).state;
    expect(st.combo).toBe(3);
    expect(st.targets.some(tg => tg.gold)).toBe(true);
    const miss = hedefShoot(42, 0, st, { x: 0, y: 0, p: 750, t: 9000 });
    expect(miss.hit).toMatchObject({ hit: null, points: 0, outcome: 'goal' });
    expect(miss.state.combo).toBe(0);
    expect(miss.state.targets.some(tg => tg.gold)).toBe(false);
    expect(hedefShoot(42, 0, miss.state, at(miss.state, 0, 9500)).hit.points).toBe(1);
  });

  it('sends a hard stroke over the bar and drops a soft one short', () => {
    const top = { ...start, targets: [{ ...start.targets[0]!, y: 800, x: 0, amp: 0 }, start.targets[1]!] };
    expect(hedefShoot(42, 0, top, { x: 0, y: 800, p: 1000, t: 1 }).hit).toMatchObject({ outcome: 'over', hit: null, power: 'off' });
    expect(hedefShoot(42, 0, top, { x: 0, y: 800, p: 300, t: 1 }).hit).toMatchObject({ outcome: 'goal', hit: null, y: 350 });
    expect(hedefShoot(42, 0, top, { x: 0, y: 800, p: 800, t: 1 }).hit).toMatchObject({ hit: 0, power: 'perfect' });
    expect(hedefShoot(42, 0, top, { x: 0, y: 800, p: 880, t: 1 }).hit).toMatchObject({ hit: 0, power: 'timed' });
  });

  it('counts a ball that touches the target, as it is drawn: the ball has a size', () => {
    const tg = { ...start.targets[0]!, x: 0, y: 500, amp: 0 };
    const st = { ...start, targets: [tg, { ...start.targets[1]!, x: 700, y: 290 }] };
    const edge = tg.r + HEDEF_BALL;
    expect(hedefShoot(42, 0, st, { x: edge, y: 500, p: 750, t: 1 }).hit.hit).toBe(0);
    expect(hedefShoot(42, 0, st, { x: -edge, y: 500, p: 750, t: 1 }).hit.hit).toBe(0);
    expect(hedefShoot(42, 0, st, { x: edge + 1, y: 500, p: 750, t: 1 }).hit.hit).toBeNull();
    // Up and down a goal unit is shorter (the goal is 5 m by 2.2 m), so the same reach is more units.
    const up = Math.floor((edge * 25) / 22);
    expect(hedefShoot(42, 0, st, { x: 0, y: 500 + up, p: 750, t: 1 }).hit.hit).toBe(0);
    expect(hedefShoot(42, 0, st, { x: 0, y: 500 + up + 1, p: 750, t: 1 }).hit.hit).toBeNull();
    // "Just by" for the screen: within the slack, and never a ball that hit.
    expect(hedefTouches(tg, edge + 1, 500, 1)).toBe(false);
    expect(hedefTouches(tg, edge + 1, 500, 1, 2 * HEDEF_BALL)).toBe(true);
    expect(hedefTouches(tg, edge + 2 * HEDEF_BALL + 1, 500, 1, 2 * HEDEF_BALL)).toBe(false);
  });

  it('reports the point a ball that went in is drawn at: a whole ball inside the frame', () => {
    const corner = hedefShoot(42, 0, start, { x: 1000, y: 1000, p: 750, t: 1 }).hit;
    expect(corner).toMatchObject({ outcome: 'goal', x: 932, y: 922 });
    expect(hedefShoot(42, 0, start, { x: -1000, y: 0, p: 750, t: 1 }).hit).toMatchObject({ outcome: 'goal', x: -932, y: 55 });
    // Out is out, where it went.
    expect(hedefShoot(42, 0, start, { x: 1001, y: 500, p: 750, t: 1 }).hit).toMatchObject({ outcome: 'wide', x: 1001, hit: null });
    // A target against the post is hit by the ball as it is drawn there.
    const tg = { ...start.targets[0]!, x: 800, y: 500, r: 100, amp: 0 };
    const st = { ...start, targets: [tg, { ...start.targets[1]!, x: -700, y: 290 }] };
    expect(hedefShoot(42, 0, st, { x: 1000, y: 500, p: 750, t: 1 }).hit).toMatchObject({ x: 932, hit: 0 });
  });

  it('makes late targets smaller and lets them swing, sooner at a higher tier', () => {
    const late = play((s, n) => at(s, 0, 1000 * (n + 1))).st;
    expect(late.targets.every(tg => tg.r < start.targets[0]!.r && tg.amp > 0)).toBe(true);
    const tg = late.targets[0]!;
    const xs = [0, 400, 800, 1300, 2000].map(t => hedefX(tg, t));
    expect(new Set(xs).size).toBeGreaterThan(1);
    expect(xs.every(x => Math.abs(x - tg.x) <= tg.amp)).toBe(true);
    expect(hedefX(tg, 0)).toBe(hedefX(tg, 2600));
    // A shot at where the target hung a moment ago misses it.
    const st = late.targets[0]!.amp ? late : start;
    expect(hedefStart(42, 2).targets.every(x => x.amp === 0)).toBe(true);
    expect(st.targets[0]!.amp).toBeGreaterThan(0);
  });
});

describe('duvar pası', () => {
  const beats = pasBeats(7, 0);
  const perfect: Tap[] = beats.map(b => ({ t: b.t, s: b.s }));

  it('speeds up and stays the same for a seed', () => {
    expect(beats).toHaveLength(24);
    expect(beats[0]!.t).toBe(1500);
    expect(beats[1]!.t - beats[0]!.t).toBe(1100);
    expect(beats[23]!.t - beats[22]!.t).toBeLessThan(600);
    expect(pasBeats(7, 0)).toEqual(beats);
  });

  it('scores perfect passes with the growing multiplier', () => {
    expect(pasScore(7, 0, perfect)).toBe(2 * 6 * (1 + 2 + 3 + 4));
    expect(pasJudge(beats[0]!, { t: beats[0]!.t + 110, s: beats[0]!.s }, 0)).toBe('good');
    expect(pasJudge(beats[0]!, { t: beats[0]!.t + 110, s: beats[0]!.s }, 2)).toBe('miss');
  });

  it('ends at the first miss, wrong side or a beat left alone', () => {
    const wrong = perfect.map((tap, i) => (i === 3 ? { ...tap, s: (1 - tap.s) as 0 | 1 } : tap));
    expect(pasScore(7, 0, wrong)).toBe(6);
    expect(pasScore(7, 0, perfect.slice(0, 2))).toBe(4);
    expect(pasScore(7, 0, [])).toBe(0);
  });
});

describe('ışık avı', () => {
  /** Taps every lamp `react` ms after it comes on. */
  const chase = (seed: number, tier: 0 | 1 | 2, react: number): IsikTap[] => {
    const taps: IsikTap[] = [];
    for (let run = isikStart(seed, tier); run.light && run.light.on + react <= ISIK_MS;) {
      const tap = { t: run.light.on + react, i: run.light.pod };
      taps.push(tap); run = isikTap(seed, tier, run, tap).run;
    }
    return taps;
  };

  /** Every lamp of a round in which each one is tapped after 300 ms. */
  const lights = (seed: number, tier: 0 | 1 | 2) => {
    const out: IsikLight[] = [];
    for (let run = isikStart(seed, tier); run.light && run.light.on + 300 <= ISIK_MS; run = isikTap(seed, tier, run, { t: run.light.on + 300, i: run.light.pod }).run) out.push(run.light);
    return out;
  };

  it('lights the same lamps for the same seed, never the same one twice in a row', () => {
    const pods = (seed: number) => lights(seed, 1).map(l => l.pod);
    expect(pods(7)).toEqual(pods(7));
    expect(pods(8)).not.toEqual(pods(7));
    expect(pods(7).every((p, i, a) => p >= 0 && p < ISIK_PODS && p !== a[i - 1])).toBe(true);
  });

  it('pays double for a quick tap and multiplies hits in a row', () => {
    let run = isikStart(7, 0);
    const first = isikTap(7, 0, run, { t: run.light!.on + ISIK_FAST, i: run.light!.pod });
    expect(first).toMatchObject({ result: 'fast', points: 2 });
    const slow = isikTap(7, 0, run, { t: run.light!.on + ISIK_FAST + 1, i: run.light!.pod });
    expect(slow).toMatchObject({ result: 'hit', points: 1 });
    run = first.run;
    expect(run.light!.on).toBeGreaterThan(first.run.light!.on - 1);
    expect([0, 4, 5, 9, 10, 40].map(isikMult)).toEqual([1, 1, 2, 2, 3, 3]);
    expect(isikScore(7, 0, chase(7, 0, 300))).toBeGreaterThan(isikScore(7, 0, chase(7, 0, 600)) * 2);
  });

  it('ends the run of hits on a wrong lamp and locks the lamps for a moment', () => {
    let run = isikStart(7, 0);
    for (let n = 0; n < 6; n++) run = isikTap(7, 0, run, { t: run.light!.on + 300, i: run.light!.pod }).run;
    expect(run.streak).toBe(6);
    const l = run.light!, wrong = isikTap(7, 0, run, { t: l.on + 300, i: (l.pod + 1) % ISIK_PODS });
    expect(wrong.result === 'wrong' || wrong.result === 'decoy').toBe(true);
    expect(wrong.run).toMatchObject({ streak: 0, lockUntil: l.on + 300 + ISIK_LOCK, score: run.score });
    expect(isikTap(7, 0, wrong.run, { t: l.on + 400, i: l.pod }).result).toBe('ignored');
    expect(isikTap(7, 0, wrong.run, { t: l.on + 300 + ISIK_LOCK, i: l.pod })).toMatchObject({ result: 'hit', points: 1 });
    // a tap sooner than anyone can react was a guess
    expect(isikTap(7, 0, run, { t: l.on + 50, i: l.pod }).result).toBe('wrong');
  });

  it('puts a lamp out when its time is up, and that ends the run of hits too', () => {
    let run = isikStart(7, 0);
    run = isikTap(7, 0, run, { t: run.light!.on + 300, i: run.light!.pod }).run;
    const l = run.light!, r = isikAdvance(7, 0, run, l.on + l.life);
    expect(r.expired).toBe(1);
    expect(r.run.streak).toBe(0);
    expect(r.run.light!.k).toBe(l.k + 1);
    expect(isikAdvance(7, 0, run, l.on + l.life - 1).expired).toBe(0);
    expect(isikAdvance(7, 0, isikStart(7, 0), ISIK_MS * 2).run.light).toBeNull();
    expect(isikScore(7, 0, [])).toBe(0);
  });

  it('lights red lamps and gold ones later in the round, sooner at a higher tier', () => {
    const t0 = lights(11, 0), t2 = lights(11, 2);
    expect(t0.some(l => l.decoy >= 0) && t0.some(l => l.gold)).toBe(true);
    expect(t0.every(l => l.decoy !== l.pod)).toBe(true);
    expect(t0.findIndex(l => l.decoy >= 0)).toBeGreaterThanOrEqual(10);
    expect(t2.findIndex(l => l.decoy >= 0)).toBeLessThan(10);
    expect(t2[0]!.life).toBeLessThan(t0[0]!.life);
    const gold = t0.find(l => l.gold)!, decoy = t0.find(l => l.decoy >= 0)!;
    expect(gold.life).toBeLessThan(t0[gold.k - 1]!.gold ? Infinity : t0[gold.k - 1]!.life);
    expect(isikTap(11, 0, { light: decoy, streak: 3, score: 0, hits: 0, lockUntil: 0 }, { t: decoy.on + 300, i: decoy.decoy }).result).toBe('decoy');
    expect(isikTap(11, 0, { light: gold, streak: 0, score: 0, hits: 0, lockUntil: 0 }, { t: gold.on + 300, i: gold.pod }).points).toBe(4);
  });
});

describe('dur kalk', () => {
  const ph = durPhases(9, 0);
  /** Presses `late` ms into every green and lets go `early` ms before its red. */
  const runner = (seed: number, tier: 0 | 1 | 2, late: number, early: number): DurTap[] =>
    durPhases(seed, tier).flatMap(p => [{ t: p.green + late, s: 1 as const }, ...(p.red - early < DUR_MS ? [{ t: p.red - early, s: 0 as const }] : [])]);

  it('has the same running time in every round and ends on a green', () => {
    expect(durPhases(9, 0)).toEqual(ph);
    expect(durPhases(10, 0)).not.toEqual(ph);
    for (const seed of [1, 2, 3]) for (const tier of [0, 1, 2] as const) {
      const p = durPhases(seed, tier);
      expect(p).toHaveLength(7);
      expect(p[p.length - 1]).toMatchObject({ red: DUR_MS, end: DUR_MS });
      expect(p.reduce((n, x) => n + x.red - x.green, 0)).toBe(17_500);
      expect(p.every(x => x.green < x.amber && x.amber < x.red && x.red <= x.end)).toBe(true);
    }
    expect(durSignal(ph, ph[0]!.amber - 1).light).toBe('green');
    expect(durSignal(ph, ph[0]!.amber)).toEqual({ light: 'amber', left: 1000 });
    expect(durSignal(ph, ph[0]!.red).light).toBe('red');
    expect(durSignal(ph, ph[1]!.green).light).toBe('green');
  });

  it('picks up speed through a hold, so one long hold beats two short ones', () => {
    expect(durDist(0)).toBe(0);
    expect(durDist(DUR_RAMP)).toBe(Math.trunc(((DUR_V0 + DUR_VMAX) / 2) * DUR_RAMP / 1000));
    expect(durDist(DUR_RAMP + 1000) - durDist(DUR_RAMP)).toBe(DUR_VMAX);
    expect(durDist(1600)).toBeGreaterThan(2 * durDist(800));
    const mid = durAt(ph, 0, [{ t: 100, s: 1 }], 100 + DUR_RAMP / 2);
    expect(mid).toMatchObject({ running: true, speed: (DUR_V0 + DUR_VMAX) / 2, lives: DUR_LIVES, dist: durDist(DUR_RAMP / 2) });
  });

  it('catches a hold that runs on into the red, and a start before the green', () => {
    const p = ph[0]!, g = durGrace(0);
    // let go within the step it takes to stop: fine, and the red itself adds no ground
    const ok = durAt(ph, 0, [{ t: 0, s: 1 }, { t: p.red + g, s: 0 }], p.end);
    expect(ok).toMatchObject({ lives: DUR_LIVES, caught: [], dist: durDist(p.red) });
    const late = durAt(ph, 0, [{ t: 0, s: 1 }, { t: p.red + g + 1, s: 0 }], p.end);
    expect(late).toMatchObject({ lives: DUR_LIVES - 1, caught: [p.red + g], dist: durDist(p.red) - DUR_BACK, running: false });
    // the hold that was caught is over: holding on into the next green moves nothing
    const stuck = durAt(ph, 0, [{ t: 0, s: 1 }], ph[1]!.green + 1000);
    expect(stuck).toMatchObject({ lives: DUR_LIVES - 1, running: false, speed: 0, dist: late.dist });
    const early = durAt(ph, 0, [{ t: p.end - 50, s: 1 }], p.end + 500);
    expect(early).toMatchObject({ lives: DUR_LIVES - 1, caught: [p.end - 50], dist: 0 });
    expect(durGrace(2)).toBeLessThan(g);
  });

  it('ends the round at the third catch', () => {
    const taps: DurTap[] = ph.slice(0, 4).flatMap(p => [{ t: p.green + 10, s: 1 as const }, { t: p.end - 1, s: 0 as const }]);
    const r = durAt(ph, 0, taps, DUR_MS);
    expect(r).toMatchObject({ lives: 0, over: true });
    expect(r.caught).toHaveLength(3);
    expect(durScore(9, 0, taps)).toBe(Math.trunc(r.dist / 1000));
  });

  it('rewards a late release and a quick start', () => {
    const brave = durScore(9, 1, runner(9, 1, 250, 30)), timid = durScore(9, 1, runner(9, 1, 450, 500));
    expect(brave).toBeGreaterThan(95);
    expect(timid).toBeLessThan(brave - 20);
    expect(durScore(9, 1, [])).toBe(0);
    // never letting go is three catches
    expect(durAt(durPhases(9, 1), 1, [{ t: 0, s: 1 }, { t: 5000, s: 0 }, { t: 5001, s: 1 }], DUR_MS).lives).toBeLessThan(DUR_LIVES);
  });
});

describe('omuz oku', () => {
  const reps = omuzReps(5, 0);

  it('scores 2 for a perfect read, 1 for a good one, and goes on after a miss', () => {
    expect(omuzScore(5, 0, reps.map(r => ({ t: r.t, s: r.s, q: 750 })))).toBe(10);
    expect(omuzScore(5, 0, reps.map(r => ({ t: r.t, s: r.s, q: 880 })))).toBe(5);
    const wrongFirst = reps.map((r, i) => ({ t: r.t, s: (i === 0 ? 1 - r.s : r.s) as 0 | 1, q: 750 }));
    expect(omuzScore(5, 0, wrongFirst)).toBe(8);
    // A run that was never answered is sent as q 0; runs that were not played are missing.
    expect(omuzScore(5, 0, [{ t: 1, s: reps[0]!.s, q: 0 }, { t: 2, s: reps[1]!.s, q: 750 }])).toBe(2);
  });

  it('narrows the window at a higher tier', () => {
    const rep = reps[0]!;
    expect(omuzJudge(rep, { t: 1, s: rep.s, q: 890 }, 0)).toBe('good');
    expect(omuzJudge(rep, { t: 1, s: rep.s, q: 890 }, 2)).toBe('miss');
    expect(omuzJudge(rep, undefined, 0)).toBe('miss');
  });
});

describe('drill inputs and stars', () => {
  it('accepts only well-formed inputs in time order', () => {
    expect(parseDrillInputs('shooting', [{ x: 0, y: 300, p: 750, t: 1000 }])).toEqual([{ x: 0, y: 300, p: 750, t: 1000 }]);
    expect(parseDrillInputs('shooting', [{ x: 0, y: 300, p: 750, t: 1000 }, { x: 0, y: 300, p: 750, t: 1000 }])).toBeNull();
    expect(parseDrillInputs('shooting', Array.from({ length: 11 }, (_, t) => ({ x: 0, y: 0, p: 0, t })))).toBeNull();
    expect(parseDrillInputs('shooting', [{ x: 0, y: 1001, p: 750, t: 1 }])).toBeNull();
    expect(parseDrillInputs('defense', [{ t: 10, s: 1, q: 700 }])).toEqual([{ t: 10, s: 1, q: 700 }]);
    expect(parseDrillInputs('defense', [{ t: 10, s: 1 }])).toBeNull();
    expect(parseDrillInputs('defense', Array.from({ length: 6 }, (_, t) => ({ t, s: 0, q: 0 })))).toBeNull();
    expect(parseDrillInputs('passing', [{ t: 10, s: 1 }, { t: 5, s: 0 }])).toBeNull();
    expect(parseDrillInputs('passing', [{ t: 10, s: 2 }])).toBeNull();
    expect(parseDrillInputs('pace', [{ t: 10, i: 0 }, { t: 10, i: 5 }])).toEqual([{ t: 10, i: 0 }, { t: 10, i: 5 }]);
    expect(parseDrillInputs('pace', [{ t: 10, i: 6 }])).toBeNull();
    expect(parseDrillInputs('pace', [{ t: 25_001, i: 1 }])).toBeNull();
    expect(parseDrillInputs('stamina', [{ t: 10, s: 1 }, { t: 900, s: 0 }])).toEqual([{ t: 10, s: 1 }, { t: 900, s: 0 }]);
    expect(parseDrillInputs('stamina', 'taps')).toBeNull();
    expect(parseDrillInputs('stamina', [{ t: 1.5, s: 0 }])).toBeNull();
    expect(lastInputAt([{ t: 4, s: 0 }, { t: 9, s: 1 }])).toBe(9);
  });

  it('scores every stat through one entry point', () => {
    const beats = pasBeats(5, 0);
    expect(drillScore('passing', 5, 0, beats.map(b => ({ t: b.t, s: b.s })))).toBe(120);
    expect(drillScore('stamina', 5, 0, [])).toBe(0);
  });

  it('turns scores into stars and stars into the old grades', () => {
    expect([0, 6, 16, 27, 28].map(s => drillStars('shooting', s, tc))).toEqual([0, 1, 2, 2, 3]);
    expect([0, 25, 60, 109, 110].map(s => drillStars('pace', s, tc))).toEqual([0, 1, 2, 2, 3]);
    expect([54, 55, 78, 93].map(s => drillStars('stamina', s, tc))).toEqual([0, 1, 2, 3]);
    expect([3, 2, 1, 0].map(starsGrade)).toEqual(['perfect', 'good', 'miss', 'miss']);
    expect([40, 59, 60, 79, 80, 99].map(v => drillTier(v, tc))).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('sets Kerem\'s record between the 2 and 3 star scores', () => {
    expect(keremRecord('pace', 0, tc)).toBe(60);
    expect(keremRecord('pace', 10, tc)).toBe(85);
    expect(keremRecord('pace', 40, tc)).toBe(110);
  });

  it('gives usta badges from the best score, nothing before the first', () => {
    expect([null, 33, 34, 44, 54].map(b => drillBadge('shooting', b, tc))).toEqual([0, 0, 1, 2, 3]);
    expect([null, 149, 150, 190, 230].map(b => drillBadge('pace', b, tc))).toEqual([0, 0, 1, 2, 3]);
    expect([96, 97, 101, 104].map(b => drillBadge('stamina', b, tc))).toEqual([0, 1, 2, 3]);
  });

  it('picks one drill a day, the same every call, all four over a month', () => {
    expect(dailyDrill('2026-11-03')).toBe(dailyDrill('2026-11-03'));
    const month = Array.from({ length: 30 }, (_, i) => dailyDrill(`2026-11-${String(i + 1).padStart(2, '0')}`));
    expect(new Set(month).size).toBe(4);
  });
});
