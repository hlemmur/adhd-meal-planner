begin;
set local role service_role;
do $$
declare
  a bigint;
  b bigint;
  plan jsonb := jsonb_build_object('start',date_trunc('week',now() at time zone 'UTC')::date+7,'cart','[{"id":"rice"}]'::jsonb,'meals','[[{"meal":"breakfast"}]]'::jsonb);
begin
  perform public.provision_pilot(101,'{"store":"BEA","timezone":"UTC"}');
  a:=public.propose_week(101,plan,'[]',0);
  if public.week_action(101,'change:0:0:'||a)->>'view' is distinct from 'replace' then raise exception 'missing replacement selection'; end if;
  perform public.week_action(101,'accept:'||a);
  perform public.week_action(101,'accept:'||a);
  perform public.week_action(101,'collect:0:1:'||a);
  perform public.enqueue_update(99,101,'{"text":"/shopping"}');
  if public.claim_update()->>'view' is distinct from 'shopping' then raise exception 'missing worker route'; end if;
  perform public.week_action(101,'collect:0:1:'||a);
  if public.week_action(101,'/shopping')->'state'->'checked' <> '["rice"]' then raise exception 'checklist'; end if;
  perform public.week_action(101,'collect:0:0:'||a);
  if public.week_action(101,'/shopping')->'state'->'checked' <> '[]' then raise exception 'undo'; end if;
  b:=public.propose_week(101,plan,'[]',0);
  if (public.week_action(101,'/week')->'state'->>'version')::bigint<>a then raise exception 'replaced early'; end if;
  perform public.propose_week(101,plan,'[]',0);
  if public.week_action(101,'accept:'||b)->>'text' is distinct from 'This plan has changed. Open /week.' then raise exception 'stale'; end if;
  if (public.week_stock(101,(plan->>'start')::date)->>'revision')::int<>0 then raise exception 'stock changed'; end if;
end $$;
rollback;
