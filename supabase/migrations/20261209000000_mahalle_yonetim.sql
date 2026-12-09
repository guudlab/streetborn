-- Mahalle management against trolls (Kaan chose this on 2026-12-09):
--  * The captain may name one yardımcı (vice captain). Both can remove a member; the
--    yardımcı at most p_yardimci_max a day, and never the captain.
--  * A removed player cannot join that mahalle again for p_ban_days, by the open list or by
--    code, unless the captain lifts the ban.
--  * Somebody who left or was removed waits p_hop_hours before joining another open mahalle
--    from the list (an invite code still works), so nobody hops from mahalle to mahalle.
--  * The captain switches the mahalle between open to all and invite only.
--  * A new player looking for a mahalle may send a location cell (about 1 km, never stored)
--    to see the open mahalleler around it, nearest first.

alter table public.mahalle
  add column yardimci_id uuid references public.players (id) on delete set null;

alter table public.players
  add column mahalle_ayrildi_at timestamptz;

create table public.mahalle_engel (
  mahalle_id uuid not null references public.mahalle (id) on delete cascade,
  player_id  uuid not null references public.players (id) on delete cascade,
  by_id      uuid references public.players (id) on delete set null,
  until      timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (mahalle_id, player_id)
);
create index mahalle_engel_player on public.mahalle_engel (player_id, until);
create index mahalle_engel_by on public.mahalle_engel (by_id, created_at);
alter table public.mahalle_engel enable row level security;
-- No policies on purpose: reads go through the functions below.

-- Joins by invite code, or by id when the mahalle is open. New errors: banned, wait.
drop function public.join_mahalle(uuid, text, uuid);
create function public.join_mahalle(p_player uuid, p_code text, p_id uuid, p_hop_hours integer default 24)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_mahalle mahalle;
  v_members integer;
begin
  select * into v_mahalle from mahalle
    where (p_code is not null and mahalle.code = upper(p_code))
       or (p_code is null and mahalle.id = p_id)
    for update;
  if not found then raise exception 'not_found'; end if;
  if p_code is null and not v_mahalle.is_open then raise exception 'not_open'; end if;

  if exists (select 1 from mahalle_uye where player_id = p_player and mahalle_id = v_mahalle.id) then
    return v_mahalle.id;
  end if;
  if exists (select 1 from mahalle_uye where player_id = p_player) then
    raise exception 'already_member';
  end if;
  if exists (select 1 from mahalle_engel where mahalle_id = v_mahalle.id and player_id = p_player and until > now()) then
    raise exception 'banned';
  end if;
  if p_code is null and exists (
    select 1 from players where id = p_player and mahalle_ayrildi_at > now() - make_interval(hours => p_hop_hours)
  ) then
    raise exception 'wait';
  end if;
  select count(*) into v_members from mahalle_uye where mahalle_id = v_mahalle.id;
  if v_members >= 11 then raise exception 'full'; end if;
  insert into mahalle_uye (player_id, mahalle_id) values (p_player, v_mahalle.id);
  return v_mahalle.id;
end $$;

-- Leaves the mahalle. The captain's role passes to the yardımcı, else to the
-- longest-standing member; the last member leaving removes the mahalle.
create or replace function public.leave_mahalle(p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
  v_next uuid;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_player for update of m;
  if not found then return; end if;
  delete from mahalle_uye where player_id = p_player;
  update players set mahalle_ayrildi_at = now() where id = p_player;
  if not exists (select 1 from mahalle_uye where mahalle_id = v.id) then
    delete from mahalle where id = v.id;
    return;
  end if;
  if v.captain_id is not distinct from p_player then
    v_next := coalesce(v.yardimci_id,
      (select player_id from mahalle_uye where mahalle_id = v.id order by joined_at limit 1));
    update mahalle set captain_id = v_next, yardimci_id = null where id = v.id;
  elsif v.yardimci_id is not distinct from p_player then
    update mahalle set yardimci_id = null where id = v.id;
  end if;
end $$;

-- The captain or the yardımcı removes a member, who then cannot come back for p_ban_days.
-- Errors: not_member, not_captain, self, not_found (not in this mahalle), too_many.
create function public.mahalle_cikar(p_by uuid, p_player uuid, p_ban_days integer, p_yardimci_max integer)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_by for update of m;
  if not found then raise exception 'not_member'; end if;
  if p_by = p_player then raise exception 'self'; end if;
  if v.captain_id is distinct from p_by and v.yardimci_id is distinct from p_by then raise exception 'not_captain'; end if;
  if not exists (select 1 from mahalle_uye where player_id = p_player and mahalle_id = v.id) then raise exception 'not_found'; end if;
  -- Nobody removes the captain; a yardımcı does not remove a yardımcı either (there is one).
  if p_player is not distinct from v.captain_id then raise exception 'not_captain'; end if;
  if v.captain_id is distinct from p_by and (
    select count(*) from mahalle_engel where by_id = p_by and mahalle_id = v.id and created_at > now() - interval '24 hours'
  ) >= p_yardimci_max then
    raise exception 'too_many';
  end if;
  delete from mahalle_uye where player_id = p_player;
  update players set mahalle_ayrildi_at = now() where id = p_player;
  if v.yardimci_id is not distinct from p_player then
    update mahalle set yardimci_id = null where id = v.id;
  end if;
  insert into mahalle_engel (mahalle_id, player_id, by_id, until)
    values (v.id, p_player, p_by, now() + make_interval(days => p_ban_days))
    on conflict (mahalle_id, player_id) do update set by_id = excluded.by_id, until = excluded.until, created_at = now();
end $$;

-- The captain lifts a ban. Errors: not_member, not_captain.
create function public.mahalle_engel_kaldir(p_by uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_by for update of m;
  if not found then raise exception 'not_member'; end if;
  if v.captain_id is distinct from p_by then raise exception 'not_captain'; end if;
  delete from mahalle_engel where mahalle_id = v.id and player_id = p_player;
end $$;

-- The captain names the yardımcı, or with null takes the role back.
-- Errors: not_member, not_captain, self, not_found.
create function public.mahalle_yardimci(p_by uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_by for update of m;
  if not found then raise exception 'not_member'; end if;
  if v.captain_id is distinct from p_by then raise exception 'not_captain'; end if;
  if p_player is not null then
    if p_player = p_by then raise exception 'self'; end if;
    if not exists (select 1 from mahalle_uye where player_id = p_player and mahalle_id = v.id) then raise exception 'not_found'; end if;
  end if;
  update mahalle set yardimci_id = p_player where id = v.id;
end $$;

-- The captain opens the mahalle to all or makes it invite only. Errors: not_member, not_captain.
create function public.mahalle_acik_yap(p_by uuid, p_open boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v mahalle;
begin
  select m.* into v from mahalle m join mahalle_uye u on u.mahalle_id = m.id where u.player_id = p_by for update of m;
  if not found then raise exception 'not_member'; end if;
  if v.captain_id is distinct from p_by then raise exception 'not_captain'; end if;
  update mahalle set is_open = p_open where id = v.id;
end $$;

-- Open mahalleler with room and a location within p_radius_km of the given cell, nearest
-- first, each with 'km'. The cell is only compared, never kept. Bans hide a mahalle.
create function public.acik_yakin(p_player uuid, p_lat numeric, p_lng numeric, p_radius_km integer, p_limit integer)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(t.row order by t.d2, t.id), '[]'::jsonb)
  from (
    select m.id, d.dx * d.dx + d.dy * d.dy as d2,
           jsonb_build_object(
             'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color,
             'memberCount', s.n, 'level', s.level, 'ilce', m.ilce,
             'km', greatest(1, round(sqrt(d.dx * d.dx + d.dy * d.dy)))::integer) as row
      from mahalle m
      cross join lateral (
        select count(*)::integer as n, greatest(1, round(avg(p.level))::integer) as level
          from mahalle_uye u join players p on p.id = u.player_id where u.mahalle_id = m.id
      ) s
      cross join lateral (
        select (m.lng - p_lng) * 111.32 * cos(radians(p_lat)) as dx, (m.lat - p_lat) * 110.57 as dy
      ) d
     where m.is_open and m.lat is not null and not m.harita_gizli
       and m.lat between p_lat - p_radius_km / 110.0 and p_lat + p_radius_km / 110.0
       and s.n between 1 and 10
       and d.dx * d.dx + d.dy * d.dy <= p_radius_km::numeric * p_radius_km
       and not exists (select 1 from mahalle_engel e where e.mahalle_id = m.id and e.player_id = p_player and e.until > now())
     order by d2, m.id
     limit least(greatest(p_limit, 1), 30)
  ) t;
$$;

revoke execute on function public.join_mahalle(uuid, text, uuid, integer), public.leave_mahalle(uuid),
  public.mahalle_cikar, public.mahalle_engel_kaldir, public.mahalle_yardimci, public.mahalle_acik_yap, public.acik_yakin
  from public, anon, authenticated;
grant execute on function public.join_mahalle(uuid, text, uuid, integer), public.leave_mahalle(uuid),
  public.mahalle_cikar, public.mahalle_engel_kaldir, public.mahalle_yardimci, public.mahalle_acik_yap, public.acik_yakin
  to service_role;

-- The open list leaves out mahalleler that removed the caller.
create or replace function public.open_mahalleler(p_limit integer default 20) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row order by (row->>'createdAt') desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color,
      'memberCount', count(u.player_id), 'createdAt', m.created_at
    ) as row
    from mahalle m join mahalle_uye u on u.mahalle_id = m.id
    where m.is_open and auth.uid() is not null
      and not exists (select 1 from mahalle_engel e where e.mahalle_id = m.id and e.player_id = auth.uid() and e.until > now())
    group by m.id
    having count(u.player_id) < 11
    order by m.created_at desc
    limit least(greatest(p_limit, 1), 50)
  ) t;
$$;

-- mahalle_overview() adds the yardımcı and, for the captain and the yardımcı, who is barred.
create or replace function public.mahalle_overview() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'name', m.name, 'emblem', m.emblem, 'color', m.color, 'code', m.code,
    'isOpen', m.is_open, 'captainId', m.captain_id, 'yardimciId', m.yardimci_id,
    'il', m.il, 'ilce', m.ilce, 'haritaGizli', m.harita_gizli, 'konum', m.lat is not null,
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'playerId', u.player_id, 'nick', p.nick, 'level', p.level, 'joinedAt', u.joined_at,
        'life', public.yasam_ids(u.player_id)
      ) order by u.joined_at), '[]'::jsonb)
      from mahalle_uye u join players p on p.id = u.player_id
      where u.mahalle_id = m.id
    ),
    'engelli', case when auth.uid() in (m.captain_id, m.yardimci_id) then (
      select coalesce(jsonb_agg(jsonb_build_object('playerId', e.player_id, 'nick', p.nick, 'until', e.until) order by e.created_at desc), '[]'::jsonb)
      from mahalle_engel e join players p on p.id = e.player_id
      where e.mahalle_id = m.id and e.until > now()
    ) end
  )
  from mahalle m join mahalle_uye me on me.mahalle_id = m.id
  where me.player_id = auth.uid();
$$;
