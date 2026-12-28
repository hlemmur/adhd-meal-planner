begin;
set local role service_role;
do $$
declare
  job jsonb;
  v bigint;
  plan jsonb:=jsonb_build_object('start',date_trunc('week',now() at time zone 'UTC')::date+7,
    'cart','[{"id":"salmon"}]'::jsonb,'meals','[[{"meal":"lunch","title":"Salmon"}]]'::jsonb);
  changed jsonb:=plan||'{"cart":[{"id":"cod"}],"meals":[[{"meal":"lunch","title":"Cod"}]]}';
begin
  perform public.provision_pilot(101,'{"store":"BEA","timezone":"UTC","budgetSek":500}');
  v:=public.propose_week(101,plan,'[]',0);
  perform public.week_action(101,'accept:'||v);
  perform public.enqueue_update(1,101,'{"text":"They are out of salmon"}');
  job:=public.claim_update();
  if job->>'view' is distinct from 'substitution' then raise exception 'missing shopping route'; end if;
  if not public.shopping_reply(101,1,(job->>'lease')::uuid,v,0,'salmon','["salmon"]','Preview',null,null) then raise exception 'preview'; end if;
  perform public.finish_update(1,(job->>'lease')::uuid);
  if (public.week_action(101,'/shopping')->'state'->>'version')::bigint<>v then raise exception 'preview changed plan'; end if;
  perform public.enqueue_update(2,101,'{"text":"Replace it with cod"}');
  job:=public.claim_update();
  if job->>'reference' is distinct from 'salmon' then raise exception 'lost reference'; end if;
  if public.shopping_reply(101,2,(job->>'lease')::uuid,v+1,0,'salmon','[]','Wrong version',changed,'[]') then raise exception 'stale version'; end if;
  if not public.shopping_reply(101,2,(job->>'lease')::uuid,v,0,'salmon','[]','Updated',changed,'[]') then raise exception 'edit'; end if;
  if public.shopping_reply(101,2,(job->>'lease')::uuid,v,0,'salmon','[]','Again',changed,'[]') then raise exception 'replayed'; end if;
  if public.week_action(101,'/week')->'state'->'plan'->'cart'->0->>'id' is distinct from 'cod' then raise exception 'not active'; end if;
  if (public.week_stock(101,(plan->>'start')::date)->>'spentOre')::int<>0 then raise exception 'edit spent money'; end if;
  perform public.finish_update(2,(job->>'lease')::uuid);
  perform public.enqueue_update(3,101,'{"text":"Replace cod with salmon"}');
  job:=public.claim_update();
  v:=(job->'state'->>'version')::bigint;
  perform public.record_stock(101,'purchase',current_date,'{"id":"cod","ingredient":"cod","amount":400,"unit":"g","location":"fridge","confidence":"confirmed","opened":false,"priority":0}',6900);
  if public.shopping_reply(101,3,(job->>'lease')::uuid,v,0,'cod','[]','Stale stock',plan,'[]') then raise exception 'stale stock'; end if;
end $$;
rollback;
