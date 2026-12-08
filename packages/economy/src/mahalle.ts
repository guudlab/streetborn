import type { EconomyConfig } from './config.ts';
import { rng, weighted } from './random.ts';
import { sahaIncome } from './saha.ts';

/** Turkey has no daylight saving time since 2016, so a fixed +3 h offset is exact. */
const ISTANBUL_OFFSET_MS = 3 * 3_600_000;

/** Calendar day (YYYY-MM-DD) in Turkey for a timestamp; the mahalle match window is one such day. */
export function istanbulDay(ms: number): string {
  return new Date(ms + ISTANBUL_OFFSET_MS).toISOString().slice(0, 10);
}

/** One member's finished mahalle match of the day. */
export interface DayContribution {
  playerId: string;
  goals: number;
  assists: number;
  /** Goals the opponent scored in this member's match. */
  opponentGoals: number;
  /** x10 */
  rating: number;
}

export interface DayMember {
  playerId: string;
  /** Counts toward the turnout share: old enough and with enough matches. */
  real: boolean;
}

export interface DayPayout {
  playerId: string;
  /** All of the day's coin, the pitch's share included. */
  coin: number;
  /** The mahalle sahası's share of `coin` (saha.ts). */
  saha: number;
  xp: number;
  respect: number;
}

export interface DaySettlement {
  ourGoals: number;
  theirGoals: number;
  result: 'W' | 'D' | 'L';
  /** Players whose contribution counted (best first). */
  counted: string[];
  /** Empty slots filled by NPC mahalle children. */
  fills: number;
  motm: string | null;
  turnout: boolean;
  payouts: DayPayout[];
}

export interface MahalleOpponent {
  name: string;
  goalkeeping: number;
  attack: number;
}

/** Invented NPC mahalle names: the daily NPC opponent and the bot mahalleler of the Mahalle Ligi. */
export const NPC_MAHALLE_NAMES = [
  'Çınar Mahallesi', 'Yıldız Mahallesi', 'Değirmen Mahallesi', 'Tepe Mahallesi', 'Liman Mahallesi', 'Fidanlık Mahallesi',
  'Çamlık Mahallesi', 'Sahil Mahallesi', 'Kale Mahallesi', 'Pınar Mahallesi', 'Bahçe Mahallesi', 'Köprü Mahallesi',
];

/** The NPC mahalle a mahalle faces on a day. Strength follows the average member level, with a small seeded spread. */
export function mahalleOpponent(mahalleId: string, day: string, avgLevel: number): MahalleOpponent {
  const next = rng(`${mahalleId}:${day}:opponent`);
  const spread = next(7) - 3;
  return {
    name: NPC_MAHALLE_NAMES[next(NPC_MAHALLE_NAMES.length)]!,
    goalkeeping: Math.max(1, Math.min(95, 35 + avgLevel * 2 + spread)),
    attack: Math.max(1, Math.min(95, 30 + avgLevel * 2 + spread)),
  };
}

/** Contributions best first: rating, then goals + assists, then player id. */
export function rankContributions(contributions: DayContribution[]): DayContribution[] {
  return [...contributions].sort((a, b) =>
    b.rating - a.rating || b.goals + b.assists - (a.goals + a.assists) || (a.playerId < b.playerId ? -1 : 1));
}

/** One side's matches of the day: the best `slots` count and seeded NPC children fill the rest. */
export interface HalfScore {
  ranked: DayContribution[];
  counted: DayContribution[];
  fills: number;
  /** Goals for the side that played these matches. */
  ours: number;
  /** Goals its opponent scored in them. */
  theirs: number;
}

export function halfScore(fillSeed: string, contributions: DayContribution[], config: EconomyConfig): HalfScore {
  const cfg = config.mahalle;
  const ranked = rankContributions(contributions);
  const counted = ranked.slice(0, cfg.slots);
  let ours = counted.reduce((sum, c) => sum + c.goals + c.assists, 0);
  let theirs = counted.reduce((sum, c) => sum + c.opponentGoals, 0);
  const fills = cfg.slots - counted.length;
  const next = rng(fillSeed);
  for (let i = 0; i < fills; i++) {
    ours += weighted(next, cfg.fillOurWeights);
    theirs += weighted(next, cfg.fillTheirWeights);
  }
  return { ranked, counted, fills, ours, theirs };
}

/** Bonus, XP and respect for everyone who played, given the day's result. */
export function dayPayouts(
  ranked: DayContribution[], result: 'W' | 'D' | 'L', members: DayMember[], config: EconomyConfig, sahaLevel = 1,
): { motm: string | null; turnout: boolean; payouts: DayPayout[] } {
  const cfg = config.mahalle;
  // Everyone who played gets the pitch's share, whatever the result.
  const saha = sahaIncome(sahaLevel, config.saha);
  const motm = ranked[0]?.playerId ?? null;
  const played = new Set(ranked.map((c) => c.playerId));
  const real = members.filter((m) => m.real);
  const realPlayed = real.filter((m) => played.has(m.playerId)).length;
  const turnout = real.length > 0 && realPlayed * 100 >= real.length * cfg.turnoutPct;

  const payouts = ranked.map((c): DayPayout => {
    let coin = (result === 'W' ? cfg.winBonusCoin : result === 'D' ? cfg.drawBonusCoin : 0) + saha;
    if (turnout) coin += cfg.turnoutBonusCoin;
    let xp = result === 'W' ? cfg.winXp : 0;
    let respect = c.rating >= 70 ? cfg.respectRatingHigh : c.rating >= 60 ? cfg.respectRatingMid : cfg.respectRatingLow;
    if (result === 'W') respect += cfg.respectWin;
    if (c.playerId === motm) {
      xp += cfg.motmXp;
      respect += cfg.respectMotm;
    }
    return { playerId: c.playerId, coin, saha, xp, respect };
  });
  return { motm, turnout, payouts };
}

export const resultOf = (us: number, them: number): 'W' | 'D' | 'L' => (us > them ? 'W' : us < them ? 'L' : 'D');

/**
 * Settles one mahalle day against the NPC mahalle (GDD v3.1): the best `slots`
 * contributions count, empty slots are filled by seeded NPC children, and everyone
 * who played gets the mahalle bonus. Pure and deterministic for a (mahalle, day, inputs) triple.
 * Mahalleler in the week's Mahalle Ligi settle with settleLigMatch instead.
 */
export function settleMahalleDay(
  input: { mahalleId: string; day: string; contributions: DayContribution[]; members: DayMember[]; sahaLevel?: number | undefined },
  config: EconomyConfig,
): DaySettlement {
  const half = halfScore(`${input.mahalleId}:${input.day}:fill`, input.contributions, config);
  const result = resultOf(half.ours, half.theirs);
  const { motm, turnout, payouts } = dayPayouts(half.ranked, result, input.members, config, input.sahaLevel);
  return {
    ourGoals: half.ours, theirGoals: half.theirs, result, counted: half.counted.map((c) => c.playerId),
    fills: half.fills, motm, turnout, payouts,
  };
}
