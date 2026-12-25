create table public.meal_log (
  chat_id bigint references public.pilot(chat_id) on delete cascade,
  served date not null,
  slot text not null,
  recipe jsonb not null,
  actual jsonb,
  liked boolean not null default false,
  comment text,
  status text not null default 'planned',
  portions numeric,
  used jsonb not null default '{}',
  leftover numeric not null default 0,
  snooze_until timestamptz,
  primary key(chat_id,served,slot)
);
alter table public.meal_log enable row level security;
revoke all on public.meal_log from public,anon,authenticated;

create function public.meal_history(p_chat bigint,p_start date) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'history',coalesce(jsonb_agg(coalesce(actual,recipe)) filter(where status='done'),'[]'),
    'feedback',coalesce(jsonb_agg(jsonb_build_object('title',recipe->>'title','liked',liked,'comment',comment))
      filter(where liked or comment is not null),'[]'),
    'completed',coalesce(jsonb_agg(jsonb_build_object('date',served,'meal',slot)) filter(where status in ('done','skip')),'[]'))
  from public.meal_log where chat_id=p_chat and served between p_start-28 and p_start+6;
$$;

create function public.meal_action(p_chat bigint,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  w public.week_plans;
  entry public.meal_log;
  today date;
  day_index int;
  pos int;
  slot_name text;
  kind text;
  recipe jsonb;
  actual_recipe jsonb;
  substitute jsonb;
  macros jsonb;
  nutrient text;
  result_text text;
  parts text[];
  qty numeric;
  item jsonb;
  lot jsonb;
  lots jsonb;
  needed numeric;
  taken numeric;
  allocation jsonb:='{}';
  stock_id text;
  event_key text:=gen_random_uuid()::text;
  stale jsonb:='{"text":"Open /today or /week for the current recipe."}';
begin
  select (now() at time zone (profile->>'timezone'))::date into today from public.pilot where chat_id=p_chat for update;
  parts:=regexp_match(p_action,'^(like|done|start|skip|snooze|correct):([0-6]):([0-3]):([0-9]{1,18})$');
  if parts is not null then
    kind:=parts[1]; day_index:=parts[2]::int; pos:=parts[3]::int;
    select * into w from public.week_plans where chat_id=p_chat and status='accepted' and version=parts[4]::bigint;
    if not found or today<>w.start_date+day_index then return stale; end if;
    recipe:=w.plan->'meals'->day_index->pos;
    slot_name:=recipe->>'meal';
  else
    select * into w from public.week_plans where chat_id=p_chat and status='accepted' and today between start_date and start_date+6;
    if not found then return stale; end if;
    day_index:=today-w.start_date;
    parts:=regexp_match(lower(p_action),'^(breakfast|lunch|dinner|snacks) (done|leftover|ate leftover|liked|skip|start|snooze)(?: ([0-9]{1,4}(?:\.[0-9]{1,2})?) (?:portions?|g))?$');
    if parts is not null then
      slot_name:=parts[1]; kind:=parts[2]; qty:=parts[3]::numeric;
    elsif p_action ~* '^(breakfast|lunch|dinner|snacks) (liked|disliked|used) ' then
      slot_name:=lower(split_part(p_action,' ',1));
      kind:=lower(split_part(p_action,' ',2));
    elsif p_action ~* '^liked .+' then
      kind:='liked';
      select slot into slot_name from public.meal_log where chat_id=p_chat and served=today and status in ('done','start')
        and (select count(*) from public.meal_log where chat_id=p_chat and served=today and status in ('done','start'))=1;
      if slot_name is null then return '{"text":"Which meal? Reply with the meal name and what you liked."}'; end if;
    else return '{"text":"Try lunch done, lunch done 2 portions or liked the sauce."}'; end if;
    select value into recipe from jsonb_array_elements(w.plan->'meals'->day_index) where value->>'meal'=slot_name;
  end if;
  if recipe is null then return stale; end if;
  insert into public.meal_log(chat_id,served,slot,recipe) values(p_chat,today,slot_name,recipe) on conflict do nothing;
  select * into entry from public.meal_log where chat_id=p_chat and served=today and slot=slot_name;
  if entry.recipe<>recipe then return stale; end if;
  if kind in ('like','liked','disliked') then
    update public.meal_log set liked=kind<>'disliked',comment=case when kind<>'like' then left(p_action,300) else comment end
      where chat_id=p_chat and served=today and slot=slot_name;
    return '{"text":"Feedback recorded for future meals."}';
  end if;
  if kind='correct' then
    return jsonb_build_object('text','Reply with '||slot_name||' done 2 portions, '||slot_name||' leftover 150 g or '||slot_name||' used 120 g beans instead of rice.');
  end if;
  if kind in ('skip','snooze','start') then
    if entry.status='done' then return '{"text":"Already recorded."}'; end if;
    update public.meal_log set status=kind,snooze_until=case when kind='snooze' then now()+interval '20 minutes' end
      where chat_id=p_chat and served=today and slot=slot_name;
    return jsonb_build_object('text',case kind when 'skip' then 'Skipped. Stock is unchanged.' when 'start' then 'Started. Tap Done when finished.' else 'Snoozed for 20 minutes.' end);
  end if;
  lots:=public.week_stock(p_chat,w.start_date)->'stock';
  if kind in ('leftover','ate leftover') then
    if entry.status<>'done' or qty is null then return '{"text":"Record cooking first, then give the leftover weight in g."}'; end if;
    stock_id:='leftover:'||today||':'||slot_name;
    select value into lot from jsonb_array_elements(lots) where value->>'id'=stock_id;
    if kind='ate leftover' then
      if qty<=0 or qty>coalesce((lot->>'amount')::numeric,0) then return '{"text":"Check the leftover weight."}'; end if;
      qty:=(lot->>'amount')::numeric-qty;
    elsif entry.leftover=qty then return '{"text":"Leftover already recorded."}';
    else
      qty:=coalesce((lot->>'amount')::numeric,0)+qty-entry.leftover;
      if qty<0 then return '{"text":"Check the leftover weight."}'; end if;
      update public.meal_log set leftover=leftover+qty-coalesce((lot->>'amount')::numeric,0)
        where chat_id=p_chat and served=today and slot=slot_name;
    end if;
    perform public.record_stock(p_chat,event_key,today,jsonb_build_object('id',stock_id,'ingredient',recipe->>'title',
      'amount',qty,'unit','g','location','fridge','confidence','confirmed','opened',false,'priority',1,'leftover',true),0);
    return jsonb_build_object('text','Leftover remaining: '||qty||' g.');
  end if;
  qty:=coalesce(qty,entry.portions,1);
  if qty<=0 then return '{"text":"Give a positive portion count."}'; end if;
  actual_recipe:=coalesce(entry.actual,recipe);
  if kind='used' then
    parts:=regexp_match(lower(p_action),'^[a-z]+ used ([0-9]{1,5}(?:\.[0-9]{1,2})?) (g|ml) (.+) instead of (.+)$');
    select c into substitute from jsonb_array_elements(w.catalog) c where lower(c->>'id')=parts[3] or lower(c->>'name')=parts[3];
    if parts is null or substitute is null or substitute->>'unit'<>parts[2] or parts[1]::numeric<=0
      or not exists(select from jsonb_array_elements(recipe->'ingredients') x where lower(x->>'id')=parts[4])
      or exists(select from jsonb_array_elements(recipe->'ingredients') x where x->>'id'=substitute->>'id' and lower(x->>'id')<>parts[4])
      or exists(select from public.pilot p,jsonb_array_elements_text(p.profile->'exclusions') e
        where p.chat_id=p_chat and strpos(lower(substitute->>'name'||' '||(substitute->'tags')::text),lower(e))>0)
    then return '{"text":"Check the ingredient and unit. Use the names or IDs from the recipe."}'; end if;
    actual_recipe:=jsonb_set(recipe,'{ingredients}',(select jsonb_agg(case when lower(x->>'id')=parts[4]
      then jsonb_build_object('id',substitute->>'id','amount',parts[1]::numeric/qty) else x end)
      from jsonb_array_elements(recipe->'ingredients') x));
    macros:='{}';
    foreach nutrient in array array['kcal','protein','fat','carbs'] loop
      if exists(select from jsonb_array_elements(actual_recipe->'ingredients') i
        left join jsonb_array_elements(w.catalog) c on c->>'id'=i->>'id' where c->'per100'->>nutrient is null)
      then return '{"text":"Check the ingredient. Nutrition data is missing."}'; end if;
      macros:=macros||jsonb_build_object(nutrient,(select sum((c->'per100'->>nutrient)::numeric*(i->>'amount')::numeric/100)
        from jsonb_array_elements(actual_recipe->'ingredients') i,jsonb_array_elements(w.catalog) c where c->>'id'=i->>'id'));
    end loop;
    actual_recipe:=jsonb_set(actual_recipe,'{nutrition}',macros);
  end if;
  if entry.portions=qty and actual_recipe=entry.actual then return '{"text":"Already recorded."}'; end if;
  for item in select value from jsonb_array_elements(actual_recipe->'ingredients') loop
    needed:=(item->>'amount')::numeric*qty;
    for lot in select value from jsonb_array_elements(lots) where value->>'ingredient'=item->>'id'
      and value->>'confidence'='confirmed' and value->>'unsafe' is distinct from 'true'
      and value->>'leftover' is distinct from 'true' and coalesce((value->>'expires')::date,today)>=today
      and value->>'unit'=(select c->>'unit' from jsonb_array_elements(w.catalog) c where c->>'id'=item->>'id')
      order by value->>'expires', (value->>'priority')::numeric desc,value->>'id' loop
      stock_id:=lot->>'id';
      taken:=least(needed,(lot->>'amount')::numeric+coalesce((entry.used->>stock_id)::numeric,0));
      needed:=needed-taken;
      if taken>0 then allocation:=allocation||jsonb_build_object(stock_id,taken); end if;
    end loop;
    if needed>0 then return jsonb_build_object('text','Check stock for '||(item->>'id')||' before recording this meal.'); end if;
  end loop;
  for lot in select value from jsonb_array_elements(lots) loop
    stock_id:=lot->>'id';
    taken:=coalesce((allocation->>stock_id)::numeric,0)-coalesce((entry.used->>stock_id)::numeric,0);
    if taken<>0 then
      perform public.record_stock(p_chat,event_key||':'||stock_id,today,lot||jsonb_build_object('amount',(lot->>'amount')::numeric-taken),0);
    end if;
  end loop;
  update public.meal_log set used=allocation,actual=actual_recipe,portions=qty,status='done',snooze_until=null
    where chat_id=p_chat and served=today and slot=slot_name;
  result_text:='Cooking recorded. '||qty||' portion(s).';
  if actual_recipe ? 'nutrition' then
    result_text:=result_text||' Estimated total: '||round((actual_recipe->'nutrition'->>'kcal')::numeric*qty)||' kcal, '||
      round((actual_recipe->'nutrition'->>'protein')::numeric*qty)||' g protein.';
  end if;
  return jsonb_build_object('text',result_text,'confirm','correct:'||day_index||':'||
    (select ordinality-1 from jsonb_array_elements(w.plan->'meals'->day_index) with ordinality where value->>'meal'=slot_name)||':'||w.version);
end $$;
revoke execute on function public.meal_action(bigint,text),public.meal_history(bigint,date) from public,anon,authenticated;
grant execute on function public.meal_action(bigint,text),public.meal_history(bigint,date) to service_role;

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
        answer := '{"text":"Use /start, /pause, /resume or /delete_me."}';
    end case;
  end if;
  update public.telegram_inbox set lease=gen_random_uuid(), reply=case when answer->>'view'='receipt' then null else answer end,
    payload=case when answer->>'view'='receipt' then payload end
  where update_id=j.update_id returning * into j;
  return answer || jsonb_build_object('id',j.update_id,'lease',j.lease);
end $$;

create or replace function public.week_action(p_chat bigint,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  w public.week_plans;
  today date;
  view_name text;
  item text;
  stale jsonb:='{"text":"This plan has changed. Open /week."}';
begin
  select (now() at time zone (profile->>'timezone'))::date into today from public.pilot where chat_id=p_chat for update;
  if p_action in ('/today','/week','/shopping','/start') then
    select * into w from public.week_plans where chat_id=p_chat and status<>'superseded'
      and (p_action<>'/today' or (status='accepted' and today between start_date and start_date+6))
      order by case when p_action='/shopping' then 0 when status='accepted' and today between start_date and start_date+6 then 1
      when status='accepted' then 2 else 3 end, start_date desc,version desc limit 1;
    if not found then return '{"text":"No active meals yet. Open /week to review your plan."}'; end if;
    view_name:=case when p_action='/shopping' then 'shopping' when w.status='proposed' then 'proposal'
      when p_action='/today' or (p_action='/start' and today between w.start_date and w.start_date+6) then 'today' else 'week' end;
  elsif p_action ~ '^(accept|change|collect:[0-9]{1,4}:[01]|change:[0-6]:[0-3]):[0-9]{1,18}$' then
    select * into w from public.week_plans where chat_id=p_chat and version=split_part(p_action,':',array_length(string_to_array(p_action,':'),1))::bigint and status<>'superseded';
    if not found then return stale; end if;
    if p_action like 'change:%:%:%' and (w.start_date+split_part(p_action,':',2)::int<today or exists(
      select from public.meal_log where chat_id=p_chat and served=w.start_date+split_part(p_action,':',2)::int
        and slot=w.plan->'meals'->(split_part(p_action,':',2)::int)->(split_part(p_action,':',3)::int)->>'meal'
        and status in ('done','skip'))) then return '{"text":"That meal is finished. Open /week for the current plan."}'; end if;
    if p_action like 'accept:%' then
      if w.status='proposed' then
        if w.stock_revision<>(public.week_stock(p_chat,w.start_date)->>'revision')::bigint then return stale; end if;
        if exists(select from public.meal_log m where m.chat_id=p_chat and m.served between w.start_date and w.start_date+6
          and m.status in ('done','skip') and not exists(select from jsonb_array_elements(w.plan->'meals'->(m.served-w.start_date)) x where x=m.recipe)) then return stale; end if;
        delete from public.meal_log m where m.chat_id=p_chat and m.served between w.start_date and w.start_date+6
          and m.status not in ('done','skip') and not exists(select from jsonb_array_elements(w.plan->'meals'->(m.served-w.start_date)) x where x=m.recipe);
        update public.week_plans set status='superseded' where chat_id=p_chat and start_date=w.start_date and status='accepted';
        update public.week_plans set status='accepted' where version=w.version;
      end if;
      return '{"text":"Week accepted. Open /shopping for your checklist."}';
    elsif p_action like 'collect:%' then
      item:=w.plan->'cart'->(split_part(p_action,':',2)::int)->>'id';
      if item is null then return stale; end if;
      w.checked:=w.checked-item;
      if split_part(p_action,':',3)='1' then w.checked:=w.checked||jsonb_build_array(item); end if;
      update public.week_plans set checked=w.checked where version=w.version;
      view_name:='shopping';
    else
      view_name:=case when p_action like 'change:%:%:%' then 'replace' else 'change' end;
    end if;
  else return stale;
  end if;
  return jsonb_build_object('view',view_name,'day',today-w.start_date,'action',p_action,'state',jsonb_build_object('version',w.version,'checked',w.checked,'catalog',w.catalog,'plan',w.plan));
end $$;
