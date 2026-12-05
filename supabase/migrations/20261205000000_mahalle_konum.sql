-- Mahalle map by location. The captain may place the mahalle with the device's location
-- instead of only picking a district: the map then gets a "near" scope with the mahalleler
-- within a radius, nearest first.
--
-- What is stored is a cell, not a point: latitude and longitude rounded to 0.01 degree
-- (about 1 km), on the mahalle row only. No player's location is stored. The columns are
-- not readable by clients: they sit behind the same service-role functions as the rest of
-- the map, which hand the cells of visible mahalleler to members of a mahalle that has a
-- location itself, so the app can draw them on a real map.

alter table public.mahalle
  add column lat numeric(4, 2),
  add column lng numeric(5, 2),
  add column konum_at timestamptz,
  add constraint mahalle_konum_check check (
    (lat is null) = (lng is null) and (lat is null or il is not null)
    and (lat is null or (lat between -90 and 90 and lng between -180 and 180)));
create index mahalle_konum on public.mahalle (lat, lng) where lat is not null and not harita_gizli;

-- The captain places the mahalle; p_lat/p_lng (optional) are rounded to the cell here.
-- Moving to another district waits p_cooldown_days, and so does changing a location once
-- one was given (taking it back and giving another does not get around the wait); the
-- first location is free. A move without a location drops the old one, which would no
-- longer be true.
-- Errors: not_member, not_captain, too_soon.
drop function public.mahalle_yer(uuid, smallint, text, integer);
create function public.mahalle_yer(p_player uuid, p_il smallint, p_ilce text, p_cooldown_days integer,
                                   p_lat numeric default null, p_lng numeric default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
  v_lat numeric(4, 2) := round(p_lat, 2);
  v_lng numeric(5, 2) := round(p_lng, 2);
  v_moved boolean;
  v_konum boolean;
begin
  if (p_lat is null) <> (p_lng is null) then raise exception 'bad_place'; end if;
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_player for update of m;
  if not found then raise exception 'not_member'; end if;
  if v.captain_id is distinct from p_player then raise exception 'not_captain'; end if;
  v_moved := v.il is null or v.il <> p_il or v.ilce <> p_ilce;
  v_konum := v_lat is not null and (v.lat is distinct from v_lat or v.lng is distinct from v_lng);
  if not v_moved and not v_konum then return; end if;
  if v_moved and v.il is not null and v.yer_at > now() - make_interval(days => p_cooldown_days) then raise exception 'too_soon'; end if;
  if v_konum and v.konum_at > now() - make_interval(days => p_cooldown_days) then raise exception 'too_soon'; end if;
  update mahalle
     set il = p_il, ilce = p_ilce,
         yer_at = case when v_moved then now() else yer_at end,
         konum_at = case when v_konum then now() else konum_at end,
         lat = case when v_lat is not null then v_lat when v_moved then null else lat end,
         lng = case when v_lat is not null then v_lng when v_moved then null else lng end
   where id = v.id;
end $$;

-- The captain takes the location back; the district stays. Never waits.
-- Errors: not_member, not_captain.
create function public.mahalle_konum_sil(p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_player for update of m;
  if not found then raise exception 'not_member'; end if;
  if v.captain_id is distinct from p_player then raise exception 'not_captain'; end if;
  update mahalle set lat = null, lng = null where id = v.id;
end $$;

-- The map for the caller's mahalle, as before, plus the scope 'yakin': the visible
-- mahalleler with a location within p_radius_km of ours, nearest first. Those rows carry
-- 'dx' and 'dy', whole kilometres east and north of us, and their cell ('lat', 'lng'). The
-- other scopes keep their order (nearest in level first) and carry neither.
drop function public.harita_oku(uuid, text, integer, integer);
create function public.harita_oku(p_player uuid, p_scope text, p_limit integer, p_rematch_days integer,
                                  p_radius_km integer default 15) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (
    select m.*, mahalle_seviye(m.id) as level
      from mahalle m join mahalle_uye u on u.mahalle_id = m.id
     where u.player_id = p_player
  )
  select jsonb_build_object(
    'mahalle', jsonb_build_object(
      'id', me.id, 'il', me.il, 'ilce', me.ilce, 'gizli', me.harita_gizli, 'captain', me.captain_id is not distinct from p_player,
      'yerAt', me.yer_at, 'level', me.level, 'konum', me.lat is not null, 'lat', me.lat, 'lng', me.lng),
    'list', case when me.il is null or (p_scope = 'yakin' and me.lat is null) then '[]'::jsonb else (
      select coalesce(jsonb_agg(t.row order by t.rank, t.gap, t.id), '[]'::jsonb)
        from (
          select m.id, abs(s.level - me.level) as gap,
                 case when p_scope = 'yakin' then d.dx * d.dx + d.dy * d.dy else 0 end as rank,
                 jsonb_build_object(
                   'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color, 'il', m.il, 'ilce', m.ilce,
                   'level', s.level, 'members', s.n, 'bot', false,
                   'busy', exists (select 1 from meydan x where x.rakip_id = m.id and x.status = 'open'),
                   'recent', exists (select 1 from meydan x
                                      where x.opened_at > now() - make_interval(days => p_rematch_days)
                                        and ((x.mahalle_id = me.id and x.rakip_id = m.id) or (x.mahalle_id = m.id and x.rakip_id = me.id))),
                   'record', meydan_karne(me.id, m.id))
                 || case when p_scope = 'yakin' then jsonb_build_object('dx', round(d.dx)::integer, 'dy', round(d.dy)::integer, 'lat', m.lat, 'lng', m.lng)
                         else '{}'::jsonb end as row
            from mahalle m
            cross join lateral (
              select greatest(1, round(avg(p.level))::integer) as level, count(*)::integer as n
                from mahalle_uye u join players p on p.id = u.player_id where u.mahalle_id = m.id
            ) s
            -- Kilometres east and north on a flat sheet: good to a few percent at these ranges.
            cross join lateral (
              select (m.lng - me.lng) * 111.32 * cos(radians(me.lat)) as dx, (m.lat - me.lat) * 110.57 as dy
            ) d
           where m.id <> me.id and m.il is not null and not m.harita_gizli and s.n > 0
             and case p_scope
                   when 'tum' then true
                   when 'il' then m.il = me.il
                   when 'yakin' then m.lat is not null
                     and m.lat between me.lat - p_radius_km / 110.0 and me.lat + p_radius_km / 110.0
                     and d.dx * d.dx + d.dy * d.dy <= p_radius_km::numeric * p_radius_km
                   else m.il = me.il and m.ilce = me.ilce
                 end
           order by rank, gap, m.id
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

-- The real map as it is panned and zoomed: the visible mahalleler with a location inside
-- the box, nearest to its middle first, in the shape of harita_oku's rows with their cell.
-- Only for a caller whose own mahalle has a location; anyone else gets an empty list.
create function public.harita_alan(p_player uuid, p_south numeric, p_west numeric, p_north numeric, p_east numeric,
                                   p_limit integer, p_rematch_days integer) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (
    select m.*, mahalle_seviye(m.id) as level
      from mahalle m join mahalle_uye u on u.mahalle_id = m.id
     where u.player_id = p_player and m.lat is not null
  )
  select coalesce((
    select jsonb_agg(t.row order by t.rank, t.id)
      from (
        select m.id,
               power(m.lat - (p_south + p_north) / 2, 2) + power(m.lng - (p_west + p_east) / 2, 2) as rank,
               jsonb_build_object(
                 'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color, 'il', m.il, 'ilce', m.ilce,
                 'level', s.level, 'members', s.n, 'bot', false,
                 'busy', exists (select 1 from meydan x where x.rakip_id = m.id and x.status = 'open'),
                 'recent', exists (select 1 from meydan x
                                    where x.opened_at > now() - make_interval(days => p_rematch_days)
                                      and ((x.mahalle_id = me.id and x.rakip_id = m.id) or (x.mahalle_id = m.id and x.rakip_id = me.id))),
                 'record', meydan_karne(me.id, m.id),
                 'dx', round((m.lng - me.lng) * 111.32 * cos(radians(me.lat)))::integer,
                 'dy', round((m.lat - me.lat) * 110.57)::integer,
                 'lat', m.lat, 'lng', m.lng) as row
          from me
          join mahalle m on m.id <> me.id and m.lat is not null and not m.harita_gizli
                        and m.lat between p_south and p_north and m.lng between p_west and p_east
          cross join lateral (
            select greatest(1, round(avg(p.level))::integer) as level, count(*)::integer as n
              from mahalle_uye u join players p on p.id = u.player_id where u.mahalle_id = m.id
          ) s
         where s.n > 0
         order by rank, m.id
         limit least(greatest(p_limit, 1), 60)
      ) t), '[]'::jsonb);
$$;

revoke execute on function public.mahalle_yer, public.mahalle_konum_sil, public.harita_oku, public.harita_alan from public, anon, authenticated;
grant execute on function public.mahalle_yer, public.mahalle_konum_sil, public.harita_oku, public.harita_alan to service_role;

-- mahalle_overview() says whether the mahalle has a location, never where.
create or replace function public.mahalle_overview() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color, 'code', m.code,
    'isOpen', m.is_open, 'captainId', m.captain_id,
    'il', m.il, 'ilce', m.ilce, 'haritaGizli', m.harita_gizli, 'konum', m.lat is not null,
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
