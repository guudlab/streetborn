import type { TrainingConfig } from './config.ts';

// Antrenman yolu and the training streak: the weekly reasons to come back to training.
// Yol: every star of the week (Monday to Sunday, Istanbul days) moves the player along a
// track with a few stops; each stop pays coin once. Seri: training on consecutive days, with
// one missed day forgiven a week (seri koruması); every `streakDays`-th day pays coin once.
// The server counts the stars and the days; this file is the arithmetic both sides share.

const DAY_MS = 86_400_000;
const dayNum = (d: string): number => Math.round(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / DAY_MS);
const numDay = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);

export interface YolStop { stars: number; coin: number }
export interface YolConfig {
  /** The stops of the week's track, by stars needed; the last one is the week's badge. */
  stops: YolStop[];
  /** Every this many days of the streak pay `streakCoin`. */
  streakDays: number;
  streakCoin: number;
}

/** Idempotency keys of the rewards: one per stop per week, one per streak milestone day. */
export const yolKey = (player: string, week: string, stop: number) => `yol:${player}:${week}:${stop}`;
export const seriKey = (player: string, day: string) => `seri:${player}:${day}`;

/** The stops the week's stars have reached. */
export const yolReached = (stars: number, cfg: TrainingConfig): number[] => cfg.yol.stops.flatMap((s, i) => (stars >= s.stars ? [i] : []));

export interface Streak {
  /** Days trained in the streak (a forgiven day is not counted). */
  days: number;
  /** Trained today: otherwise the streak is alive but ends tonight. */
  today: boolean;
  /** The missed day the guard forgave within the last week, if any: the guard is spent until a week has passed. */
  guard: string | null;
  /** The days on which the streak reached a multiple of `block`, oldest first. */
  milestones: string[];
}

/**
 * The streak that runs up to `today`. `days`: the days the player trained (any order).
 * A missed day between two trained days is forgiven when the next forgiven day is at least a
 * week later; two missed days in a row end the streak.
 */
export function trainStreak(days: readonly string[], today: string, block: number): Streak {
  const trained = new Set(days.map(dayNum));
  const t = dayNum(today);
  const run: number[] = [];
  let lastGap = Number.POSITIVE_INFINITY, guard: number | null = null;
  for (let d = trained.has(t) ? t : t - 1; ; d--) {
    if (trained.has(d)) { run.push(d); continue; }
    if (trained.has(d - 1) && lastGap - d >= 7) { lastGap = d; guard ??= d; continue; }
    break;
  }
  run.reverse();
  const milestones: string[] = [];
  for (let k = block; k <= run.length; k += block) milestones.push(numDay(run[k - 1]!));
  return { days: run.length, today: trained.has(t), guard: guard !== null && t - guard < 7 ? numDay(guard) : null, milestones };
}

/** What the server knows: antrenman_yolu_durum() in SQL. */
export interface YolState {
  /** Today (Istanbul) and the Monday of its week. */
  day: string;
  week: string;
  /** Stars earned this week (serbest antrenman earns none). */
  stars: number;
  /** Every day the player trained. */
  days: string[];
  /** Idempotency keys of the rewards already paid. */
  claimed: string[];
  /** Weeks in which the last stop was reached and collected. */
  weeks: number;
}

export interface YolView {
  stars: number;
  stops: (YolStop & { reached: boolean; claimed: boolean })[];
  streak: Streak;
  /** Streak milestone days of the last week that are not paid yet (older ones lapse). */
  seriDue: string[];
  /** Days until the next streak reward. */
  seriLeft: number;
  weeks: number;
}

/** The track and the streak as the screen shows them and as the server pays them. */
export function yolView(st: YolState, player: string, cfg: TrainingConfig): YolView {
  const paid = new Set(st.claimed);
  const y = cfg.yol;
  const streak = trainStreak(st.days, st.day, y.streakDays);
  const from = dayNum(st.day) - 6;
  return {
    stars: st.stars,
    stops: y.stops.map((s, i) => ({ ...s, reached: st.stars >= s.stars, claimed: paid.has(yolKey(player, st.week, i)) })),
    streak,
    seriDue: y.streakCoin > 0 ? streak.milestones.filter((d) => dayNum(d) >= from && !paid.has(seriKey(player, d))) : [],
    seriLeft: y.streakDays - (streak.days % y.streakDays),
    weeks: st.weeks,
  };
}
