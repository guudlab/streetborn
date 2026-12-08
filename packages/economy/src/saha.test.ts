import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, sahaCheers, sahaGive, sahaId, sahaIncome, sahaLevel, sahaMax, sahaNextCost, settleLigMatch, settleMahalleDay } from './index.ts';

const cfg = DEFAULT_CONFIG.saha;
const H = 3_600_000;

describe('mahalle sahası', () => {
  it('has five levels from a free dirt pitch up', () => {
    expect(sahaMax(cfg)).toBe(5);
    expect(sahaId(1)).toBe('toprak');
    expect(sahaId(5)).toBe('tribunlu');
    expect(sahaNextCost(1, cfg)).toBe(cfg.costs[0]);
    expect(sahaNextCost(5, cfg)).toBeNull();
    expect(cfg.income).toHaveLength(sahaMax(cfg));
  });

  it('opens a new level only once building is over', () => {
    expect(sahaLevel(2, null, 0)).toBe(2);
    expect(sahaLevel(2, 10 * H, 5 * H)).toBe(1);
    expect(sahaLevel(2, 10 * H, 10 * H)).toBe(2);
    expect(sahaLevel(1, null, 0)).toBe(1);
  });

  it('pays more for each level and adds a cheer from the lit pitch', () => {
    expect(sahaIncome(1, cfg)).toBe(0);
    for (let l = 2; l <= 5; l++) expect(sahaIncome(l, cfg)).toBeGreaterThan(sahaIncome(l - 1, cfg));
    expect(sahaCheers(2, 3, cfg)).toBe(3);
    expect(sahaCheers(cfg.cheerFrom, 3, cfg)).toBe(3 + cfg.cheerBonus);
  });

  it('never fills the kasa past the price, nor a member past the daily cap', () => {
    const s = { built: 1, opensAt: null, kasa: 0, givenToday: 0, coins: 5000 };
    expect(sahaGive(1, s, 0, cfg)).toEqual({ check: 'ok', amount: 500 });
    expect(sahaGive(2, { ...s, kasa: cfg.costs[0]! - 200 }, 0, cfg)).toEqual({ check: 'ok', amount: 200 });
    expect(sahaGive(2, { ...s, givenToday: cfg.dailyMax - 100 }, 0, cfg)).toEqual({ check: 'ok', amount: 100 });
    expect(sahaGive(0, { ...s, givenToday: cfg.dailyMax }, 0, cfg).check).toBe('daily_max');
    expect(sahaGive(2, { ...s, coins: 50 }, 0, cfg).check).toBe('no_coin');
    expect(sahaGive(9, s, 0, cfg).check).toBe('bad_chip');
    expect(sahaGive(0.5, s, 0, cfg).check).toBe('bad_chip');
    expect(sahaGive(0, { ...s, built: 2, opensAt: 10 }, 5, cfg).check).toBe('building');
    expect(sahaGive(0, { ...s, built: 5 }, 0, cfg).check).toBe('max');
  });

  it('pays every member who played the pitch share, win or lose, on top of the mahalle bonus', () => {
    const contributions = [
      { playerId: 'a', goals: 0, assists: 0, opponentGoals: 5, rating: 50 },
      { playerId: 'b', goals: 0, assists: 0, opponentGoals: 5, rating: 50 },
    ];
    const members = [{ playerId: 'a', real: true }, { playerId: 'b', real: true }, { playerId: 'c', real: true }];
    const base = settleMahalleDay({ mahalleId: 'm', day: '2026-12-08', contributions, members }, DEFAULT_CONFIG);
    const lit = settleMahalleDay({ mahalleId: 'm', day: '2026-12-08', contributions, members, sahaLevel: 3 }, DEFAULT_CONFIG);
    expect(lit.result).toBe(base.result);
    expect(lit.ourGoals).toBe(base.ourGoals);
    expect(lit.payouts.map((p) => p.playerId)).toEqual(base.payouts.map((p) => p.playerId));
    for (const [i, p] of lit.payouts.entries()) {
      expect(p.saha).toBe(sahaIncome(3, cfg));
      expect(p.coin).toBe(base.payouts[i]!.coin + sahaIncome(3, cfg));
      expect(p.respect).toBe(base.payouts[i]!.respect);
      expect(p.xp).toBe(base.payouts[i]!.xp);
    }
    expect(base.payouts.every((p) => p.saha === 0)).toBe(true);
  });

  it('pays each league side from its own pitch and leaves the score alone', () => {
    const side = (key: string, sahaLevel?: number) => ({
      key, sahaLevel,
      contributions: [{ playerId: `${key}1`, goals: 2, assists: 0, opponentGoals: 1, rating: 70 }],
      members: [{ playerId: `${key}1`, real: true }],
    });
    const plain = settleLigMatch({ day: '2026-12-08', home: side('h'), away: side('a') }, DEFAULT_CONFIG);
    const s = settleLigMatch({ day: '2026-12-08', home: side('h', 5), away: side('a', 2) }, DEFAULT_CONFIG);
    expect([s.homeGoals, s.awayGoals]).toEqual([plain.homeGoals, plain.awayGoals]);
    expect(s.home.payouts[0]!.saha).toBe(sahaIncome(5, cfg));
    expect(s.away.payouts[0]!.saha).toBe(sahaIncome(2, cfg));
  });
});
