begin;
set local role service_role;
do $$
declare
  snapshot jsonb;
  start_day date:='2027-01-04';
  v bigint;
  plan jsonb;
begin
  perform public.provision_pilot(101,'{"store":"BEA","budgetSek":500,"timezone":"UTC"}');
  plan:=jsonb_build_object('start',start_day-7,'cart','[]'::jsonb,
    'meals','[[],[],[],[],[],[],[{"meal":"dinner","ingredients":[{"id":"rice","amount":150}]}]]'::jsonb);
  v:=public.propose_week(101,plan,'[{"id":"rice","unit":"g"}]',0);
  perform public.week_action(101,'accept:'||v);
  snapshot:=public.meal_history(101,start_day);
  if snapshot->'previousDay'->0->>'meal' is distinct from 'dinner' then raise exception 'missing Sunday'; end if;
  if snapshot->'events' is distinct from '[]'::jsonb then raise exception 'accepted only'; end if;
  if public.meal_history(102,start_day)->'previousDay' is distinct from '[]'::jsonb then raise exception 'foreign Sunday'; end if;
end $$;
rollback;
