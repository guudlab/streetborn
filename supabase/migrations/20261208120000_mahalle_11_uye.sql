-- A mahalle holds at most 11 players, like a football team (was 12).
-- Mahalles that already have 12 members keep them: nobody is removed. They
-- simply take no new members (join fails with 'full', and they drop out of
-- the open list) until someone leaves and they are under 11.

create or replace function public.join_mahalle(p_player uuid, p_code text, p_id uuid)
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
  select count(*) into v_members from mahalle_uye where mahalle_id = v_mahalle.id;
  if v_members >= 11 then raise exception 'full'; end if;
  insert into mahalle_uye (player_id, mahalle_id) values (p_player, v_mahalle.id);
  return v_mahalle.id;
end $$;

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
    group by m.id
    having count(u.player_id) < 11
    order by m.created_at desc
    limit least(greatest(p_limit, 1), 50)
  ) t;
$$;
