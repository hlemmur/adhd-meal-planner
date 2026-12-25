create table public.deliveries (
  chat_id bigint references public.pilot(chat_id) on delete cascade,
  local_day date not null,
  event text not null,
  lease uuid,
  leased_until timestamptz,
  attempts int not null default 0,
  cursor_pos int not null default 0,
  finished boolean not null default false,
  failed boolean not null default false,
  primary key(chat_id,local_day,event)
);
alter table public.deliveries enable row level security;
revoke all on public.deliveries from public,anon,authenticated;
alter table public.pilot add column inventory_revision bigint not null default 0;
alter table public.pilot alter column resume_after drop not null, alter column resume_after drop default;

create function public.inventory_action(p_chat bigint,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  p public.pilot;
  today date;
  snapshot jsonb;
  revision bigint;
  lot jsonb;
  lot_id text;
  title text;
  details text:='';
  group_name text;
  parts text[];
  qty numeric;
begin
  select * into p from public.pilot where chat_id=p_chat for update;
  if not found then return null; end if;
  today:=(now() at time zone (p.profile->>'timezone'))::date;
  snapshot:=public.week_stock(p_chat,today);
  revision:=(snapshot->>'revision')::bigint;
  if p_action like 'approve:%' then
    if p_action<>'approve:'||revision then
      return public.inventory_action(p_chat,'/inventory')||jsonb_build_object('text','Stock changed. Review the latest entries.'||E'\n'||(public.inventory_action(p_chat,'/inventory')->>'text'));
    end if;
    update public.pilot set inventory_revision=revision where chat_id=p_chat;
    return '{"text":"Inventory approved."}';
  end if;
  if p_action='adjust' then return '{"text":"Reply with no milk left or stock milk 250 ml. Use a lot ID if several entries match."}'; end if;
  if p_action<>'/inventory' then
    parts:=regexp_match(lower(p_action),'^no (.+) left$');
    if parts is not null then title:=parts[1]; qty:=0;
    else
      parts:=regexp_match(lower(p_action),'^stock (.+) ([0-9]{1,6}(?:\.[0-9]{1,2})?) (g|ml)$');
      if parts is null then return '{"text":"Try stock milk 250 ml or no milk left."}'; end if;
      title:=parts[1]; qty:=parts[2]::numeric;
    end if;
    begin
      select value into strict lot from jsonb_array_elements(snapshot->'stock') where lower(value->>'id')=title or lower(value->>'ingredient')=title;
    exception when no_data_found or too_many_rows then return '{"text":"Check the item or use its lot ID from /inventory."}';
    end;
    if qty>0 and lot->>'unit'<>parts[3] then return '{"text":"Check the unit in /inventory."}'; end if;
    if (lot->>'amount')::numeric<>qty or lot->>'confidence'<>'confirmed' then
      perform public.record_stock(p_chat,'adjust:'||gen_random_uuid(),today,lot||jsonb_build_object('amount',qty,'confidence','confirmed'),0);
    end if;
    return jsonb_build_object('text','Updated '||title||' to '||qty||' '||(lot->>'unit')||'.');
  end if;
  for lot in select value from jsonb_array_elements(snapshot->'stock') where (value->>'amount')::numeric>0 order by value->>'location',value->>'ingredient' loop
    lot_id:=lot->>'id';
    if lot->>'confidence'='confirmed' and lot->>'opened' is distinct from 'true' and lot->>'unsafe' is distinct from 'true'
      and ((lot->>'expires') is null or (lot->>'expires')::date>today+3)
      and not exists(select from public.inventory_events e where e.chat_id=p_chat and e.lot->>'id'=lot_id and e.sequence_id>p.inventory_revision)
    then continue; end if;
    if group_name is distinct from lot->>'location' then
      group_name:=lot->>'location'; details:=details||E'\n'||group_name||E'\n';
    end if;
    details:=details||(lot->>'ingredient')||' · '||(lot->>'amount')||' '||(lot->>'unit')||
      case when lot->>'confidence'='estimated' then ' · check quantity' else '' end||
      case when lot->>'opened'='true' then ' · opened' else '' end||
      case when (lot->>'expires')::date<=today+3 then ' · expires '||(lot->>'expires') else '' end||
      case when lot->>'unsafe'='true' then ' · unsafe' else '' end||
      case when exists(select from public.inventory_events e where e.chat_id=p_chat and e.lot->>'id'=lot_id and e.sequence_id>p.inventory_revision) then ' · changed' else '' end||
      case when (select count(*) from jsonb_array_elements(snapshot->'stock') x where x->>'ingredient'=lot->>'ingredient')>1 then ' · '||(lot->>'id') else '' end||E'\n';
  end loop;
  return jsonb_build_object('text','Inventory'||case when details='' then ' looks current.' else details end,
    'confirm','approve:'||revision,'adjust','adjust');
end $$;

create function public.claim_schedule(p_chat bigint,p_now timestamptz default now()) returns jsonb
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
    update public.deliveries set failed=true where chat_id=p_chat and local_day=day_key and event=event_key and attempts>=3 and not finished and leased_until<=p_now;
    update public.deliveries set lease=gen_random_uuid(),leased_until=p_now+interval '2 minutes',attempts=attempts+1
      where chat_id=p_chat and local_day=day_key and event=event_key and not finished and not failed
        and (leased_until is null or leased_until<=p_now) returning * into row_data;
    if not found then continue; end if;
    if event_key='thursday' then message:=public.inventory_action(p_chat,'/inventory');
    else
      select * into w from public.week_plans where chat_id=p_chat and status=(case when event_key='sunday' then 'proposed' else 'accepted' end)
        and (case when event_key='sunday' then start_date=day_key+1 else day_key between start_date and start_date+6 end);
      if found then
        message:=jsonb_build_object('state',jsonb_build_object('plan',w.plan,'catalog',w.catalog,'version',w.version,'checked',w.checked),
          'day',day_key-w.start_date,'slot',slot_name);
      elsif event_key='sunday' then message:='{"text":"Planning next week from current stock.","needsPlan":true}';
      else message:='{"text":"No active plan. Open /week to review your proposal."}'; end if;
    end if;
    return message||jsonb_build_object('event',event_key,'lease',row_data.lease,'cursor',row_data.cursor_pos,
      'date',day_key,'start',day_key+1);
  end loop;
  return null;
end $$;

create function public.schedule_active(p_chat bigint,p_lease text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.deliveries d join public.pilot p using(chat_id)
    where d.chat_id=p_chat and d.lease::text=p_lease and not p.paused and not d.finished and not d.failed
      and d.leased_until>now() and (p.resume_after is null or d.leased_until-interval '2 minutes'>=p.resume_after));
$$;
revoke execute on function public.schedule_active(bigint,text) from public,anon,authenticated;
grant execute on function public.schedule_active(bigint,text) to service_role;

create function public.finish_schedule(p_chat bigint,p_lease text,p_cursor int default null,p_more boolean default false)
returns boolean language sql security definer set search_path='' as $$
  with updated as (update public.deliveries set finished=p_cursor is null and not p_more,
    cursor_pos=coalesce(p_cursor,cursor_pos),attempts=case when p_more then 0 else attempts end,
    leased_until=case when p_more then null else leased_until end,lease=case when p_more then null else lease end
    where chat_id=p_chat and lease::text=p_lease and not finished and exists(select from public.pilot where chat_id=p_chat and not paused)
    returning 1)
  select exists(select from updated);
$$;
create function public.latest_catalog(p_chat bigint) returns jsonb
language sql stable security definer set search_path='' as $$
  select catalog from public.week_plans where chat_id=p_chat order by version desc limit 1;
$$;
revoke execute on function public.inventory_action(bigint,text),public.claim_schedule(bigint,timestamptz),public.finish_schedule(bigint,text,int,boolean),public.latest_catalog(bigint) from public,anon,authenticated;
grant execute on function public.inventory_action(bigint,text),public.claim_schedule(bigint,timestamptz),public.finish_schedule(bigint,text,int,boolean),public.latest_catalog(bigint) to service_role;

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
create function public.dispatch_worker() returns void
language plpgsql security definer set search_path='' as $$
declare
  target text;
  secret text;
begin
  select decrypted_secret into target from vault.decrypted_secrets where name='consumer_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name='internal_job_secret';
  if target is null or secret is null then return; end if;
  perform net.http_post(url:=target, headers:=jsonb_build_object('content-type','application/json','x-job-secret',secret), body:='{}'::jsonb);
end $$;
revoke execute on function public.dispatch_worker() from public,anon,authenticated;
grant execute on function public.dispatch_worker() to service_role;
select cron.schedule('meal-planner-worker','* * * * *','select public.dispatch_worker()');

create or replace function public.claim_update() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.pilot;
  j public.telegram_inbox;
  q record;
  answer jsonb;
  command text;
  token uuid;
begin
  select * into p from public.pilot for update;
  if not found then return null; end if;
  select * into q from pgmq.read('telegram',60,1);
  if not found then return null; end if;
  select * into strict j from public.telegram_inbox where queue_id=q.msg_id;
  answer := j.reply;
  if answer is null then
    command := j.payload->>'text';
    case
      when j.payload->>'data' ~ '^recipe:[0-6]:[0-3]:[0-9]{1,18}$' then
        answer:=public.week_action(p.chat_id,'/today');
        if answer->'state'->>'version'=split_part(j.payload->>'data',':',4)
          and answer->>'day'=split_part(j.payload->>'data',':',2) then
          answer:=answer||jsonb_build_object('slot',answer->'state'->'plan'->'meals'->((answer->>'day')::int)->(split_part(j.payload->>'data',':',3)::int)->>'meal');
        else answer:='{"text":"Open /today for the current recipe."}'; end if;
      when command='/inventory' or command ~* '^(no .+ left|stock .+)$' or j.payload->>'data' ~ '^(approve:[0-9]+|adjust)$' then
        answer:=public.inventory_action(p.chat_id,coalesce(j.payload->>'data',command));
      when j.payload->>'data' ~ '^(like|done|start|skip|snooze|correct):' or command ~* '^(breakfast|lunch|dinner|snacks|liked) ' then
        answer:=public.meal_action(p.chat_id,coalesce(j.payload->>'data',command));
      when j.payload->>'data' ~ '^easy:[0-6]:[0-3]:[0-9]{1,18}$' then
        answer:=public.week_action(p.chat_id,replace(j.payload->>'data','easy:','change:'))||jsonb_build_object('action',j.payload->>'data');
      when j.payload->>'data' ~ '^(purchase|distinct|reconcile):[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
        answer := public.confirm_receipt(p.chat_id,split_part(j.payload->>'data',':',2)::uuid,j.payload->>'data' like 'distinct:%',j.payload->>'data' like 'reconcile:%');
      when j.payload ? 'photo' or j.payload ? 'document' or command ilike 'bought %' then
        answer := jsonb_build_object('view','receipt','upload',j.payload,'state',public.week_action(p.chat_id,'/shopping')->'state',
          'date',(now() at time zone (p.profile->>'timezone'))::date);
      when command in ('/week','/today','/shopping') or j.payload->>'data' ~ '^(accept|collect|change):' then
        answer := public.week_action(p.chat_id,coalesce(j.payload->>'data',command));
      when command='/start' and exists(select from public.week_plans where chat_id=p.chat_id and status<>'superseded') then
        answer := public.week_action(p.chat_id,command);
      when command='/start' then
        answer := jsonb_build_object('text',case when p.paused then 'Reminders are paused. Use /resume to restart.' else 'Welcome. Your profile is ready. Use /pause to pause reminders.' end);
      when command='/pause' then
        update public.pilot set paused=true;
        answer := '{"text":"Reminders paused. Use /resume when ready."}';
      when command='/resume' then
        update public.pilot set paused=false,resume_after=clock_timestamp() where paused;
        answer := '{"text":"Reminders are active for future meals."}';
      when command='/delete_me' then
        token := gen_random_uuid();
        update public.pilot set deletion_token=token;
        answer := jsonb_build_object('text','Delete your profile and all stored data?', 'confirm','delete:'||token);
      when j.payload->>'data'='delete:'||p.deletion_token then
        perform pgmq.purge_queue('telegram');
        delete from public.pilot where chat_id=p.chat_id;
        return '{"text":"Your profile and stored data have been deleted."}';
      else
        answer := '{"text":"Use /today, /week, /shopping, /inventory, /pause, /resume or /delete_me."}';
    end case;
  end if;
  update public.telegram_inbox set lease=gen_random_uuid(), reply=case when answer->>'view'='receipt' then null else answer end,
    payload=case when answer->>'view'='receipt' then payload end
  where update_id=j.update_id returning * into j;
  return answer || jsonb_build_object('id',j.update_id,'lease',j.lease);
end $$;
