create table public.shopping_context (
  chat_id bigint primary key references public.pilot(chat_id) on delete cascade,
  version bigint not null references public.week_plans(version) on delete cascade,
  local_day date not null,
  reference text,
  unavailable jsonb not null default '[]'
);
alter table public.shopping_context enable row level security;
revoke all on public.shopping_context from public,anon,authenticated;

create function public.shopping_reply(p_chat bigint,p_id bigint,p_lease uuid,p_version bigint,
  p_revision bigint,p_reference text,p_unavailable jsonb,p_text text,p_plan jsonb,p_catalog jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  w public.week_plans;
  today date;
  next_version bigint;
begin
  select (now() at time zone (profile->>'timezone'))::date into today from public.pilot
    where chat_id=p_chat for update;
  if not found or not exists(select from public.telegram_inbox where chat_id=p_chat and update_id=p_id
    and lease=p_lease and reply is null and payload is not null) then return false; end if;
  select * into w from public.week_plans where chat_id=p_chat and version=p_version and status<>'superseded';
  if not found or w.start_date+6<today or p_version is distinct from
    (public.week_action(p_chat,'/shopping')->'state'->>'version')::bigint
    or p_revision is distinct from (public.week_stock(p_chat,w.start_date)->>'revision')::bigint
  then return false; end if;
  next_version:=w.version;
  if p_plan is not null then
    if (p_plan->>'start')::date is distinct from w.start_date or exists(
      select from jsonb_array_elements(w.plan->'meals') with ordinality as x(day,idx)
      cross join lateral jsonb_array_elements(x.day) as meal
      where (w.start_date+idx::int-1<today or exists(select from public.meal_log m
        where m.chat_id=p_chat and m.served=w.start_date+idx::int-1 and m.slot=meal->>'meal'
          and m.status in ('done','skip')))
        and not exists(select from jsonb_array_elements(p_plan->'meals'->(idx::int-1)) a where a=meal)
    ) then return false; end if;
    next_version:=public.propose_week(p_chat,p_plan,p_catalog,p_revision,w.version);
    if w.status='accepted' then
      update public.week_plans set status='superseded' where version=w.version;
      update public.week_plans set status='accepted' where version=next_version;
    end if;
    p_reference:=null;
  end if;
  insert into public.shopping_context(chat_id,version,local_day,reference,unavailable)
    values(p_chat,next_version,today,p_reference,coalesce(p_unavailable,'[]'))
    on conflict(chat_id) do update set version=excluded.version,local_day=excluded.local_day,
      reference=excluded.reference,unavailable=excluded.unavailable;
  return public.save_review(p_id,p_lease,jsonb_build_object('text',p_text));
end $$;
revoke execute on function public.shopping_reply(bigint,bigint,uuid,bigint,bigint,text,jsonb,text,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.shopping_reply(bigint,bigint,uuid,bigint,bigint,text,jsonb,text,jsonb,jsonb)
  to service_role;

create or replace function public.claim_update() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.pilot;
  j public.telegram_inbox;
  q record;
  answer jsonb;
  command text;
  token uuid;
  callback_id text;
begin
  select * into p from public.pilot for update;
  if not found then return null; end if;
  select * into q from pgmq.read('telegram',60,1);
  if not found then return null; end if;
  select * into strict j from public.telegram_inbox where queue_id=q.msg_id;
  answer := j.reply;
  callback_id := coalesce(j.reply->>'callback', j.payload->>'id');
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
      when command ~* '^(they (are|.re) out of |no |missing |can.t find |would |could |replace |swap )' then
        answer:=public.week_action(p.chat_id,'/shopping');
        if answer->'state' is not null then
          answer:=answer||jsonb_build_object('view','substitution','action',command,
            'date',(now() at time zone (p.profile->>'timezone'))::date)||
            coalesce((select jsonb_build_object('reference',reference,'unavailable',unavailable)
              from public.shopping_context where chat_id=p.chat_id and version=(answer->'state'->>'version')::bigint
              and local_day=(now() at time zone (p.profile->>'timezone'))::date),'{}'::jsonb);
        end if;
      when command in ('/week','/today','/shopping') or j.payload->>'data' ~ '^(accept|collect|change):' then
        answer := public.week_action(p.chat_id,coalesce(j.payload->>'data',command));
      when command='/start' and exists(select from public.week_plans where chat_id=p.chat_id and status<>'superseded') then
        answer := public.week_action(p.chat_id,command);
      when command='/start' then
        answer := jsonb_build_object('text',case when p.paused then 'Reminders are paused. Use /resume to restart.' else 'Welcome. Your profile is ready. Use /pause to pause reminders.' end);
      when command='/pause' then
        update public.pilot set paused=true where chat_id=p.chat_id;
        answer := '{"text":"Reminders paused. Use /resume when ready."}';
      when command='/resume' then
        update public.pilot set paused=false,resume_after=clock_timestamp() where chat_id=p.chat_id and paused;
        answer := '{"text":"Reminders are active for future meals."}';
      when command='/delete_me' then
        token := gen_random_uuid();
        update public.pilot set deletion_token=token where chat_id=p.chat_id;
        answer := jsonb_build_object('text','Delete your profile and all stored data?', 'confirm','delete:'||token);
      when j.payload->>'data'='delete:'||p.deletion_token then
        perform pgmq.purge_queue('telegram');
        delete from public.pilot where chat_id=p.chat_id;
        return jsonb_build_object('text','Your profile and stored data have been deleted.','callback',callback_id);
      else
        answer := '{"text":"Use /today, /week, /shopping, /inventory, /pause, /resume or /delete_me."}';
    end case;
  end if;
  if callback_id is not null then answer := coalesce(answer,'{}'::jsonb) || jsonb_build_object('callback', callback_id); end if;
  update public.telegram_inbox set lease=gen_random_uuid(), reply=case when answer->>'view' in ('receipt','substitution') then null else answer end,
    payload=case when answer->>'view' in ('receipt','substitution') then payload end
  where update_id=j.update_id returning * into j;
  return answer || jsonb_build_object('id',j.update_id,'lease',j.lease,'callback',callback_id);
end $$;
