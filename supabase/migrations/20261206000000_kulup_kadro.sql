-- Real players in the club league, step 1: a read of who else plays for the caller's club,
-- who plays for today's rival, and the top scorers of the tier. Nothing is shared yet: each
-- player still has their own league season, so this only shows people. No new table, no
-- client write and no RLS policy; the function returns nick, level, code, club and goals.

create index contracts_club on public.contracts (tier, club_key) where active;

-- Null without an active contract. Players the caller blocked (or who blocked the caller),
-- players without a nick and players hidden from search are left out, as in oyuncu_ara.
-- Goals are a player's league goals of their running season, flagged matches aside.
-- This walks every active contract of the tier; when a tier grows past a few thousand
-- players, keep the goals in a table instead.
create function public.kulup_kadro(p_rival text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (
    select c.player_id, c.tier, c.club_key from contracts c where c.player_id = auth.uid() and c.active
  ),
  seen as (
    select c.player_id, c.club_key, c.club_name, p.nick, p.level, p.kod,
           (select coalesce(sum(m.goals), 0) from matches m
             where m.season_id = c.season_id and m.kind = 'league' and m.status = 'finished' and not m.flagged)::int as goals
      from me
      join contracts c on c.tier = me.tier and c.active
      join players p on p.id = c.player_id
     where c.player_id = me.player_id
        or (p.nick is not null
            and not oyuncu_gizli(c.player_id)
            and not exists (select 1 from blocks b
                             where (b.blocker_id = me.player_id and b.blocked_id = c.player_id)
                                or (b.blocker_id = c.player_id and b.blocked_id = me.player_id)))
  ),
  mine as (
    select s.goals from seen s join me on me.player_id = s.player_id
  )
  select jsonb_build_object(
    'mates', (
      select coalesce(jsonb_agg(jsonb_build_object('id', x.player_id, 'kod', x.kod, 'nick', x.nick, 'level', x.level, 'goals', x.goals)
                                order by x.level desc, x.nick), '[]'::jsonb)
        from (select s.* from seen s where s.club_key = me.club_key and s.player_id <> me.player_id
               order by s.level desc, s.nick limit 10) x
    ),
    'mateCount', (select count(*) from seen s where s.club_key = me.club_key and s.player_id <> me.player_id),
    'rivals', (
      select coalesce(jsonb_agg(jsonb_build_object('id', x.player_id, 'kod', x.kod, 'nick', x.nick, 'level', x.level, 'goals', x.goals)
                                order by x.level desc, x.nick), '[]'::jsonb)
        from (select s.* from seen s where s.club_key = p_rival and s.club_key <> me.club_key
               order by s.level desc, s.nick limit 5) x
    ),
    'scorers', (
      select coalesce(jsonb_agg(jsonb_build_object('id', x.player_id, 'kod', x.kod, 'nick', x.nick, 'level', x.level, 'goals', x.goals,
                                                   'club', x.club_name, 'me', x.player_id = me.player_id)
                                order by x.goals desc, x.level, x.nick), '[]'::jsonb)
        from (select s.* from seen s where s.goals > 0 order by s.goals desc, s.level, s.nick limit 10) x
    ),
    'myGoals', (select goals from mine),
    'myRank', (select 1 + count(*) from seen s where s.goals > (select goals from mine))
  )
  from me;
$$;

revoke all on function public.kulup_kadro(text) from public, anon;
grant execute on function public.kulup_kadro(text) to authenticated;
