// Closes the challenges ("meydan okuma") whose window has ended. Called by the nightly
// mahalle-close job for everyone and by the `mahalle` function for the caller's mahalle,
// so a result shows as soon as someone looks. Safe to repeat: settle_meydan closes each once.
import { settleMeydan, type DayContribution, type EconomyConfig } from '../../../packages/economy/src/index.ts';
import { admin } from './supabase.ts';

interface Pending { id: string; home: DayContribution[]; away: DayContribution[] }

export async function settleMeydanlar(config: EconomyConfig, mahalleId: string | null, limit = 200): Promise<number> {
  const { data, error } = await admin.rpc('meydan_to_settle', { p_mahalle: mahalleId, p_limit: limit });
  if (error) throw error;
  let settled = 0;
  for (const m of (data ?? []) as Pending[]) {
    const s = settleMeydan(m, config);
    const { data: done, error: settleError } = await admin.rpc('settle_meydan', {
      p_id: m.id, p_home: s.homeGoals, p_away: s.awayGoals, p_detail: s.detail,
      p_respect: s.respect.map((r) => ({ player: r.playerId, respect: r.respect })),
    });
    if (settleError) throw settleError;
    if (done) settled++;
  }
  return settled;
}
