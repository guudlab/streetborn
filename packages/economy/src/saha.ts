// Mahalle sahası (Kaan 2026-12-08, option A "Ortak kasa, oynayana hasılat"): the members of a
// mahalle put coin into a shared kasa; when it holds the next level's price the pitch moves up
// a level after a day of building. Each level pays a fixed coin to every member who played that
// day's mahalle match. The pitch never touches a score, the league or a ranking, and putting
// coin in gives no respect or XP. Pure, so the server and the app agree.

export interface SahaConfig {
  /** Price of level 2, 3, ... (index 0 is the step from level 1 to 2). Level 1 is free. */
  costs: number[];
  /** Coin per member who played the day's mahalle match, by level (index 0 = level 1). */
  income: number[];
  /** The amounts a member can put in at once. The app sends the index, never an amount. */
  chips: number[];
  /** Most coin one member can put in a day (Istanbul day). */
  dailyMax: number;
  /** Hours a new level is under construction before it opens. */
  buildHours: number;
  /** From this level on, each member has `cheerBonus` more cheers a day. */
  cheerFrom: number;
  cheerBonus: number;
}

export const SAHA_IDS = ['toprak', 'hali', 'isikli', 'cim', 'tribunlu'] as const;
export type SahaId = (typeof SAHA_IDS)[number];

/** The highest level. */
export const sahaMax = (cfg: SahaConfig): number => cfg.costs.length + 1;

/** Name key of a level (1-based). */
export const sahaId = (level: number): SahaId => SAHA_IDS[Math.max(0, Math.min(SAHA_IDS.length - 1, level - 1))]!;

/**
 * The level that is open now. `built` is the level last reached (it may still be under
 * construction) and `opensAt` when it opens, in ms; null means it is open.
 */
export function sahaLevel(built: number, opensAt: number | null, now: number): number {
  return opensAt !== null && opensAt > now ? Math.max(1, built - 1) : Math.max(1, built);
}

/** Price of the next level, or null at the top. */
export function sahaNextCost(level: number, cfg: SahaConfig): number | null {
  return level >= sahaMax(cfg) ? null : cfg.costs[level - 1] ?? null;
}

/** Coin a member who played the day's mahalle match gets from the pitch. */
export function sahaIncome(level: number, cfg: SahaConfig): number {
  return cfg.income[Math.max(0, Math.min(cfg.income.length - 1, level - 1))] ?? 0;
}

export function sahaCheers(level: number, perDay: number, cfg: SahaConfig): number {
  return perDay + (level >= cfg.cheerFrom ? cfg.cheerBonus : 0);
}

export type SahaGiveCheck = 'ok' | 'bad_chip' | 'max' | 'building' | 'daily_max' | 'no_coin';

export interface SahaGiveState {
  /** Level last reached and when it opens (null = open). */
  built: number;
  opensAt: number | null;
  kasa: number;
  /** Coin this member put in today. */
  givenToday: number;
  coins: number;
}

/**
 * How much a chip puts in: never more than the kasa still needs or than the member's daily
 * room, so the kasa never runs over. The server does the same under a row lock.
 */
export function sahaGive(chip: number, s: SahaGiveState, now: number, cfg: SahaConfig): { check: SahaGiveCheck; amount: number } {
  const want = Number.isInteger(chip) ? cfg.chips[chip] : undefined;
  if (want === undefined) return { check: 'bad_chip', amount: 0 };
  if (s.opensAt !== null && s.opensAt > now) return { check: 'building', amount: 0 };
  const cost = sahaNextCost(s.built, cfg);
  if (cost === null) return { check: 'max', amount: 0 };
  const room = cfg.dailyMax - s.givenToday;
  if (room <= 0) return { check: 'daily_max', amount: 0 };
  const amount = Math.min(want, cost - s.kasa, room);
  if (s.coins < amount) return { check: 'no_coin', amount };
  return { check: 'ok', amount };
}
