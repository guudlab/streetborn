import type { DrillName } from './drills.ts';

// Mahalle record board: who holds the best score of a drill among the mahalle's members,
// all time and by week. The server sends the rows (antrenman_rekorlar() in SQL); the ranking
// and "rekorun geçildi" are worked out here.

export interface RekorMember {
  id: string;
  name: string;
  /** Best score ever per drill, and when it was set. */
  records: Partial<Record<DrillName, { best: number; at: string }>>;
  /** Best score of this week and of the last one, per drill. */
  week: Partial<Record<DrillName, number>>;
  last: Partial<Record<DrillName, number>>;
}
export interface RekorState { week: string; me: string; members: RekorMember[] }
export type RekorScope = 'all' | 'week' | 'last';
export interface RekorRow { id: string; name: string; score: number; rank: number; me: boolean }

/** The members who have a score on the drill, best first; equal scores share a rank. */
export function rekorBoard(st: RekorState, drill: DrillName, scope: RekorScope): RekorRow[] {
  const rows = st.members.flatMap((m) => {
    const score = scope === 'all' ? m.records[drill]?.best : m[scope][drill];
    return score === undefined ? [] : [{ id: m.id, name: m.name, score, rank: 0, me: m.id === st.me }];
  });
  // Equal scores: the player first, so a tie never reads as being behind.
  rows.sort((a, b) => b.score - a.score || Number(b.me) - Number(a.me));
  rows.forEach((r, i) => { r.rank = i > 0 && rows[i - 1]!.score === r.score ? rows[i - 1]!.rank : i + 1; });
  return rows;
}

export interface RekorPassed { drill: DrillName; id: string; name: string; best: number }

/** Members who beat the player's record on a drill after the player set it: the best of them per drill. */
export function rekorPassed(st: RekorState): RekorPassed[] {
  const mine = st.members.find((m) => m.id === st.me)?.records ?? {};
  const out: RekorPassed[] = [];
  for (const [drill, own] of Object.entries(mine) as [DrillName, { best: number; at: string }][]) {
    let top: RekorPassed | null = null;
    for (const m of st.members) {
      const r = m.records[drill];
      if (m.id === st.me || !r || r.best <= own.best || Date.parse(r.at) <= Date.parse(own.at)) continue;
      if (!top || r.best > top.best) top = { drill, id: m.id, name: m.name, best: r.best };
    }
    if (top) out.push(top);
  }
  return out;
}
