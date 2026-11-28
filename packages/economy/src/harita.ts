import type { EconomyConfig } from './config.ts';
import { halfScore, NPC_MAHALLE_NAMES, resultOf, type DayContribution } from './mahalle.ts';
import { rng } from './random.ts';
import { IL_DISI } from './yerler.ts';

// The mahalle map ("Çevre") and the challenges played from it ("meydan okuma"). A mahalle
// places itself in a province and district its captain picks (never a device location);
// the map lists the mahalleler of that district, province or everywhere. While there are
// few real ones, bot mahalleler fill the map, as in the Mahalle Ligi. A challenge is a
// friendly in the league's two halves: each side's members play their own match within
// the window and NPC children fill the empty slots. It pays respect only, never coin.

export type HaritaScope = 'ilce' | 'il' | 'tum';
export const HARITA_SCOPES: readonly HaritaScope[] = ['ilce', 'il', 'tum'];

const EMBLEMS = ['shield', 'circle', 'diamond'] as const;
const COLORS = ['blue', 'red', 'purple', 'teal', 'white'] as const;

/** The scopes a mahalle can look at: one abroad has no district. */
export function haritaScopes(il: number): HaritaScope[] {
  return il === IL_DISI ? ['il', 'tum'] : ['ilce', 'il', 'tum'];
}

/** Stable key of the area a scope shows; seeds the area's bots. */
export function haritaAlan(scope: HaritaScope, il: number, ilce: string): string {
  return scope === 'tum' ? 'tum' : scope === 'il' ? `il:${il}` : `ilce:${il}:${ilce}`;
}

export interface HaritaBot {
  /** `<area>#<n>`: the same bot for every mahalle of the area, week after week. */
  key: string;
  name: string;
  emblem: string;
  color: string;
  level: number;
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');

/**
 * The bot mahalleler of an area, for a viewer at `level`: `count` of the area's fixed
 * residents, each a little weaker or stronger than the viewer. Names already used by the
 * real mahalleler on the map are skipped.
 */
export function haritaBots(alan: string, count: number, level: number, takenNames: readonly string[] = []): HaritaBot[] {
  const next = rng(`${alan}:bots`);
  const names = [...NPC_MAHALLE_NAMES];
  const bots: HaritaBot[] = [];
  // Every resident is drawn in the same order whoever looks, so `#n` always means the same bot.
  for (let n = 0; names.length > 0 && bots.length < count; n++) {
    const name = names.splice(next(names.length), 1)[0]!;
    const emblem = EMBLEMS[next(EMBLEMS.length)]!;
    const color = COLORS[next(COLORS.length)]!;
    const spread = next(3) - 1;
    if (takenNames.some((t) => sameName(t, name))) continue;
    bots.push({ key: `${alan}#${n}`, name, emblem, color, level: Math.max(1, level + spread) });
  }
  return bots;
}

/** One bot by its key, or null when the key is not one of the area's residents. */
export function haritaBot(key: string, level: number): HaritaBot | null {
  const at = key.lastIndexOf('#');
  if (at < 0) return null;
  return haritaBots(key.slice(0, at), NPC_MAHALLE_NAMES.length, level).find((b) => b.key === key) ?? null;
}

export interface HaritaPin {
  id: string;
  /** Position on the map, 0..1000 on both axes. */
  x: number;
  y: number;
}

/** The viewer's own mahalle sits here. */
export const HARITA_CENTER = { x: 500, y: 480 } as const;
export const HARITA_MAX_PINS = 12;

// A loose 3 x 5 grid around the centre; the middle column sits a little lower so rows do not line up.
const SLOTS: readonly (readonly [number, number])[] = [
  [200, 120], [500, 170], [800, 120],
  [190, 300], [810, 300],
  [170, 480], [830, 480],
  [190, 660], [500, 700], [810, 660],
  [210, 850], [500, 880], [790, 850],
];

/**
 * Where the other mahalleler stand around the viewer. Drawn positions, not geography: the
 * same viewer and list always give the same map, and no one's real place can be read off it.
 */
export function haritaLayout(selfId: string, ids: readonly string[]): HaritaPin[] {
  const next = rng(`${selfId}:harita`);
  const slots = [...SLOTS];
  for (let i = slots.length - 1; i > 0; i--) {
    const j = next(i + 1);
    [slots[i], slots[j]] = [slots[j]!, slots[i]!];
  }
  return ids.slice(0, slots.length).map((id, i) => {
    const [x, y] = slots[i]!;
    const jitter = rng(`${selfId}:${id}:pin`);
    return { id, x: x + jitter(41) - 20, y: y + jitter(31) - 15 };
  });
}

export interface MeydanSettlement {
  homeGoals: number;
  awayGoals: number;
  /** [home, away] in the challenger's matches, then in the rival's. */
  detail: { home: [number, number]; away: [number, number] };
  result: 'W' | 'D' | 'L';
  /** Respect for the members of the winning side who played. No coin, no XP. */
  respect: { playerId: string; respect: number }[];
}

/** Settles a challenge in two halves, like a league match; `home` is the challenger. */
export function settleMeydan(
  input: { id: string; home: DayContribution[]; away: DayContribution[] },
  config: EconomyConfig,
): MeydanSettlement {
  const h = halfScore(`${input.id}:ev`, input.home, config);
  const a = halfScore(`${input.id}:rakip`, input.away, config);
  const homeGoals = h.ours + a.theirs;
  const awayGoals = a.ours + h.theirs;
  const result = resultOf(homeGoals, awayGoals);
  const winners = result === 'W' ? h.ranked : result === 'L' ? a.ranked : [];
  return {
    homeGoals,
    awayGoals,
    detail: { home: [h.ours, h.theirs], away: [a.theirs, a.ours] },
    result,
    respect: winners.map((c) => ({ playerId: c.playerId, respect: config.mahalle.meydanRespectWin })),
  };
}
