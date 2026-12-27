begin;
set local role service_role;
do $$
declare
  start_day date:=date_trunc('week',now() at time zone 'UTC')::date;
  plan jsonb;
  v bigint;
begin
  perform public.provision_pilot(101,'{"store":"BEA","budgetSek":500,"timezone":"UTC","pantry":{"assumed":["oil"],"missing":[]}}');
  perform public.record_stock(101,'bag',start_day,'{"id":"rice","ingredient":"rice","amount":500,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":1}',0);
  plan:=jsonb_build_object('start',start_day,'cart','[]'::jsonb,'pantry','["oil"]'::jsonb,
    'meals',(select jsonb_agg('[{"meal":"lunch","title":"Rice bowl","ingredients":[{"id":"rice","amount":100},{"id":"oil","amount":10}]}]'::jsonb) from generate_series(1,7)));
  v:=public.propose_week(101,plan,'[{"id":"rice","unit":"g"},{"id":"oil","unit":"ml"}]',(public.week_stock(101,start_day)->>'revision')::bigint);
  perform public.week_action(101,'accept:'||v);
  if public.meal_action(101,'lunch done')->>'text' not like 'Cooking recorded%' then raise exception 'assumed oil'; end if;
  perform public.meal_action(101,'lunch done');
  if (public.week_stock(101,start_day)->'stock'->0->>'amount')::int<>400 then raise exception 'repeat deduction'; end if;
end $$;
rollback;
