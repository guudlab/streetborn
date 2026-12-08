-- Mahalle sahası (Kaan 2026-12-08, option A "Ortak kasa, oynayana hasılat"): the members put
-- coin into the mahalle's kasa; when it holds the next level's price the pitch moves up a level,
-- which opens after a day of building. Each level pays every member who played that day's
-- mahalle match a fixed coin (DEFAULT_CONFIG.saha; mahalle-close adds it to the day's payout).
-- No one can take coin out of the kasa, giving pays no respect or XP, and the pitch never
-- touches a score, the league or a ranking. Prices and amounts come from the config through the
-- `mahalle` Edge Function; the client only picks one of the fixed chips.

alter table public.mahalle
  -- The level last reached; it may still be under construction until saha_acilis.
  add column saha_seviye smallint not null default 1 check (saha_seviye between 1 and 10),
  add column saha_acilis timestamptz,
  add column saha_kasa   integer not null default 0 check (saha_kasa >= 0);

-- Every coin put into a kasa: the daily cap and the "who put bricks in" list.
create table public.saha_katki (
  id          bigint generated always as identity primary key,
  mahalle_id  uuid not null references public.mahalle (id) on delete cascade,
  player_id   uuid not null references public.players (id) on delete cascade,
  day         date not null,
  amount      integer not null check (amount > 0),
  at          timestamptz not null default now()
);
create index saha_katki_player_day on public.saha_katki (player_id, day);
create index saha_katki_mahalle_at on public.saha_katki (mahalle_id, at desc);
alter table public.saha_katki enable row level security;
-- No policies on purpose: reads go through the functions below.

-- The level open now: the one under construction counts from saha_acilis.
create function public.saha_acik(p_seviye smallint, p_acilis timestamptz) returns smallint
language sql stable as $$
  select case when p_acilis is not null and p_acilis > now() then greatest(1, p_seviye - 1)::smallint else p_seviye end;
$$;

-- ---------------------------------------------------------------------------
-- Write (service role only; called by the `mahalle` function)
-- ---------------------------------------------------------------------------

-- Puts up to p_amount coin into the caller's mahalle kasa: never more than the kasa still
-- needs for the next level, nor than the member's room for the day. A full kasa starts the
-- next level at once. p_costs[n] is the price of level n + 1. p_req makes a retried request
-- pay once. Returns {amount, balance, kasa, seviye, acilis, bugun}.
-- Errors: not_member, not_real (too new in the mahalle or too few matches), building, max,
-- daily_max, no_coin.
create function public.saha_koy(
  p_player uuid, p_req uuid, p_amount integer, p_costs integer[], p_daily_max integer,
  p_min_age_hours integer, p_min_matches integer, p_build_hours integer
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := mahalle_today();
  v_mahalle uuid;
  v_joined timestamptz;
  m record;
  v_cost integer;
  v_given integer;
  v_amount integer;
  v_balance bigint;
  v_out jsonb;
begin
  if p_amount <= 0 then raise exception 'bad_amount'; end if;
  select mahalle_id, joined_at into v_mahalle, v_joined from mahalle_uye where player_id = p_player;
  if v_mahalle is null then raise exception 'not_member'; end if;
  -- A retried request returns what it did the first time.
  if exists (select 1 from ledger where idempotency_key = 'saha:' || p_player::text || ':' || p_req::text) then
    select jsonb_build_object('amount', -l.delta, 'balance', l.balance_after, 'kasa', mh.saha_kasa,
                              'seviye', mh.saha_seviye, 'acilis', mh.saha_acilis,
                              'bugun', (select coalesce(sum(amount), 0) from saha_katki where player_id = p_player and day = v_today))
      into v_out from ledger l, mahalle mh where l.idempotency_key = 'saha:' || p_player::text || ':' || p_req::text and mh.id = v_mahalle;
    return v_out;
  end if;
  if v_joined > now() - make_interval(hours => p_min_age_hours)
     or (select count(*) from matches where player_id = p_player and status = 'finished') < p_min_matches then
    raise exception 'not_real';
  end if;

  select * into m from mahalle where id = v_mahalle for update;
  if m.saha_acilis is not null and m.saha_acilis > now() then raise exception 'building'; end if;
  if m.saha_seviye > coalesce(array_length(p_costs, 1), 0) then raise exception 'max'; end if;
  v_cost := p_costs[m.saha_seviye];
  v_given := (select coalesce(sum(amount), 0) from saha_katki where player_id = p_player and day = v_today);
  if v_given >= p_daily_max then raise exception 'daily_max'; end if;
  v_amount := least(p_amount, v_cost - m.saha_kasa, p_daily_max - v_given);

  begin
    v_balance := grant_currency(p_player, 'coin', -v_amount, 'saha', v_mahalle::text, 'saha:' || p_player::text || ':' || p_req::text);
  exception when check_violation then
    raise exception 'no_coin';
  end;
  insert into saha_katki (mahalle_id, player_id, day, amount) values (v_mahalle, p_player, v_today, v_amount);

  if m.saha_kasa + v_amount >= v_cost then
    update mahalle set saha_kasa = 0, saha_seviye = saha_seviye + 1, saha_acilis = now() + make_interval(hours => p_build_hours)
     where id = v_mahalle returning * into m;
  else
    update mahalle set saha_kasa = saha_kasa + v_amount where id = v_mahalle returning * into m;
  end if;
  return jsonb_build_object('amount', v_amount, 'balance', v_balance, 'kasa', m.saha_kasa,
                            'seviye', m.saha_seviye, 'acilis', m.saha_acilis, 'bugun', v_given + v_amount);
end $$;

-- The pitch of the caller's mahalle: the level reached, when it opens, the kasa, what the
-- caller put in today, and this week's bricks by member (current members only, most first).
create function public.saha_durum(p_player uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'seviye', mh.saha_seviye,
    'acik', saha_acik(mh.saha_seviye, mh.saha_acilis),
    'acilis', mh.saha_acilis,
    'kasa', mh.saha_kasa,
    'bugun', (select coalesce(sum(k.amount), 0) from saha_katki k where k.player_id = p_player and k.day = mahalle_today()),
    'tuglalar', (
      select coalesce(jsonb_agg(jsonb_build_object('player', t.player_id, 'nick', p.nick, 'amount', t.amount) order by t.amount desc, p.nick), '[]'::jsonb)
        from (select k.player_id, sum(k.amount)::integer as amount from saha_katki k
               where k.mahalle_id = mh.id and k.day >= mahalle_today() - 6 group by k.player_id) t
        join mahalle_uye u on u.player_id = t.player_id and u.mahalle_id = mh.id
        join players p on p.id = t.player_id))
  from mahalle_uye me join mahalle mh on mh.id = me.mahalle_id
  where me.player_id = p_player;
$$;

-- The level open now for the cheer limit. 1 without a mahalle.
create function public.saha_acik_of(p_player uuid) returns smallint
language sql stable security definer set search_path = public as $$
  select coalesce((select saha_acik(mh.saha_seviye, mh.saha_acilis) from mahalle_uye u join mahalle mh on mh.id = u.mahalle_id
                    where u.player_id = p_player), 1::smallint);
$$;

revoke execute on function public.saha_koy(uuid, uuid, integer, integer[], integer, integer, integer, integer),
  public.saha_durum(uuid), public.saha_acik_of(uuid) from public, anon, authenticated;
grant execute on function public.saha_koy(uuid, uuid, integer, integer[], integer, integer, integer, integer),
  public.saha_durum(uuid), public.saha_acik_of(uuid) to service_role;
