begin;
do $$
declare
  kept jsonb;
  job jsonb;
begin
  perform public.provision_pilot(101,'{"store":"BEA","timezone":"UTC","schedule":{"morning":"09:00","lunch":"13:00","dinner":"19:00","sunday":"10:00","thursday":"11:00"}}');
  insert into public.bea_observations(offer_id, observed_at, observation)
    values ('old','2026-01-01T00:00Z','{"id":"old"}'), ('new','2026-12-20T00:00Z','{"id":"new"}');
  job := public.claim_schedule(101,'2026-01-01 09:00Z');
  perform public.finish_schedule(101, job->>'lease');
  set local role service_role;
  kept := public.retain_history('2026-11-25');
  if (kept->>'observations')::int <> 1 or (kept->>'deliveries')::int <> 1 then raise exception 'retention'; end if;
  if exists(select from public.bea_observations where offer_id='old') then raise exception 'kept stale observation'; end if;
  if public.claim_schedule(101,'2026-12-25 09:00Z') is null then raise exception 'recovery'; end if;
end $$;
reset role;
do $$
declare
  maintenance text;
  cutoff date := current_date - 30;
begin
  select command into strict maintenance from cron.job
    where jobname='meal-planner-retention' and active and schedule='15 3 * * *';
  insert into public.bea_observations(offer_id,observed_at,observation)
    values ('expired',cutoff-1,'{}'),('boundary',cutoff,'{}');
  insert into public.deliveries(chat_id,local_day,event,finished)
    values (101,cutoff-1,'done',true),(101,cutoff-1,'pending',false);
  perform public.enqueue_update(101,101,'{"text":"/today"}');
  update public.telegram_inbox set received_at=cutoff-1 where update_id=101;
  insert into public.telegram_inbox(update_id,chat_id,received_at)
    values (102,101,cutoff-1),(103,101,cutoff);
  insert into pgmq.a_telegram(msg_id,read_ct,enqueued_at,archived_at,vt,message)
    values (-1,1,cutoff-2,cutoff-1,cutoff-2,'{}'),(-2,1,cutoff-2,cutoff,cutoff-2,'{}');
  execute maintenance;
  execute maintenance;
  if exists(select from public.bea_observations where offer_id='expired')
    or not exists(select from public.bea_observations where offer_id='boundary')
    or exists(select from public.deliveries where event='done')
    or not exists(select from public.deliveries where event='pending')
    or not exists(select from public.telegram_inbox where update_id=101 and queue_id is not null)
    or exists(select from public.telegram_inbox where update_id=102)
    or not exists(select from public.telegram_inbox where update_id=103)
    or exists(select from pgmq.a_telegram where msg_id=-1)
    or not exists(select from pgmq.a_telegram where msg_id=-2)
  then raise exception 'scheduled retention'; end if;
end $$;
rollback;
