alter table public.deliveries add column proposal_version bigint;
create table public.planning_jobs (
  chat_id bigint references public.pilot(chat_id) on delete cascade,
  week_start date not null,
  status text not null default 'planning' check(status in ('planning','published','accepted','failed')),
  proposal_version bigint,
  notice_sent boolean not null default false,
  attempts integer not null default 0,
  primary key(chat_id,week_start)
);
alter table public.planning_jobs enable row level security;
revoke all on public.planning_jobs from public,anon,authenticated;

create function public.publish_sunday(p_chat bigint,p_plan jsonb,p_catalog jsonb,p_revision bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  start_day date:=(p_plan->>'start')::date;
  v bigint;
begin
  perform 1 from public.pilot where chat_id=p_chat and not paused for update;
  if not found or exists(select from public.week_plans
    where chat_id=p_chat and start_date=start_day and status='accepted') then return null; end if;
  if p_revision is distinct from (public.week_stock(p_chat,start_day)->>'revision')::bigint then raise serialization_failure; end if;
  select version into v from public.week_plans where chat_id=p_chat and start_date=start_day
    and status='proposed' and stock_revision=p_revision;
  if not found then v:=public.propose_week(p_chat,p_plan,p_catalog,p_revision); end if;
  insert into public.planning_jobs(chat_id,week_start,status,proposal_version)
    values(p_chat,start_day,'published',v)
    on conflict(chat_id,week_start) do update set status='published',proposal_version=v;
  update public.deliveries set proposal_version=v,cursor_pos=0
    where chat_id=p_chat and event='sunday' and local_day=start_day-1 and proposal_version is distinct from v;
  return v;
end $$;
revoke execute on function public.publish_sunday(bigint,jsonb,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.publish_sunday(bigint,jsonb,jsonb,bigint) to service_role;

create or replace function public.claim_schedule(p_chat bigint,p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  p public.pilot;
  wall timestamp;
  due timestamp;
  day_key date;
  event_key text;
  row_data public.deliveries;
  w public.week_plans;
  message jsonb;
  slot_name text;
  planning public.planning_jobs;
begin
  select * into p from public.pilot where chat_id=p_chat and not paused for update;
  if not found then return null; end if;
  wall:=p_now at time zone (p.profile->>'timezone');
  day_key:=wall::date;
  for event_key in select unnest(array['morning','lunch','dinner','thursday','sunday']) union all
    select 'snooze:'||slot||':'||extract(epoch from snooze_until)::bigint from public.meal_log
      where chat_id=p_chat and served=day_key and status='snooze' and snooze_until<=p_now
  loop
    if event_key='sunday' and extract(isodow from wall)<>7 or event_key='thursday' and extract(isodow from wall)<>4 then continue; end if;
    if event_key like 'snooze:%' then
      due:=to_timestamp(split_part(event_key,':',3)::bigint) at time zone (p.profile->>'timezone');
    else due:=day_key+(p.profile->'schedule'->>event_key)::time; end if;
    if due is null or wall<due or wall>=due+(case when event_key in ('thursday','sunday') then interval '12 hours' else interval '30 minutes' end)
      or (due at time zone (p.profile->>'timezone'))<p.resume_after
    then continue; end if;
    slot_name:=case when event_key like 'snooze:%' then split_part(event_key,':',2) else event_key end;
    if exists(select from public.meal_log where chat_id=p_chat and served=day_key and slot=slot_name and status in ('done','skip')) then continue; end if;
    insert into public.deliveries(chat_id,local_day,event) values(p_chat,day_key,event_key) on conflict do nothing;
    if event_key='sunday' then
      insert into public.planning_jobs(chat_id,week_start) values(p_chat,day_key+1) on conflict do nothing;
      if exists(select from public.week_plans where chat_id=p_chat and start_date=day_key+1 and status='accepted') then
        update public.planning_jobs set status='accepted' where chat_id=p_chat and week_start=day_key+1;
        update public.deliveries set finished=true,lease=null where chat_id=p_chat and local_day=day_key and event=event_key;
        continue;
      end if;
    end if;
    update public.deliveries set failed=true where chat_id=p_chat and local_day=day_key and event=event_key and attempts>=3 and not finished and leased_until<=p_now;
    update public.deliveries set lease=gen_random_uuid(),leased_until=p_now+interval '2 minutes',attempts=attempts+1
      where chat_id=p_chat and local_day=day_key and event=event_key and not finished and not failed
        and (leased_until is null or leased_until<=p_now) returning * into row_data;
    if not found then continue; end if;
    if event_key='thursday' then message:=public.inventory_action(p_chat,'/inventory');
    else
      select * into w from public.week_plans where chat_id=p_chat and status=(case when event_key='sunday' then 'proposed' else 'accepted' end)
        and (case when event_key='sunday' then start_date=day_key+1 else day_key between start_date and start_date+6 end);
      if event_key='sunday' then
        if w.version is not null and w.stock_revision is distinct from (public.week_stock(p_chat,day_key+1)->>'revision')::bigint then
          w:=null;
        end if;
        if w.version is null and exists(select from public.planning_jobs
          where chat_id=p_chat and week_start=day_key+1 and attempts>=3) then
          update public.planning_jobs set status='failed' where chat_id=p_chat and week_start=day_key+1;
          update public.deliveries set failed=true,lease=null where chat_id=p_chat and lease=row_data.lease;
          continue;
        end if;
        update public.planning_jobs set
          status=case when w.version is null then 'planning' else 'published' end,
          proposal_version=w.version,attempts=attempts+case when w.version is null then 1 else 0 end
          where chat_id=p_chat and week_start=day_key+1 returning * into planning;
        if row_data.proposal_version is distinct from w.version then
          update public.deliveries set cursor_pos=0,proposal_version=w.version
            where chat_id=p_chat and lease=row_data.lease returning * into row_data;
        end if;
      end if;
      if w.version is not null then
        message:=jsonb_build_object('state',jsonb_build_object('plan',w.plan,'catalog',w.catalog,'version',w.version,'checked',w.checked),
          'day',day_key-w.start_date,'slot',slot_name);
      elsif event_key='sunday' then message:=jsonb_build_object('text','Planning next week from current stock.','needsPlan',true,'noticeSent',planning.notice_sent);
      else message:='{"text":"No active plan. Open /week to review your proposal."}'; end if;
    end if;
    return message||jsonb_build_object('event',event_key,'lease',row_data.lease,'cursor',row_data.cursor_pos,
      'date',day_key,'start',day_key+1);
  end loop;
  return null;
end $$;

create or replace function public.schedule_active(p_chat bigint,p_lease text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.deliveries d join public.pilot p using(chat_id)
    where d.chat_id=p_chat and d.lease::text=p_lease and not p.paused and not d.finished and not d.failed
      and d.leased_until>now() and (p.resume_after is null or d.leased_until-interval '2 minutes'>=p.resume_after)
      and (d.event<>'sunday' or (
        not exists(select from public.week_plans w where w.chat_id=p_chat and w.start_date=d.local_day+1 and w.status='accepted')
        and (d.proposal_version is null or exists(select from public.week_plans w
          where w.chat_id=p_chat and w.version=d.proposal_version and w.status='proposed'
          and w.stock_revision=(public.week_stock(p_chat,w.start_date)->>'revision')::bigint))
      )));
$$;

drop function public.finish_schedule(bigint,text,int,boolean);
create function public.finish_schedule(p_chat bigint,p_lease text,p_cursor int default null,p_more boolean default false,
  p_version bigint default null,p_notice boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  job public.deliveries;
begin
  perform 1 from public.pilot where chat_id=p_chat and not paused for update;
  if not found then return false; end if;
  select * into job from public.deliveries where chat_id=p_chat and lease::text=p_lease and not finished and not failed for update;
  if not found then return false; end if;
  if job.event='sunday' then
    if p_version is distinct from job.proposal_version then return false; end if;
    if p_version is not null and not exists(select from public.week_plans w
      where w.chat_id=p_chat and w.version=p_version and w.status='proposed'
        and w.stock_revision=(public.week_stock(p_chat,w.start_date)->>'revision')::bigint) then return false; end if;
    if p_notice then
      update public.planning_jobs set notice_sent=true where chat_id=p_chat and week_start=job.local_day+1;
    end if;
    if job.proposal_version is null and not p_more then return false; end if;
  end if;
  update public.deliveries set finished=p_cursor is null and not p_more,
    cursor_pos=greatest(coalesce(p_cursor,cursor_pos),cursor_pos),attempts=case when p_more then 0 else attempts end,
    leased_until=case when p_more then null else leased_until end,lease=case when p_more then null else lease end
    where chat_id=p_chat and lease::text=p_lease;
  return found;
end $$;
revoke execute on function public.finish_schedule(bigint,text,int,boolean,bigint,boolean) from public,anon,authenticated;
grant execute on function public.finish_schedule(bigint,text,int,boolean,bigint,boolean) to service_role;
