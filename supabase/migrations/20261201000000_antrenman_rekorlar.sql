-- Mahalle record board (antrenman 3D doc, step 4): the best scores of the caller's mahalle
-- per drill, all time (drill_records) and by week (the best score in training_log, serbest
-- antrenman included), for this week and the last one. Nothing new is stored and nothing is
-- paid: the board, the drill of the week (weeklyDrill() in packages/economy) and "rekorun
-- geçildi" are computed from these rows. Players the caller blocked are left out.

create function public.antrenman_rekorlar() returns jsonb
language sql stable security definer set search_path = public as $$
  with wk as (select lig_week(mahalle_today()) as w),
  grp as (
    select u.player_id as id from mahalle_uye u
     where u.mahalle_id = (select mahalle_id from mahalle_uye where player_id = auth.uid())
       and not exists (select 1 from blocks b where b.blocker_id = auth.uid() and b.blocked_id = u.player_id)
    union
    select auth.uid()
  ),
  best as (
    select t.player_id, t.stat, t.day >= (select w from wk) as cur, max(t.score) as score
      from training_log t
     where t.player_id in (select id from grp) and t.score is not null
       and t.day between (select w from wk) - 7 and (select w from wk) + 6
     group by 1, 2, 3
  )
  select jsonb_build_object(
    'week', (select w from wk),
    'me', auth.uid(),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'name', coalesce(p.nick, ''),
        'records', coalesce((select jsonb_object_agg(r.stat, jsonb_build_object('best', r.best, 'at', r.updated_at))
                               from drill_records r where r.player_id = p.id), '{}'::jsonb),
        'week', coalesce((select jsonb_object_agg(b.stat, b.score) from best b where b.player_id = p.id and b.cur), '{}'::jsonb),
        'last', coalesce((select jsonb_object_agg(b.stat, b.score) from best b where b.player_id = p.id and not b.cur), '{}'::jsonb)
      ) order by p.created_at, p.id)
      from players p where p.id in (select id from grp)), '[]'::jsonb)
  ) where auth.uid() is not null;
$$;

revoke all on function public.antrenman_rekorlar() from public, anon;
grant execute on function public.antrenman_rekorlar() to authenticated;
