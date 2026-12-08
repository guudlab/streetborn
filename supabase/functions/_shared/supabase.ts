import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { DEFAULT_CONFIG, type EconomyConfig } from '../../../packages/economy/src/index.ts';
import { HttpError } from './http.ts';

/** Service-role client. Bypasses RLS, so it must only run server-side. */
export const admin: SupabaseClient = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

/**
 * Lets only a caller holding the project's service key through (the schedule, dev-tools).
 * The key the schedule sends can be another form of the service key than the one this
 * function sees (legacy JWT or new secret key), so a key that is not the same string is
 * accepted when it can do an admin-only call. Anything else is a 401.
 */
export async function requireServiceKey(req: Request): Promise<void> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'unauthorized');
  if (token === Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) return;
  const caller = createClient(Deno.env.get('SUPABASE_URL')!, token, { auth: { persistSession: false } });
  const { error } = await caller.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (!error) return;
  // Say which kind of key was refused (never the key) so a wrong repository secret shows in the logs.
  let role = 'not a jwt';
  try { role = String(JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))).role ?? 'none'); } catch { /* keep */ }
  console.warn(`refused a key with role: ${role}`);
  throw new HttpError(401, 'unauthorized');
}

/** Resolves the calling player from the request's JWT. */
export async function requirePlayer(req: Request): Promise<string> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'unauthorized');
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'unauthorized');
  return data.user.id;
}

/** DEFAULT_CONFIG with the live overrides from the `config` table applied. */
export async function loadEconomyConfig(): Promise<EconomyConfig> {
  const { data, error } = await admin.from('config').select('value').eq('key', 'economy').maybeSingle();
  if (error) throw error;
  const live = data?.value ?? {};
  // Grouped blocks merge key by key, so a live override of one number keeps the rest.
  return {
    ...DEFAULT_CONFIG,
    ...live,
    mahalle: { ...DEFAULT_CONFIG.mahalle, ...(live.mahalle ?? {}) },
    career: { ...DEFAULT_CONFIG.career, ...(live.career ?? {}) },
    training: { ...DEFAULT_CONFIG.training, ...(live.training ?? {}) },
    shop: { ...DEFAULT_CONFIG.shop, ...(live.shop ?? {}) },
    lifestyle: { ...DEFAULT_CONFIG.lifestyle, ...(live.lifestyle ?? {}) },
    kariyer: { ...DEFAULT_CONFIG.kariyer, ...(live.kariyer ?? {}) },
    saha: { ...DEFAULT_CONFIG.saha, ...(live.saha ?? {}) },
  };
}

export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]!;
}
