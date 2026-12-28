begin;
set local role service_role;
do $$
declare
  job jsonb;
  moment timestamptz:='2027-01-03 10:00:00Z';
  start_day date:='2027-01-04';
  v bigint;
  plan jsonb:=jsonb_build_object('start',start_day,'cart','[]'::jsonb,'meals','[]'::jsonb);
begin
  perform public.provision_pilot(101,'{"store":"BEA","timezone":"UTC","schedule":{"sunday":"10:00"}}');
  job:=public.claim_schedule(101,moment);
  if job->>'needsPlan' is distinct from 'true' or public.claim_schedule(101,moment) is not null then raise exception 'duplicate cron'; end if;
  perform public.finish_schedule(101,job->>'lease',p_more=>true,p_notice=>true);
  job:=public.claim_schedule(101,moment+interval '1 minute');
  if job->>'noticeSent' is distinct from 'true' or job->>'cursor' is distinct from '0' then raise exception 'lost planning job'; end if;
  v:=public.publish_sunday(101,plan,'[]',0);
  if public.publish_sunday(101,plan,'[]',0)<>v then raise exception 'duplicate proposal'; end if;
  if public.finish_schedule(101,job->>'lease',p_cursor=>1,p_version=>v+1) then raise exception 'wrong version'; end if;
  if not public.finish_schedule(101,job->>'lease',p_cursor=>1,p_version=>v) then raise exception 'first message'; end if;
  job:=public.claim_schedule(101,moment+interval '4 minutes');
  if job->>'cursor' is distinct from '1' or (job->'state'->>'version')::bigint<>v then raise exception 'lost cursor'; end if;
  perform public.record_stock(101,'new-lot',start_day-1,'{"id":"rice","ingredient":"rice","amount":100,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":0}',0);
  if public.finish_schedule(101,job->>'lease',p_cursor=>2,p_version=>v) then raise exception 'stale delivery'; end if;
  job:=public.claim_schedule(101,moment+interval '7 minutes');
  if job->>'needsPlan' is distinct from 'true' or job->>'cursor' is distinct from '0' then raise exception 'stale stock'; end if;
  v:=public.publish_sunday(101,plan,'[]',(public.week_stock(101,start_day)->>'revision')::bigint);
  perform public.week_action(101,'accept:'||v);
  if public.claim_schedule(101,moment+interval '10 minutes') is not null then raise exception 'accepted week replayed'; end if;
  if public.publish_sunday(101,plan,'[]',(public.week_stock(101,start_day)->>'revision')::bigint) is not null then raise exception 'accepted week replaced'; end if;
  perform public.enqueue_update(1,101,'{"text":"/pause"}');
  perform public.claim_update();
  if public.claim_schedule(101,moment+interval '7 days') is not null then raise exception 'paused job'; end if;
  if public.publish_sunday(101,plan||'{"start":"2027-01-11"}','[]',0) is not null then raise exception 'paused publish'; end if;
  if has_function_privilege('anon','public.publish_sunday(bigint,jsonb,jsonb,bigint)','execute') then raise exception 'public access'; end if;
end $$;
rollback;
begin;
set local role service_role;
do $$
declare
  job jsonb;
  moment timestamptz:='2027-01-03 10:00:00Z';
begin
  perform public.provision_pilot(101,'{"store":"BEA","timezone":"UTC","schedule":{"sunday":"10:00"}}');
  for i in 1..3 loop
    job:=public.claim_schedule(101,moment+interval '1 minute'*i);
    if job is null then raise exception 'early failure'; end if;
    perform public.finish_schedule(101,job->>'lease',p_more=>true,p_notice=>true);
  end loop;
  if public.claim_schedule(101,moment+interval '5 minutes') is not null then raise exception 'unbounded model calls'; end if;
end $$;
rollback;
