begin;
set local role service_role;
do $$
declare
  profile jsonb:='{"store":"BEA","timezone":"Europe/Stockholm","schedule":{"morning":"09:00","lunch":"13:00","dinner":"19:00","sunday":"10:00","thursday":"11:00"}}';
  moment timestamptz;
  job jsonb;
  target text;
  sent int:=0;
  version bigint;
  next_monday date:=date_trunc('week',now() at time zone 'Europe/Stockholm')::date+7;
  review jsonb;
  lot jsonb:='{"id":"milk","ingredient":"milk","amount":500,"unit":"ml","location":"fridge","confidence":"estimated","opened":true,"priority":1}';
begin
  perform public.provision_pilot(101,profile);
  perform public.record_stock(101,'milk','2026-03-20',lot,0);
  review:=public.inventory_action(101,'/inventory');
  if review->>'text' not like '%fridge%' or review->>'text' not like '%milk%' then raise exception 'inventory'; end if;
  perform public.inventory_action(101,'no milk left');
  if public.inventory_action(101,review->>'confirm')->>'text' not like '%changed%' then raise exception 'stale approval'; end if;
  if (public.week_stock(101,'2026-03-23')->'stock'->0->>'amount')::numeric<>0 then raise exception 'correction'; end if;
  for moment in select generate_series('2026-03-23 00:00Z'::timestamptz,'2026-03-29 22:00Z',interval '1 hour') loop
    job:=public.claim_schedule(101,moment);
    if job is null then continue; end if;
    target:=job->>'event';
    if target='sunday' and job->>'start'<>'2026-03-30' then raise exception 'wrong week'; end if;
    if target='morning' and (moment at time zone 'Europe/Stockholm')::time<>'09:00' then raise exception 'DST'; end if;
    if target='sunday' then
      version:=public.publish_sunday(101,jsonb_build_object('start',job->>'start','meals','[]'::jsonb,
        'cart','[]'::jsonb),'[]',(public.week_stock(101,(job->>'start')::date)->>'revision')::bigint);
      if not public.finish_schedule(101,job->>'lease',p_version=>version) then raise exception 'proposal delivery'; end if;
    else
      perform public.finish_schedule(101,job->>'lease');
    end if;
    sent:=sent+1;
    if public.claim_schedule(101,moment) is not null then raise exception 'duplicate'; end if;
  end loop;
  if sent<>23 then raise exception 'missing events %',sent; end if;
  if public.claim_schedule(101,'2026-03-30 09:00Z') is not null then raise exception 'stale delivery'; end if;
  job:=public.claim_schedule(101,'2026-03-30 11:00Z');
  if job->>'event'<>'lunch' or public.claim_schedule(101,'2026-03-30 11:01Z') is not null then raise exception 'lease'; end if;
  if public.claim_schedule(101,'2026-03-30 11:03Z')->>'event'<>'lunch' then raise exception 'recovery'; end if;
  perform public.enqueue_update(1,101,'{"text":"/pause"}');
  perform public.claim_update();
  if public.claim_schedule(101,'2026-03-30 17:00Z') is not null then raise exception 'paused'; end if;
  perform public.enqueue_update(2,101,'{"text":"/resume"}');
  perform public.claim_update();
  if public.claim_schedule(101,'2026-03-30 17:00Z') is not null then raise exception 'replayed past event'; end if;
  perform public.record_stock(101,'milk-2','2026-12-26','{"id":"milk","ingredient":"milk","amount":500,"unit":"ml","location":"fridge","confidence":"estimated","opened":true,"priority":1}',0);
  perform public.record_stock(101,'rice','2026-12-26','{"id":"rice","ingredient":"rice","amount":400,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":1}',0);
  review:=public.inventory_action(101,'/inventory');
  perform public.inventory_action(101,review->>'confirm');
  review:=public.inventory_action(101,'/inventory');
  if review->>'text' not like '%milk%' or review->>'text' not like '%check quantity%' then raise exception 'missed uncertain stock'; end if;
  if review->>'text' like '%rice ·%' then raise exception 'asked about confirmed stock'; end if;
  job:=public.claim_schedule(101,(next_monday+3+time '11:00') at time zone 'Europe/Stockholm');
  if job is null or job->>'event'<>'thursday' or job->>'text' not like '%Inventory%' or job->>'confirm' not like 'approve:%' or job->>'adjust' is distinct from 'adjust' then raise exception 'thursday review'; end if;
  perform public.finish_schedule(101,job->>'lease');
  job:=public.claim_schedule(101,(next_monday+time '09:00') at time zone 'Europe/Stockholm');
  if job is null or job->>'text' not like '%No active plan%' then raise exception 'missing plan'; end if;
  perform public.finish_schedule(101,job->>'lease');
  perform public.propose_week(101, jsonb_build_object('start',next_monday+7,'cart','[]'::jsonb,'meals','[[{"meal":"lunch","title":"Rice bowl"}]]'::jsonb), '[]', (public.week_stock(101,next_monday+7)->>'revision')::bigint);
  job:=public.claim_schedule(101,(next_monday+6+time '10:00') at time zone 'Europe/Stockholm');
  if job is null or job->>'event'<>'sunday' or job->'state'->'plan'->>'start'<>(next_monday+7)::text then raise exception 'sunday proposal'; end if;
end $$;
rollback;
