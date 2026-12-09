// Create, join and leave a mahalle. The SQL functions do the real work under row
// locks; this function checks names and maps their error codes to HTTP statuses.
import {
  checkName,
  HARITA_MAX_PINS,
  HARITA_SCOPES,
  haritaAlan,
  haritaBot,
  haritaBots,
  haritaBotYer,
  haritaScopes,
  konumGecerli,
  konumHucre,
  konumKaydir,
  kutuGecerli,
  levelForXp,
  sahaCheers,
  yerGecerli,
  type HaritaScope,
} from '../../../packages/economy/src/index.ts';
import { handle, HttpError, json } from '../_shared/http.ts';
import { settleMeydanlar } from '../_shared/meydan.ts';
import { admin, loadEconomyConfig, requirePlayer } from '../_shared/supabase.ts';

const EMBLEMS = ['shield', 'circle', 'diamond'];
const COLORS = ['lime', 'blue', 'red', 'purple', 'teal', 'white'];
const REASONS = ['abuse', 'harassment', 'spam', 'other'];
const CODE = /^[A-Za-z0-9]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Message codes raised by the SQL functions.
const SQL_ERRORS: Record<string, number> = {
  already_member: 409, not_found: 404, full: 409, not_open: 403,
  not_member: 403, not_played: 409, self: 400, too_many: 429, already_cheered: 409, blocked: 403,
  not_captain: 403, too_soon: 409, no_place: 409, busy: 409, recent: 409,
  not_real: 403, building: 409, max: 409, daily_max: 429, no_coin: 409,
  banned: 403, wait: 429,
};

interface HaritaRead {
  mahalle: { id: string; il: number | null; ilce: string | null; gizli: boolean; captain: boolean; yerAt: string | null; level: number; konum: boolean; lat: number | null; lng: number | null };
  list: { id: string; name: string }[];
  botRecords: Record<string, [number, number, number]>;
  botRecent: string[];
}

/** The caller's mahalle's challenges, after closing any whose window has ended. */
async function meydanDurum(playerId: string, config: Awaited<ReturnType<typeof loadEconomyConfig>>) {
  const { data: membership, error: membershipError } = await admin
    .from('mahalle_uye').select('mahalle_id').eq('player_id', playerId).maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) throw new HttpError(403, 'not_member');
  await settleMeydanlar(config, membership.mahalle_id);
  const { data, error } = await admin.rpc('meydan_durum', { p_player: playerId });
  if (error) throw error;
  return data;
}

// The most pins one view of the real map carries.
const HARITA_ALAN_LIMIT = 40;

function botYer(selfId: string, key: string, lat: number, lng: number) {
  const { dx, dy } = haritaBotYer(selfId, key);
  return { dx, dy, ...konumKaydir(lat, lng, dx, dy) };
}

function fail(error: { message: string } | null) {
  if (!error) return;
  const status = SQL_ERRORS[error.message];
  if (status) throw new HttpError(status, error.message);
  throw error;
}

Deno.serve(handle(async (req) => {
  const playerId = await requirePlayer(req);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;

  switch (body.action) {
    case 'create': {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const problem = checkName(name, 'mahalle');
      if (problem) throw new HttpError(400, `name_${problem}`);
      if (!EMBLEMS.includes(body.emblem as string) || !COLORS.includes(body.color as string)) throw new HttpError(400, 'bad_look');
      const { data, error } = await admin.rpc('create_mahalle', {
        p_player: playerId, p_name: name, p_emblem: body.emblem, p_color: body.color, p_open: body.open === true,
      });
      fail(error);
      return json({ ok: true, mahalle: data?.[0] ?? null });
    }
    case 'join': {
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const id = typeof body.id === 'string' ? body.id : '';
      const hop = (await loadEconomyConfig()).mahalle.acikBekleSaat;
      if (CODE.test(code)) {
        fail((await admin.rpc('join_mahalle', { p_player: playerId, p_code: code, p_id: null, p_hop_hours: hop })).error);
      } else if (UUID.test(id)) {
        fail((await admin.rpc('join_mahalle', { p_player: playerId, p_code: null, p_id: id, p_hop_hours: hop })).error);
      } else {
        throw new HttpError(400, 'bad_code');
      }
      return json({ ok: true });
    }
    case 'leave': {
      fail((await admin.rpc('leave_mahalle', { p_player: playerId })).error);
      return json({ ok: true });
    }
    case 'cikar': {
      // The captain or the yardımcı removes a member; the member cannot come back for a while.
      const to = typeof body.to === 'string' ? body.to : '';
      if (!UUID.test(to)) throw new HttpError(400, 'bad_id');
      const m = (await loadEconomyConfig()).mahalle;
      fail((await admin.rpc('mahalle_cikar', { p_by: playerId, p_player: to, p_ban_days: m.kickBanDays, p_yardimci_max: m.yardimciKickPerDay })).error);
      return json({ ok: true });
    }
    case 'engel-kaldir': {
      const to = typeof body.to === 'string' ? body.to : '';
      if (!UUID.test(to)) throw new HttpError(400, 'bad_id');
      fail((await admin.rpc('mahalle_engel_kaldir', { p_by: playerId, p_player: to })).error);
      return json({ ok: true });
    }
    case 'yardimci': {
      // The captain names the yardımcı; `to: null` takes the role back.
      const to = body.to === null ? null : typeof body.to === 'string' && UUID.test(body.to) ? body.to : undefined;
      if (to === undefined) throw new HttpError(400, 'bad_id');
      fail((await admin.rpc('mahalle_yardimci', { p_by: playerId, p_player: to })).error);
      return json({ ok: true });
    }
    case 'acik': {
      if (typeof body.open !== 'boolean') throw new HttpError(400, 'bad_open');
      fail((await admin.rpc('mahalle_acik_yap', { p_by: playerId, p_open: body.open })).error);
      return json({ ok: true });
    }
    case 'acik-yakin': {
      // A player looking for a mahalle: the open ones around the device's cell. The cell is
      // rounded again here and only compared; nothing about it is stored.
      const cell = typeof body.lat === 'number' && typeof body.lng === 'number' ? konumHucre(body.lat, body.lng) : null;
      if (!cell) throw new HttpError(400, 'bad_location');
      const { data, error } = await admin.rpc('acik_yakin', {
        p_player: playerId, p_lat: cell.lat, p_lng: cell.lng, p_radius_km: (await loadEconomyConfig()).mahalle.acikYakinKm, p_limit: 20,
      });
      if (error) throw error;
      return json({ list: data ?? [] });
    }
    case 'cheer': {
      // A preset phrase for a teammate who played today: XP for both, respect for the receiver, no coin.
      const to = typeof body.to === 'string' ? body.to : '';
      const phrase = body.phrase;
      if (!UUID.test(to) || !Number.isInteger(phrase) || (phrase as number) < 0 || (phrase as number) > 4) {
        throw new HttpError(400, 'bad_cheer');
      }
      const config = await loadEconomyConfig();
      const m = config.mahalle;
      const { data: rows, error: xpError } = await admin.from('players').select('id, xp').in('id', [playerId, to]);
      if (xpError) throw xpError;
      const xp = (id: string) => Number(rows?.find((r) => r.id === id)?.xp ?? 0);
      // A lit pitch (mahalle sahası) gives each member one more cheer a day.
      const { data: saha, error: sahaError } = await admin.rpc('saha_acik_of', { p_player: playerId });
      if (sahaError) throw sahaError;
      fail((await admin.rpc('give_cheer', {
        p_from: playerId, p_to: to, p_phrase: phrase, p_per_day: sahaCheers(Number(saha ?? 1), m.cheersPerDay, config.saha), p_received_max: m.cheersReceivedMax,
        p_xp_giver: m.cheerXpGiver, p_xp_receiver: m.cheerXpReceiver,
        p_level_giver: levelForXp(xp(playerId) + m.cheerXpGiver, config),
        p_level_receiver: levelForXp(xp(to) + m.cheerXpReceiver, config),
        p_respect: m.respectCheer,
      })).error);
      return json({ ok: true });
    }
    case 'saha': {
      // The mahalle's pitch, with the config the app draws it from (prices, income, chips).
      const config = await loadEconomyConfig();
      const { data, error } = await admin.rpc('saha_durum', { p_player: playerId });
      if (error) throw error;
      if (!data) throw new HttpError(403, 'not_member');
      return json({ ok: true, saha: data, config: config.saha, cheersPerDay: config.mahalle.cheersPerDay });
    }
    case 'saha-koy': {
      // Coin into the kasa. The app sends which chip, never an amount; `req` makes a retry pay once.
      const chip = body.chip;
      const req = typeof body.req === 'string' && UUID.test(body.req) ? body.req : crypto.randomUUID();
      const config = await loadEconomyConfig();
      const amount = Number.isInteger(chip) ? config.saha.chips[chip as number] : undefined;
      if (!amount) throw new HttpError(400, 'bad_chip');
      const { data, error } = await admin.rpc('saha_koy', {
        p_player: playerId, p_req: req, p_amount: amount, p_costs: config.saha.costs, p_daily_max: config.saha.dailyMax,
        p_min_age_hours: config.mahalle.realMemberMinAgeHours, p_min_matches: config.mahalle.realMemberMinMatches,
        p_build_hours: config.saha.buildHours,
      });
      fail(error);
      return json({ ok: true, ...(data as Record<string, unknown>) });
    }
    case 'report': {
      const to = typeof body.to === 'string' ? body.to : '';
      if (!UUID.test(to) || !REASONS.includes(body.reason as string)) throw new HttpError(400, 'bad_report');
      fail((await admin.rpc('report_player', { p_from: playerId, p_to: to, p_reason: body.reason })).error);
      return json({ ok: true });
    }
    case 'block':
    case 'unblock': {
      const to = typeof body.to === 'string' ? body.to : '';
      if (!UUID.test(to)) throw new HttpError(400, 'bad_block');
      fail((await admin.rpc(body.action === 'block' ? 'block_player' : 'unblock_player', { p_from: playerId, p_to: to })).error);
      return json({ ok: true });
    }
    case 'yer': {
      // The captain places the mahalle: a province and one of its districts from the list, and
      // optionally the device's location. Only its cell of about a kilometre goes any further.
      const il = body.il;
      const ilce = typeof body.ilce === 'string' ? body.ilce : '';
      if (typeof il !== 'number' || !yerGecerli(il, ilce)) throw new HttpError(400, 'bad_place');
      let cell: { lat: number; lng: number } | null = null;
      if (body.lat !== undefined || body.lng !== undefined) {
        if (typeof body.lat !== 'number' || typeof body.lng !== 'number' || !konumGecerli(il, body.lat, body.lng)) throw new HttpError(400, 'bad_location');
        cell = konumHucre(body.lat, body.lng);
      }
      const config = await loadEconomyConfig();
      fail((await admin.rpc('mahalle_yer', {
        p_player: playerId, p_il: il, p_ilce: ilce, p_cooldown_days: config.mahalle.yerChangeDays,
        p_lat: cell?.lat ?? null, p_lng: cell?.lng ?? null,
      })).error);
      return json({ ok: true });
    }
    case 'konum-sil': {
      // The captain takes the location back; the district stays.
      fail((await admin.rpc('mahalle_konum_sil', { p_player: playerId })).error);
      return json({ ok: true });
    }
    case 'gizle': {
      fail((await admin.rpc('mahalle_gizle', { p_player: playerId, p_gizli: body.gizli === true })).error);
      return json({ ok: true });
    }
    case 'harita': {
      const config = await loadEconomyConfig();
      const meydan = await meydanDurum(playerId, config);
      const scope = body.scope as HaritaScope;
      const read = async (sc: HaritaScope) => {
        const { data, error } = await admin.rpc('harita_oku', {
          p_player: playerId, p_scope: sc, p_limit: HARITA_MAX_PINS, p_rematch_days: config.mahalle.meydanRematchDays,
          p_radius_km: config.mahalle.haritaYakinKm,
        });
        if (error) throw error;
        return data as HaritaRead;
      };
      const asked = HARITA_SCOPES.includes(scope);
      let data = await read(asked ? scope : 'yakin');
      const me = data.mahalle;
      if (me.il === null || me.ilce === null) return json({ mahalle: me, scope: null, scopes: [], list: [], meydan });
      // With no scope asked the map opens on the first one: near, when the mahalle has a location.
      const scopes = haritaScopes(me.il, me.konum);
      const used = asked && scopes.includes(scope) ? scope : scopes[0]!;
      if (used !== (asked ? scope : 'yakin')) data = await read(used);
      // Bot mahalleler keep the map alive while an area has few real ones.
      const need = Math.max(0, Math.min(config.mahalle.haritaMinPins, HARITA_MAX_PINS) - data.list.length);
      const bots = haritaBots(haritaAlan(used, me.il, me.ilce), need, me.level, data.list.map((m) => m.name)).map((b) => ({
        id: b.key, name: b.name, emblem: b.emblem, color: b.color, il: me.il, ilce: used === 'ilce' || used === 'yakin' ? me.ilce : null,
        level: b.level, members: null, bot: true, busy: false,
        recent: data.botRecent.includes(b.key), record: data.botRecords[b.key] ?? [0, 0, 0],
        // Near, a bot has a place of its own around us, so it can stand on the real map too.
        ...(used === 'yakin' && me.lat !== null && me.lng !== null ? botYer(me.id, b.key, me.lat, me.lng) : {}),
      }));
      return json({ mahalle: me, scope: used, scopes, list: [...data.list, ...bots], meydan });
    }
    case 'harita-alan': {
      // The real map, panned or zoomed: the mahalleler with a location inside the visible box.
      const box = [body.south, body.west, body.north, body.east];
      if (!box.every((n) => typeof n === 'number') || !kutuGecerli(...(box as [number, number, number, number]))) throw new HttpError(400, 'bad_box');
      const config = await loadEconomyConfig();
      const { data, error } = await admin.rpc('harita_alan', {
        p_player: playerId, p_south: box[0], p_west: box[1], p_north: box[2], p_east: box[3],
        p_limit: HARITA_ALAN_LIMIT, p_rematch_days: config.mahalle.meydanRematchDays,
      });
      if (error) throw error;
      return json({ list: data ?? [] });
    }
    case 'kadro': {
      const id = typeof body.id === 'string' ? body.id : '';
      if (!UUID.test(id)) throw new HttpError(400, 'bad_id');
      const { data, error } = await admin.rpc('harita_kadro', { p_from: playerId, p_id: id });
      fail(error);
      return json(data);
    }
    case 'meydanlar': {
      return json(await meydanDurum(playerId, await loadEconomyConfig()));
    }
    case 'meydan': {
      // Challenge a mahalle on the map (`id`) or one of the area's bots (`bot`: its key).
      const config = await loadEconomyConfig();
      const id = typeof body.id === 'string' ? body.id : '';
      const key = typeof body.bot === 'string' ? body.bot : '';
      let bot: Record<string, unknown> | null = null;
      if (!UUID.test(id)) {
        // The key has to be a bot of an area the caller's mahalle can see; its level follows the caller's.
        const { data: mine, error: mineError } = await admin.rpc('harita_oku', {
          p_player: playerId, p_scope: 'ilce', p_limit: 1, p_rematch_days: config.mahalle.meydanRematchDays,
        });
        if (mineError) throw mineError;
        const me = (mine as HaritaRead | null)?.mahalle;
        if (!me) throw new HttpError(403, 'not_member');
        if (me.il === null || me.ilce === null) throw new HttpError(409, 'no_place');
        const areas = haritaScopes(me.il).map((sc) => haritaAlan(sc, me.il!, me.ilce!));
        const found = areas.some((a) => key.startsWith(`${a}#`)) ? haritaBot(key, me.level) : null;
        if (!found) throw new HttpError(404, 'not_found');
        bot = { ...found };
      }
      const { data, error } = await admin.rpc('meydan_ac', {
        p_player: playerId, p_rakip: bot ? null : id, p_bot: bot,
        p_hours: config.mahalle.meydanHours, p_rematch_days: config.mahalle.meydanRematchDays,
      });
      // Lost a race for the one open place: the same answer as the check inside.
      if (error?.code === '23505') throw new HttpError(409, error.message.includes('gelen') ? 'busy' : 'too_many');
      fail(error);
      return json({ ok: true, id: data });
    }
    default:
      throw new HttpError(400, 'bad_action');
  }
}));
