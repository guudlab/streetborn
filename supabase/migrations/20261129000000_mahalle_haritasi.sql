-- Mahalle map ("Çevre") and challenges from it ("meydan okuma").
--
-- A mahalle places itself in a province and district its captain picks from a list
-- (packages/economy yerler.ts). No device location is ever stored. The map lists the
-- visible mahalleler of the district, province or everywhere; a captain can hide the
-- mahalle. A challenge is a friendly in the Mahalle Ligi's two halves: within the
-- window each side's members play one match of their own, and NPC children fill the
-- empty slots at settlement. Those matches cost and pay like energy matches (ledger
-- reason 'match', inside the daily cap); the challenge itself pays respect only.
--
-- As everywhere: clients never write. The `mahalle` Edge Function calls the
-- service-role functions below; the only client read is harita_sayim().

alter table public.mahalle
  -- Plate number 1..81, or 0 for a mahalle outside Türkiye. Null: not on the map yet.
  add column il           smallint check (il between 0 and 81),
  add column ilce         text check (char_length(ilce) <= 40),
  add column harita_gizli boolean not null default false,
  add column yer_at       timestamptz,
  add constraint mahalle_yer_check check ((il is null) = (ilce is null));
create index mahalle_yer on public.mahalle (il, ilce) where il is not null and not harita_gizli;

create table public.meydan (
  id         uuid primary key default gen_random_uuid(),
  -- The challenger ("ev", the home side of the score).
  mahalle_id uuid not null references public.mahalle (id) on delete cascade,
  -- The challenged mahalle; null for a bot, or once that mahalle is gone (then all NPC children).
  rakip_id   uuid references public.mahalle (id) on delete set null,
  rakip_key  text,
  -- Snapshots at the start, so strength and crest cannot change mid-challenge: {name, emblem, color, level, bot}.
  ev         jsonb not null,
  rakip      jsonb not null,
  day        date not null,
  opened_by  uuid references public.players (id) on delete set null,
  opened_at  timestamptz not null default now(),
  ends_at    timestamptz not null,
  status     text not null default 'open' check (status in ('open', 'closed')),
  home_goals smallint,
  away_goals smallint,
  -- {"home": [home, away] in the challenger's matches, "away": [home, away] in the rival's}.
  detail     jsonb,
  settled_at timestamptz,
  check (rakip_id is distinct from mahalle_id)
);
-- A mahalle opens one challenge a day and has one open at a time; it is the target of one at a time.
create unique index meydan_giden_gun  on public.meydan (mahalle_id, day);
create unique index meydan_giden_acik on public.meydan (mahalle_id) where status = 'open';
create unique index meydan_gelen_acik on public.meydan (rakip_id) where status = 'open' and rakip_id is not null;
create index meydan_rakip on public.meydan (rakip_id, opened_at desc) where rakip_id is not null;
create index meydan_bitis on public.meydan (ends_at) where status = 'open';

alter table public.matches drop constraint matches_kind_check;
alter table public.matches
  add constraint matches_kind_check check (kind in ('energy', 'mahalle', 'league', 'trial', 'meydan')),
  add column meydan_id uuid references public.meydan (id) on delete set null;
-- One match per player and challenge. An abandoned ticket is marked expired by the next start.
create unique index matches_meydan on public.matches (meydan_id, player_id)
  where kind = 'meydan' and status <> 'expired';

-- A member's finished match of a challenge. side 0: the challenger's, 1: the rival's.
create table public.meydan_katki (
  meydan_id      uuid not null references public.meydan (id) on delete cascade,
  player_id      uuid not null references public.players (id) on delete cascade,
  side           smallint not null check (side in (0, 1)),
  match_id       uuid not null references public.matches (id) on delete cascade,
  goals          smallint not null,
  assists        smallint not null,
  opponent_goals smallint not null,
  rating         smallint not null,
  primary key (meydan_id, player_id)
);

alter table public.meydan       enable row level security;
alter table public.meydan_katki enable row level security;
-- No policies on purpose: reads go through the functions below.

-- Average member level of a mahalle (at least 1).
create function public.mahalle_seviye(p_mahalle uuid) returns integer
language sql stable security definer set search_path = public as $$
  select greatest(1, coalesce(round(avg(p.level))::integer, 1))
    from mahalle_uye u join players p on p.id = u.player_id
   where u.mahalle_id = p_mahalle;
$$;

-- Closed challenges between two mahalleler as [won, drawn, lost] for the first one.
create function public.meydan_karne(p_a uuid, p_b uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_array(
    count(*) filter (where (m.mahalle_id = p_a and m.home_goals > m.away_goals) or (m.rakip_id = p_a and m.away_goals > m.home_goals)),
    count(*) filter (where m.home_goals = m.away_goals),
    count(*) filter (where (m.mahalle_id = p_a and m.home_goals < m.away_goals) or (m.rakip_id = p_a and m.away_goals < m.home_goals)))
    from meydan m
   where m.status = 'closed'
     and ((m.mahalle_id = p_a and m.rakip_id = p_b) or (m.mahalle_id = p_b and m.rakip_id = p_a));
$$;

-- ---------------------------------------------------------------------------
-- Writes (service role only; called by the `mahalle`, `match-start` and `mahalle-close` functions)
-- ---------------------------------------------------------------------------

-- The captain places the mahalle (the Edge Function has checked the pair against the list).
-- Moving again waits p_cooldown_days. Errors: not_member, not_captain, too_soon.
create function public.mahalle_yer(p_player uuid, p_il smallint, p_ilce text, p_cooldown_days integer) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_player for update of m;
  if not found then raise exception 'not_member'; end if;
  if v.captain_id is distinct from p_player then raise exception 'not_captain'; end if;
  if v.il is not null and v.il = p_il and v.ilce = p_ilce then return; end if;
  if v.il is not null and v.yer_at > now() - make_interval(days => p_cooldown_days) then raise exception 'too_soon'; end if;
  update mahalle set il = p_il, ilce = p_ilce, yer_at = now() where id = v.id;
end $$;

-- The captain hides the mahalle from the map, or shows it again. Errors: not_member, not_captain.
create function public.mahalle_gizle(p_player uuid, p_gizli boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_player for update of m;
  if not found then raise exception 'not_member'; end if;
  if v.captain_id is distinct from p_player then raise exception 'not_captain'; end if;
  update mahalle set harita_gizli = p_gizli where id = v.id;
end $$;

-- Opens a challenge against a mahalle on the map (p_rakip) or a bot (p_bot: {key, name,
-- emblem, color, level}, built by the Edge Function). Errors: not_member, no_place (the
-- challenger is not on the map), too_many (one a day, one open at a time), not_found,
-- busy (the target already has a challenger), recent (the pair met in the last days).
create function public.meydan_ac(p_player uuid, p_rakip uuid, p_bot jsonb, p_hours integer, p_rematch_days integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me mahalle;
  v_r mahalle;
  v_key text := p_bot->>'key';
  v_since timestamptz := now() - make_interval(days => p_rematch_days);
  v_ev jsonb;
  v_id uuid;
begin
  select m.* into v_me from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_player;
  if not found then raise exception 'not_member'; end if;
  perform pg_advisory_xact_lock(hashtext('meydan:' || v_me.id::text));
  if v_me.il is null then raise exception 'no_place'; end if;
  if exists (select 1 from meydan where mahalle_id = v_me.id and (status = 'open' or day = mahalle_today())) then
    raise exception 'too_many';
  end if;
  v_ev := jsonb_build_object('name', v_me.name, 'emblem', v_me.emblem, 'color', v_me.color,
                             'level', mahalle_seviye(v_me.id), 'bot', false);

  if p_rakip is not null then
    select * into v_r from mahalle where id = p_rakip for update;
    if not found or v_r.il is null or v_r.harita_gizli or v_r.id = v_me.id then raise exception 'not_found'; end if;
    if exists (select 1 from meydan where rakip_id = v_r.id and status = 'open') then raise exception 'busy'; end if;
    if exists (select 1 from meydan
                where opened_at > v_since
                  and ((mahalle_id = v_me.id and rakip_id = v_r.id) or (mahalle_id = v_r.id and rakip_id = v_me.id))) then
      raise exception 'recent';
    end if;
    insert into meydan (mahalle_id, rakip_id, ev, rakip, day, opened_by, ends_at)
    values (v_me.id, v_r.id, v_ev,
            jsonb_build_object('name', v_r.name, 'emblem', v_r.emblem, 'color', v_r.color,
                               'level', mahalle_seviye(v_r.id), 'bot', false),
            mahalle_today(), p_player, now() + make_interval(hours => p_hours))
    returning id into v_id;
  else
    if v_key is null then raise exception 'not_found'; end if;
    if exists (select 1 from meydan where mahalle_id = v_me.id and rakip_key = v_key and opened_at > v_since) then
      raise exception 'recent';
    end if;
    insert into meydan (mahalle_id, rakip_key, ev, rakip, day, opened_by, ends_at)
    values (v_me.id, v_key, v_ev,
            jsonb_build_object('name', p_bot->>'name', 'emblem', p_bot->>'emblem', 'color', p_bot->>'color',
                               'level', (p_bot->>'level')::integer, 'bot', true),
            mahalle_today(), p_player, now() + make_interval(hours => p_hours))
    returning id into v_id;
  end if;
  return v_id;
end $$;

-- Like begin_match, for a member's match of an open challenge. Errors: not_found (no
-- such open challenge), not_member (of neither side), already_played.
create function public.begin_meydan_match(
  p_player uuid,
  p_expected_version integer,
  p_energy smallint,
  p_energy_updated_at timestamptz,
  p_engine_version smallint,
  p_seed bigint,
  p_chances smallint,
  p_shooting smallint,
  p_passing smallint,
  p_opponent_goalkeeping smallint,
  p_opponent_attack smallint,
  p_expires_at timestamptz,
  p_meydan uuid
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v meydan;
  v_mahalle uuid;
  v_match uuid;
begin
  select * into v from meydan where id = p_meydan;
  if not found or v.status <> 'open' or v.ends_at <= now() then raise exception 'not_found'; end if;
  select mahalle_id into v_mahalle from mahalle_uye where player_id = p_player;
  if v_mahalle is null or (v_mahalle is distinct from v.mahalle_id and v_mahalle is distinct from v.rakip_id) then
    raise exception 'not_member';
  end if;

  -- Free the place when the earlier ticket ran out unfinished.
  update matches set status = 'expired'
   where meydan_id = p_meydan and player_id = p_player and kind = 'meydan' and status = 'open' and expires_at < now();
  if exists (select 1 from matches where meydan_id = p_meydan and player_id = p_player and kind = 'meydan' and status <> 'expired') then
    raise exception 'already_played';
  end if;

  update wallets
     set energy = p_energy, energy_updated_at = p_energy_updated_at, version = version + 1
   where player_id = p_player and version = p_expected_version;
  if not found then
    raise exception 'wallet_version_conflict' using errcode = '40001';
  end if;

  insert into matches (player_id, kind, mahalle_id, meydan_id, day, engine_version, seed, chances, shooting, passing,
                       opponent_goalkeeping, opponent_attack, expires_at)
  values (p_player, 'meydan', v_mahalle, p_meydan, mahalle_today(), p_engine_version, p_seed, p_chances, p_shooting, p_passing,
          p_opponent_goalkeeping, p_opponent_attack, p_expires_at)
  returning id into v_match;
  return v_match;
end $$;

-- finish_match as before, plus: a finished challenge match becomes the player's
-- contribution to its side while the challenge is open. Its coin goes under reason
-- 'match', like an energy match, so the daily cap counts it.
create or replace function public.finish_match(
  p_match uuid,
  p_player uuid,
  p_shots smallint,
  p_shots_on_target smallint,
  p_goals smallint,
  p_assists smallint,
  p_team_goals smallint,
  p_opponent_goals smallint,
  p_rating smallint,
  p_duration_ms integer,
  p_inputs jsonb,
  p_flag_reasons text[],
  p_coin integer,
  p_xp integer,
  p_level integer,
  p_extra jsonb default '{}'::jsonb
) returns table (coin bigint, xp bigint, level integer, already_finished boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_flagged boolean := coalesce(array_length(p_flag_reasons, 1), 0) > 0;
  v_kind text;
  v_mahalle uuid;
  v_day date;
  v_season uuid;
  v_round smallint;
  v_offer uuid;
  v_meydan uuid;
begin
  update matches
     set status = 'finished', shots = p_shots, shots_on_target = p_shots_on_target, goals = p_goals,
         assists = p_assists, team_goals = p_team_goals, opponent_goals = p_opponent_goals,
         rating = p_rating, duration_ms = p_duration_ms, inputs = p_inputs,
         flagged = v_flagged, flag_reasons = p_flag_reasons,
         coin_reward = p_coin, xp_reward = p_xp, finished_at = now()
   where id = p_match and player_id = p_player and status = 'open'
   returning matches.kind, matches.mahalle_id, matches.day, matches.season_id, matches.round, matches.offer_id, matches.meydan_id
        into v_kind, v_mahalle, v_day, v_season, v_round, v_offer, v_meydan;

  if not found then
    return query
      select w.coin, p.xp, p.level, true
        from wallets w join players p on p.id = w.player_id
       where w.player_id = p_player;
    return;
  end if;

  perform grant_currency(p_player, 'coin', p_coin,
                         case v_kind when 'mahalle' then 'mahalle_match' when 'league' then 'league_match'
                                     when 'trial' then 'trial_match' else 'match' end,
                         p_match::text, 'match:' || p_match::text);
  -- The level is computed in TypeScript from the new XP total (levelForXp).
  update players set xp = players.xp + p_xp, level = greatest(players.level, p_level) where id = p_player;

  -- A flagged match still pays its small base but never counts toward the mahalle score.
  if v_kind = 'mahalle' and not v_flagged
     and exists (select 1 from mahalle_gun g where g.mahalle_id = v_mahalle and g.day = v_day and g.status = 'open') then
    insert into mahalle_katki (mahalle_id, day, player_id, match_id, goals, assists, opponent_goals, rating)
    values (v_mahalle, v_day, p_player, p_match, p_goals, p_assists, p_opponent_goals, p_rating)
    on conflict do nothing;
  end if;

  if v_kind = 'meydan' and not v_flagged then
    insert into meydan_katki (meydan_id, player_id, side, match_id, goals, assists, opponent_goals, rating)
    select m.id, p_player, case when m.mahalle_id = v_mahalle then 0 else 1 end, p_match,
           p_goals, p_assists, p_opponent_goals, p_rating
      from meydan m
     where m.id = v_meydan and m.status = 'open'
    on conflict do nothing;
  end if;

  if v_kind = 'league' then
    insert into league_days (season_id, round, player_id, played, match_id, us, them)
    values (v_season, v_round, p_player, true, p_match, p_team_goals, p_opponent_goals)
    on conflict do nothing;
    if found then
      update players
         set coach_trust = greatest(0, least(100, coach_trust + coalesce((p_extra->>'trustDelta')::integer, 0)))
       where id = p_player;
    end if;
  end if;

  if v_kind = 'trial' then
    update offers
       set status = case when coalesce((p_extra->>'trialPassed')::boolean, false) then 'trial_passed' else 'trial_failed' end
     where id = v_offer and status = 'open';
  end if;

  if v_flagged then
    insert into flags (player_id, kind, detail)
    values (p_player, 'match', jsonb_build_object('match_id', p_match, 'reasons', p_flag_reasons));
  end if;

  return query
    select w.coin, p.xp, p.level, false
      from wallets w join players p on p.id = w.player_id
     where w.player_id = p_player;
end $$;

-- Challenges whose window has ended, oldest first, with both sides' contributions:
-- [{id, home: [...], away: [...]}]. With p_mahalle only the ones that mahalle is in.
create function public.meydan_to_settle(p_mahalle uuid, p_limit integer) returns jsonb
language sql stable security definer set search_path = public as $$
  with pending as (
    select m.id, m.ends_at from meydan m
     where m.status = 'open' and m.ends_at <= now()
       and (p_mahalle is null or m.mahalle_id = p_mahalle or m.rakip_id = p_mahalle)
     order by m.ends_at
     limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'home', (select coalesce(jsonb_agg(jsonb_build_object('playerId', k.player_id, 'goals', k.goals, 'assists', k.assists,
                                                           'opponentGoals', k.opponent_goals, 'rating', k.rating)), '[]'::jsonb)
               from meydan_katki k where k.meydan_id = p.id and k.side = 0),
    'away', (select coalesce(jsonb_agg(jsonb_build_object('playerId', k.player_id, 'goals', k.goals, 'assists', k.assists,
                                                           'opponentGoals', k.opponent_goals, 'rating', k.rating)), '[]'::jsonb)
               from meydan_katki k where k.meydan_id = p.id and k.side = 1)
  ) order by p.ends_at), '[]'::jsonb)
  from pending p;
$$;

-- Closes a challenge. p_respect: [{player, respect}]. Safe to repeat: a closed challenge
-- returns false and gives nothing again. Never touches a wallet.
create function public.settle_meydan(p_id uuid, p_home smallint, p_away smallint, p_detail jsonb, p_respect jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  update meydan
     set status = 'closed', home_goals = p_home, away_goals = p_away, detail = p_detail, settled_at = now()
   where id = p_id and status = 'open' and ends_at <= now();
  if not found then return false; end if;
  for r in select * from jsonb_to_recordset(p_respect) as t(player uuid, respect integer) loop
    -- Only players who really played this challenge can be paid.
    update players set respect = greatest(0, players.respect + r.respect)
     where id = r.player and exists (select 1 from meydan_katki k where k.meydan_id = p_id and k.player_id = r.player);
  end loop;
  return true;
end $$;

-- ---------------------------------------------------------------------------
-- Reads for the Edge Function (service role only; the caller is always p_player)
-- ---------------------------------------------------------------------------

-- One challenge as the app shows it. The halves are live: [goals for, goals against,
-- players] of each side's best seven so far (the 7 mirrors EconomyConfig.mahalle.slots).
create function public.meydan_json(p_id uuid, p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'status', m.status, 'openedAt', m.opened_at, 'endsAt', m.ends_at,
    'ev', m.ev, 'rakip', m.rakip, 'evId', m.mahalle_id, 'rakipId', m.rakip_id,
    'homeGoals', m.home_goals, 'awayGoals', m.away_goals, 'detail', m.detail,
    'evHalf', (
      select jsonb_build_array(coalesce(sum(b.goals + b.assists), 0), coalesce(sum(b.opponent_goals), 0), count(*))
        from (select k.goals, k.assists, k.opponent_goals from meydan_katki k where k.meydan_id = m.id and k.side = 0
               order by k.rating desc, k.goals + k.assists desc, k.player_id limit 7) b),
    'rakipHalf', (
      select jsonb_build_array(coalesce(sum(b.goals + b.assists), 0), coalesce(sum(b.opponent_goals), 0), count(*))
        from (select k.goals, k.assists, k.opponent_goals from meydan_katki k where k.meydan_id = m.id and k.side = 1
               order by k.rating desc, k.goals + k.assists desc, k.player_id limit 7) b),
    'played', exists (select 1 from matches x where x.meydan_id = m.id and x.player_id = p_player and x.kind = 'meydan' and x.status = 'finished'),
    'counted', exists (select 1 from meydan_katki k where k.meydan_id = m.id and k.player_id = p_player)
  )
  from meydan m where m.id = p_id;
$$;

-- The caller's mahalle's challenges: the one it opened and the one it received, each
-- while open and for two days after it closed.
create function public.meydan_durum(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'mahalleId', u.mahalle_id,
    'giden', (select meydan_json(m.id, p_player) from meydan m
               where m.mahalle_id = u.mahalle_id and (m.status = 'open' or m.settled_at > now() - interval '2 days')
               order by m.opened_at desc limit 1),
    'gelen', (select meydan_json(m.id, p_player) from meydan m
               where m.rakip_id = u.mahalle_id and (m.status = 'open' or m.settled_at > now() - interval '2 days')
               order by m.opened_at desc limit 1),
    'openedToday', exists (select 1 from meydan m where m.mahalle_id = u.mahalle_id and m.day = mahalle_today())
  )
  from mahalle_uye u where u.player_id = p_player;
$$;

-- The map for the caller's mahalle: its place, and the visible mahalleler of the scope
-- ('ilce', 'il' or 'tum'), nearest in level first. Each row carries the record against
-- the caller's mahalle and whether it can be challenged now.
-- The level ordering reads every candidate's members; fine at soft-launch size, the
-- first thing to cache (a level column on mahalle) when a province holds thousands.
create function public.harita_oku(p_player uuid, p_scope text, p_limit integer, p_rematch_days integer) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (
    select m.*, mahalle_seviye(m.id) as level
      from mahalle m join mahalle_uye u on u.mahalle_id = m.id
     where u.player_id = p_player
  )
  select jsonb_build_object(
    'mahalle', jsonb_build_object(
      'id', me.id, 'il', me.il, 'ilce', me.ilce, 'gizli', me.harita_gizli, 'captain', me.captain_id is not distinct from p_player,
      'yerAt', me.yer_at, 'level', me.level),
    'list', case when me.il is null then '[]'::jsonb else (
      select coalesce(jsonb_agg(t.row order by t.gap, t.id), '[]'::jsonb)
        from (
          select m.id, abs(s.level - me.level) as gap,
                 jsonb_build_object(
                   'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color, 'il', m.il, 'ilce', m.ilce,
                   'level', s.level, 'members', s.n, 'bot', false,
                   'busy', exists (select 1 from meydan x where x.rakip_id = m.id and x.status = 'open'),
                   'recent', exists (select 1 from meydan x
                                      where x.opened_at > now() - make_interval(days => p_rematch_days)
                                        and ((x.mahalle_id = me.id and x.rakip_id = m.id) or (x.mahalle_id = m.id and x.rakip_id = me.id))),
                   'record', meydan_karne(me.id, m.id)) as row
            from mahalle m
            cross join lateral (
              select greatest(1, round(avg(p.level))::integer) as level, count(*)::integer as n
                from mahalle_uye u join players p on p.id = u.player_id where u.mahalle_id = m.id
            ) s
           where m.id <> me.id and m.il is not null and not m.harita_gizli and s.n > 0
             and (p_scope = 'tum' or (m.il = me.il and (p_scope = 'il' or m.ilce = me.ilce)))
           order by gap, m.id
           limit least(greatest(p_limit, 1), 24)
        ) t) end,
    -- Bots are not rows anywhere; their record is kept by key.
    'botRecords', (
      select coalesce(jsonb_object_agg(b.rakip_key, b.rec), '{}'::jsonb)
        from (
          select x.rakip_key,
                 jsonb_build_array(count(*) filter (where x.home_goals > x.away_goals),
                                   count(*) filter (where x.home_goals = x.away_goals),
                                   count(*) filter (where x.home_goals < x.away_goals)) as rec
            from meydan x
           where x.mahalle_id = me.id and x.rakip_key is not null and x.status = 'closed'
           group by x.rakip_key
        ) b),
    'botRecent', (
      select coalesce(jsonb_agg(x.rakip_key), '[]'::jsonb) from meydan x
       where x.mahalle_id = me.id and x.rakip_key is not null and x.opened_at > now() - make_interval(days => p_rematch_days))
  )
  from me;
$$;

-- The squad of a mahalle on the map: nick and level. Players who turned search off (or
-- are widely reported) and players in a block with the caller are only counted.
-- Errors: not_found (hidden, not on the map, or gone).
create function public.harita_kadro(p_from uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v mahalle;
begin
  select * into v from mahalle where id = p_id;
  if not found or v.il is null or v.harita_gizli then raise exception 'not_found'; end if;
  return (
    select jsonb_build_object(
      'id', v.id, 'name', v.name,
      'members', coalesce(jsonb_agg(jsonb_build_object('playerId', u.player_id, 'nick', p.nick, 'level', p.level,
                                                       'captain', u.player_id is not distinct from v.captain_id)
                                    order by p.level desc, u.joined_at) filter (where not h.hidden), '[]'::jsonb),
      'hidden', count(*) filter (where h.hidden))
      from mahalle_uye u
      join players p on p.id = u.player_id
      cross join lateral (
        select oyuncu_gizli(u.player_id)
               or exists (select 1 from blocks b
                           where (b.blocker_id = p_from and b.blocked_id = u.player_id)
                              or (b.blocker_id = u.player_id and b.blocked_id = p_from)) as hidden
      ) h
     where u.mahalle_id = v.id
  );
end $$;

revoke execute on function public.mahalle_seviye, public.meydan_karne, public.mahalle_yer, public.mahalle_gizle,
  public.meydan_ac, public.begin_meydan_match, public.finish_match, public.meydan_to_settle, public.settle_meydan,
  public.meydan_json, public.meydan_durum, public.harita_oku, public.harita_kadro from public, anon, authenticated;
grant execute on function public.mahalle_seviye, public.meydan_karne, public.mahalle_yer, public.mahalle_gizle,
  public.meydan_ac, public.begin_meydan_match, public.finish_match, public.meydan_to_settle, public.settle_meydan,
  public.meydan_json, public.meydan_durum, public.harita_oku, public.harita_kadro to service_role;

-- ---------------------------------------------------------------------------
-- Read (authenticated): how many visible mahalleler each place holds, for the picker.
-- With a province: {district: count}; without: {plate: count}. Counts only, no names.
-- ---------------------------------------------------------------------------

create function public.harita_sayim(p_il smallint default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(t.k, t.n), '{}'::jsonb)
    from (
      select case when p_il is null then m.il::text else m.ilce end as k, count(*) as n
        from mahalle m
       where auth.uid() is not null and m.il is not null and not m.harita_gizli
         and (p_il is null or m.il = p_il)
       group by 1
    ) t;
$$;
revoke all on function public.harita_sayim(smallint) from public, anon;
grant execute on function public.harita_sayim(smallint) to authenticated;

-- mahalle_overview() gains the place, so the mahalle screen knows whether the map is set up.
create or replace function public.mahalle_overview() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color, 'code', m.code,
    'isOpen', m.is_open, 'captainId', m.captain_id,
    'il', m.il, 'ilce', m.ilce, 'haritaGizli', m.harita_gizli,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'playerId', u.player_id, 'nick', p.nick, 'level', p.level, 'joinedAt', u.joined_at,
        'life', public.yasam_ids(u.player_id)
      ) order by u.joined_at), '[]'::jsonb)
      from mahalle_uye u join players p on p.id = u.player_id
      where u.mahalle_id = m.id
    )
  )
  from mahalle m join mahalle_uye me on me.mahalle_id = m.id
  where me.player_id = auth.uid();
$$;
