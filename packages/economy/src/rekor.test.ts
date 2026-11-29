import { describe, expect, it } from 'vitest';

import { DRILL_NAMES, weeklyDrill } from './drills.ts';
import { rekorBoard, rekorPassed, type RekorState } from './rekor.ts';

const st: RekorState = {
  week: '2026-11-30', me: 'me',
  members: [
    { id: 'me', name: 'Kaan', records: { shooting: { best: 30, at: '2026-11-20T10:00:00Z' }, pace: { best: 20, at: '2026-11-25T10:00:00Z' } }, week: { shooting: 24 }, last: {} },
    { id: 'a', name: 'Mert', records: { shooting: { best: 34, at: '2026-11-28T10:00:00Z' }, pace: { best: 26, at: '2026-11-01T10:00:00Z' } }, week: { shooting: 24 }, last: { shooting: 34 } },
    { id: 'b', name: 'Ece', records: { shooting: { best: 41, at: '2026-11-29T10:00:00Z' } }, week: { shooting: 41 }, last: {} },
    { id: 'c', name: 'Can', records: {}, week: {}, last: {} },
  ],
};

describe('mahalle record board', () => {
  it('ranks the members who have a score, best first', () => {
    expect(rekorBoard(st, 'shooting', 'all').map((r) => [r.rank, r.name, r.score])).toEqual([[1, 'Ece', 41], [2, 'Mert', 34], [3, 'Kaan', 30]]);
    expect(rekorBoard(st, 'shooting', 'last').map((r) => r.name)).toEqual(['Mert']);
    expect(rekorBoard(st, 'stamina', 'week')).toEqual([]);
  });

  it('shares a rank on equal scores and lists the player first', () => {
    expect(rekorBoard(st, 'shooting', 'week').map((r) => [r.rank, r.name, r.me])).toEqual([[1, 'Ece', false], [2, 'Kaan', true], [2, 'Mert', false]]);
  });

  it('reports a record beaten after the player set it, the best one per drill', () => {
    // Mert's pace record is higher but older: it was never the player's to lose.
    expect(rekorPassed(st)).toEqual([{ drill: 'shooting', id: 'b', name: 'Ece', best: 41 }]);
  });

  it('picks one drill a week', () => {
    expect(DRILL_NAMES).toContain(weeklyDrill('2026-11-30'));
    expect(weeklyDrill('2026-11-30')).toBe(weeklyDrill('2026-11-30'));
    expect(new Set(Array.from({ length: 30 }, (_, i) => weeklyDrill(`week-${i}`))).size).toBe(DRILL_NAMES.length);
  });
});
