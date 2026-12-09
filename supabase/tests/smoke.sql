-- Smoke test for the ledger, match functions and RLS. Run by supabase/tests/run.sh.
insert into auth.users values ('00000000-0000-0000-0000-000000000001');
set role service_role;
select grant_currency('00000000-0000-0000-0000-000000000001','gem',100,'iap','x','iap:1');
select grant_currency('00000000-0000-0000-0000-000000000001','gem',100,'iap','x','iap:1') as same_again;
select begin_match('00000000-0000-0000-0000-000000000001',0,4::smallint,now(),2::smallint,12345,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min') as m \gset
select * from finish_match(:'m','00000000-0000-0000-0000-000000000001',2::smallint,1::smallint,1::smallint,1::smallint,2::smallint,1::smallint,75::smallint,90000,'[]'::jsonb,'{}',70,300,3);
select * from finish_match(:'m','00000000-0000-0000-0000-000000000001',2::smallint,1::smallint,1::smallint,1::smallint,2::smallint,1::smallint,75::smallint,90000,'[]'::jsonb,'{}',999,300,3);
select match_coin_today('00000000-0000-0000-0000-000000000001');
select currency, delta, balance_after, reason from ledger order by id;
reset role;
do $$ begin
  -- The second finish_match must not pay again (coin 70, not 70 + 999).
  if (select coin from wallets) <> 70 then raise exception 'finish_match paid twice'; end if;
  if (select level from players) <> 3 or (select xp from players) <> 300 then raise exception 'xp/level not applied'; end if;
  raise notice 'match finish idempotent: ok';
  begin perform grant_currency('00000000-0000-0000-0000-000000000001','coin',-1000,'x','x','neg'); raise exception 'should have failed';
  exception when check_violation then raise notice 'negative balance refused: ok'; end;
  begin update ledger set delta = 0; raise exception 'should have failed';
  exception when raise_exception then raise notice 'ledger update refused: ok'; end;
end $$;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select coin, gem, energy from wallets;
do $$ begin
  begin update wallets set coin = 999999; raise exception 'should have failed';
  exception when insufficient_privilege then raise notice 'client write refused: ok'; end;
  begin perform grant_currency('00000000-0000-0000-0000-000000000001','coin',1,'x','x','c'); raise exception 'should have failed';
  exception when insufficient_privilege then raise notice 'client grant refused: ok'; end;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select count(*) as other_player_sees from wallets;
do $$ begin
  if (select count(*) from wallets) <> 0 then raise exception 'RLS leak: another player can see wallets'; end if;
  raise notice 'rls isolation: ok';
end $$;

-- Mahalle: create, join, capacity, leave, privacy.
reset role;
insert into auth.users select ('00000000-0000-0000-0000-0000000001' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 13) g;
insert into players (id, nick) select ('00000000-0000-0000-0000-0000000001' || lpad(g::text, 2, '0'))::uuid, 'P' || g from generate_series(1, 13) g
  on conflict do nothing;
set role service_role;
select id as mid, code as mcode from create_mahalle('00000000-0000-0000-0000-000000000101', 'Çınaraltı', 'shield', 'lime', true) \gset
do $$ begin
  begin perform create_mahalle('00000000-0000-0000-0000-000000000101', 'Baska', 'shield', 'lime', false); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'already_member' then raise; end if; end;
end $$;
select join_mahalle(('00000000-0000-0000-0000-0000000001' || lpad(g::text, 2, '0'))::uuid, lower(:'mcode'), null) from generate_series(2, 11) g;
do $$ begin
  begin perform join_mahalle('00000000-0000-0000-0000-000000000112', null, (select id from mahalle)); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'full' then raise; end if; end;
  begin perform join_mahalle('00000000-0000-0000-0000-000000000113', 'AAAAAA', null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_found' then raise; end if; end;
  if (select count(*) from mahalle_uye) <> 11 then raise exception 'mahalle should hold 11'; end if;
  raise notice 'mahalle capacity: ok';
end $$;
select leave_mahalle('00000000-0000-0000-0000-000000000101');
do $$ begin
  if (select captain_id from mahalle) <> '00000000-0000-0000-0000-000000000102' then raise exception 'captain not handed over'; end if;
  raise notice 'mahalle captain handover: ok';
end $$;
-- Leaving frees a slot: the twelfth player who was turned away can now join.
select join_mahalle('00000000-0000-0000-0000-000000000112', lower(:'mcode'), null);
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000105';
do $$ begin
  if jsonb_array_length(mahalle_overview()->'members') <> 11 then raise exception 'overview should list 11 members'; end if;
  if (select count(*) from mahalle) <> 0 then raise exception 'RLS leak: mahalle readable directly'; end if;
  begin insert into mahalle_uye values ('00000000-0000-0000-0000-000000000105', gen_random_uuid()); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'mahalle rls: ok';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000113';
do $$ begin
  if mahalle_overview() is not null then raise exception 'outsider sees a mahalle'; end if;
  begin perform join_mahalle('00000000-0000-0000-0000-000000000113', 'AAAAAA', null); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Mahalle match: one a day, contribution, settlement, bonuses paid once, cheers, privacy.
reset role;
set role service_role;
select begin_mahalle_match('00000000-0000-0000-0000-000000000102',0,4::smallint,now(),2::smallint,1,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min','{"name":"Test Mahallesi","goalkeeping":40,"attack":40}') as mm \gset
select begin_mahalle_match('00000000-0000-0000-0000-000000000103',0,4::smallint,now(),2::smallint,2,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min','{"name":"Test Mahallesi","goalkeeping":40,"attack":40}') as mm2 \gset
do $$ begin
  begin perform begin_mahalle_match('00000000-0000-0000-0000-000000000102',1,3::smallint,now(),2::smallint,3,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min','{}'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'already_played' then raise; end if; end;
  begin perform begin_mahalle_match('00000000-0000-0000-0000-000000000113',0,4::smallint,now(),2::smallint,3,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min','{}'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_member' then raise; end if; end;
  raise notice 'mahalle match once a day: ok';
end $$;
select * from finish_match(:'mm','00000000-0000-0000-0000-000000000102',2::smallint,1::smallint,1::smallint,1::smallint,2::smallint,1::smallint,80::smallint,90000,'[]'::jsonb,'{}',100,50,2);
select * from finish_match(:'mm2','00000000-0000-0000-0000-000000000103',2::smallint,1::smallint,0::smallint,0::smallint,0::smallint,1::smallint,50::smallint,90000,'[]'::jsonb,'{}',20,40,1);
do $$ begin
  if (select count(*) from mahalle_katki) <> 2 then raise exception 'contributions missing'; end if;
  -- Mahalle matches stay out of the daily cap sum (reason mahalle_match, not match).
  if match_coin_today('00000000-0000-0000-0000-000000000102') <> 0 then raise exception 'mahalle match counted in the cap'; end if;
  raise notice 'mahalle contribution: ok';
end $$;
-- Nothing to settle while the day is still running.
do $$ begin
  if (select count(*) from mahalle_to_settle(24, 3)) <> 0 then raise exception 'open day offered for settlement'; end if;
end $$;
-- Cheers: only for teammates who played today.
select give_cheer('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102',1::smallint,3,3,5,10,1,1,1);
do $$ begin
  begin perform give_cheer('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102',1::smallint,3,3,5,10,1,1,1); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'already_cheered' then raise; end if; end;
  begin perform give_cheer('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000104',1::smallint,3,3,5,10,1,1,1); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_played' then raise; end if; end;
  if (select respect from players where id = '00000000-0000-0000-0000-000000000102') <> 1 then raise exception 'cheer respect missing'; end if;
  raise notice 'mahalle cheers: ok';
end $$;
-- Move the day into the past, as if midnight passed, then settle.
update mahalle_gun set day = day - 1;
update mahalle_katki set day = day - 1;
select count(*) as to_settle from mahalle_to_settle(24, 3) \gset
do $$ declare m uuid := (select id from mahalle); begin
  if (select count(*) from mahalle_to_settle(24, 3)) <> 11 then raise exception 'settlement rows should cover all 11 members'; end if;
  if not settle_mahalle_day(m, (select day from mahalle_gun), 3::smallint, 1::smallint, 'W',
       '{"motm":"x"}', '[{"player":"00000000-0000-0000-0000-000000000102","coin":60,"xp":40,"level":2,"respect":9},{"player":"00000000-0000-0000-0000-000000000103","coin":60,"xp":25,"level":1,"respect":-2}]') then
    raise exception 'first settlement should apply';
  end if;
  if settle_mahalle_day(m, (select day from mahalle_gun), 9::smallint, 9::smallint, 'L', '{}', '[{"player":"00000000-0000-0000-0000-000000000102","coin":999,"xp":0,"level":1,"respect":0}]') then
    raise exception 'closed day settled twice';
  end if;
  if (select coin from wallets where player_id = '00000000-0000-0000-0000-000000000102') <> 160 then raise exception 'mahalle bonus paid wrong (100 match + 60 bonus)'; end if;
  if (select respect from players where id = '00000000-0000-0000-0000-000000000103') <> 0 then raise exception 'respect must not go below 0'; end if;
  if (select count(*) from mahalle_to_settle(24, 3)) <> 0 then raise exception 'closed day offered again'; end if;
  raise notice 'mahalle settlement: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000102';
do $$ begin
  if (select count(*) from mahalle_katki) <> 0 or (select count(*) from mahalle_gun) <> 0 then raise exception 'RLS leak: mahalle match tables readable'; end if;
  if mahalle_bugun()->'last'->>'result' <> 'W' then raise exception 'mahalle_bugun should show the settled day'; end if;
  begin perform settle_mahalle_day(gen_random_uuid(), current_date, 0::smallint, 0::smallint, 'D', '{}', '[]'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'mahalle match rls: ok';
end $$;
reset role;

-- Report and block.
set role service_role;
select report_player('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102','abuse');
select block_player('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000104');
select block_player('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000104');
do $$ begin
  if (select nick from reports) <> 'P2' then raise exception 'report should keep the nick'; end if;
  begin perform report_player('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000103','spam'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'self' then raise; end if; end;
  for i in 1..4 loop perform report_player('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102','spam'); end loop;
  begin perform report_player('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102','spam'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'too_many' then raise; end if; end;
  raise notice 'report limit: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000103';
do $$ begin
  if jsonb_array_length(engellenenler()) <> 1 then raise exception 'blocked list wrong'; end if;
  if (select count(*) from reports) <> 0 or (select count(*) from blocks) <> 0 then raise exception 'RLS leak: reports or blocks readable'; end if;
  raise notice 'block rls: ok';
end $$;
reset role;

-- Club career: offers, trial, contract, salary, league match, missed days, season end.
set role service_role;
select create_offers('00000000-0000-0000-0000-000000000105',
  '[{"kind":"direct","tier":0,"clubKey":"kartaltepe","clubName":"Kartaltepe SK","salaryWeekly":700},
    {"kind":"trial","tier":0,"clubKey":"bogazici","clubName":"Boğaziçi Gençlik FK","salaryWeekly":770}]') as offers_made;
select id as trial_offer from offers where kind = 'trial' \gset
select id as direct_offer from offers where kind = 'direct' \gset
do $$ begin
  if create_offers('00000000-0000-0000-0000-000000000105', '[{"kind":"direct","tier":0,"clubKey":"x","clubName":"X","salaryWeekly":1}]') <> 0 then
    raise exception 'offers duplicated while live ones exist';
  end if;
  begin perform accept_offer('00000000-0000-0000-0000-000000000105', (select id from offers where kind = 'trial'), '[]', 20, 50::smallint); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'needs_trial' then raise; end if; end;
  raise notice 'offers: ok';
end $$;
select begin_fixture_match('00000000-0000-0000-0000-000000000105',0,4::smallint,now(),2::smallint,7,3::smallint,40::smallint,40::smallint,70::smallint,80::smallint,now()+interval '20 min','trial',null,null,:'trial_offer') as tm \gset
select * from finish_match(:'tm','00000000-0000-0000-0000-000000000105',2::smallint,1::smallint,1::smallint,0::smallint,1::smallint,0::smallint,75::smallint,90000,'[]'::jsonb,'{}',50,60,1,'{"trialPassed":true}');
do $$ begin
  if (select status from offers where kind = 'trial') <> 'trial_passed' then raise exception 'trial result not stored'; end if;
  if match_coin_today('00000000-0000-0000-0000-000000000105') <> 0 then raise exception 'trial match counted in the cap'; end if;
  raise notice 'trial match: ok';
end $$;
select accept_offer('00000000-0000-0000-0000-000000000105', :'direct_offer', '[{"key":"kartaltepe","name":"Kartaltepe SK","goalkeeping":70,"attack":80}]', 20, 50::smallint) as season \gset
do $$ begin
  if not (select active from contracts where player_id = '00000000-0000-0000-0000-000000000105') then raise exception 'contract missing'; end if;
  if (select status from offers where kind = 'trial') <> 'closed' then raise exception 'other offers not closed'; end if;
  if (select gem from wallets where player_id = '00000000-0000-0000-0000-000000000105') <> 20 then raise exception 'first contract gem missing'; end if;
  begin perform accept_offer('00000000-0000-0000-0000-000000000105', (select id from offers where kind = 'trial'), '[]', 20, 50::smallint); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_found' then raise; end if; end;
  if not claim_salary('00000000-0000-0000-0000-000000000105', current_date, 100) then raise exception 'salary not paid'; end if;
  if claim_salary('00000000-0000-0000-0000-000000000105', current_date, 100) then raise exception 'salary paid twice'; end if;
  raise notice 'contract and salary: ok';
end $$;
select begin_fixture_match('00000000-0000-0000-0000-000000000105',1,3::smallint,now(),2::smallint,8,3::smallint,40::smallint,40::smallint,70::smallint,80::smallint,now()+interval '20 min','league',:'season',0::smallint,null) as lm \gset
select * from finish_match(:'lm','00000000-0000-0000-0000-000000000105',2::smallint,1::smallint,1::smallint,0::smallint,2::smallint,1::smallint,80::smallint,90000,'[]'::jsonb,'{}',150,110,2,'{"trustDelta":4}');
do $$ declare s uuid := (select season_id from contracts where player_id = '00000000-0000-0000-0000-000000000105'); begin
  if (select us from league_days where season_id = s and round = 0) <> 2 then raise exception 'league result not stored'; end if;
  if (select coach_trust from players where id = '00000000-0000-0000-0000-000000000105') <> 54 then raise exception 'trust not applied'; end if;
  begin perform begin_fixture_match('00000000-0000-0000-0000-000000000105',2,2::smallint,now(),2::smallint,9,3::smallint,40::smallint,40::smallint,70::smallint,80::smallint,now()+interval '20 min','league',s,0::smallint,null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'already_played' then raise; end if; end;
  if mark_missed_rounds('00000000-0000-0000-0000-000000000105', s, '[{"round":0,"us":0,"them":5},{"round":1,"us":1,"them":1},{"round":2,"us":0,"them":2}]', -6) <> 2 then
    raise exception 'missed rounds should skip the played one';
  end if;
  if mark_missed_rounds('00000000-0000-0000-0000-000000000105', s, '[{"round":1,"us":1,"them":1}]', -6) <> 0 then raise exception 'missed round counted twice'; end if;
  if (select coach_trust from players where id = '00000000-0000-0000-0000-000000000105') <> 42 then raise exception 'missed trust wrong'; end if;
  raise notice 'league match: ok';
  if not end_season('00000000-0000-0000-0000-000000000105', s, 1::smallint, 600,
       '[{"kind":"renew","tier":0,"clubKey":"kartaltepe","clubName":"Kartaltepe SK","salaryWeekly":720}]') then
    raise exception 'season should end';
  end if;
  if end_season('00000000-0000-0000-0000-000000000105', s, 1::smallint, 600, '[]') then raise exception 'season ended twice'; end if;
  if (select active from contracts where player_id = '00000000-0000-0000-0000-000000000105') then raise exception 'contract still active'; end if;
  if not exists (select 1 from ledger where idempotency_key = 'season:' || s::text and delta = 600) then raise exception 'season prize missing'; end if;
  raise notice 'season end: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000105';
do $$ declare k jsonb := kariyer(); begin
  if jsonb_array_length(k->'offers') <> 1 or k->'offers'->0->>'kind' <> 'renew' then raise exception 'kariyer offers wrong: %', k->'offers'; end if;
  if k->'season'->>'status' <> 'done' or jsonb_array_length(k->'season'->'days') <> 3 then raise exception 'kariyer season wrong'; end if;
  if (select count(*) from contracts) <> 0 or (select count(*) from offers) <> 0 then raise exception 'RLS leak: career tables readable'; end if;
  raise notice 'career rls: ok';
end $$;
reset role;

-- Training: free drills limit, private session coin, stale-snapshot retry.
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000106'; w record; begin
  select * into w from wallets where player_id = p;
  perform apply_training(p, 'free', 'shooting', 'perfect', 40::smallint, 0::smallint, 40::smallint, 2::smallint, 2::smallint, 30, 1, 0, 3, w.version, w.energy, w.energy_updated_at);
  perform apply_training(p, 'free', 'shooting', 'good', 40::smallint, 2::smallint, 41::smallint, 0::smallint, 1::smallint, 20, 1, 0, 3, w.version, w.energy, w.energy_updated_at);
  perform apply_training(p, 'free', 'passing', 'miss', 40::smallint, 0::smallint, 40::smallint, 0::smallint, 0::smallint, 8, 1, 0, 3, w.version, w.energy, w.energy_updated_at);
  begin perform apply_training(p, 'free', 'passing', 'miss', 40::smallint, 0::smallint, 40::smallint, 0::smallint, 0::smallint, 8, 1, 0, 3, w.version, w.energy, w.energy_updated_at); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'limit' then raise; end if; end;
  begin perform apply_training(p, 'free', 'shooting', 'good', 40::smallint, 0::smallint, 40::smallint, 1::smallint, 1::smallint, 20, 1, 0, null, w.version, w.energy, w.energy_updated_at); raise exception 'should have failed';
  exception when serialization_failure then null; end;
  if (select shooting from player_stats where player_id = p) <> 41 or (select xp from players where id = p) <> 58 then raise exception 'training not applied'; end if;
  begin perform apply_training(p, 'private', 'pace', null, 40::smallint, 0::smallint, 40::smallint, 2::smallint, 2::smallint, 15, 1, 100, 5, w.version, w.energy, w.energy_updated_at); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_coin' then raise; end if; end;
  perform grant_currency(p, 'coin', 150, 'test', 'x', 'test:train');
  perform apply_training(p, 'private', 'pace', null, 40::smallint, 0::smallint, 40::smallint, 2::smallint, 2::smallint, 15, 1, 100, 5, w.version, w.energy, w.energy_updated_at);
  if (select coin from wallets where player_id = p) <> 50 then raise exception 'private session cost wrong'; end if;
  raise notice 'training: ok';
end $$;
reset role;

-- Shop: starting and level gems, refills, items, rewarded ads, privacy.
insert into auth.users values ('00000000-0000-0000-0000-000000000201');
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000201'; w record; r jsonb; begin
  update players set level = 11 where id = p;
  r := claim_gems(p, 300, 30, array[5, 10, 15], 10);
  if r <> '{"coin": 300, "gem": 50, "levels": [5, 10]}'::jsonb then raise exception 'claim_gems paid %', r; end if;
  r := claim_gems(p, 300, 30, array[5, 10, 15], 10);
  if r <> '{"coin": 0, "gem": 0, "levels": []}'::jsonb then raise exception 'claim_gems paid twice: %', r; end if;
  raise notice 'start and level gems: ok';

  select * into w from wallets where player_id = p;
  perform refill_energy(p, 20, 2, w.version, 5::smallint);
  begin perform refill_energy(p, 20, 2, w.version, 5::smallint); raise exception 'should have failed';
  exception when serialization_failure then null; end;
  perform refill_energy(p, 20, 2, w.version + 1, 5::smallint);
  begin perform refill_energy(p, 20, 2, w.version + 2, 5::smallint); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'limit' then raise; end if; end;
  if (select gem from wallets where player_id = p) <> 10 then raise exception 'refill cost wrong'; end if;
  begin perform refill_energy(p, 20, 5, w.version + 2, 5::smallint); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_gem' then raise; end if; end;
  raise notice 'energy refill: ok';

  begin perform buy_item(p, 'forma_sonbahar'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_gem' then raise; end if; end;
  perform grant_currency(p, 'gem', 200, 'test', 'x', 'test:shop');
  r := buy_item(p, 'forma_sonbahar');
  if r->>'balance' <> '90' or (select source from inventory where player_id = p) <> 'gem' then raise exception 'buy_item wrong: %', r; end if;
  begin perform buy_item(p, 'forma_sonbahar'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'owned' then raise; end if; end;
  begin perform buy_item(p, 'yok'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_for_sale' then raise; end if; end;
  perform equip_item(p, 'forma_sonbahar', true);
  if not (select equipped from inventory where player_id = p) then raise exception 'not equipped'; end if;
  raise notice 'items: ok';

  select * into w from wallets where player_id = p;
  if apply_ad_reward('tx1', p, 'u', 'ad_energy', null, 3, w.version, 4::smallint, now(), 0) <> 'ok' then raise exception 'ad energy'; end if;
  if apply_ad_reward('tx1', p, 'u', 'ad_energy', null, 3, w.version + 1, 5::smallint, now(), 0) <> 'duplicate' then raise exception 'ad retry paid'; end if;
  if apply_ad_reward('tx2', p, 'u', 'ad_double', 'm1', 2, null, null, null, 70) <> 'ok' then raise exception 'ad double'; end if;
  if apply_ad_reward('tx3', p, 'u', 'ad_double', 'm1', 2, null, null, null, 70) <> 'duplicate' then raise exception 'match doubled twice'; end if;
  if apply_ad_reward('tx4', p, 'u', 'ad_double', 'm2', 2, null, null, null, 0) <> 'capped' then raise exception 'capped double'; end if;
  if apply_ad_reward('tx5', p, 'u', 'ad_double', 'm3', 2, null, null, null, 30) <> 'ok' then raise exception 'second double'; end if;
  if apply_ad_reward('tx6', p, 'u', 'ad_double', 'm4', 2, null, null, null, 30) <> 'limit' then raise exception 'ad limit'; end if;
  if match_coin_today(p) <> 100 then raise exception 'ad double not under the daily cap'; end if;
  if (select energy from wallets where player_id = p) <> 4 then raise exception 'ad energy not applied'; end if;
  raise notice 'rewarded ads: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000201';
do $$ declare r jsonb := dukkan_bugun(); begin
  if (r->>'refills')::int <> 2 or (r->>'adEnergy')::int <> 1 or (r->>'adDouble')::int <> 2 or jsonb_array_length(r->'items') <> 1 or r->'catalog'->0->>'priceGem' <> '120' then
    raise exception 'dukkan_bugun wrong: %', r;
  end if;
  if (select count(*) from shop_log) <> 0 then raise exception 'RLS leak: shop_log readable'; end if;
  if (select count(*) from inventory) <> 1 then raise exception 'inventory not visible to its owner'; end if;
  begin perform buy_item('00000000-0000-0000-0000-000000000201', 'forma_sonbahar'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'shop rls: ok';
end $$;
reset role;

-- Career features: morale, choice, injury, massage, achievements, weekly duel.
reset role;
insert into auth.users values ('00000000-0000-0000-0000-000000000301'), ('00000000-0000-0000-0000-000000000302');
set role service_role;
do $$
declare
  p constant uuid := '00000000-0000-0000-0000-000000000301';
  m1 constant uuid := '00000000-0000-0000-0000-0000000000a1';
  m2 constant uuid := '00000000-0000-0000-0000-0000000000a2';
begin
  if not kariyer_mac_sonrasi(p, m1, 5, 1, 'ankle') then raise exception 'first match not counted'; end if;
  if kariyer_mac_sonrasi(p, m1, 5, 1, 'ankle') then raise exception 'match counted twice'; end if;
  if (select morale from kariyer_durum where player_id = p) <> 65 then raise exception 'morale wrong'; end if;
  -- A running injury is neither replaced nor extended.
  perform kariyer_mac_sonrasi(p, m2, -4, 2, 'knee');
  if (select injury_kind from kariyer_durum where player_id = p) <> 'ankle' or (select morale from kariyer_durum where player_id = p) <> 61 then
    raise exception 'injury replaced or morale wrong';
  end if;
  if (select injury_until from kariyer_durum where player_id = p) > now() + interval '1 day 1 minute' then raise exception 'injury extended'; end if;
  raise notice 'morale and injury: ok';

  perform kariyer_secim(p, '2026-10-28', 'hang', 5, 2);
  begin perform kariyer_secim(p, '2026-10-28', 'rest', 10, 0); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'already_chosen' then raise; end if; end;
  if (select respect from players where id = p) <> 2 or (select choice from kariyer_durum where player_id = p) <> 'hang' then raise exception 'choice not stored'; end if;
  -- The next finished match uses the choice up; the day stays taken.
  perform kariyer_mac_sonrasi(p, '00000000-0000-0000-0000-0000000000a3', 0, 0, null);
  if (select choice from kariyer_durum where player_id = p) is not null or (select choice_day from kariyer_durum where player_id = p) <> '2026-10-28' then
    raise exception 'choice not used up';
  end if;
  raise notice 'pre-match choice: ok';

  -- Massage: needs coin, ends the injury, only once.
  begin perform kariyer_masaj(p, 200); raise exception 'should have failed';
  exception when check_violation then null; end;
  perform grant_currency(p, 'coin', 500, 'test', 'x', 'massage-test');
  perform kariyer_masaj(p, 200);
  if (select coin from wallets where player_id = p) <> 300 or (select injury_until from kariyer_durum where player_id = p) is not null then raise exception 'massage not applied'; end if;
  begin perform kariyer_masaj(p, 200); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_injured' then raise; end if; end;
  raise notice 'massage: ok';

  -- Achievements pay once.
  if basarim_ac(p, '[{"key":"first_goal","coin":50},{"key":"ten_matches","coin":100}]') <> '["first_goal", "ten_matches"]'::jsonb then raise exception 'unlock wrong'; end if;
  if basarim_ac(p, '[{"key":"first_goal","coin":50}]') <> '[]'::jsonb then raise exception 'unlocked twice'; end if;
  if (select coin from wallets where player_id = p) <> 450 then raise exception 'achievement paid wrong'; end if;
  if (basarim_ozet(p)->>'level')::int <> 1 or (basarim_ozet(p)->>'matches')::int <> 0 then raise exception 'summary wrong: %', basarim_ozet(p); end if;
  raise notice 'achievements: ok';

  -- Weekly duel: opened once, settled once, a win pays.
  if rakip_ac(p, '2026-10-26', '00000000-0000-0000-0000-000000000302')->>'rivalId' <> '00000000-0000-0000-0000-000000000302' then raise exception 'duel not opened'; end if;
  if rakip_ac(p, '2026-10-26', null)->>'rivalId' <> '00000000-0000-0000-0000-000000000302' then raise exception 'duel rival replaced'; end if;
  if not rakip_kapat(p, '2026-10-26', 'win', 300, 3) then raise exception 'duel not settled'; end if;
  if rakip_kapat(p, '2026-10-26', 'win', 300, 3) then raise exception 'duel settled twice'; end if;
  if (select coin from wallets where player_id = p) <> 750 or (select respect from players where id = p) <> 5 then raise exception 'duel paid wrong'; end if;
  if (basarim_ozet(p)->>'duelWins')::int <> 1 then raise exception 'duel win not counted'; end if;
  raise notice 'weekly duel: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000301';
do $$ begin
  if (select count(*) from kariyer_durum) <> 0 or (select count(*) from basarimlar) <> 0 or (select count(*) from rakip_hafta) <> 0 then
    raise exception 'RLS leak: career feature tables readable';
  end if;
  begin perform kariyer_masaj('00000000-0000-0000-0000-000000000301', 0); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform basarim_ac('00000000-0000-0000-0000-000000000301', '[{"key":"x","coin":999999}]'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'career feature rls: ok';
end $$;
reset role;

-- Account deletion: every per-player row goes, the captaincy moves on, store events stay without a name.
insert into auth.users values ('00000000-0000-0000-0000-000000000401'), ('00000000-0000-0000-0000-000000000402');
set role service_role;
do $$
declare
  p uuid := '00000000-0000-0000-0000-000000000401';
  q uuid := '00000000-0000-0000-0000-000000000402';
  m uuid;
begin
  select id into m from create_mahalle(p, 'Silinecek', 'shield', 'lime', false);
  perform join_mahalle(q, (select code from mahalle where id = m), null);
  perform grant_currency(p, 'coin', 100, 'test', 'x', 'delete-test');
  insert into ad_events (transaction_id, player_id) values ('delete-test-ad', p);
  perform basarim_ac(p, '[{"key":"first_goal","coin":50}]');
  perform report_player(q, p, 'spam');

  if not delete_account(p) then raise exception 'account not deleted'; end if;
  if delete_account(p) then raise exception 'deleted twice'; end if;
  if exists (select 1 from players where id = p) or exists (select 1 from wallets where player_id = p)
    or exists (select 1 from ledger where player_id = p) or exists (select 1 from basarimlar where player_id = p)
    or exists (select 1 from mahalle_uye where player_id = p) or exists (select 1 from reports where target_id = p) then
    raise exception 'player rows left behind';
  end if;
  if (select captain_id from mahalle where id = m) <> q then raise exception 'captain not handed over on delete'; end if;
  if (select player_id from ad_events where transaction_id = 'delete-test-ad') is not null then raise exception 'ad event still names the player'; end if;
  if not exists (select 1 from players where id = q) then raise exception 'other player touched'; end if;

  -- The last member deleting closes the mahalle.
  perform delete_account(q);
  if exists (select 1 from mahalle where id = m) then raise exception 'empty mahalle left open'; end if;
  raise notice 'account delete: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000302';
do $$ begin
  begin perform delete_account('00000000-0000-0000-0000-000000000301'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'account delete rls: ok';
end $$;
reset role;

-- First jobs: the reward needs a finished match, a training and a mahalle, and pays once.
insert into auth.users values ('00000000-0000-0000-0000-000000000950');
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000950'; coin0 bigint; begin
  if claim_jobs(p, 150) <> 0 then raise exception 'jobs paid with nothing done'; end if;
  insert into matches (player_id, seed, chances, opponent_goalkeeping, expires_at, status)
    values (p, 1, 5, 50, now() + interval '1 hour', 'finished');
  insert into training_log (player_id, day, kind, stat, ap, xp) values (p, current_date, 'free', 'shooting', 1, 1);
  if claim_jobs(p, 150) <> 0 then raise exception 'jobs paid without a mahalle'; end if;
  perform create_mahalle(p, 'Gorev', 'shield', 'lime', false);
  select coin into coin0 from wallets where player_id = p;
  if claim_jobs(p, 150) <> 150 then raise exception 'jobs not paid'; end if;
  if claim_jobs(p, 150) <> 0 then raise exception 'jobs paid twice'; end if;
  if (select coin from wallets where player_id = p) <> coin0 + 150 then raise exception 'jobs wallet wrong'; end if;
  raise notice 'first jobs: ok';
end $$;
reset role;

-- Mini game drills: a session spends the drill at start, finishes once, keeps the record.
insert into auth.users values ('00000000-0000-0000-0000-000000000960');
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000960'; w record; s1 bigint; s2 bigint; s3 bigint; r jsonb; begin
  select * into w from wallets where player_id = p;
  s1 := start_drill(p, 'shooting', 'free', 1, 11, 0::smallint, w.version, w.energy, w.energy_updated_at);
  begin perform start_drill(p, 'passing', 'free', 1, 12, 0::smallint, w.version, w.energy, w.energy_updated_at); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'limit' then raise; end if; end;
  begin perform start_drill(p, 'passing', 'energy', null, 12, 0::smallint, w.version + 5, 4::smallint, now()); raise exception 'should have failed';
  exception when serialization_failure then null; end;
  s2 := start_drill(p, 'passing', 'energy', null, 12, 0::smallint, w.version, (w.energy - 1)::smallint, now());
  if (select energy from wallets where player_id = p) <> w.energy - 1 then raise exception 'drill energy not spent'; end if;

  r := finish_drill(p, s1, 6, 3::smallint, 'perfect', 40::smallint, 0::smallint, 40::smallint, 2::smallint, 2::smallint, 30, 1, null, null, 0::smallint);
  if r <> '{"best": 6, "previous": null, "trust": 0}'::jsonb then raise exception 'first record wrong: %', r; end if;
  begin perform finish_drill(p, s1, 6, 3::smallint, 'perfect', 40::smallint, 2::smallint, 40::smallint, 4::smallint, 2::smallint, 30, 1, null, null, 0::smallint); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'finished' then raise; end if; end;
  begin perform finish_drill('00000000-0000-0000-0000-000000000950', s2, 1, 0::smallint, 'miss', 40::smallint, 0::smallint, 40::smallint, 0::smallint, 0::smallint, 8, 1, null, null, 0::smallint); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_session' then raise; end if; end;
  begin perform finish_drill(p, s2, 30, 2::smallint, 'good', 41::smallint, 0::smallint, 41::smallint, 1::smallint, 1::smallint, 20, 1, null, null, 0::smallint); raise exception 'should have failed';
  exception when serialization_failure then null; end;
  perform finish_drill(p, s2, 30, 2::smallint, 'good', 40::smallint, 0::smallint, 40::smallint, 1::smallint, 1::smallint, 20, 1, null, null, 0::smallint);
  if (select ap_shooting from player_stats where player_id = p) <> 2 or (select ap_passing from player_stats where player_id = p) <> 1
     or (select xp from players where id = p) <> 50 then raise exception 'drill result not applied'; end if;

  select * into w from wallets where player_id = p;
  s3 := start_drill(p, 'shooting', 'energy', null, 13, 1::smallint, w.version, (w.energy - 1)::smallint, now());
  r := finish_drill(p, s3, 4, 2::smallint, 'good', 40::smallint, 2::smallint, 41::smallint, 0::smallint, 1::smallint, 20, 1, null, null, 0::smallint);
  if r <> '{"best": 6, "previous": 6, "trust": 0}'::jsonb or (select best from drill_records where player_id = p and stat = 'shooting') <> 6 then raise exception 'record lowered: %', r; end if;
  if (select score from training_log where id = s3) <> 4 or (select stars from training_log where id = s3) <> 2 or (select finished_at from training_log where id = s3) is null then
    raise exception 'drill session not closed';
  end if;
  raise notice 'drills: ok';

  -- Boots: level gate, coin, one pair per tier until it wears out, worn by finish_drill.
  begin perform buy_boots(p, 'krampon_mahalle', 500, 25::smallint, 3); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'locked' then raise; end if; end;
  update players set level = 3 where id = p;
  begin perform buy_boots(p, 'krampon_mahalle', 500, 25::smallint, 3); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_coin' then raise; end if; end;
  begin perform buy_boots(p, 'forma_sonbahar', 1, 25::smallint, 1); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_for_sale' then raise; end if; end;
  begin perform buy_item(p, 'krampon_mahalle'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_for_sale' then raise; end if; end;
  perform grant_currency(p, 'coin', 1100, 'test', 'x', 'test:boots');
  r := buy_boots(p, 'krampon_mahalle', 500, 2::smallint, 3);
  if r->>'balance' <> '600' or r->>'usesLeft' <> '2' then raise exception 'buy_boots wrong: %', r; end if;
  if (select source from inventory where player_id = p and item_id = 'krampon_mahalle') <> 'coin' then raise exception 'boots source not coin'; end if;
  begin perform buy_boots(p, 'krampon_mahalle', 500, 2::smallint, 3); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'owned' then raise; end if; end;

  select * into w from wallets where player_id = p;
  s1 := start_drill(p, 'pace', 'energy', null, 14, 0::smallint, w.version, (w.energy - 1)::smallint, now());
  begin perform finish_drill(p, s1, 24, 3::smallint, 'perfect', 40::smallint, 0::smallint, 41::smallint, 0::smallint, 3::smallint, 30, 3, 'krampon_mahalle', 5::smallint, 1::smallint); raise exception 'should have failed';
  exception when serialization_failure then null; end;
  perform finish_drill(p, s1, 24, 3::smallint, 'perfect', 40::smallint, 0::smallint, 41::smallint, 0::smallint, 3::smallint, 30, 3, 'krampon_mahalle', 2::smallint, 1::smallint);
  if (select uses_left from inventory where player_id = p and item_id = 'krampon_mahalle') <> 1 or (select boot_ap from training_log where id = s1) <> 1 then
    raise exception 'boots not worn';
  end if;
  update inventory set uses_left = 0 where player_id = p and item_id = 'krampon_mahalle';
  r := buy_boots(p, 'krampon_mahalle', 500, 25::smallint, 3);
  if r->>'balance' <> '100' or (select uses_left from inventory where player_id = p and item_id = 'krampon_mahalle') <> 25 then raise exception 'boots rebuy wrong: %', r; end if;
  if (select count(*) from ledger where player_id = p and reason = 'boots') <> 2 then raise exception 'boots ledger wrong'; end if;
  raise notice 'boots: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000960';
do $$ declare r jsonb := antrenman_bugun(); d jsonb := dukkan_bugun(); begin
  if (r->>'free')::int <> 1 or (r->>'energy')::int <> 3 or r->'stars' <> '{"shooting": 3, "passing": 2, "pace": 3}'::jsonb
     or r->'records' <> '{"shooting": 6, "passing": 30, "pace": 24}'::jsonb or r->'boots' <> '{"id": "krampon_mahalle", "usesLeft": 25}'::jsonb then
    raise exception 'antrenman_bugun wrong: %', r;
  end if;
  if d->'items'->0->>'usesLeft' <> '25' then raise exception 'dukkan_bugun boots wrong: %', d; end if;
  if (select count(*) from drill_records) <> 0 or (select count(*) from training_log) <> 0 then raise exception 'RLS leak: drill tables readable'; end if;
  begin perform start_drill('00000000-0000-0000-0000-000000000960', 'pace', 'free', 3, 1, 0::smallint, 0, 0::smallint, now()); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform buy_boots('00000000-0000-0000-0000-000000000960', 'krampon_pro', 0, 150::smallint, 1); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'drill rls: ok';
end $$;
reset role;

-- Drill of the day at a club: the first 3 stars of the day add 1 coach trust, never past the cap.
insert into auth.users values ('00000000-0000-0000-0000-000000000962');
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000962'; s1 bigint; s2 bigint; s3 bigint; r jsonb; begin
  update players set coach_trust = 68 where id = p;
  s1 := start_drill(p, 'passing', 'free', 3, 21, 0::smallint, 0, 0::smallint, now());
  s2 := start_drill(p, 'passing', 'free', 3, 22, 0::smallint, 0, 0::smallint, now());
  s3 := start_drill(p, 'shooting', 'free', 3, 23, 0::smallint, 0, 0::smallint, now());
  r := finish_drill(p, s1, 56, 3::smallint, 'perfect', 40::smallint, 0::smallint, 40::smallint, 2::smallint, 2::smallint, 30, 1, null, null, 0::smallint, 69::smallint);
  if r->>'trust' <> '1' or (select coach_trust from players where id = p) <> 69 then raise exception 'drill trust not added: %', r; end if;
  update players set coach_trust = 50 where id = p;
  r := finish_drill(p, s2, 56, 3::smallint, 'perfect', 40::smallint, 2::smallint, 41::smallint, 0::smallint, 2::smallint, 30, 1, null, null, 0::smallint, 69::smallint);
  if r->>'trust' <> '0' or (select coach_trust from players where id = p) <> 50 then raise exception 'drill trust twice a day: %', r; end if;
  update players set coach_trust = 69 where id = p;
  r := finish_drill(p, s3, 6, 3::smallint, 'perfect', 40::smallint, 0::smallint, 40::smallint, 2::smallint, 2::smallint, 30, 1, null, null, 0::smallint, 69::smallint);
  if r->>'trust' <> '0' or (select coach_trust from players where id = p) <> 69 then raise exception 'drill trust past the cap: %', r; end if;
  raise notice 'drill trust: ok';
end $$;
reset role;

-- Serbest antrenman: no free drill and no energy spent, nothing paid, no stars in the log, the record kept.
insert into auth.users values ('00000000-0000-0000-0000-000000000963');
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000963'; s1 bigint; r jsonb; w wallets%rowtype; x bigint; begin
  select * into w from wallets where player_id = p;
  select xp into x from players where id = p;
  s1 := start_drill(p, 'shooting', 'practice', null, 31, 0::smallint, w.version, w.energy, w.energy_updated_at);
  if (select count(*) from training_log where player_id = p and kind = 'free') <> 0 then raise exception 'practice used a free drill'; end if;
  if (select version from wallets where player_id = p) <> w.version then raise exception 'practice touched the wallet'; end if;
  r := finish_drill(p, s1, 40, null, null, 40::smallint, 0::smallint, 40::smallint, 0::smallint, 0::smallint, 0, 1, null, null, 0::smallint);
  if r->>'best' <> '40' then raise exception 'practice record not kept: %', r; end if;
  if (select xp from players where id = p) <> x or (select ap_shooting from player_stats where player_id = p) <> 0 then raise exception 'practice paid something'; end if;
  if exists (select 1 from training_log where player_id = p and stars is not null) then raise exception 'practice logged stars'; end if;
  begin perform start_drill(p, 'shooting', 'private', null, 32, 0::smallint, w.version, w.energy, w.energy_updated_at); raise exception 'should have failed';
  exception when others then if sqlerrm <> 'bad_kind' then raise; end if; end;
  raise notice 'practice drill: ok';
end $$;
reset role;

-- Omuz oku moves no stat but keeps stars and the record; three days in a row add a free drill.
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000962'; w record; s1 bigint; r jsonb; before jsonb; begin
  select to_jsonb(ps) into before from player_stats ps where player_id = p;
  select * into w from wallets where player_id = p;
  s1 := start_drill(p, 'defense', 'energy', null, 31, 0::smallint, w.version, (w.energy - 1)::smallint, now());
  r := finish_drill(p, s1, 9, 3::smallint, 'perfect', null, null, null, null, 0::smallint, 30, 1, null, null, 0::smallint);
  if r <> '{"best": 9, "previous": null, "trust": 0}'::jsonb or (select to_jsonb(ps) from player_stats ps where player_id = p) <> before
     or (select stars from training_log where id = s1) <> 3 then
    raise exception 'defense drill wrong: %', r;
  end if;
  if talim_serisi(p, mahalle_today()) then raise exception 'streak without three days'; end if;
  insert into training_log (player_id, day, kind, stat, ap, xp) select p, mahalle_today() - d, 'free', 'pace', 0, 0 from generate_series(1, 3) d;
  if not talim_serisi(p, mahalle_today()) then raise exception 'three days in a row not a streak'; end if;
  delete from training_log where player_id = p and day = mahalle_today() - 2;
  if talim_serisi(p, mahalle_today()) then raise exception 'streak with a gap'; end if;
  raise notice 'defense drill and streak: ok';
end $$;
reset role;

-- Antrenman yolu: the week's stars and the training days are read from the log, a stop or a
-- streak milestone is paid once per key, and clients can call neither function.
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000962'; r jsonb; coin0 bigint; k text; begin
  r := antrenman_yolu_durum(p, mahalle_today());
  if (r->>'week')::date <> lig_week(mahalle_today()) or (r->>'stars')::int < 3 or r->'claimed' <> '[]'::jsonb or (r->>'weeks')::int <> 0
     or not r->'days' @> to_jsonb(array[mahalle_today(), mahalle_today() - 1, mahalle_today() - 3])
     or r->'days' @> to_jsonb(array[mahalle_today() - 2]) then
    raise exception 'antrenman_yolu_durum wrong: %', r;
  end if;
  select coin into coin0 from wallets where player_id = p;
  k := 'yol:' || p || ':' || (r->>'week') || ':2';
  r := antrenman_odul(p, 'antrenman_yolu', k, 'final', 60);
  if r <> jsonb_build_object('paid', 60, 'coin', coin0 + 60) then raise exception 'track stop not paid: %', r; end if;
  r := antrenman_odul(p, 'antrenman_yolu', k, 'final', 60);
  if r <> jsonb_build_object('paid', 0, 'coin', coin0 + 60) or (select coin from wallets where player_id = p) <> coin0 + 60 then
    raise exception 'track stop paid twice: %', r;
  end if;
  r := antrenman_yolu_durum(p, mahalle_today());
  if r->'claimed' <> jsonb_build_array(k) or (r->>'weeks')::int <> 1 then raise exception 'claim not shown: %', r; end if;
  begin perform antrenman_odul(p, 'match', 'x', null, 60); raise exception 'should have failed';
  exception when others then if sqlerrm <> 'bad_reason' then raise; end if; end;
  raise notice 'antrenman yolu: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000962';
do $$ declare r jsonb := antrenman_bugun(); begin
  if (r->'yol'->>'weeks')::int <> 1 then raise exception 'antrenman_bugun without yol: %', r; end if;
  begin perform antrenman_odul('00000000-0000-0000-0000-000000000962', 'antrenman_yolu', 'y', null, 60); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform antrenman_yolu_durum('00000000-0000-0000-0000-000000000962', current_date); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'antrenman yolu rls: ok';
end $$;
reset role;

-- Mahalle record board: the caller's own rows without a mahalle, nothing for anon.
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000962';
do $$ declare r jsonb := antrenman_rekorlar(); m jsonb; begin
  m := r->'members'->0;
  if r->>'me' <> '00000000-0000-0000-0000-000000000962' or (r->>'week')::date <> lig_week(mahalle_today())
     or jsonb_array_length(r->'members') <> 1 or m->>'id' <> r->>'me'
     or (m->'records'->'defense'->>'best')::int <> 9 or (m->'week'->>'defense')::int <> 9 or m->'last' <> '{}'::jsonb then
    raise exception 'antrenman_rekorlar wrong: %', r;
  end if;
  raise notice 'antrenman rekorlar: ok';
end $$;
reset role;
set role anon;
do $$ begin
  begin perform antrenman_rekorlar(); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Phone events: one answer a day, effects applied once, a cost above the balance refused.
insert into auth.users values ('00000000-0000-0000-0000-000000000961');
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000961'; coin0 bigint; begin
  perform grant_currency(p, 'coin', 100, 'test', null, 'phone-test-start');
  select coin into coin0 from wallets where player_id = p;
  perform telefon_cevapla(p, '2026-11-01', 'bakkal', 0::smallint, 6, 1, 0, -50);
  if (select coin from wallets where player_id = p) <> coin0 - 50 then raise exception 'phone coin wrong'; end if;
  if (select morale from kariyer_durum where player_id = p) <> 66 or (select respect from players where id = p) <> 1 then
    raise exception 'phone effects wrong';
  end if;
  begin perform telefon_cevapla(p, '2026-11-01', 'bakkal', 0::smallint, 6, 1, 0, -50); raise exception 'answered twice';
  exception when raise_exception then if sqlerrm <> 'already_answered' then raise; end if; end;
  begin perform telefon_cevapla(p, '2026-11-02', 'kapora', 0::smallint, -4, 0, 0, -(coin0 + 1000)::integer); raise exception 'cost above balance taken';
  exception when check_violation then null; end;
  if exists (select 1 from telefon_cevap where player_id = p and day = '2026-11-02') then raise exception 'refused answer stored'; end if;
  raise notice 'phone events: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000961';
do $$ begin
  begin perform telefon_cevapla('00000000-0000-0000-0000-000000000961', '2026-11-03', 'bakkal', 0::smallint, 50, 50, 50, 5000); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  if exists (select 1 from telefon_cevap) then raise exception 'phone answers readable'; end if;
  raise notice 'phone rls: ok';
end $$;
reset role;

-- Store gem packs (RevenueCat): each store transaction pays once, a deleted account
-- is skipped, a refund takes back no more than the balance, players read only their rows.
insert into auth.users values ('00000000-0000-0000-0000-000000000971');
insert into auth.users values ('00000000-0000-0000-0000-000000000972');
set role service_role;
do $$ declare p uuid := '00000000-0000-0000-0000-000000000971'; g0 bigint; begin
  select gem into g0 from wallets where player_id = p;
  if grant_gem_purchase(p, 'APP_STORE', 'tx_a', 'gem_450', 450, true) <> 'paid' then raise exception 'gem purchase not paid'; end if;
  if grant_gem_purchase(p, 'APP_STORE', 'tx_a', 'gem_450', 450, true) <> 'duplicate' then raise exception 'gem purchase paid twice'; end if;
  if grant_gem_purchase(gen_random_uuid(), 'APP_STORE', 'tx_b', 'gem_80', 80, false) <> 'no_player' then raise exception 'unknown player paid'; end if;
  if (select gem from wallets where player_id = p) <> g0 + 450 then raise exception 'gem purchase amount wrong'; end if;
  if (select reason from ledger where idempotency_key = 'iap:tx_a') <> 'gem_purchase' then raise exception 'gem purchase not in ledger'; end if;

  -- Spend most of it, then refund: only what is left comes back out.
  perform grant_currency(p, 'gem', -(g0 + 400), 'test', null, 'iap-test-spend');
  if reverse_gem_purchase('tx_a') <> 50 then raise exception 'refund took the wrong amount'; end if;
  if (select gem from wallets where player_id = p) <> 0 then raise exception 'refund balance wrong'; end if;
  if reverse_gem_purchase('tx_a') is not null then raise exception 'refund applied twice'; end if;
  if reverse_gem_purchase('tx_none') is not null then raise exception 'unknown refund applied'; end if;
  if grant_gem_purchase(p, 'APP_STORE', 'tx_a', 'gem_450', 450, true) <> 'duplicate' then raise exception 'refunded purchase paid again'; end if;

  perform grant_gem_purchase('00000000-0000-0000-0000-000000000972', 'PLAY_STORE', 'tx_c', 'gem_80', 80, false);
  raise notice 'gem purchases: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000971';
do $$ begin
  if (select count(*) from gem_purchases) <> 1 then raise exception 'gem purchases leak or hidden'; end if;
  begin insert into gem_purchases (player_id, store, transaction_id, product_id, gem, sandbox) values (auth.uid(), 'APP_STORE', 'x', 'gem_80', 80, true); raise exception 'client inserted a purchase';
  exception when insufficient_privilege then null; end;
  begin update gem_purchases set status = 'paid'; raise exception 'client updated a purchase';
  exception when insufficient_privilege then null; end;
  begin perform grant_gem_purchase(auth.uid(), 'APP_STORE', 'tx_z', 'gem_80', 80, true); raise exception 'client granted a purchase';
  exception when insufficient_privilege then null; end;
  begin perform 1 from payment_events; raise exception 'payment events readable';
  exception when insufficient_privilege then null; end;
  raise notice 'gem purchase rls: ok';
end $$;
reset role;

-- Mahalle Ligi: candidates, groups, a settled round, the live rival half, privacy.
reset role;
insert into auth.users select ('00000000-0000-0000-0000-000000000' || g)::uuid from generate_series(981, 984) g;
insert into players (id, nick, level) select ('00000000-0000-0000-0000-000000000' || g)::uuid, 'L' || g, 5 from generate_series(981, 984) g
  on conflict (id) do update set level = 5;
set role service_role;
select id as la, code as lacode from create_mahalle('00000000-0000-0000-0000-000000000981', 'Ligalti', 'shield', 'blue', false) \gset
select id as lb, code as lbcode from create_mahalle('00000000-0000-0000-0000-000000000983', 'Ligustu', 'circle', 'red', false) \gset
select join_mahalle('00000000-0000-0000-0000-000000000982', :'lacode', null);
select join_mahalle('00000000-0000-0000-0000-000000000984', :'lbcode', null);
reset role;
update mahalle_uye set joined_at = now() - interval '30 days' where player_id::text like '%00000000098_';
insert into matches (player_id, seed, chances, opponent_goalkeeping, expires_at, status, finished_at)
  select ('00000000-0000-0000-0000-000000000' || g)::uuid, 1, 3, 40, now(), 'finished', now() from generate_series(981, 984) g, generate_series(1, 3);
select lig_week(mahalle_today()) as wk, lig_week(mahalle_today()) - 7 as pw \gset
-- Active: both mahalleler played in the days before the previous week (for its groups) and this week (for this week's).
insert into mahalle_katki (mahalle_id, day, player_id, match_id, goals, assists, opponent_goals, rating)
select u.mahalle_id, d, u.player_id, (select id from matches m where m.player_id = u.player_id limit 1), 1, 0, 0, 60
  from mahalle_uye u, (values (:'pw'::date - 1), (:'wk'::date - 1)) as v(d)
 where u.player_id in ('00000000-0000-0000-0000-000000000981', '00000000-0000-0000-0000-000000000983');
set role service_role;
do $$
declare
  wk date := lig_week(mahalle_today());
  pw date := wk - 7;
  rt integer := mahalle_today() - wk;
  la uuid := (select mahalle_id from mahalle_uye where player_id = '00000000-0000-0000-0000-000000000981');
  lb uuid := (select mahalle_id from mahalle_uye where player_id = '00000000-0000-0000-0000-000000000983');
  teams jsonb;
  fixtures jsonb;
  shift integer;
  w integer;
  r integer;
  rest integer[];
  g uuid;
  pending jsonb;
  coin0 bigint;
begin
  if (select count(*) from lig_adaylari(pw, 24, 3, 2, 7) where mahalle_id in (la, lb)) <> 2 then raise exception 'league candidates missing'; end if;
  if (select level from lig_adaylari(pw, 24, 3, 2, 7) where mahalle_id = la) <> 5 then raise exception 'candidate level wrong'; end if;
  if exists (select 1 from lig_adaylari(pw, 24, 3, 3, 7) where mahalle_id in (la, lb)) then raise exception 'too few real members accepted'; end if;
  if exists (select 1 from lig_adaylari(pw + 21, 24, 3, 2, 7) where mahalle_id in (la, lb)) then raise exception 'inactive mahalle accepted'; end if;
  raise notice 'mahalle ligi candidates: ok';

  teams := jsonb_build_array(
    jsonb_build_object('slot', 0, 'mahalleId', la, 'name', 'Ligalti', 'emblem', 'shield', 'color', 'blue', 'level', 5),
    jsonb_build_object('slot', 1, 'mahalleId', lb, 'name', 'Ligustu', 'emblem', 'circle', 'color', 'red', 'level', 5))
    || (select jsonb_agg(jsonb_build_object('slot', s, 'botKey', 'bot' || s, 'name', 'Bot ' || s, 'emblem', 'diamond', 'color', 'teal', 'level', 4))
          from generate_series(2, 7) s);
  -- Two weeks of fixtures: last week slots 0 and 1 meet in round 0, this week in today's round.
  -- Loop over the week, not the shift: on a Monday today's round is 0 too.
  for w in 0..1 loop
    shift := case when w = 0 then 0 else rt end;
    fixtures := '[]'::jsonb;
    for r in 0..6 loop
      rest := array(select s from generate_series(1, 7) s where s <> ((r - shift + 7) % 7) + 1);
      fixtures := fixtures
        || jsonb_build_object('round', r, 'home', 0, 'away', ((r - shift + 7) % 7) + 1)
        || jsonb_build_object('round', r, 'home', rest[1], 'away', rest[2])
        || jsonb_build_object('round', r, 'home', rest[3], 'away', rest[4])
        || jsonb_build_object('round', r, 'home', rest[5], 'away', rest[6]);
    end loop;
    if lig_kur(case when w = 0 then pw else wk end, jsonb_build_array(jsonb_build_object('no', 0, 'teams', teams, 'fixtures', fixtures))) <> 1 then
      raise exception 'group not created';
    end if;
  end loop;
  if lig_kur(pw, '[]') <> 0 then raise exception 'week grouped twice'; end if;
  begin perform lig_kur(pw + 1, '[]'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_monday' then raise; end if; end;
  if (select count(*) from lig_mac m join lig_grup x on x.id = m.grup_id where x.week = pw) <> 28 then raise exception 'fixtures missing'; end if;
  if exists (select 1 from lig_adaylari(pw, 24, 3, 2, 7) where mahalle_id in (la, lb)) then raise exception 'grouped mahalle offered again'; end if;
  raise notice 'mahalle ligi groups: ok';

  g := (select id from lig_grup where week = pw);
  pending := lig_to_settle(24, 3, 100);
  if (select count(*) from jsonb_array_elements(pending) e where (e->>'grup')::uuid = g) <> 7 then raise exception 'last week should have 7 rounds to settle'; end if;
  if jsonb_array_length((select e from jsonb_array_elements(pending) e where (e->>'grup')::uuid = g and (e->>'round')::int = 0)->'members') <> 4 then
    raise exception 'round members missing';
  end if;
  -- A league day never settles against the NPC mahalle.
  insert into mahalle_gun (mahalle_id, day, opponent) values (la, pw, '{"name":"Ligustu"}');
  insert into mahalle_katki (mahalle_id, day, player_id, match_id, goals, assists, opponent_goals, rating)
  values (la, pw, '00000000-0000-0000-0000-000000000981', (select id from matches where player_id = '00000000-0000-0000-0000-000000000981' limit 1), 3, 1, 1, 80);
  if exists (select 1 from mahalle_to_settle(24, 3) where mahalle_id = la) then raise exception 'league day offered to the NPC settlement'; end if;

  coin0 := (select coin from wallets where player_id = '00000000-0000-0000-0000-000000000981');
  begin
    perform settle_lig_tur(g, 0::smallint, '[{"home":0,"away":1,"homeGoals":9,"awayGoals":6}]', '[]');
    raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'round_incomplete' then raise; end if; end;
  if exists (select 1 from lig_mac where grup_id = g and round = 0 and home_goals is not null) then raise exception 'incomplete round partly saved'; end if;
  if not settle_lig_tur(g, 0::smallint,
       (select jsonb_agg(jsonb_build_object('home', home, 'away', away, 'homeGoals', 9, 'awayGoals', case when home = 0 then 6 else 9 end,
                                            'detail', '{"home":[5,2],"away":[4,4]}'::jsonb))
          from lig_mac where grup_id = g and round = 0),
       jsonb_build_array(
         jsonb_build_object('mahalle', la, 'opponent', '{"name":"Ligustu"}'::jsonb, 'our', 9, 'their', 6, 'result', 'W',
           'summary', '{"halves":{"ours":[5,2],"theirs":[4,4]}}'::jsonb,
           'payouts', '[{"player":"00000000-0000-0000-0000-000000000981","coin":60,"xp":40,"level":5,"respect":9}]'::jsonb),
         jsonb_build_object('mahalle', lb, 'opponent', '{"name":"Ligalti"}'::jsonb, 'our', 6, 'their', 9, 'result', 'L',
           'summary', '{}'::jsonb, 'payouts', '[]'::jsonb))) then
    raise exception 'round should settle';
  end if;
  if settle_lig_tur(g, 0::smallint, '[]', jsonb_build_array(jsonb_build_object('mahalle', la, 'opponent', '{}'::jsonb, 'our', 0, 'their', 9,
       'result', 'L', 'summary', '{}'::jsonb, 'payouts', '[{"player":"00000000-0000-0000-0000-000000000981","coin":999,"xp":0,"level":5,"respect":0}]'::jsonb))) then
    raise exception 'round settled twice';
  end if;
  if (select coin from wallets where player_id = '00000000-0000-0000-0000-000000000981') <> coin0 + 60 then raise exception 'league bonus paid wrong'; end if;
  if (select result from mahalle_gun where mahalle_id = lb and day = pw) <> 'L' or (select status from mahalle_gun where mahalle_id = lb and day = pw) <> 'closed' then
    raise exception 'rival day without players not closed';
  end if;
  if (select count(*) from jsonb_array_elements(lig_to_settle(24, 3, 100)) e where (e->>'grup')::uuid = g) <> 6 then raise exception 'settled round offered again'; end if;
  raise notice 'mahalle ligi settlement: ok';
end $$;
reset role;
-- The rival plays today: our side sees their half live, without names.
insert into mahalle_katki (mahalle_id, day, player_id, match_id, goals, assists, opponent_goals, rating)
select mahalle_id, mahalle_today(), player_id, (select id from matches m where m.player_id = u.player_id limit 1), 2, 1, 1, 70
  from mahalle_uye u where player_id = '00000000-0000-0000-0000-000000000983';
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000981';
do $$ declare l jsonb := mahalle_bugun()->'lig'; begin
  if l is null then raise exception 'mahalle_bugun has no league'; end if;
  if jsonb_array_length(l->'teams') <> 8 or (l->>'slot')::int <> 0 then raise exception 'league teams wrong'; end if;
  if not (l->'teams'->2->>'bot')::boolean or (l->'teams'->1->>'bot')::boolean then raise exception 'bot flag wrong'; end if;
  if (l->'rivalHalf'->>'played')::int <> 1 or (l->'rivalHalf'->>'them')::int <> 3 or (l->'rivalHalf'->>'us')::int <> 1 then
    raise exception 'rival half wrong: %', l->'rivalHalf';
  end if;
  if (select count(*) from lig_takim) <> 0 or (select count(*) from lig_mac) <> 0 or (select count(*) from lig_grup) <> 0 then
    raise exception 'RLS leak: league tables readable';
  end if;
  begin perform lig_kur(lig_week(mahalle_today()) + 7, '[]'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform settle_lig_tur(gen_random_uuid(), 0::smallint, '[]', '[]'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'mahalle ligi rls: ok';
end $$;
reset role;

-- Player profiles and search.
set role service_role;
do $$
declare
  a constant uuid := '00000000-0000-0000-0000-000000000103';
  b constant uuid := '00000000-0000-0000-0000-000000000102';
  c constant uuid := '00000000-0000-0000-0000-000000000104';
  p jsonb; hits jsonb; code text;
begin
  update players set nick = 'Çağlar' where id = b;
  update players set nick = 'Cemil' where id = c;
  code := (select kod from players where id = b);
  if code !~ '^[A-HJ-NP-Z2-9]{6}$' then raise exception 'bad player code %', code; end if;

  p := oyuncu_profil(a, b, null);
  if p->>'nick' <> 'Çağlar' or p->'stats' is null or p->'totals' is null then raise exception 'profile incomplete: %', p; end if;
  if p ? 'coin' or p ? 'gem' or p ? 'xp' or p ? 'inventory' or p::text like '%wallet%' then raise exception 'profile leaks private fields'; end if;
  if oyuncu_profil(a, null, code)->>'id' <> b::text then raise exception 'profile by code failed'; end if;
  if oyuncu_profil(a, gen_random_uuid(), null) is not null then raise exception 'unknown player should be null'; end if;
  -- a blocked pair cannot see each other, in either direction
  if oyuncu_profil(a, c, null) is not null or oyuncu_profil(c, a, null) is not null then raise exception 'block ignored by profile'; end if;

  begin perform oyuncu_ara(a, 'ca'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'short' then raise; end if; end;
  hits := oyuncu_ara(a, 'ÇAĞ');
  if jsonb_array_length(hits) <> 1 or hits->0->>'id' <> b::text then raise exception 'prefix search wrong: %', hits; end if;
  if jsonb_array_length(oyuncu_ara(a, 'cag')) <> 1 then raise exception 'accent-free search failed'; end if;
  if jsonb_array_length(oyuncu_ara(a, lower(code))) <> 1 then raise exception 'code search failed'; end if;
  if jsonb_array_length(oyuncu_ara(a, '%%%')) <> 0 then raise exception 'wildcard not escaped'; end if;
  if jsonb_array_length(oyuncu_ara(a, 'cem')) <> 0 then raise exception 'blocked player in search'; end if;

  perform oyuncu_aranabilir(b, false);
  if jsonb_array_length(oyuncu_ara(a, 'cag')) <> 0 then raise exception 'private player in search'; end if;
  perform oyuncu_aranabilir(b, true);

  -- three different reporters hide a player from search
  insert into reports (reporter_id, target_id, reason, nick)
  select ('00000000-0000-0000-0000-0000000001' || lpad(g::text, 2, '0'))::uuid, b, 'spam', 'x' from generate_series(5, 7) g;
  if not oyuncu_gizli(b) or jsonb_array_length(oyuncu_ara(a, 'cag')) <> 0 then raise exception 'reported player not hidden'; end if;
  delete from reports where nick = 'x';

  -- rate limit: 60 searches a day
  delete from oyuncu_sorgu;
  for i in 1..60 loop perform oyuncu_ara(a, 'cag'); end loop;
  begin perform oyuncu_ara(a, 'cag'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'too_many' then raise; end if; end;
  raise notice 'player profile and search: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000103';
do $$ begin
  begin perform oyuncu_ara('00000000-0000-0000-0000-000000000103', 'cag'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform oyuncu_profil('00000000-0000-0000-0000-000000000103', '00000000-0000-0000-0000-000000000102', null); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  if (select count(*) from oyuncu_sorgu) <> 0 then raise exception 'RLS leak: oyuncu_sorgu readable'; end if;
  if (select count(*) from players) <> 1 then raise exception 'RLS leak: players readable'; end if;
  raise notice 'player profile rls: ok';
end $$;
reset role;

-- Yaşam: buying with coin, the arsa before the halısaha, the halısaha income, the showcase.
set role service_role;
do $$
declare
  a constant uuid := '00000000-0000-0000-0000-000000000103';
  b constant uuid := '00000000-0000-0000-0000-000000000102';
  r jsonb;
  coin0 bigint;
begin
  update players set level = 10 where id = b;
  begin perform buy_lifestyle(b, 'arsa', 6000, 15, null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'locked' then raise; end if; end;
  begin perform buy_lifestyle(b, 'forma_sonbahar', 10, 1, null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_for_sale' then raise; end if; end;
  begin perform buy_lifestyle(b, 'arsa', 0, 1, null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_for_sale' then raise; end if; end;
  update players set level = 20 where id = b;
  begin perform buy_lifestyle(b, 'halisaha', 15000, 18, 'arsa'); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'needs' then raise; end if; end;
  coin0 := (select coin from wallets where player_id = b);
  perform grant_currency(b, 'coin', 21000 - coin0, 'test', 'x', 'test:yasam');
  begin perform buy_lifestyle(b, 'ev_villa', 40000, 1, null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_coin' then raise; end if; end;
  r := buy_lifestyle(b, 'arsa', 6000, 15, null);
  if r->>'balance' <> '15000' then raise exception 'arsa price wrong: %', r; end if;
  begin perform buy_lifestyle(b, 'arsa', 6000, 15, null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'owned' then raise; end if; end;
  r := buy_lifestyle(b, 'halisaha', 15000, 18, 'arsa');
  if r->>'balance' <> '0' then raise exception 'halisaha price wrong: %', r; end if;
  if exists (select 1 from inventory where player_id = b and item_id in ('arsa', 'halisaha') and source <> 'coin') then
    raise exception 'lifestyle source not coin';
  end if;
  if (select count(*) from ledger where player_id = b and reason = 'lifestyle') <> 2 then raise exception 'lifestyle ledger wrong'; end if;

  -- Income: nothing on the day it is bought, a day's worth per whole day, capped, once a day.
  if halisaha_days(b) <> 0 or (claim_halisaha(b, 200, 3)->>'coin')::int <> 0 then raise exception 'halisaha paid on day one'; end if;
  update inventory set acquired_at = now() - interval '2 days' where player_id = b and item_id = 'halisaha';
  r := claim_halisaha(b, 200, 3);
  if r->>'coin' <> '400' or r->>'balance' <> '400' then raise exception 'halisaha two days wrong: %', r; end if;
  if (claim_halisaha(b, 200, 3)->>'coin')::int <> 0 or halisaha_days(b) <> 0 then raise exception 'halisaha paid twice a day'; end if;
  begin perform claim_halisaha(a, 200, 3); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_owned' then raise; end if; end;
  if halisaha_days(a) <> 0 then raise exception 'halisaha days without a halisaha'; end if;

  -- The showcase is public: other players see the ids, never coin.
  if not (oyuncu_profil(a, b, null)->'life' @> '["arsa", "halisaha"]'::jsonb) or jsonb_array_length(oyuncu_profil(a, b, null)->'life') <> 2 then raise exception 'profile life wrong: %', oyuncu_profil(a, b, null)->'life'; end if;
  if yasam_ids(a) <> '[]'::jsonb then raise exception 'empty life wrong'; end if;

  -- Days count from the last payout, and a long absence pays only up to the cap.
  insert into inventory (player_id, item_id, source, acquired_at) values (a, 'halisaha', 'coin', now() - interval '7 days');
  if halisaha_days(a) <> 7 then raise exception 'halisaha days from purchase wrong: %', halisaha_days(a); end if;
  perform grant_currency(a, 'coin', 1, 'halisaha', (mahalle_today() - 5)::text, 'test:halisaha-old');
  if halisaha_days(a) <> 5 then raise exception 'halisaha days from last payout wrong: %', halisaha_days(a); end if;
  if (claim_halisaha(a, 200, 3)->>'coin')::int <> 600 then raise exception 'halisaha cap wrong'; end if;
  raise notice 'yasam: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000102';
do $$ begin
  if (dukkan_bugun()->>'halisahaDays')::int <> 0 then raise exception 'shop read halisaha days wrong'; end if;
  begin perform buy_lifestyle('00000000-0000-0000-0000-000000000102', 'bisiklet', 1, 1, null); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform claim_halisaha('00000000-0000-0000-0000-000000000102', 99999, 99); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform yasam_ids('00000000-0000-0000-0000-000000000103'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'yasam rls: ok';
end $$;
reset role;

-- Mahalle map and challenges: the captain's place, the scopes, hiding, one challenge a day,
-- one challenger at a time, matches that pay like energy matches, respect-only settlement.
reset role;
insert into auth.users select ('00000000-0000-0000-0000-0000000007' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 5) g;
insert into players (id, nick) select ('00000000-0000-0000-0000-0000000007' || lpad(g::text, 2, '0'))::uuid, 'H' || g from generate_series(1, 5) g
  on conflict do nothing;
set role service_role;
do $$
declare
  a1 constant uuid := '00000000-0000-0000-0000-000000000701';
  a2 constant uuid := '00000000-0000-0000-0000-000000000702';
  b1 constant uuid := '00000000-0000-0000-0000-000000000703';
  c1 constant uuid := '00000000-0000-0000-0000-000000000704';
  x1 constant uuid := '00000000-0000-0000-0000-000000000705';
  ma uuid; mb uuid; mc uuid; mt uuid; m1 uuid; m2 uuid;
  r jsonb;
  respect0 integer;
  coin0 bigint;
  bot constant jsonb := '{"key":"ilce:34:Kadıköy#0","name":"Çınar Mahallesi","emblem":"circle","color":"teal","level":2}';
begin
  select id into ma from create_mahalle(a1, 'Harita A', 'shield', 'lime', false);
  perform join_mahalle(a2, (select code from mahalle where id = ma), null);
  select id into mb from create_mahalle(b1, 'Harita B', 'circle', 'blue', false);
  select id into mc from create_mahalle(c1, 'Harita C', 'diamond', 'red', false);

  begin perform mahalle_yer(a2, 34::smallint, 'Kadıköy', 30); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_captain' then raise; end if; end;
  begin perform meydan_ac(a1, mb, null, 24, 7); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_place' then raise; end if; end;
  perform mahalle_yer(a1, 34::smallint, 'Kadıköy', 30);
  perform mahalle_yer(a1, 34::smallint, 'Kadıköy', 30);
  begin perform mahalle_yer(a1, 34::smallint, 'Beşiktaş', 30); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'too_soon' then raise; end if; end;
  -- A mahalle that is not on the map cannot be challenged.
  begin perform meydan_ac(a1, mb, null, 24, 7); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_found' then raise; end if; end;
  perform mahalle_yer(b1, 34::smallint, 'Kadıköy', 30);
  perform mahalle_yer(c1, 34::smallint, 'Üsküdar', 30);

  r := harita_oku(a1, 'ilce', 12, 7);
  if jsonb_array_length(r->'list') <> 1 or (r->'list'->0->>'id')::uuid <> mb then raise exception 'district scope wrong: %', r->'list'; end if;
  if (r->'mahalle'->>'captain')::boolean is not true or (harita_oku(a2, 'ilce', 12, 7)->'mahalle'->>'captain')::boolean then raise exception 'captain flag wrong'; end if;
  if jsonb_array_length(harita_oku(a1, 'il', 12, 7)->'list') <> 2 then raise exception 'province scope wrong'; end if;
  if jsonb_array_length(harita_oku(a1, 'tum', 12, 7)->'list') <> 2 then raise exception 'all scope wrong'; end if;
  if jsonb_array_length(harita_oku(x1, 'tum', 12, 7)->'list') is not null then raise exception 'a player without a mahalle sees the map'; end if;
  perform mahalle_gizle(c1, true);
  if jsonb_array_length(harita_oku(a1, 'il', 12, 7)->'list') <> 1 then raise exception 'hidden mahalle listed'; end if;
  begin perform harita_kadro(a1, mc); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_found' then raise; end if; end;
  begin perform meydan_ac(a1, mc, null, 24, 7); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_found' then raise; end if; end;
  perform mahalle_gizle(c1, false);
  if jsonb_array_length(harita_kadro(a1, mb)->'members') <> 1 then raise exception 'squad wrong'; end if;
  -- A blocked player is counted, not named.
  insert into blocks (blocker_id, blocked_id) values (b1, a1);
  r := harita_kadro(a1, mb);
  if jsonb_array_length(r->'members') <> 0 or (r->>'hidden')::int <> 1 then raise exception 'blocked player named: %', r; end if;
  delete from blocks where blocker_id = b1;
  raise notice 'mahalle map: ok';

  -- Location: stored as a cell of about a kilometre; the first one is free, the next waits.
  if (harita_oku(a1, 'ilce', 12, 7)->'mahalle'->>'konum')::boolean or jsonb_array_length(harita_oku(a1, 'yakin', 12, 7)->'list') <> 0 then
    raise exception 'near scope without a location';
  end if;
  begin perform mahalle_yer(a2, 34::smallint, 'Kadıköy', 30, 40.98765, 29.03456); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_captain' then raise; end if; end;
  perform mahalle_yer(a1, 34::smallint, 'Kadıköy', 30, 40.98765, 29.03456);
  if (select lat from mahalle where id = ma) <> 40.99 or (select lng from mahalle where id = ma) <> 29.03 then raise exception 'location not rounded to its cell'; end if;
  perform mahalle_yer(a1, 34::smallint, 'Kadıköy', 30, 40.9912, 29.0311);
  begin perform mahalle_yer(a1, 34::smallint, 'Kadıköy', 30, 41.2, 29.3); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'too_soon' then raise; end if; end;
  perform mahalle_konum_sil(a1);
  begin perform mahalle_yer(a1, 34::smallint, 'Kadıköy', 30, 41.2, 29.3); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'too_soon' then raise; end if; end;
  update mahalle set konum_at = now() - interval '31 days' where id = ma;
  perform mahalle_yer(a1, 34::smallint, 'Kadıköy', 30, 40.99, 29.03);
  perform mahalle_yer(b1, 34::smallint, 'Kadıköy', 30, 41.00, 29.05);
  perform mahalle_yer(c1, 34::smallint, 'Üsküdar', 30, 41.03, 29.02);
  r := harita_oku(a1, 'yakin', 12, 7);
  if jsonb_array_length(r->'list') <> 2 or (r->'list'->0->>'id')::uuid <> mb or (r->'list'->1->>'id')::uuid <> mc then raise exception 'near scope wrong: %', r->'list'; end if;
  if (r->'list'->0->>'dx')::int <> 2 or (r->'list'->0->>'dy')::int <> 1 or (r->'list'->1->>'dy')::int <> 4 then raise exception 'offsets wrong: %', r->'list'; end if;
  if (r->'mahalle'->>'lat')::numeric <> 40.99 or (r->'list'->1->>'lat')::numeric <> 41.03 then raise exception 'cells missing: %', r; end if;
  -- The real map: what is inside the box, nearest to its middle first; nothing for a mahalle without a location.
  r := harita_alan(a1, 40.9, 28.9, 41.1, 29.1, 40, 7);
  if jsonb_array_length(r) <> 2 or (r->0->>'id')::uuid <> mc or (r->0->>'lng')::numeric <> 29.02 then raise exception 'box wrong: %', r; end if;
  if jsonb_array_length(harita_alan(a1, 41.02, 28.9, 41.1, 29.1, 40, 7)) <> 1 then raise exception 'box not applied'; end if;
  if jsonb_array_length(harita_alan(a1, 40.9, 28.9, 41.1, 29.1, 1, 7)) <> 1 then raise exception 'box limit ignored'; end if;
  if jsonb_array_length(harita_alan(x1, 40.9, 28.9, 41.1, 29.1, 40, 7)) <> 0 then raise exception 'a player without a mahalle reads the box'; end if;
  if jsonb_array_length(harita_oku(a1, 'yakin', 12, 7, 3)->'list') <> 1 then raise exception 'radius ignored'; end if;
  if harita_oku(a1, 'ilce', 12, 7)->'list'->0 ? 'dx' then raise exception 'offsets outside the near scope'; end if;
  perform mahalle_gizle(c1, true);
  if jsonb_array_length(harita_oku(a1, 'yakin', 12, 7)->'list') <> 1 or jsonb_array_length(harita_alan(a1, 40.9, 28.9, 41.1, 29.1, 40, 7)) <> 1 then raise exception 'hidden mahalle near'; end if;
  -- Without a location of our own we do not get to see where the others are.
  update mahalle set lat = null, lng = null where id = mb;
  if jsonb_array_length(harita_alan(b1, 40.9, 28.9, 41.1, 29.1, 40, 7)) <> 0 or harita_oku(b1, 'ilce', 12, 7)::text like '%40.99%' then raise exception 'cells shown to a mahalle without a location'; end if;
  update mahalle set lat = 41.00, lng = 29.05 where id = mb;
  perform mahalle_gizle(c1, false);
  raise notice 'mahalle location: ok';

  mt := meydan_ac(a2, mb, null, 24, 7);
  begin perform meydan_ac(a1, mc, null, 24, 7); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'too_many' then raise; end if; end;
  begin perform meydan_ac(c1, mb, null, 24, 7); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'busy' then raise; end if; end;
  if (harita_oku(c1, 'il', 12, 7)->'list' @> jsonb_build_array(jsonb_build_object('id', mb, 'busy', true))) is not true then raise exception 'busy flag missing'; end if;

  m1 := begin_meydan_match(a1,0,4::smallint,now(),2::smallint,1,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min', mt);
  begin perform begin_meydan_match(a1,1,3::smallint,now(),2::smallint,1,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min', mt); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'already_played' then raise; end if; end;
  begin perform begin_meydan_match(c1,0,4::smallint,now(),2::smallint,1,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min', mt); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_member' then raise; end if; end;
  begin perform begin_meydan_match(x1,0,4::smallint,now(),2::smallint,1,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min', mt); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_member' then raise; end if; end;
  perform finish_match(m1, a1, 4::smallint,3::smallint,2::smallint,1::smallint,3::smallint,1::smallint,75::smallint,90000,'[]'::jsonb,'{}',50,10,1);
  m2 := begin_meydan_match(b1,0,4::smallint,now(),2::smallint,2,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min', mt);
  perform finish_match(m2, b1, 4::smallint,3::smallint,1::smallint,0::smallint,1::smallint,2::smallint,60::smallint,90000,'[]'::jsonb,'{}',30,10,1);
  if (select count(*) from meydan_katki where meydan_id = mt) <> 2
     or (select side from meydan_katki where player_id = a1) <> 0 or (select side from meydan_katki where player_id = b1) <> 1 then
    raise exception 'challenge contributions wrong';
  end if;
  -- A challenge match is an energy match for the economy: its coin counts in the daily cap.
  if match_coin_today(a1) <> 50 then raise exception 'challenge match not in the cap: %', match_coin_today(a1); end if;

  r := meydan_durum(b1);
  if (r->'gelen'->>'id')::uuid <> mt or r->'giden' <> 'null'::jsonb or (r->'gelen'->>'played')::boolean is not true
     or r->'gelen'->'evHalf' <> '[3, 1, 1]'::jsonb or r->'gelen'->'rakipHalf' <> '[1, 2, 1]'::jsonb then
    raise exception 'challenge read wrong: %', r;
  end if;
  if (meydan_durum(a2)->'giden'->>'played')::boolean then raise exception 'played flag wrong'; end if;

  if jsonb_array_length(meydan_to_settle(null, 10)) <> 0 then raise exception 'open challenge offered for settlement'; end if;
  if settle_meydan(mt, 9::smallint, 0::smallint, '{}', '[]') then raise exception 'open challenge settled'; end if;
  update meydan set ends_at = now() - interval '1 minute' where id = mt;
  begin perform begin_meydan_match(a2,0,4::smallint,now(),2::smallint,1,3::smallint,40::smallint,40::smallint,40::smallint,40::smallint,now()+interval '20 min', mt); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_found' then raise; end if; end;
  r := meydan_to_settle(ma, 10);
  if jsonb_array_length(r) <> 1 or jsonb_array_length(r->0->'home') <> 1 or jsonb_array_length(r->0->'away') <> 1 then raise exception 'settlement input wrong: %', r; end if;
  if jsonb_array_length(meydan_to_settle(mc, 10)) <> 0 then raise exception 'another mahalle offered the challenge'; end if;

  select respect into respect0 from players where id = a1;
  select coin into coin0 from wallets where player_id = a1;
  if not settle_meydan(mt, 5::smallint, 3::smallint, '{"home":[4,2],"away":[1,1]}',
       jsonb_build_array(jsonb_build_object('player', a1, 'respect', 2), jsonb_build_object('player', x1, 'respect', 50))) then
    raise exception 'challenge not settled';
  end if;
  if settle_meydan(mt, 0::smallint, 9::smallint, '{}', jsonb_build_array(jsonb_build_object('player', a1, 'respect', 99))) then raise exception 'challenge settled twice'; end if;
  if (select respect from players where id = a1) <> respect0 + 2 then raise exception 'respect not paid once'; end if;
  if (select respect from players where id = x1) <> 0 then raise exception 'respect paid to a player who did not play'; end if;
  if (select coin from wallets where player_id = a1) <> coin0 then raise exception 'a challenge paid coin'; end if;
  if meydan_karne(ma, mb) <> '[1, 0, 0]'::jsonb or meydan_karne(mb, ma) <> '[0, 0, 1]'::jsonb then raise exception 'record wrong'; end if;
  if (meydan_durum(a1)->'giden'->>'homeGoals')::int <> 5 then raise exception 'closed challenge not shown'; end if;

  -- The next day: the same pair has to wait, a bot is free.
  update meydan set day = day - 1 where id = mt;
  begin perform meydan_ac(a1, mb, null, 24, 7); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'recent' then raise; end if; end;
  begin perform meydan_ac(b1, ma, null, 24, 7); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'recent' then raise; end if; end;
  mt := meydan_ac(a1, null, bot, 24, 7);
  if (select rakip->>'bot' from meydan where id = mt) <> 'true' or (select rakip_id from meydan where id = mt) is not null then raise exception 'bot challenge wrong'; end if;
  if not (harita_oku(a1, 'ilce', 12, 7)->'botRecent' ? 'ilce:34:Kadıköy#0') then raise exception 'bot rematch flag missing'; end if;
  raise notice 'meydan: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000701';
do $$ begin
  if (select count(*) from meydan) <> 0 or (select count(*) from meydan_katki) <> 0 then raise exception 'RLS leak: challenge tables readable'; end if;
  if (harita_sayim(34::smallint)->>'Kadıköy')::int <> 2 or (harita_sayim()->>'34')::int <> 3 then raise exception 'place counts wrong: %', harita_sayim(34::smallint); end if;
  if (mahalle_overview()->>'il')::int <> 34 or mahalle_overview()->>'ilce' <> 'Kadıköy' then raise exception 'overview place missing'; end if;
  begin perform harita_oku('00000000-0000-0000-0000-000000000701', 'tum', 12, 7); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform mahalle_yer('00000000-0000-0000-0000-000000000701', 6::smallint, 'Çankaya', 0); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  if (mahalle_overview()->>'konum')::boolean is not true or mahalle_overview() ? 'lat' then raise exception 'overview location flag wrong'; end if;
  begin perform mahalle_konum_sil('00000000-0000-0000-0000-000000000701'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform harita_alan('00000000-0000-0000-0000-000000000701', -90, -180, 90, 180, 60, 7); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin
    perform lat from mahalle;
    if found then raise exception 'RLS leak: mahalle location readable'; end if;
  exception when insufficient_privilege then null; end;
  begin perform meydan_ac('00000000-0000-0000-0000-000000000701', null, '{"key":"x#0","name":"X","emblem":"circle","color":"teal","level":1}', 24, 0); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform settle_meydan(gen_random_uuid(), 0::smallint, 0::smallint, '{}', '[]'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  -- No policy: a direct write reaches no row (or is refused outright).
  begin
    update mahalle set il = 1;
    if found then raise exception 'RLS leak: mahalle writable directly'; end if;
  exception when insufficient_privilege then null; end;
  raise notice 'mahalle map rls: ok';
end $$;
reset role;

-- Real players in the club league: teammates, today's rival and the tier's top scorers.
insert into auth.users select ('00000000-0000-0000-0000-00000000090' || i)::uuid from generate_series(1, 5) i;
set role service_role;
do $$
declare
  p uuid; s uuid; m uuid; i int;
  clubs text[] := array['kartaltepe', 'kartaltepe', 'bogazici', 'kartaltepe', 'kartaltepe'];
  goals int[] := array[1, 2, 3, 0, 0];
begin
  for i in 1..5 loop
    p := ('00000000-0000-0000-0000-00000000090' || i)::uuid;
    perform set_profile(p, 'Kadro' || i, '{}');
    perform create_offers(p, jsonb_build_array(jsonb_build_object('kind', 'direct', 'tier', 0, 'clubKey', clubs[i], 'clubName', initcap(clubs[i]), 'salaryWeekly', 700)));
    s := accept_offer(p, (select id from offers where player_id = p), '[]', 20, 50::smallint);
    if goals[i] > 0 then
      m := begin_fixture_match(p,(select version from wallets where player_id = p),3::smallint,now(),2::smallint,900 + i,3::smallint,40::smallint,40::smallint,70::smallint,80::smallint,now()+interval '20 min','league',s,0::smallint,null);
      perform finish_match(m,p,5::smallint,4::smallint,goals[i]::smallint,0::smallint,3::smallint,1::smallint,80::smallint,90000,'[]'::jsonb,'{}',150,110,2,'{"trustDelta":4}');
    end if;
  end loop;
  insert into blocks (blocker_id, blocked_id) values ('00000000-0000-0000-0000-000000000904', '00000000-0000-0000-0000-000000000901');
  perform oyuncu_aranabilir('00000000-0000-0000-0000-000000000905', false);
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000901';
do $$ declare k jsonb := kulup_kadro('bogazici'); begin
  if jsonb_array_length(k->'mates') <> 1 or k->'mates'->0->>'nick' <> 'Kadro2' or (k->>'mateCount')::int <> 1 then raise exception 'mates wrong: %', k->'mates'; end if;
  if jsonb_array_length(k->'rivals') <> 1 or k->'rivals'->0->>'nick' <> 'Kadro3' then raise exception 'rivals wrong: %', k->'rivals'; end if;
  if jsonb_array_length(k->'scorers') <> 3 or k->'scorers'->0->>'nick' <> 'Kadro3' or (k->'scorers'->0->>'goals')::int <> 3 then raise exception 'scorers wrong: %', k->'scorers'; end if;
  if (k->'scorers'->2->>'me')::boolean is not true or (k->>'myGoals')::int <> 1 or (k->>'myRank')::int <> 3 then raise exception 'own row wrong: %', k; end if;
  if jsonb_array_length(kulup_kadro('kartaltepe')->'rivals') <> 0 then raise exception 'own club listed as rival'; end if;
  if k::text like '%coin%' or k::text like '%salary%' then raise exception 'economy field leaked'; end if;
  raise notice 'club squad: ok';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  if kulup_kadro() is not null then raise exception 'squad without a contract'; end if;
  raise notice 'club squad without contract: ok';
end $$;
reset role;

-- Mahalle sahası: real members fill the kasa with coin, capped per day and at the price; a full
-- kasa builds the next level, which opens after the building time; retries pay once.
insert into auth.users select ('00000000-0000-0000-0000-0000000006' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 3) g;
set role service_role;
do $$
declare
  a constant uuid := '00000000-0000-0000-0000-000000000601';
  b constant uuid := '00000000-0000-0000-0000-000000000602';
  c constant uuid := '00000000-0000-0000-0000-000000000603';
  costs constant integer[] := array[1000, 3000];
  r1 constant uuid := gen_random_uuid();
  m uuid;
  r jsonb;
begin
  select id into m from create_mahalle(a, 'Sahali', 'shield', 'lime', false);
  perform join_mahalle(b, (select code from mahalle where id = m), null);
  if (select saha_seviye from mahalle where id = m) <> 1 or saha_acik_of(a) <> 1 or saha_acik_of(c) <> 1 then raise exception 'saha start wrong'; end if;
  begin perform saha_koy(c, gen_random_uuid(), 100, costs, 800, 24, 3, 24); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_member' then raise; end if; end;
  -- New members cannot pour their start coin in.
  begin perform saha_koy(a, gen_random_uuid(), 100, costs, 800, 24, 3, 24); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_real' then raise; end if; end;
  update mahalle_uye set joined_at = now() - interval '2 days' where mahalle_id = m;
  insert into matches (player_id, seed, chances, opponent_goalkeeping, expires_at, status, finished_at)
    select p, 1, 3, 40, now(), 'finished', now() from unnest(array[a, b]) p, generate_series(1, 3);
  perform grant_currency(a, 'coin', 5000, 'test', 'x', 'test:saha-a');
  perform grant_currency(b, 'coin', 5000 - (select coin from wallets where player_id = b), 'test', 'x', 'test:saha-b');

  r := saha_koy(a, r1, 500, costs, 800, 24, 3, 24);
  if (r->>'amount')::int <> 500 or (r->>'kasa')::int <> 500 or (r->>'bugun')::int <> 500 then raise exception 'saha first wrong: %', r; end if;
  r := saha_koy(a, r1, 500, costs, 800, 24, 3, 24);
  if (r->>'amount')::int <> 500 or (select saha_kasa from mahalle where id = m) <> 500
     or (select count(*) from saha_katki where player_id = a) <> 1 then raise exception 'saha retry paid twice: %', r; end if;
  -- The daily cap trims the chip, then refuses.
  r := saha_koy(a, gen_random_uuid(), 500, costs, 800, 24, 3, 24);
  if (r->>'amount')::int <> 300 then raise exception 'saha daily trim wrong: %', r; end if;
  begin perform saha_koy(a, gen_random_uuid(), 100, costs, 800, 24, 3, 24); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'daily_max' then raise; end if; end;
  -- The price trims the chip; a full kasa starts building the next level.
  r := saha_koy(b, gen_random_uuid(), 500, costs, 800, 24, 3, 24);
  if (r->>'amount')::int <> 200 or (r->>'seviye')::int <> 2 or (r->>'kasa')::int <> 0 then raise exception 'saha level up wrong: %', r; end if;
  if saha_acik_of(a) <> 1 then raise exception 'saha opened before building ended'; end if;
  begin perform saha_koy(b, gen_random_uuid(), 100, costs, 800, 24, 3, 24); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'building' then raise; end if; end;
  update mahalle set saha_acilis = now() - interval '1 minute' where id = m;
  if saha_acik_of(b) <> 2 then raise exception 'saha did not open'; end if;
  if (select sum(-delta) from ledger where reason = 'saha' and ref_id = m::text) <> 1000 then raise exception 'saha ledger wrong'; end if;
  if (select sum(-delta) from ledger where reason = 'saha' and player_id = a) <> 800
     or (select coin from wallets where player_id = b) <> 4800 then raise exception 'saha wallets wrong'; end if;
  -- Coin it lacks is refused; the top level takes nothing more.
  update wallets set coin = 10 where player_id = b;
  begin perform saha_koy(b, gen_random_uuid(), 100, costs, 800, 24, 3, 24); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'no_coin' then raise; end if; end;
  update mahalle set saha_seviye = 3, saha_acilis = null where id = m;
  begin perform saha_koy(a, gen_random_uuid(), 100, costs, 800, 24, 3, 24); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'max' then raise; end if; end;

  r := saha_durum(a);
  if (r->>'acik')::int <> 3 or (r->>'bugun')::int <> 800 or jsonb_array_length(r->'tuglalar') <> 2
     or r->'tuglalar'->0->>'player' <> a::text or (r->'tuglalar'->0->>'amount')::int <> 800 then raise exception 'saha durum wrong: %', r; end if;
  if saha_durum(c) is not null then raise exception 'saha durum without a mahalle'; end if;
  raise notice 'mahalle sahasi: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000601';
do $$ begin
  if (select count(*) from saha_katki) <> 0 then raise exception 'RLS leak: saha_katki readable'; end if;
  begin perform saha_koy('00000000-0000-0000-0000-000000000601', gen_random_uuid(), 1, array[1], 1, 0, 0, 0); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform saha_durum('00000000-0000-0000-0000-000000000602'); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'mahalle sahasi rls: ok';
end $$;
reset role;

-- Mahalle management: yardımcı, removing with a ban, the open-list wait, open/invite switch, near list.
reset role;
insert into auth.users select ('00000000-0000-0000-0000-0000000008' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 6) g;
insert into players (id, nick, level) select ('00000000-0000-0000-0000-0000000008' || lpad(g::text, 2, '0'))::uuid, 'Y' || g, 3 from generate_series(1, 6) g
  on conflict do nothing;
set role service_role;
do $$
declare
  cap constant uuid := '00000000-0000-0000-0000-000000000801';
  yar constant uuid := '00000000-0000-0000-0000-000000000802';
  troll constant uuid := '00000000-0000-0000-0000-000000000803';
  d constant uuid := '00000000-0000-0000-0000-000000000804';
  e constant uuid := '00000000-0000-0000-0000-000000000805';
  f constant uuid := '00000000-0000-0000-0000-000000000806';
  m uuid; m2 uuid; c text; r jsonb;
begin
  select id, code into m, c from create_mahalle(cap, 'Yonetim', 'shield', 'lime', true);
  perform join_mahalle(yar, null, m);
  perform join_mahalle(troll, null, m);
  perform join_mahalle(d, null, m);

  -- Only the captain names the yardımcı, and only a member.
  begin perform mahalle_yardimci(yar, d); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_captain' then raise; end if; end;
  begin perform mahalle_yardimci(cap, e); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_found' then raise; end if; end;
  perform mahalle_yardimci(cap, yar);
  if (select yardimci_id from mahalle where id = m) <> yar then raise exception 'yardimci not set'; end if;

  -- A plain member removes nobody; nobody removes the captain; the yardımcı removes the troll.
  begin perform mahalle_cikar(d, troll, 30, 1); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_captain' then raise; end if; end;
  begin perform mahalle_cikar(yar, cap, 30, 1); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_captain' then raise; end if; end;
  perform mahalle_cikar(yar, troll, 30, 1);
  if exists (select 1 from mahalle_uye where player_id = troll) then raise exception 'troll still a member'; end if;
  -- The yardımcı's daily limit (1 here); the captain has none.
  begin perform mahalle_cikar(yar, d, 30, 1); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'too_many' then raise; end if; end;

  -- Banned: not by the list and not by code.
  begin perform join_mahalle(troll, c, null); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'banned' then raise; end if; end;
  -- Another open mahalle from the list has to wait; a code is fine.
  select id into m2 from create_mahalle(e, 'Komsu', 'circle', 'blue', true);
  begin perform join_mahalle(troll, null, m2, 24); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'wait' then raise; end if; end;
  update players set mahalle_ayrildi_at = now() - interval '25 hours' where id = troll;
  perform join_mahalle(troll, null, m2, 24);
  perform leave_mahalle(troll);
  -- The captain lifts the ban: the code works again.
  perform mahalle_engel_kaldir(cap, troll);
  perform join_mahalle(troll, c, null);

  -- Invite only: the list no longer lets anyone in.
  begin perform mahalle_acik_yap(yar, false); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_captain' then raise; end if; end;
  perform mahalle_acik_yap(cap, false);
  begin perform join_mahalle(f, null, m); raise exception 'should have failed';
  exception when raise_exception then if sqlerrm <> 'not_open' then raise; end if; end;

  -- The captain leaving hands the mahalle to the yardımcı.
  perform leave_mahalle(cap);
  if (select captain_id from mahalle where id = m) <> yar or (select yardimci_id from mahalle where id = m) is not null then
    raise exception 'captain should pass to the yardimci';
  end if;

  -- Near list: open mahalleler with room and a location, nearest first, bans hide them.
  update mahalle set il = 34, ilce = 'Kadıköy', lat = 40.99, lng = 29.03 where id = m2;
  update mahalle set il = 34, ilce = 'Beşiktaş', lat = 41.04, lng = 29.00, is_open = true where id = m;
  r := acik_yakin(f, 40.99, 29.02, 30, 10);
  if jsonb_array_length(r) <> 2 or (r->0->>'id')::uuid <> m2 or (r->0->>'km')::int <> 1 then raise exception 'near list wrong: %', r; end if;
end $$;
do $$
declare
  f constant uuid := '00000000-0000-0000-0000-000000000806';
  troll constant uuid := '00000000-0000-0000-0000-000000000803';
  m uuid := (select id from mahalle where name = 'Yonetim');
  m2 uuid := (select id from mahalle where name = 'Komsu');
  r jsonb;
begin
  -- A ban hides the mahalle from that player's near list.
  insert into mahalle_engel (mahalle_id, player_id, until) values (m, f, now() + interval '1 day');
  r := acik_yakin(f, 40.99, 29.02, 30, 10);
  if jsonb_array_length(r) <> 1 or (r->0->>'id')::uuid <> m2 then raise exception 'ban should hide: %', r; end if;
  -- Far away: nothing.
  if jsonb_array_length(acik_yakin(f, 39.9, 32.8, 30, 10)) <> 0 then raise exception 'far mahalle listed'; end if;
  raise notice 'mahalle management: ok';
end $$;
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000802';
do $$ begin
  if (select count(*) from mahalle_engel) <> 0 then raise exception 'RLS leak: mahalle_engel readable'; end if;
  if jsonb_array_length(mahalle_overview()->'engelli') <> 1 then raise exception 'captain should see the ban list'; end if;
  begin perform mahalle_cikar('00000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-000000000803', 30, 3); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  begin perform acik_yakin('00000000-0000-0000-0000-000000000802', 41, 29, 30, 10); raise exception 'should have failed';
  exception when insufficient_privilege then null; end;
  raise notice 'mahalle management rls: ok';
end $$;
reset role;
