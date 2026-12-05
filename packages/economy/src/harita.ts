import type { EconomyConfig } from './config.ts';
import { halfScore, NPC_MAHALLE_NAMES, resultOf, type DayContribution } from './mahalle.ts';
import { rng } from './random.ts';
import { IL_DISI } from './yerler.ts';

// The mahalle map ("Çevre") and the challenges played from it ("meydan okuma"). A mahalle
// places itself in a province and district its captain picks, and optionally at the
// captain's location, kept as a cell of about a kilometre. The map lists the mahalleler
// nearby (when ours has a location), of that district, of the province or everywhere. While there are
// few real ones, bot mahalleler fill the map, as in the Mahalle Ligi. A challenge is a
// friendly in the league's two halves: each side's members play their own match within
// the window and NPC children fill the empty slots. It pays respect only, never coin.

export type HaritaScope = 'yakin' | 'ilce' | 'il' | 'tum';
export const HARITA_SCOPES: readonly HaritaScope[] = ['yakin', 'ilce', 'il', 'tum'];

const EMBLEMS = ['shield', 'circle', 'diamond'] as const;
const COLORS = ['blue', 'red', 'purple', 'teal', 'white'] as const;

/**
 * The scopes a mahalle can look at, the first being the one it opens on: one abroad has
 * no district, and only one with a location (`konum`) has a "near".
 */
export function haritaScopes(il: number, konum = false): HaritaScope[] {
  const places: HaritaScope[] = il === IL_DISI ? ['il', 'tum'] : ['ilce', 'il', 'tum'];
  return konum ? ['yakin', ...places] : places;
}

/**
 * Stable key of the area a scope shows; seeds the area's bots. "Near" has no area of its
 * own: its bots are the residents of the mahalle's district (province when abroad).
 */
export function haritaAlan(scope: HaritaScope, il: number, ilce: string): string {
  if (scope === 'tum') return 'tum';
  if (scope === 'il' || il === IL_DISI) return `il:${il}`;
  return `ilce:${il}:${ilce}`;
}

/** A location as it is kept: latitude and longitude rounded to 0.01 degree, about a kilometre. */
export function konumHucre(lat: number, lng: number): { lat: number; lng: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
}

// Türkiye with a little sea around it: a location given with a province has to fall inside.
const TR = { south: 35.5, north: 42.5, west: 25.5, east: 45 } as const;

/** Whether a location can belong to a mahalle of this province (plate, or abroad). */
export function konumGecerli(il: number, lat: number, lng: number): boolean {
  if (konumHucre(lat, lng) === null) return false;
  return il === IL_DISI || (lat >= TR.south && lat <= TR.north && lng >= TR.west && lng <= TR.east);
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

/** A mahalle to place: with `dx`/`dy` (kilometres east and north of the viewer) when it is near. */
export interface HaritaYer {
  id: string;
  dx?: number;
  dy?: number;
}

/**
 * Where the other mahalleler stand around the viewer. The same viewer and list always give
 * the same map. One with offsets takes the free place closest to its true direction and
 * relative distance, so north is up and the nearer stand nearer; the rest (other scopes,
 * bots) take the places left, in an order drawn from the viewer. Positions are places on a
 * loose grid, not a scale map: no one's address can be read off it.
 */
export function haritaLayout(selfId: string, list: readonly (string | HaritaYer)[]): HaritaPin[] {
  const next = rng(`${selfId}:harita`);
  const slots = [...SLOTS];
  for (let i = slots.length - 1; i > 0; i--) {
    const j = next(i + 1);
    [slots[i], slots[j]] = [slots[j]!, slots[i]!];
  }
  const items = list.slice(0, slots.length).map((m) => (typeof m === 'string' ? { id: m } : m));
  const near = items.filter((m) => m.dx !== undefined && m.dy !== undefined);
  // The farthest of them sits at the edge; at least 2 km so two neighbours do not fly apart.
  const reach = Math.max(2, ...near.map((m) => Math.max(Math.abs(m.dx!), Math.abs(m.dy!))));
  const taken = new Map<string, readonly [number, number]>();
  for (const m of [...near].sort((a, b) => a.dx! ** 2 + a.dy! ** 2 - (b.dx! ** 2 + b.dy! ** 2))) {
    const tx = HARITA_CENTER.x + Math.round((m.dx! * 340) / reach);
    const ty = HARITA_CENTER.y - Math.round((m.dy! * 380) / reach);
    let best = 0;
    for (let i = 1; i < slots.length; i++) {
      const d = (slots[i]![0] - tx) ** 2 + (slots[i]![1] - ty) ** 2;
      if (d < (slots[best]![0] - tx) ** 2 + (slots[best]![1] - ty) ** 2) best = i;
    }
    taken.set(m.id, slots.splice(best, 1)[0]!);
  }
  return items.map((m) => {
    const [x, y] = taken.get(m.id) ?? slots.shift()!;
    const jitter = rng(`${selfId}:${m.id}:pin`);
    return { id: m.id, x: x + jitter(41) - 20, y: y + jitter(31) - 15 };
  });
}

/** Kilometres east (`dx`) and north (`dy`) of a cell, as a cell: where a bot stands on the real map. */
export function konumKaydir(lat: number, lng: number, dx: number, dy: number): { lat: number; lng: number } {
  const cos = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return { lat: Math.round((lat + dy / 110.57) * 100) / 100, lng: Math.round((lng + dx / (111.32 * cos)) * 100) / 100 };
}

/**
 * Where a bot of the "near" map stands around the viewer's mahalle: 2 to 6 km away, in a
 * direction drawn from its key and the viewer, so it stays put between visits.
 */
export function haritaBotYer(selfId: string, key: string): { dx: number; dy: number } {
  const next = rng(`${selfId}:${key}:yer`);
  const km = 2 + next(5);
  const angle = (next(360) * Math.PI) / 180;
  return { dx: Math.round(km * Math.cos(angle)), dy: Math.round(km * Math.sin(angle)) };
}

/** A map box is sane: inside the world, south below north, west left of east. */
export function kutuGecerli(south: number, west: number, north: number, east: number): boolean {
  return [south, west, north, east].every(Number.isFinite)
    && south >= -90 && north <= 90 && south < north && west >= -180 && east <= 180 && west < east;
}

/** Distance to show for a near mahalle, in whole kilometres (never below 1: cells are that coarse). */
export function haritaKm(dx: number, dy: number): number {
  return Math.max(1, Math.round(Math.sqrt(dx * dx + dy * dy)));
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
