-- Işık avı replaced slalom (pace) and dur kalk replaced merdiven (stamina). The old games
-- counted other things (obstacles passed, steps climbed), so their best scores cannot stand
-- next to the new ones: the records and the scores the weekly board reads start again for
-- these two drills. Stars, AP, XP and the rows themselves stay as they were.

delete from public.drill_records where stat in ('pace', 'stamina');
update public.training_log set score = null where stat in ('pace', 'stamina') and score is not null;
