import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG } from './config.ts';
import { weekStart } from './kariyer.ts';
import { seriKey, trainStreak, yolKey, yolReached, yolView } from './yol.ts';

const tc = DEFAULT_CONFIG.training;
const run = (from: string, n: number, skip: number[] = []) => {
  const base = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => i).filter((i) => !skip.includes(i)).map((i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
};

describe('antrenman yolu', () => {
  it('weeks start on Monday', () => {
    expect(weekStart('2026-11-30')).toBe('2026-11-30');   // a Monday
    expect(weekStart('2026-12-06')).toBe('2026-11-30');   // the Sunday after
    expect(weekStart('2026-11-29')).toBe('2026-11-23');
  });

  it('stops open with the stars of the week and pay at most 150 coin a week with the streak', () => {
    expect(yolReached(9, tc)).toEqual([]);
    expect(yolReached(10, tc)).toEqual([0]);
    expect(yolReached(29, tc)).toEqual([0, 1]);
    expect(yolReached(45, tc)).toEqual([0, 1, 2]);
    expect(tc.yol.stops.reduce((s, x) => s + x.coin, 0) + tc.yol.streakCoin).toBe(150);
  });
});

describe('training streak', () => {
  it('counts consecutive days up to today, or up to yesterday while today is still open', () => {
    expect(trainStreak(run('2026-11-01', 5), '2026-11-05', 7)).toMatchObject({ days: 5, today: true, guard: null, milestones: [] });
    expect(trainStreak(run('2026-11-01', 5), '2026-11-06', 7)).toMatchObject({ days: 5, today: false });
    expect(trainStreak([], '2026-11-06', 7).days).toBe(0);
  });

  it('forgives one missed day a week and ends on two in a row', () => {
    // day index 3 missed: forgiven, 6 days trained
    expect(trainStreak(run('2026-11-01', 7, [3]), '2026-11-07', 7)).toMatchObject({ days: 6, guard: '2026-11-04' });
    // two missed days in a row: only the days after them count
    expect(trainStreak(run('2026-11-01', 7, [2, 3]), '2026-11-07', 7).days).toBe(3);
    // a second missed day within a week of the first ends it there
    expect(trainStreak(run('2026-11-01', 10, [3, 7]), '2026-11-10', 7).days).toBe(5);
    // a week apart both are forgiven
    expect(trainStreak(run('2026-11-01', 14, [2, 10]), '2026-11-14', 7).days).toBe(12);
    // yesterday missed, today not trained yet: the guard holds the streak for today
    expect(trainStreak(run('2026-11-01', 4), '2026-11-06', 7)).toMatchObject({ days: 4, today: false, guard: '2026-11-05' });
    expect(trainStreak(run('2026-11-01', 4), '2026-11-07', 7).days).toBe(0);
  });

  it('names the day of every seventh day, and a forgiven day does not move the ones before it', () => {
    expect(trainStreak(run('2026-11-01', 15), '2026-11-15', 7).milestones).toEqual(['2026-11-07', '2026-11-14']);
    expect(trainStreak(run('2026-11-01', 16, [9]), '2026-11-16', 7).milestones).toEqual(['2026-11-07', '2026-11-15']);
  });
});

describe('yol view', () => {
  const p = 'p1';
  const st = { day: '2026-12-03', week: '2026-11-30', stars: 21, days: run('2026-11-27', 7), claimed: [yolKey(p, '2026-11-30', 0)], weeks: 2 };

  it('marks the stops reached and collected', () => {
    const v = yolView(st, p, tc);
    expect(v.stops.map((s) => [s.reached, s.claimed])).toEqual([[true, true], [true, false], [false, false]]);
    expect(v.weeks).toBe(2);
  });

  it('owes the streak reward once, and only for the last week', () => {
    expect(yolView(st, p, tc).seriDue).toEqual(['2026-12-03']);
    expect(yolView(st, p, tc).seriLeft).toBe(7);
    expect(yolView({ ...st, claimed: [seriKey(p, '2026-12-03')] }, p, tc).seriDue).toEqual([]);
    // A long history from before the feature pays only its latest milestone.
    const long = yolView({ ...st, days: run('2026-10-01', 64) }, p, tc);
    expect(long.streak.days).toBe(64);
    expect(long.seriDue).toEqual(['2026-12-02']);
    expect(yolView({ ...st, days: run('2026-11-27', 5) }, p, tc)).toMatchObject({ seriDue: [], seriLeft: 2 });
  });
});

