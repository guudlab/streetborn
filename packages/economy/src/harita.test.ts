import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CONFIG,
  HARITA_CENTER,
  ILLER,
  IL_DISI,
  NPC_MAHALLE_NAMES,
  haritaAlan,
  haritaBot,
  haritaBots,
  haritaBotYer,
  haritaKm,
  haritaLayout,
  haritaScopes,
  konumGecerli,
  konumHucre,
  konumKaydir,
  kutuGecerli,
  ilAdi,
  settleMeydan,
  yerGecerli,
  type DayContribution,
} from './index.ts';

const c = (playerId: string, goals: number, assists: number, opponentGoals: number, rating: number): DayContribution =>
  ({ playerId, goals, assists, opponentGoals, rating });

describe('places', () => {
  it('lists the 81 provinces with their 973 districts, none twice', () => {
    expect(ILLER).toHaveLength(81);
    expect(ILLER.reduce((n, il) => n + il.ilceler.length, 0)).toBe(973);
    expect(ILLER.map((il, i) => il.plaka === i + 1).every(Boolean)).toBe(true);
    for (const il of ILLER) expect(new Set(il.ilceler).size).toBe(il.ilceler.length);
    expect(new Set(ILLER.map((il) => il.ad)).size).toBe(81);
    expect(ilAdi(34)).toBe('İstanbul');
    expect(ILLER[5]!.ilceler).toContain('Çankaya');
    // Stored as text and compared in SQL: names must fit the column and carry no separators.
    for (const il of ILLER) for (const name of il.ilceler) expect(name).toMatch(/^[\p{L}]{2,40}$/u);
  });

  it('accepts only pairs the picker can produce', () => {
    expect(yerGecerli(34, 'Kadıköy')).toBe(true);
    expect(yerGecerli(34, 'Çankaya')).toBe(false);
    expect(yerGecerli(34, '')).toBe(false);
    expect(yerGecerli(IL_DISI, '')).toBe(true);
    expect(yerGecerli(IL_DISI, 'Kadıköy')).toBe(false);
    expect(yerGecerli(82, 'Merkez')).toBe(false);
    expect(yerGecerli(1.5, 'Seyhan')).toBe(false);
  });
});

describe('map', () => {
  it('gives a mahalle abroad no district scope', () => {
    expect(haritaScopes(34)).toEqual(['ilce', 'il', 'tum']);
    expect(haritaScopes(IL_DISI)).toEqual(['il', 'tum']);
    expect(haritaScopes(34, true)).toEqual(['yakin', 'ilce', 'il', 'tum']);
    expect(haritaScopes(IL_DISI, true)).toEqual(['yakin', 'il', 'tum']);
    // "Near" borrows the district's bots, so a bot keeps its key and its record in both.
    expect(haritaAlan('yakin', 34, 'Kadıköy')).toBe(haritaAlan('ilce', 34, 'Kadıköy'));
    expect(haritaAlan('yakin', IL_DISI, '')).toBe(haritaAlan('il', IL_DISI, ''));
  });

  it('keeps an area\'s bots the same for every viewer, only their level follows the viewer', () => {
    const alan = haritaAlan('ilce', 34, 'Kadıköy');
    const low = haritaBots(alan, 6, 3);
    const high = haritaBots(alan, 6, 20);
    expect(low).toHaveLength(6);
    expect(low.map((b) => [b.key, b.name, b.emblem, b.color])).toEqual(high.map((b) => [b.key, b.name, b.emblem, b.color]));
    for (const b of low) expect(Math.abs(b.level - 3)).toBeLessThanOrEqual(1);
    for (const b of high) expect(Math.abs(b.level - 20)).toBeLessThanOrEqual(1);
    expect(haritaBots(alan, 6, 1).every((b) => b.level >= 1)).toBe(true);
    expect(new Set(low.map((b) => b.name)).size).toBe(6);
    expect(haritaBots(haritaAlan('il', 34, 'Kadıköy'), 6, 3).map((b) => b.key)).not.toEqual(low.map((b) => b.key));
    expect(haritaBots(alan, 0, 3)).toEqual([]);
    expect(haritaBots(alan, 99, 3)).toHaveLength(NPC_MAHALLE_NAMES.length);
  });

  it('skips a bot whose name a real mahalle uses, without renumbering the others', () => {
    const alan = haritaAlan('ilce', 6, 'Çankaya');
    const all = haritaBots(alan, 6, 5);
    const without = haritaBots(alan, 5, 5, [all[1]!.name.toLocaleUpperCase('tr')]);
    expect(without.map((b) => b.key)).not.toContain(all[1]!.key);
    expect(without[0]).toEqual(all[0]);
    expect(without[1]).toEqual(all[2]);
  });

  it('finds a bot by its key and refuses keys of no area', () => {
    const alan = haritaAlan('tum', 34, 'Kadıköy');
    const bot = haritaBots(alan, 4, 7)[3]!;
    expect(haritaBot(bot.key, 7)).toEqual(bot);
    expect(haritaBot(`${alan}#99`, 7)).toBeNull();
    expect(haritaBot('nothing', 7)).toBeNull();
  });

  it('lays pins out the same way every time, apart from each other and from the centre', () => {
    const ids = Array.from({ length: 12 }, (_, i) => `m${i}`);
    const a = haritaLayout('self', ids);
    expect(a).toEqual(haritaLayout('self', ids));
    expect(a).not.toEqual(haritaLayout('other', ids));
    expect(a.map((p) => p.id)).toEqual(ids);
    const points = [...a, { id: 'self', ...HARITA_CENTER }];
    for (const p of a) {
      expect(p.x).toBeGreaterThanOrEqual(120);
      expect(p.x).toBeLessThanOrEqual(880);
      expect(p.y).toBeGreaterThanOrEqual(90);
      expect(p.y).toBeLessThanOrEqual(910);
    }
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const dx = Math.abs(points[i]!.x - points[j]!.x), dy = Math.abs(points[i]!.y - points[j]!.y);
        // A pin with its label needs about 260 x 110 units of room.
        expect(dx >= 250 || dy >= 110, `${points[i]!.id} and ${points[j]!.id} overlap`).toBe(true);
      }
    }
    // A pin keeps its place when the list around it changes.
    expect(haritaLayout('self', ids.slice(0, 3))).toEqual(a.slice(0, 3));
  });
});

describe('challenge settlement', () => {
  const cfg = DEFAULT_CONFIG;
  const full = (prefix: string, goals: number, conceded: number) =>
    Array.from({ length: cfg.mahalle.slots }, (_, i) => c(`${prefix}${i}`, goals, 0, conceded, 70));

  it('adds the two halves and pays respect only to the winners who played', () => {
    const s = settleMeydan({ id: 'x', home: full('h', 2, 0), away: full('a', 1, 1) }, cfg);
    // Home matches 14-0, away matches 7-7: home 14 + 7, away 7 + 0.
    expect(s.detail).toEqual({ home: [14, 0], away: [7, 7] });
    expect([s.homeGoals, s.awayGoals, s.result]).toEqual([21, 7, 'W']);
    expect(s.respect).toHaveLength(7);
    expect(s.respect.every((r) => r.playerId.startsWith('h') && r.respect === cfg.mahalle.meydanRespectWin)).toBe(true);
  });

  it('pays the rival side when the challenger loses, and nobody in a draw', () => {
    const lost = settleMeydan({ id: 'x', home: full('h', 0, 2), away: full('a', 2, 0) }, cfg);
    expect(lost.result).toBe('L');
    expect(lost.respect.map((r) => r.playerId).sort()).toEqual(full('a', 0, 0).map((x) => x.playerId).sort());
    const draw = settleMeydan({ id: 'x', home: full('h', 1, 1), away: full('a', 1, 1) }, cfg);
    expect([draw.homeGoals, draw.awayGoals, draw.result]).toEqual([14, 14, 'D']);
    expect(draw.respect).toEqual([]);
  });

  it('fills empty places with seeded NPC children and is deterministic', () => {
    const input = { id: 'meydan-1', home: [c('h0', 2, 1, 0, 80)], away: [] };
    const a = settleMeydan(input, cfg);
    expect(a).toEqual(settleMeydan(input, cfg));
    expect(a.homeGoals).toBe(a.detail.home[0] + a.detail.away[0]);
    expect(a.awayGoals).toBe(a.detail.home[1] + a.detail.away[1]);
    expect(a.detail.home[0]).toBeGreaterThanOrEqual(3);
    // A bot side has nobody to pay.
    if (a.result === 'L') expect(a.respect).toEqual([]);
    else if (a.result === 'W') expect(a.respect).toEqual([{ playerId: 'h0', respect: cfg.mahalle.meydanRespectWin }]);
  });

  it('counts only the best seven of a side, but pays everyone who played on the winning side', () => {
    const home = [...full('h', 1, 0), c('h7', 0, 0, 5, 40)];
    const s = settleMeydan({ id: 'x', home, away: full('a', 0, 1) }, cfg);
    expect(s.detail.home).toEqual([7, 0]);
    expect(s.result).toBe('W');
    expect(s.respect).toHaveLength(8);
  });
});

describe('location', () => {
  it('keeps a cell of about a kilometre, never the point', () => {
    expect(konumHucre(40.98765, 29.03456)).toEqual({ lat: 40.99, lng: 29.03 });
    expect(konumHucre(91, 0)).toBeNull();
    expect(konumHucre(Number.NaN, 0)).toBeNull();
  });

  it('wants a location inside Türkiye for a province, anywhere for abroad', () => {
    expect(konumGecerli(34, 40.99, 29.03)).toBe(true);
    expect(konumGecerli(34, 52.52, 13.4)).toBe(false);
    expect(konumGecerli(IL_DISI, 52.52, 13.4)).toBe(true);
    expect(konumGecerli(IL_DISI, 200, 13.4)).toBe(false);
  });

  it('puts near mahalleler on their side of the map, nearer ones nearer', () => {
    const pins = haritaLayout('self', [
      { id: 'north', dx: 0, dy: 6 }, { id: 'east', dx: 5, dy: 0 }, { id: 'southwest', dx: -6, dy: -6 }, { id: 'close-north', dx: 0, dy: 1 },
      { id: 'bot-1' }, 'bot-2',
    ]);
    const at = (id: string) => pins.find((p) => p.id === id)!;
    expect(pins.map((p) => p.id)).toEqual(['north', 'east', 'southwest', 'close-north', 'bot-1', 'bot-2']);
    expect(at('north').y).toBeLessThan(HARITA_CENTER.y - 200);
    expect(at('east').x).toBeGreaterThan(HARITA_CENTER.x + 200);
    expect(at('southwest').x).toBeLessThan(HARITA_CENTER.x - 200);
    expect(at('southwest').y).toBeGreaterThan(HARITA_CENTER.y + 200);
    expect(at('close-north').y).toBeLessThan(HARITA_CENTER.y);
    expect(at('close-north').y).toBeGreaterThan(at('north').y);
    // Every pin has its own place.
    expect(new Set(pins.map((p) => `${Math.round(p.x / 100)}:${Math.round(p.y / 100)}`)).size).toBe(pins.length);
    expect(pins).toEqual(haritaLayout('self', [
      { id: 'north', dx: 0, dy: 6 }, { id: 'east', dx: 5, dy: 0 }, { id: 'southwest', dx: -6, dy: -6 }, { id: 'close-north', dx: 0, dy: 1 },
      { id: 'bot-1' }, 'bot-2',
    ]));
  });

  it('shows whole kilometres, at least one', () => {
    expect(haritaKm(0, 0)).toBe(1);
    expect(haritaKm(3, 4)).toBe(5);
  });

  it('gives a near bot a steady place 2 to 6 km away', () => {
    const at = haritaBotYer('self', 'ilce:34:Kadıköy#0');
    expect(at).toEqual(haritaBotYer('self', 'ilce:34:Kadıköy#0'));
    const km = Math.sqrt(at.dx ** 2 + at.dy ** 2);
    expect(km).toBeGreaterThanOrEqual(1);
    expect(km).toBeLessThanOrEqual(7);
    const cell = konumKaydir(40.99, 29.03, 0, 11);
    expect(cell).toEqual({ lat: 41.09, lng: 29.03 });
    expect(konumKaydir(40.99, 29.03, 8, 0).lng).toBeCloseTo(29.13, 1);
  });

  it('accepts only a sane map box', () => {
    expect(kutuGecerli(40.9, 28.9, 41.1, 29.1)).toBe(true);
    expect(kutuGecerli(41.1, 28.9, 40.9, 29.1)).toBe(false);
    expect(kutuGecerli(40.9, 28.9, 91, 29.1)).toBe(false);
    expect(kutuGecerli(Number.NaN, 28.9, 41.1, 29.1)).toBe(false);
  });
});
