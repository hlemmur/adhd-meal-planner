create table public.purchases (
  chat_id bigint references public.pilot(chat_id) on delete cascade,
  token uuid primary key default gen_random_uuid(),
  fingerprint text not null,
  purchased date not null,
  lots jsonb not null,
  food_ore integer not null check(food_ore>=0),
  confirmed boolean not null default false,
  unique(chat_id,fingerprint)
);
alter table public.purchases enable row level security;
revoke all on public.purchases from public,anon,authenticated;

create function public.stage_receipt(p_chat bigint,p_key text,p_date date,p_lots jsonb,p_ore integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  perform 1 from public.pilot where chat_id=p_chat for update;
  insert into public.purchases(chat_id,fingerprint,purchased,lots,food_ore)
    values(p_chat,encode(sha256(convert_to(p_key,'UTF8')),'hex'),p_date,p_lots,p_ore)
    on conflict(chat_id,fingerprint) do update set fingerprint=excluded.fingerprint
    returning token into result;
  return result;
end $$;

create function public.purchase_conflict(p_chat bigint,p_token uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select from public.purchases a join public.purchases b on a.chat_id=b.chat_id and a.purchased=b.purchased
    where a.chat_id=p_chat and a.token=p_token and b.confirmed and a.token<>b.token
      and (a.food_ore=b.food_ore or exists(
        select from jsonb_array_elements(a.lots) x, jsonb_array_elements(b.lots) y
        where x->>'ingredient'=y->>'ingredient'))
  );
$$;

create function public.confirm_receipt(p_chat bigint,p_token uuid,p_distinct boolean default false,p_reconcile boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.purchases;
  item jsonb;
  event_key text;
  spent integer;
  ceiling numeric;
  due integer;
  previous public.purchases;
  matched jsonb;
  matches integer;
begin
  select (profile->>'budgetSek')::numeric*100 into ceiling from public.pilot where chat_id=p_chat for update;
  select * into r from public.purchases where chat_id=p_chat and token=p_token;
  if not found then return '{"text":"Purchase expired. Send it again."}'; end if;
  if r.confirmed then return '{"text":"Already recorded."}'; end if;
  due:=r.food_ore;
  if not p_distinct and public.purchase_conflict(p_chat,p_token) then
    for previous in select * from public.purchases where chat_id=p_chat and confirmed and purchased=r.purchased
      and jsonb_array_length(lots)=1 and food_ore<=r.food_ore loop
      for item in select value from jsonb_array_elements(r.lots) loop
        if (item-'id')=((previous.lots->0)-'id') then
          matches:=coalesce(matches,0)+1;
          matched:=item;
          due:=r.food_ore-previous.food_ore;
        end if;
      end loop;
    end loop;
    if matches=1 and jsonb_array_length(r.lots)>1 then
      if not p_reconcile then
        return jsonb_build_object('text','Already recorded: '||(matched->>'ingredient')||'. Add only the other items and '||
          round(due/100.0,2)||' SEK?','confirm','reconcile:'||p_token);
      end if;
    elsif p_reconcile then return '{"text":"Purchase match changed. Review the receipt again."}';
    else
      return jsonb_build_object('text','Possible duplicate. Check your earlier purchases. Confirm only if this is a separate purchase.',
        'confirm','distinct:'||p_token);
    end if;
  elsif p_reconcile then return '{"text":"Purchase match changed. Review the receipt again."}';
  end if;
  if jsonb_array_length(r.lots)=0 then return '{"text":"No food purchases to record."}'; end if;
  for item in select value from jsonb_array_elements(r.lots) loop
    if item=matched then continue; end if;
    event_key:='purchase:'||p_token||':'||(item->>'id');
    perform public.record_stock(p_chat,event_key,r.purchased,item||jsonb_build_object('id',event_key),due);
    due:=0;
  end loop;
  update public.purchases set confirmed=true where token=p_token;
  spent:=(public.week_stock(p_chat,date_trunc('week',r.purchased+1)::date)->>'spentOre')::integer;
  return jsonb_build_object('text','Purchases recorded. Food spending this week: '||round(spent/100.0,2)||' SEK.'||
    case when spent>ceiling then ' You are over budget. Further spending is blocked.' else '' end);
end $$;
revoke execute on function public.stage_receipt(bigint,text,date,jsonb,integer),public.purchase_conflict(bigint,uuid),public.confirm_receipt(bigint,uuid,boolean,boolean) from public,anon,authenticated;
grant execute on function public.stage_receipt(bigint,text,date,jsonb,integer),public.purchase_conflict(bigint,uuid),public.confirm_receipt(bigint,uuid,boolean,boolean) to service_role;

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
        answer := '{"text":"Use /start, /pause, /resume or /delete_me."}';
    end case;
  end if;
  update public.telegram_inbox set lease=gen_random_uuid(), reply=case when answer->>'view'='receipt' then null else answer end,
    payload=case when answer->>'view'='receipt' then payload end
  where update_id=j.update_id returning * into j;
  return answer || jsonb_build_object('id',j.update_id,'lease',j.lease);
end $$;

create function public.save_review(p_id bigint,p_lease uuid,p_review jsonb)
returns boolean language sql security definer set search_path='' as $$
  with updated as (update public.telegram_inbox set reply=p_review,payload=null
    where update_id=p_id and lease=p_lease returning 1)
  select exists(select from updated);
$$;
revoke execute on function public.save_review(bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_review(bigint,uuid,jsonb) to service_role;
