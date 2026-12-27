begin;
set local role service_role;
do $$
declare
  start_day date:='2027-01-04';
  v bigint;
  snapshot jsonb;
  lot jsonb:='{"id":"bag","ingredient":"rice","amount":500,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":1}';
begin
  perform public.provision_pilot(101,'{"store":"BEA","budgetSek":500,"timezone":"UTC","pantry":{"assumed":["oil"],"missing":[]}}');
  perform public.save_catalog(101,'[{"id":"oil","unit":"ml"},{"id":"rice","unit":"g"}]');
  perform public.record_stock(101,'bag',start_day-2,lot,0);
  v:=public.propose_week(101,jsonb_build_object('start',start_day-7,'cart','[]'::jsonb,
    'meals','[[],[],[],[],[],[],[{"meal":"dinner","ingredients":[{"id":"rice","amount":150}]}]]'::jsonb),
    '[{"id":"rice","unit":"g"}]',(public.week_stock(101,start_day)->>'revision')::bigint);
  perform public.week_action(101,'accept:'||v);
  snapshot:=public.week_stock(101,start_day);
  if snapshot->'sunday'->0->'ingredients'->0->>'amount' is distinct from '150' then raise exception 'missing Sunday dinner'; end if;
  if snapshot->'stock'->0->>'amount' is distinct from '500' then raise exception 'mutated stock'; end if;
  perform public.inventory_action(101,'no oil left');
  if not exists(select from jsonb_array_elements(public.week_stock(101,start_day)->'stock') x where x->>'ingredient'='oil' and x->>'amount'='0') then raise exception 'oil override'; end if;
  if public.week_stock(101,start_day)->>'revision'=snapshot->>'revision' then raise exception 'stale proposal'; end if;
  if public.week_stock(102,start_day)->'sunday'<>'[]' then raise exception 'foreign Sunday meals'; end if;
end $$;
rollback;
