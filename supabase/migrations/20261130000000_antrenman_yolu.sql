-- Antrenman yolu and the 7-day streak (antrenman 3D doc, step 3).
-- Yol: the stars of the week (Monday to Sunday, Istanbul) move the player along a track
-- whose stops pay coin once each. Seri: training on consecutive days, one missed day a week
-- forgiven; every 7th day pays coin once. The arithmetic lives in packages/economy (yol.ts)
-- and the numbers in config.training.yol. Nothing new is stored: the stars and the days are
-- read from training_log and a paid reward is its ledger row, so the idempotency key is
-- the claim. As everywhere, clients never write: the train function checks what is earned
-- and pays through antrenman_odul().

-- What the track and the streak are computed from.
create function public.antrenman_yolu_durum(p_player uuid, p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'day', p_day,
    'week', lig_week(p_day),
    -- Serbest antrenman logs no stars, so it never moves the track.
    'stars', coalesce((select sum(stars) from training_log
                        where player_id = p_player and day between lig_week(p_day) and lig_week(p_day) + 6), 0),
    -- A training day: a finished drill or a private session (rows without a seed), never practice.
    'days', coalesce((select jsonb_agg(d order by d)
                        from (select distinct day as d from training_log
                               where player_id = p_player and kind <> 'practice'
                                 and (seed is null or finished_at is not null)) x), '[]'::jsonb),
    'claimed', coalesce((select jsonb_agg(idempotency_key) from ledger
                          where player_id = p_player and reason in ('antrenman_yolu', 'antrenman_serisi')
                            and created_at > now() - interval '21 days'), '[]'::jsonb),
    'weeks', (select count(*) from ledger where player_id = p_player and reason = 'antrenman_yolu' and ref_id = 'final')
  );
$$;

-- Pays one track stop or one streak milestone, once per key.
create function public.antrenman_odul(p_player uuid, p_reason text, p_key text, p_ref text, p_coin integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_balance bigint;
begin
  if p_reason not in ('antrenman_yolu', 'antrenman_serisi') then raise exception 'bad_reason'; end if;
  if p_coin <= 0 then raise exception 'bad_coin'; end if;
  perform 1 from players where id = p_player for update;
  if not found then raise exception 'not_found'; end if;
  if exists (select 1 from ledger where idempotency_key = p_key) then
    return jsonb_build_object('paid', 0, 'coin', (select coin from wallets where player_id = p_player));
  end if;
  v_balance := grant_currency(p_player, 'coin', p_coin, p_reason, p_ref, p_key);
  return jsonb_build_object('paid', p_coin, 'coin', v_balance);
end $$;

-- Today's training now also carries the track and the streak.
create or replace function public.antrenman_bugun() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'free', (select count(*) from training_log where player_id = auth.uid() and day = mahalle_today() and kind = 'free'),
    'energy', (select count(*) from training_log where player_id = auth.uid() and day = mahalle_today() and kind = 'energy'),
    'private', (select count(*) from training_log where player_id = auth.uid() and day = mahalle_today() and kind = 'private'),
    'stars', coalesce((select jsonb_object_agg(stat, best)
                         from (select stat, max(stars) as best from training_log
                                where player_id = auth.uid() and day = mahalle_today() and stars is not null
                                group by stat) x), '{}'::jsonb),
    'records', coalesce((select jsonb_object_agg(stat, best) from drill_records where player_id = auth.uid()), '{}'::jsonb),
    'streak', talim_serisi(auth.uid(), mahalle_today()),
    'boots', (select jsonb_build_object('id', inv.item_id, 'usesLeft', inv.uses_left)
                from inventory inv join items it on it.id = inv.item_id
               where inv.player_id = auth.uid() and it.kind = 'boots' and inv.uses_left > 0
               order by inv.equipped desc, inv.uses_left asc
               limit 1),
    'yol', antrenman_yolu_durum(auth.uid(), mahalle_today())
  );
$$;

revoke execute on function public.antrenman_yolu_durum, public.antrenman_odul from public, anon, authenticated;
grant execute on function public.antrenman_yolu_durum, public.antrenman_odul to service_role;
