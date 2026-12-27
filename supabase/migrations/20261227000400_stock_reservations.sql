create or replace function public.week_stock(p_chat bigint,p_start date) returns jsonb
language sql stable security definer set search_path='' as $$
  with events as (select * from public.inventory_events where chat_id=p_chat),
  latest as (select distinct on (lot->>'id') lot from events order by lot->>'id',sequence_id desc)
  select jsonb_build_object('stock',coalesce((select jsonb_agg(lot) from latest),'[]'),
    'sunday',coalesce((
      select jsonb_agg(recipe)
      from public.week_plans w cross join lateral jsonb_array_elements(w.plan->'meals'->6) recipe
      where w.chat_id=p_chat and w.start_date=p_start-7 and w.status='accepted'
        and not exists(select from public.meal_log m where m.chat_id=p_chat and m.served=p_start-1
          and m.slot=recipe->>'meal' and m.status in ('done','skip'))
    ),'[]'::jsonb),
    'spentOre',coalesce((select sum(spent_ore) from events where event_date between p_start-1 and p_start+5),0),
    'revision',coalesce((select max(sequence_id) from events),0));
$$;

create or replace function public.inventory_action(p_chat bigint,p_action text) returns jsonb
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
    exception when no_data_found then
      if qty=0 and coalesce(p.profile->'pantry'->'assumed','["salt","pepper","oil","cumin"]'::jsonb) ? title then
        select jsonb_build_object('id','pantry:'||title,'ingredient',item->>'id','amount',0,
          'unit',item->>'unit','location','pantry','confidence','confirmed','opened',false,'priority',0)
        into lot from jsonb_array_elements(public.master_catalog(p_chat)) item where item->>'id'=title;
        if found then
          perform public.record_stock(p_chat,'adjust:'||gen_random_uuid(),today,lot,0);
          return jsonb_build_object('text','Updated '||title||' to 0 '||(lot->>'unit')||'.');
        end if;
      end if;
      return '{"text":"Check the item or use its lot ID from /inventory."}';
    when too_many_rows then return '{"text":"Check the item or use its lot ID from /inventory."}';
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


create or replace function public.meal_action(p_chat bigint,p_action text) returns jsonb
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
      'amount',qty,'unit','g','location','fridge','confidence','confirmed','opened',false,'priority',1,'leftover',true,'basis','cooked'),0);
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
    if w.plan->'pantry' ? (item->>'id') and not exists(
      select from jsonb_array_elements(lots) x where x->>'ingredient'=item->>'id'
    ) then continue; end if;
    needed:=(item->>'amount')::numeric*qty;
    for lot in select value from jsonb_array_elements(lots) where value->>'ingredient'=item->>'id'
      and value->>'confidence'='confirmed' and value->>'unsafe' is distinct from 'true'
      and (value->>'leftover' is distinct from 'true' or value->>'expires' is not null)
      and coalesce((value->>'expires')::date,today)>=today
      and coalesce(value->>'basis',case when value->>'leftover'='true' then 'cooked' else 'raw' end)=
          (select coalesce(c->>'basis','raw') from jsonb_array_elements(w.catalog) c where c->>'id'=item->>'id')
      and value->>'unit'=(select c->>'unit' from jsonb_array_elements(w.catalog) c where c->>'id'=item->>'id')
      order by value->>'expires', (value->>'opened')::boolean desc, (value->>'priority')::numeric desc,value->>'id' loop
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
