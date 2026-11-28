-- Serbest antrenman: a drill played for the score only. It spends no free drill and no
-- energy, and the train function pays nothing for it (no AP, XP, boots or coach trust) and
-- logs it without stars, so it never counts as the day's stars or as match preparation.
-- Its score still goes to drill_records.

alter table public.training_log drop constraint training_log_kind_check,
  add constraint training_log_kind_check check (kind in ('free', 'energy', 'private', 'practice'));

create or replace function public.start_drill(
  p_player uuid, p_stat text, p_kind text, p_limit integer, p_seed bigint, p_tier smallint,
  p_expected_version integer, p_energy smallint, p_energy_updated_at timestamptz
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_day date := mahalle_today();
  v_seq integer;
  v_id bigint;
begin
  if p_stat not in ('shooting', 'passing', 'pace', 'stamina', 'defense') then raise exception 'bad_stat'; end if;
  if p_kind not in ('free', 'energy', 'practice') then raise exception 'bad_kind'; end if;
  perform 1 from players where id = p_player for update;
  if not found then raise exception 'not_found'; end if;

  select count(*) into v_seq from training_log where player_id = p_player and day = v_day and kind = p_kind;
  if p_limit is not null and v_seq >= p_limit then raise exception 'limit'; end if;

  if p_kind = 'energy' then
    update wallets
       set energy = p_energy, energy_updated_at = p_energy_updated_at, version = version + 1
     where player_id = p_player and version = p_expected_version;
    if not found then raise exception 'wallet_version_conflict' using errcode = '40001'; end if;
  end if;

  insert into training_log (player_id, day, kind, stat, ap, xp, seed, tier)
  values (p_player, v_day, p_kind, p_stat, 0, 0, p_seed, p_tier)
  returning id into v_id;
  return v_id;
end $$;
