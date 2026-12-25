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
rollback;
