import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DrillInputs, DrillName, HaritaScope, RekorState, Tier, YolState } from '@streetborn/economy';
import { ENGINE_VERSION, type ChanceInput, type MatchResult, type MatchSetup } from '@streetborn/engine';

import type { Character } from '../game/character.ts';
import { SESSION_KEY } from './config.ts';

// The Supabase client (~250 KB) loads on first use, not with the app, so the
// first screen can show without it.
const client = () => import('./supabase.ts').then(m => m.supabase);

export interface Profile {
  playerId: string;
  level: number;
  xp: number;
  coin: number;
  gem: number;
  energy: number;
  energyUpdatedAt: number;
  stats: { shooting: number; passing: number; pace: number; stamina: number };
  /** AP collected toward each stat's next point. */
  ap: { shooting: number; passing: number; pace: number; stamina: number };
  /** Nickname and new-player choices saved by profile-set; null before character creation. */
  nick?: string | null;
  character?: Partial<Character> | null;
  /** Test mode, switched on per player in the database; unlocks the Geliştirici section. */
  testMode?: boolean;
  /** The owner allowed this player to switch test mode on and off. */
  testAllowed?: boolean;
}

export interface Ticket {
  matchId: string; setup: MatchSetup; expiresAt: number; energy: { energy: number; updatedAt: number };
  /** Mahalle matches only: the NPC mahalle the whole mahalle faces today. */
  opponentName?: string;
}

export interface FinishResponse {
  result: MatchResult & { rating: number };
  reward: { coin: number; xp: number; capped: boolean } | null;
  flagged: boolean;
  /** League matches: the coach trust change. */
  trustDelta?: number;
  /** Trial matches: whether the rating reached the trial bar. */
  trialPassed?: boolean;
  /** Morale, a possible injury and achievements unlocked by this match (null for a retried finish). */
  kariyer?: { morale: number; injury: { days: number; kind: InjuryKind } | null; unlocked: { key: string; coin: number }[] } | null;
  player: { coin: number; xp: number; level: number };
}

export class ApiError extends Error {
  constructor(public code: string) { super(code); }
}

/**
 * The player id of the session stored on this device, read straight from storage
 * (no network call, no Supabase client). Null for a new player.
 * On the web, AsyncStorage and supabase-js both use localStorage.
 */
export async function storedPlayerId(): Promise<string | null> {
  const raw = await AsyncStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  const id = (JSON.parse(raw) as { user?: { id?: string } }).user?.id;
  return typeof id === 'string' ? id : null;
}

/** Signs in anonymously the first time; later launches reuse the stored session. */
export async function ensureSession(): Promise<string> {
  const supabase = await client();
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session.user.id;
  const { data: signed, error } = await supabase.auth.signInAnonymously();
  if (error || !signed.user) throw new ApiError(error?.message ?? 'sign_in_failed');
  return signed.user.id;
}

export async function loadProfile(): Promise<Profile> {
  const playerId = await ensureSession();
  const supabase = await client();
  const [p, w, s] = await Promise.all([
    supabase.from('players').select('level, xp, nick, character, test_mode, test_allowed').eq('id', playerId).single(),
    supabase.from('wallets').select('coin, gem, energy, energy_updated_at').eq('player_id', playerId).single(),
    supabase.from('player_stats').select('shooting, passing, pace, stamina, ap_shooting, ap_passing, ap_pace, ap_stamina').eq('player_id', playerId).single(),
  ]);
  const err = p.error ?? w.error ?? s.error;
  if (err) throw new ApiError(err.message);
  if (!p.data || !w.data || !s.data) throw new ApiError('profile_missing');
  return {
    playerId,
    level: p.data.level,
    xp: Number(p.data.xp),
    coin: Number(w.data.coin),
    gem: Number(w.data.gem),
    energy: w.data.energy,
    energyUpdatedAt: Date.parse(w.data.energy_updated_at),
    stats: { shooting: s.data.shooting, passing: s.data.passing, pace: s.data.pace, stamina: s.data.stamina },
    ap: { shooting: s.data.ap_shooting ?? 0, passing: s.data.ap_passing ?? 0, pace: s.data.ap_pace ?? 0, stamina: s.data.ap_stamina ?? 0 },
    nick: p.data.nick ?? null,
    character: p.data.character ?? null,
    testMode: p.data.test_mode === true,
    testAllowed: p.data.test_allowed === true,
  };
}

async function call<T>(name: string, body?: unknown): Promise<T> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.functions.invoke(name, { body: body ?? {} });
  if (error) {
    // Edge Function errors carry { error: code } in the response body.
    const ctx = (error as { context?: Response }).context;
    const code = ctx ? await ctx.json().then((b: { error?: string }) => b.error, () => undefined) : undefined;
    throw new ApiError(code ?? error.message);
  }
  return data as T;
}

export type MatchKind = 'energy' | 'mahalle' | 'league' | 'trial' | 'meydan';
/**
 * `engine` is the newest engine this build plays; older builds leave it out and get engine 3.
 * `refId` is the trial offer of a trial match or the challenge of a meydan match.
 */
export const startMatch = (kind: MatchKind = 'energy', refId?: string) =>
  call<Ticket>('match-start', { kind, ...(kind === 'meydan' ? { meydanId: refId } : { offerId: refId }), engine: ENGINE_VERSION });
export const finishMatch = (matchId: string, inputs: ChanceInput[], durationMs: number) =>
  call<FinishResponse>('match-finish', { matchId, inputs, durationMs });

export type MahalleEmblem = 'shield' | 'circle' | 'diamond';
export type MahalleColor = 'lime' | 'blue' | 'red' | 'purple' | 'teal' | 'white';

export interface MahalleMember { playerId: string; nick: string | null; level: number; joinedAt: string; /** Yaşam items bought (ids). */ life?: string[] }
export interface MahalleInfo {
  id: string; name: string; emblem: MahalleEmblem; color: MahalleColor; code: string; isOpen: boolean;
  captainId: string | null; members: MahalleMember[];
  /** The mahalle's place on the map (plate number, 0 outside Türkiye; district), null until the captain picks. */
  il?: number | null; ilce?: string | null; haritaGizli?: boolean;
  /** The mahalle was placed with a location; where is never sent to the app. */
  konum?: boolean;
  /** The vice captain, who may also remove members. */
  yardimciId?: string | null;
  /** Players removed and still barred; only the captain and the yardımcı get it. */
  engelli?: { playerId: string; nick: string | null; until: string }[] | null;
}
export interface MahallePreview {
  id: string; name: string; emblem: MahalleEmblem; color: MahalleColor; memberCount: number; captainNick: string | null;
}
export interface OpenMahalle {
  id: string; name: string; emblem: MahalleEmblem; color: MahalleColor; memberCount: number;
  /** Only in the near list: whole kilometres from the player, and the district. */
  km?: number; ilce?: string | null;
}

/** The caller's own mahalle, or null when they have none. */
export async function loadMahalle(): Promise<MahalleInfo | null> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('mahalle_overview');
  if (error) throw new ApiError(error.message);
  return (data as MahalleInfo | null) ?? null;
}

export async function previewMahalle(code: string): Promise<MahallePreview | null> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('mahalle_preview', { p_code: code });
  if (error) throw new ApiError(error.message);
  return (data as MahallePreview | null) ?? null;
}

export async function listOpenMahalle(): Promise<OpenMahalle[]> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('open_mahalleler', { p_limit: 20 });
  if (error) throw new ApiError(error.message);
  return (data as OpenMahalle[] | null) ?? [];
}

export const createMahalle = (name: string, emblem: MahalleEmblem, color: MahalleColor, open: boolean) =>
  call<{ ok: true }>('mahalle', { action: 'create', name, emblem, color, open });
export const joinMahalleByCode = (code: string) => call<{ ok: true }>('mahalle', { action: 'join', code });
export const joinMahalleById = (id: string) => call<{ ok: true }>('mahalle', { action: 'join', id });
export const leaveMahalle = () => call<{ ok: true }>('mahalle', { action: 'leave' });
/** Open mahalleler around a location cell (about 1 km); the server only compares it. */
export const listNearOpenMahalle = (lat: number, lng: number) =>
  call<{ list: OpenMahalle[] }>('mahalle', { action: 'acik-yakin', lat, lng }).then(r => r.list);
export const removeMember = (to: string) => call<{ ok: true }>('mahalle', { action: 'cikar', to });
export const liftBan = (to: string) => call<{ ok: true }>('mahalle', { action: 'engel-kaldir', to });
export const setYardimci = (to: string | null) => call<{ ok: true }>('mahalle', { action: 'yardimci', to });
export const setMahalleOpen = (open: boolean) => call<{ ok: true }>('mahalle', { action: 'acik', open });
export const saveProfile = (nick: string, character: Character) => call<{ ok: true }>('profile-set', { nick, character });

export interface MahalleContribution {
  playerId: string; nick: string | null; goals: number; assists: number; opponentGoals: number;
  /** x10 */
  rating: number;
  cheers: number; cheered: boolean;
}
/** The day's opponent: an NPC mahalle, or the Mahalle Ligi rival (with its crest; bot for a bot mahalle). */
export interface MahalleOpponent { name: string; emblem?: MahalleEmblem; color?: MahalleColor; bot?: boolean }
export interface MahalleLastDay {
  day: string; opponent: MahalleOpponent; ourGoals: number; theirGoals: number; result: 'W' | 'D' | 'L';
  summary: {
    motm: string | null; turnout: boolean; fills: number;
    payouts: { player: string; coin: number; xp: number; respect: number }[];
    /** League days: [us, them] in our members' matches and in the rival's. */
    halves?: { ours: [number, number]; theirs: [number, number] };
  };
}
export interface MahalleLigTeam { slot: number; name: string; emblem: MahalleEmblem; color: MahalleColor; level: number; bot: boolean }
/** The week's Mahalle Ligi group of the caller's mahalle. */
export interface MahalleLig {
  week: string;
  /** Today's round, 0 (Monday) .. 6. */
  round: number;
  slot: number;
  teams: MahalleLigTeam[];
  results: { round: number; home: number; away: number; homeGoals: number; awayGoals: number }[];
  /** Live score of today's rival's own matches (their best 7): goals for us, goals for them. */
  rivalHalf: { played: number; us: number; them: number };
}
export interface MahalleToday {
  me: string; day: string; opponent: MahalleOpponent | null; played: boolean;
  contributions: MahalleContribution[]; cheersLeft: number; respect: number; last: MahalleLastDay | null;
  lig?: MahalleLig | null;
}

/** Today's mahalle match (live contributions) and the last settled day. Null without a mahalle. */
export async function loadMahalleToday(): Promise<MahalleToday | null> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('mahalle_bugun');
  if (error) throw new ApiError(error.message);
  return (data as MahalleToday | null) ?? null;
}

/* ---------- Map ("Çevre") and challenges ("meydan okuma") ---------- */

/** One side of a challenge, frozen when it was opened. */
export interface MeydanSide { name: string; emblem: MahalleEmblem; color: MahalleColor; level: number; bot: boolean }
export interface Meydan {
  id: string; status: 'open' | 'closed'; openedAt: string; endsAt: string;
  /** `ev` is the challenger (the home side of the score). */
  ev: MeydanSide; rakip: MeydanSide; evId: string; rakipId: string | null;
  homeGoals: number | null; awayGoals: number | null;
  detail: { home: [number, number]; away: [number, number] } | null;
  /** Live: [goals for, goals against, players] of each side's own matches so far. */
  evHalf: [number, number, number]; rakipHalf: [number, number, number];
  /** The caller has finished a match of this challenge. */
  played: boolean;
}
export interface Meydanlar { mahalleId: string; giden: Meydan | null; gelen: Meydan | null; openedToday: boolean }

export interface HaritaMahalle {
  /** A mahalle id, or the key of a bot. */
  id: string; name: string; emblem: MahalleEmblem; color: MahalleColor;
  il: number | null; ilce: string | null; level: number;
  /** Null for a bot. */
  members: number | null; bot: boolean;
  /** Already has a challenger. */
  busy: boolean;
  /** Met our mahalle in the last days; cannot be challenged again yet. */
  recent: boolean;
  /** Our [won, drawn, lost] against it. */
  record: [number, number, number];
  /** In the "near" scope: whole kilometres east and north of our mahalle, and its cell of about a kilometre. */
  dx?: number; dy?: number; lat?: number; lng?: number;
}
export interface Harita {
  mahalle: { id: string; il: number | null; ilce: string | null; gizli: boolean; captain: boolean; yerAt: string | null; level: number; konum: boolean; lat: number | null; lng: number | null };
  scope: HaritaScope | null; scopes: HaritaScope[];
  list: HaritaMahalle[];
  meydan: Meydanlar;
}
export interface HaritaKadro { id: string; name: string; members: { playerId: string; nick: string | null; level: number; captain: boolean }[]; hidden: number }

export const loadHarita = (scope?: HaritaScope) => call<Harita>('mahalle', { action: 'harita', scope });
/** The mahalleler with a location inside a box of the real map. */
export const loadHaritaAlan = (box: { south: number; west: number; north: number; east: number }) =>
  call<{ list: HaritaMahalle[] }>('mahalle', { action: 'harita-alan', ...box });
export const loadKadro = (id: string) => call<HaritaKadro>('mahalle', { action: 'kadro', id });
export const loadMeydanlar = () => call<Meydanlar>('mahalle', { action: 'meydanlar' });
export const openMeydan = (target: { id: string } | { bot: string }) => call<{ ok: true; id: string }>('mahalle', { action: 'meydan', ...target });
/** Places the mahalle; `konum` (already rounded to its cell) adds the "near" scope. */
export const setMahalleYer = (il: number, ilce: string, konum?: { lat: number; lng: number }) =>
  call<{ ok: true }>('mahalle', { action: 'yer', il, ilce, ...(konum ? { lat: konum.lat, lng: konum.lng } : {}) });
export const clearMahalleKonum = () => call<{ ok: true }>('mahalle', { action: 'konum-sil' });
export const setMahalleGizli = (gizli: boolean) => call<{ ok: true }>('mahalle', { action: 'gizle', gizli });
/** Visible mahalleler per district of a province, or per province without one. Counts only. */
export async function loadYerSayim(il?: number): Promise<Record<string, number>> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('harita_sayim', il === undefined ? {} : { p_il: il });
  if (error) throw error;
  return (data as Record<string, number> | null) ?? {};
}

export const cheerMate = (to: string, phrase: number) => call<{ ok: true }>('mahalle', { action: 'cheer', to, phrase });

/* ---------- Mahalle sahası (shared pitch) ---------- */

export interface SahaConfigView { costs: number[]; income: number[]; chips: number[]; dailyMax: number; buildHours: number; cheerFrom: number; cheerBonus: number }
export interface SahaDurum {
  /** Level last reached (may still be building), the level open now, and when the new one opens (ISO). */
  seviye: number; acik: number; acilis: string | null;
  kasa: number;
  /** Coin the caller put in today. */
  bugun: number;
  /** This week's bricks by current member, most first. */
  tuglalar: { player: string; nick: string | null; amount: number }[];
}
export const loadSaha = () => call<{ ok: true; saha: SahaDurum; config: SahaConfigView; cheersPerDay: number }>('mahalle', { action: 'saha' });
/** Puts the coin of chip `chip` into the kasa; `req` makes a retry pay once. */
export const sahaKoy = (chip: number, req: string) =>
  call<{ ok: true; amount: number; balance: number; kasa: number; seviye: number; acilis: string | null; bugun: number }>('mahalle', { action: 'saha-koy', chip, req });

export type ReportReason = 'abuse' | 'harassment' | 'spam' | 'other';
export const reportPlayer = (to: string, reason: ReportReason) => call<{ ok: true }>('mahalle', { action: 'report', to, reason });
export const blockPlayer = (to: string) => call<{ ok: true }>('mahalle', { action: 'block', to });
export const unblockPlayer = (to: string) => call<{ ok: true }>('mahalle', { action: 'unblock', to });

/** Another player's public profile (oyuncu Edge Function). No coin, gems or ledger; only the Yaşam items, which are meant to be seen. */
export interface PlayerProfile {
  id: string; kod: string; nick: string | null; level: number; character: Partial<Character> | null; me: boolean; mate: boolean;
  stats: { sut: number; pas: number; hiz: number; fizik: number };
  totals: { matches: number; goals: number; assists: number };
  /** Last five match ratings (tenths), oldest first. */
  ratings: number[];
  club: string | null;
  mahalle: { id: string; name: string; emblem: MahalleEmblem; color: MahalleColor } | null;
  trophies: string[]; trophyCount: number;
  /** Yaşam items bought (ids), for the showcase. Missing before the server update. */
  life?: string[];
}
export interface PlayerHit { id: string; kod: string; nick: string | null; level: number; character: Partial<Character> | null; mahalle: string | null }

export const loadPlayer = (who: { id?: string; kod?: string }) => call<{ ok: true; player: PlayerProfile }>('oyuncu', { action: 'profil', ...who }).then(r => r.player);
export const searchPlayers = (q: string) => call<{ ok: true; players: PlayerHit[] }>('oyuncu', { action: 'ara', q }).then(r => r.players);
export const setSearchable = (value: boolean) => call<{ ok: true; value: boolean }>('oyuncu', { action: 'aranabilir', value });

/** Ids of the players the caller blocked. */
export async function loadBlocked(): Promise<string[]> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('engellenenler');
  if (error) throw new ApiError(error.message);
  return (data as string[] | null) ?? [];
}

export interface LeagueTeamInfo { key: string; name: string; goalkeeping: number; attack: number }
export interface CareerOffer {
  id: string; kind: 'direct' | 'trial' | 'better' | 'renew' | 'promote' | 'weaker'; tier: number;
  clubKey: string; clubName: string; salaryWeekly: number; status: 'open' | 'trial_passed' | 'trial_failed';
}
export interface Career {
  today: string;
  /** Coach trust 0..100. */
  trust: number;
  progress: { level: number; matches: number; mahalleMatches: number };
  contract: { tier: number; clubKey: string; clubName: string; salaryWeekly: number; seasonId: string | null; active: boolean } | null;
  season: {
    id: string; seed: string; tier: number; startDay: string; teams: LeagueTeamInfo[]; status: 'active' | 'done';
    place: number | null; prize: number | null; days: { round: number; played: boolean; us: number; them: number }[];
  } | null;
  offers: CareerOffer[];
}

/** A real player in the club league: a teammate, a rival's player or a scorer. Nothing economic. */
export interface SquadPlayer { id: string; kod: string; nick: string | null; level: number; goals: number; club?: string; me?: boolean }
export interface Squad {
  /** Real players of the caller's club (the caller aside), at most 10; `mateCount` counts them all. */
  mates: SquadPlayer[];
  mateCount: number;
  /** Real players of the club asked for (today's rival), at most 5. */
  rivals: SquadPlayer[];
  /** The tier's ten top scorers of the running season. */
  scorers: SquadPlayer[];
  myGoals: number;
  myRank: number;
}

/** Real players around the caller's club (kulup_kadro). Null without an active contract. */
export async function loadSquad(rivalKey: string | null): Promise<Squad | null> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('kulup_kadro', { p_rival: rivalKey });
  if (error) throw new ApiError(error.message);
  return (data as Squad | null) ?? null;
}

export interface GemGrant { coin: number; gem: number; levels: number[] }
/** Runs the day's career work on the server (missed days, season end, salary, first offers, starting and level gems). */
export const careerStatus = () =>
  call<{ salary: number; seasonEnded: { place: number; prize: number } | null; gems?: GemGrant; jobs?: number }>('career', { action: 'status' });
export const acceptOffer = (offerId: string) => call<{ ok: true }>('career', { action: 'accept', offerId });

export async function loadCareer(): Promise<Career | null> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('kariyer');
  if (error) throw new ApiError(error.message);
  return (data as Career | null) ?? null;
}

export type ServerStat = 'shooting' | 'passing' | 'pace' | 'stamina';
export interface TrainResponse {
  grade: 'perfect' | 'good' | 'miss' | null; ap: number; xp: number; coin: number;
  stat: { name: ServerStat; before: number; after: number; ap: number };
  player: { xp: number; level: number; coin: number };
  energy: { energy: number; updatedAt: number } | null;
}
export const trainPrivate = (stat: ServerStat) => call<TrainResponse>('train', { action: 'private', stat });

/** The pair of boots in use and the talim it has left. */
export interface Boots { id: string; usesLeft: number }

/** A started mini game: the seed and tier to play, and what it takes for 1, 2 and 3 stars. */
export interface DrillTicket {
  session: number; seed: number; tier: Tier; stars: [number, number, number];
  record: number | null; kerem: number; kind: 'free' | 'energy' | 'practice';
  energy: { energy: number; updatedAt: number } | null;
}
export interface DrillFinish {
  score: number; stars: number; grade: 'perfect' | 'good' | 'miss'; ap: number; bootAp: number; xp: number;
  /** Null for omuz oku, which trains no stat. */
  stat: { name: ServerStat; before: number; after: number; ap: number } | null;
  player: { xp: number; level: number; coin: number };
  record: { best: number; previous: number | null };
  boots: Boots | null;
  /** Coach trust the drill of the day added at a club (0 or 1). */
  trust: number;
}
/** Spends today's free drill (then 1 energy) and returns the seed of the mini game. `practice`: serbest antrenman, which spends and pays nothing. */
export const startDrill = (stat: DrillName, practice = false) => call<DrillTicket>('train', { action: 'start', stat, ...(practice && { practice: true }) });
/** Sends what the player did; the server scores it with the same rules and pays. */
export const finishDrill = (session: number, inputs: DrillInputs) => call<DrillFinish>('train', { action: 'finish', session, inputs });

export interface TrainingToday {
  free: number; energy: number; private: number;
  /** Today's best stars and the best score ever, per drill. */
  stars: Partial<Record<DrillName, number>>;
  records: Partial<Record<DrillName, number>>;
  boots: Boots | null;
  /** Trained the three days before: one more free drill today. */
  streak: boolean;
  /** The week's antrenman yolu and the training days (absent on a server from before it). */
  yol?: YolState;
}

/** Today's training counts, stars and records, and the boots in use. */
export async function loadTrainingToday(): Promise<TrainingToday> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('antrenman_bugun');
  if (error) throw new ApiError(error.message);
  return data as TrainingToday;
}

/** The mahalle's drill records: all time, this week and last week (the player alone without a mahalle). */
export async function loadRekorlar(): Promise<RekorState | null> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('antrenman_rekorlar');
  if (error) throw new ApiError(error.message);
  return (data as RekorState | null) ?? null;
}

/** Collects a reached stop of the week's antrenman yolu (its index) or the streak's reward ('seri'). The server checks what is earned. */
export const claimYol = (what: number | 'seri') =>
  call<{ coin: number; balance: number | null; yol: YolState }>('train', what === 'seri' ? { action: 'claim', what: 'seri' } : { action: 'claim', what: 'yol', stop: what });

export const refillEnergy = () => call<{ gem: number; energy: { energy: number; updatedAt: number } }>('shop', { action: 'refill' });
export const buyItem = (itemId: string) => call<{ currency: 'coin' | 'gem'; price: number; balance: number }>('shop', { action: 'buy', itemId });
export const equipItem = (itemId: string, on: boolean) => call<{ ok: true }>('shop', { action: 'equip', itemId, on });
/** Buys a Yaşam item at its config price (coin). */
export const buyLife = (itemId: string) => call<{ price: number; balance: number }>('shop', { action: 'life', itemId });
/** Collects the halısaha income waiting since the last collection. */
export const claimHalisaha = () => call<{ coin: number; days: number; balance: number }>('shop', { action: 'halisaha' });
/** Buys a pair of krampon at its config price (coin). */
export const buyBoots = (itemId: string) => call<{ price: number; balance: number; usesLeft: number }>('shop', { action: 'boots', itemId });

/** Collects the gems of the player's store purchases (read from RevenueCat on the server). */
export const syncPurchases = () => call<{ paid: number; gem: number }>('iap', {});

export interface OwnedItem { id: string; equipped: boolean; /** Boots only: talim left. */ usesLeft?: number | null }
export interface CatalogItem { id: string; kind: string; priceGem: number | null; priceCoin: number | null }
export interface ShopToday { refills: number; adEnergy: number; adDouble: number; items: OwnedItem[]; catalog: CatalogItem[]; /** Whole days since the halısaha last paid (uncapped). */ halisahaDays?: number }

/** Today's refills and rewarded ads, the caller's items and the price list. */
export async function loadShopToday(): Promise<ShopToday> {
  await ensureSession();
  const supabase = await client();
  const { data, error } = await supabase.rpc('dukkan_bugun');
  if (error) throw new ApiError(error.message);
  return data as ShopToday;
}

// Career features (oyuncu Edge Function): form, morale, the day's choice, injuries, achievements, the weekly duel.
export type InjuryKind = 'ankle' | 'muscle' | 'knee';
export type FormLevel = 'none' | 'cold' | 'normal' | 'good' | 'hot';
export type Choice = 'rest' | 'work' | 'hang';
export interface WeekScore { matches: number; goals: number; assists: number; score: number }
export interface DuelView {
  week: string;
  daysLeft: number;
  rival: { kind: 'friend' | 'npc'; id: string | null; nick: string | null; level: number };
  me: WeekScore;
  them: WeekScore;
  record: { win: number; lose: number; draw: number };
  minMatches: number;
  winCoin: number;
  winRespect: number;
}
export interface AchievementView { key: string; group: 'match' | 'mahalle' | 'club'; coin: number; target: number; value: number; unlocked: boolean }
export interface Kariyer {
  coin: number;
  morale: number;
  form: { level: FormLevel; avg: number; ratings: number[] };
  injury: { until: number; kind: InjuryKind } | null;
  choice: Choice | null;
  choseToday: boolean;
  massageCost: number;
  duel: DuelView;
  settled: { week: string; status: 'win' | 'lose' | 'draw' | 'void'; coin: number; respect: number; rivalNick: string | null }[];
  achievements: AchievementView[];
  unlocked: { key: string; coin: number }[];
  totals: { matches: number; goals: number; assists: number };
  /** The day's phone event; missing from older servers. */
  phone?: PhoneView | null;
}
export interface PhoneFx { morale: number; respect: number; trust: number; coin: number }
export interface PhoneView { day: string; key: string; from: string; a: PhoneFx; b: PhoneFx; answer: 0 | 1 | null }
export const kariyerDurum = () => call<Kariyer>('oyuncu', { action: 'durum' });
export const kariyerSec = (choice: Choice) => call<{ ok: true }>('oyuncu', { action: 'sec', choice });
export const kariyerTelefon = (key: string, answer: 0 | 1) => call<{ ok: true }>('oyuncu', { action: 'telefon', key, answer });
export const kariyerMasaj = () => call<{ ok: true; coin: number }>('oyuncu', { action: 'masaj' });

/** Deletes the account and all its game data on the server. Cannot be undone. */
export type DevAction = 'mode' | 'days' | 'coin' | 'gem' | 'level' | 'energy' | 'trust' | 'resetDay' | 'injury' | 'morale' | 'respect' | 'stats' | 'offer' | 'resetCareer' | 'achievements' | 'mahalleClose';
/** Test mode only: the server refuses (403 forbidden) any player without the switch. */
export const devTool = (action: DevAction, value?: number) => call<Record<string, unknown>>('dev-tools', { action, value });
export const deleteAccount = () => call<{ ok: true }>('account-delete', { confirm: true });
