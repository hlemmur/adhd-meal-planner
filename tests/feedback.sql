begin;
set local role service_role;
do $$
declare
  v bigint;
  start_day date:=date_trunc('week',now() at time zone 'UTC')::date;
  d int:=(now() at time zone 'UTC')::date-start_day;
  plan jsonb;
  lot jsonb:='{"id":"bag","ingredient":"rice","amount":500,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":1}';
  action text;
begin
  perform public.provision_pilot(101,'{"store":"BEA","budgetSek":100,"timezone":"UTC"}');
  perform public.record_stock(101,'bag',start_day,lot,0);
  plan:=jsonb_build_object('start',start_day,'cart','[]'::jsonb,'meals',(select jsonb_agg('[{"meal":"lunch","title":"Rice bowl","ingredients":[{"id":"rice","amount":100}]}]'::jsonb) from generate_series(1,7)));
  v:=public.propose_week(101,plan,'[{"id":"rice","unit":"g"},{"id":"beans","name":"Beans","unit":"g","tags":[],"per100":{"kcal":130,"protein":8,"fat":1,"carbs":22}}]',(public.week_stock(101,start_day)->>'revision')::bigint);
  perform public.week_action(101,'accept:'||v);
  action:=d||':0:'||v;
  perform public.meal_action(101,'like:'||action);
  if (public.week_stock(101,start_day)->'stock'->0->>'amount')::int<>500 then raise exception 'like deducted'; end if;
  perform public.meal_action(101,'done:'||action);
  perform public.meal_action(101,'lunch done');
  if (public.week_stock(101,start_day)->'stock'->0->>'amount')::int<>400 then raise exception 'duplicate done'; end if;
  perform public.meal_action(101,'lunch done 2 portions');
  perform public.meal_action(101,'lunch done 2 portions');
  if (public.week_stock(101,start_day)->'stock'->0->>'amount')::int<>300 then raise exception 'portion delta'; end if;
  perform public.meal_action(101,'lunch leftover 150 g');
  perform public.meal_action(101,'lunch leftover 150 g');
  perform public.meal_action(101,'lunch ate leftover 50 g');
  if not exists(select from jsonb_array_elements(public.week_stock(101,start_day)->'stock') x where x->>'leftover'='true' and (x->>'amount')::int=100) then raise exception 'leftovers'; end if;
  if public.meal_history(101,start_day+7)->'feedback'->0->>'liked'<>'true' then raise exception 'lost like'; end if;
  perform public.meal_action(101,'lunch done 1 portion');
  if (public.week_stock(101,start_day)->'stock'->0->>'amount')::int<>400 then raise exception 'correction'; end if;
  if public.meal_action(101,'lunch done 10 portions')->>'text' not like '%stock%' then raise exception 'insufficient stock'; end if;
  if (public.week_stock(101,start_day)->'stock'->0->>'amount')::int<>400 then raise exception 'bad rollback'; end if;
  perform public.meal_action(101,'liked the sauce');
  if public.meal_history(101,start_day+7)->'feedback'->0->>'comment'<>'liked the sauce' then raise exception 'missing comment'; end if;
  perform public.enqueue_update(77,101,'{"text":"lunch done"}');
  if public.claim_update()->>'text' not like '%recorded%' then raise exception 'reply'; end if;
  if public.meal_action(101,'done:'||d||':0:0')->>'text' not like '%current%' then raise exception 'stale'; end if;
  if public.week_action(101,'change:'||action)->>'view'='replace' then raise exception 'swapped a completed meal'; end if;
  if public.meal_action(101,'skip:'||action)->>'text' not like '%recorded%' then raise exception 'skipped a completed meal'; end if;
  perform public.record_stock(101,'beans',start_day,lot||'{"id":"beans","ingredient":"beans"}',0);
  perform public.meal_action(101,'lunch used 120 g beans instead of rice');
  perform public.meal_action(101,'lunch used 120 g beans instead of rice');
  if not exists(select from jsonb_array_elements(public.week_stock(101,start_day)->'stock') x where x->>'id'='beans' and (x->>'amount')::numeric=380) then raise exception 'substitution'; end if;
  if not exists(select from jsonb_array_elements(public.week_stock(101,start_day)->'stock') x where x->>'id'='bag' and (x->>'amount')::numeric=500) then raise exception 'restored original'; end if;
  if public.meal_action(101,'lunch used 120 g unknown instead of rice')->>'text' not like '%ingredient%' then raise exception 'unknown substitution'; end if;
  perform public.meal_action(101,'lunch liked the crunch');
  if public.meal_history(101,start_day+7)->'feedback'->0->>'comment'<>'lunch liked the crunch' then raise exception 'specific feedback'; end if;
  if public.meal_history(101,start_day+70)->'events'->0->'recipe'->'ingredients'->0->>'id' is distinct from 'beans'
    or jsonb_array_length(public.meal_history(101,start_day+70)->'events')<>1
    or public.meal_history(101,start_day+70)->'history'<>'[]' then raise exception 'actual long-term identity'; end if;
  perform public.meal_action(101,'lunch disliked the dish');
  if public.meal_history(101,start_day+70)->'events'->0->>'disliked' is distinct from 'true' then raise exception 'dislike'; end if;
end $$;
rollback;
