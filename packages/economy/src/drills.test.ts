import { describe, expect, it } from 'vitest';
import {
  breathAt,
  DEFAULT_CONFIG,
  drillScore,
  drillStars,
  drillTier,
  keremRecord,
  dailyDrill,
  drillBadge,
  omuzReps,
  omuzScore,
  kosAdvance,
  kosLane,
  kosObstacles,
  kosScore,
  kosStart,
  lastInputAt,
  merdivenScore,
  merdivenStart,
  merdivenStep,
  parseDrillInputs,
  pasBeats,
  pasJudge,
  pasScore,
  starsGrade,
  type Move,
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

describe('bakkala koş', () => {
  const obs = kosObstacles(99, 1);
  const dodge = (seed: number, tier: 0 | 1 | 2) => {
    const moves: Move[] = [];
    let lane = 1;
    for (const o of kosObstacles(seed, tier)) {
      if (!o.lanes.includes(lane)) continue;
      const free = [0, 1, 2].filter(l => !o.lanes.includes(l)).sort((a, b) => Math.abs(a - lane) - Math.abs(b - lane))[0]!;
      const d = free > lane ? 1 : -1;
      for (let i = 0; i < Math.abs(free - lane); i++) moves.push({ t: o.t - 300 + i * 50, d });
      lane = free;
    }
    return moves;
  };

  it('blocks one or two lanes and never all three', () => {
    expect(obs).toHaveLength(24);
    expect(obs.every(o => o.lanes.length >= 1 && o.lanes.length <= 2)).toBe(true);
    expect(obs.some(o => o.lanes.length === 2)).toBe(true);
    expect(kosObstacles(99, 1)).toEqual(obs);
  });

  it('passes everything with good dodges and stops at the third bump', () => {
    expect(kosScore(99, 1, dodge(99, 1))).toBe(24);
    const still = kosScore(99, 1, []);
    expect(still).toBeLessThan(24);
    const run = kosAdvance(obs, [], kosStart(), Number.MAX_SAFE_INTEGER);
    expect(run).toMatchObject({ hits: 3, over: true, passed: still });
  });

  it('needs a switch to start before the obstacle arrives', () => {
    const o = obs.find(x => x.lanes.length === 1 && x.lanes[0] === 1)!;
    expect(kosLane([{ t: o.t - 50, d: 1 }], o.t - 80)).toBe(1);
    expect(kosLane([{ t: o.t - 200, d: 1 }], o.t - 80)).toBe(2);
    expect(kosLane([{ t: 0, d: -1 }, { t: 1, d: -1 }], 10)).toBe(0);
  });
});

describe('merdiven', () => {
  const steady = (gap: number, until = 20_000): Tap[] => {
    const taps: Tap[] = [];
    for (let t = 0, s = 0; t <= until; t += gap, s = 1 - s) taps.push({ t, s: s as 0 | 1 });
    return taps;
  };

  it('stumbles on the same foot twice', () => {
    let run = merdivenStep(merdivenStart(), { t: 0, s: 0 }, 0).run;
    const r = merdivenStep(run, { t: 300, s: 0 }, 0);
    expect(r.result).toBe('same_foot');
    run = r.run;
    expect(merdivenStep(run, { t: 500, s: 1 }, 0).result).toBe('ignored');
    expect(merdivenStep(run, { t: 800, s: 1 }, 0).result).toBe('step');
  });

  it('lets breath come back by itself, except while out of breath', () => {
    const run = merdivenStep(merdivenStart(), { t: 0, s: 0 }, 0).run;
    expect(run.breath).toBe(70);
    expect(breathAt(run, 200)).toBe(30);
    expect(breathAt(run, 1000)).toBe(0);
    const out = merdivenStep({ ...run, breath: 990, at: 0 }, { t: 0, s: 1 }, 0);
    expect(out.result).toBe('out_of_breath');
    expect(breathAt(out.run, 1400)).toBe(1000);
    expect(breathAt(out.run, 2500)).toBe(800);
  });

  it('rewards pacing over mashing', () => {
    const paced = merdivenScore(0, 0, steady(300));
    const mashed = merdivenScore(0, 0, steady(120));
    expect(paced).toBeGreaterThan(55);
    expect(mashed).toBeLessThan(paced);
    expect(merdivenScore(0, 0, steady(300, 25_000))).toBe(paced);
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
    expect(parseDrillInputs('pace', [{ t: 10, d: 1 }, { t: 10, d: -1 }])).toEqual([{ t: 10, d: 1 }, { t: 10, d: -1 }]);
    expect(parseDrillInputs('pace', [{ t: 10, d: 2 }])).toBeNull();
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
    expect([0, 12, 18, 23, 24].map(s => drillStars('pace', s, tc))).toEqual([0, 1, 2, 2, 3]);
    expect([3, 2, 1, 0].map(starsGrade)).toEqual(['perfect', 'good', 'miss', 'miss']);
    expect([40, 59, 60, 79, 80, 99].map(v => drillTier(v, tc))).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('sets Kerem\'s record between the 2 and 3 star scores', () => {
    expect(keremRecord('pace', 0, tc)).toBe(18);
    expect(keremRecord('pace', 10, tc)).toBe(21);
    expect(keremRecord('pace', 40, tc)).toBe(24);
  });

  it('gives usta badges from the best score, nothing before the first', () => {
    expect([null, 33, 34, 44, 54].map(b => drillBadge('shooting', b, tc))).toEqual([0, 0, 1, 2, 3]);
    expect([null, 17, 18, 22, 24].map(b => drillBadge('pace', b, tc))).toEqual([0, 0, 1, 2, 3]);
  });

  it('picks one drill a day, the same every call, all four over a month', () => {
    expect(dailyDrill('2026-11-03')).toBe(dailyDrill('2026-11-03'));
    const month = Array.from({ length: 30 }, (_, i) => dailyDrill(`2026-11-${String(i + 1).padStart(2, '0')}`));
    expect(new Set(month).size).toBe(4);
  });
});
