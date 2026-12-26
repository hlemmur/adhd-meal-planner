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
  update public.telegram_inbox set lease=gen_random_uuid(), reply=case when answer->>'view'='receipt' then null else answer end,
    payload=case when answer->>'view'='receipt' then payload end
  where update_id=j.update_id returning * into j;
  return answer || jsonb_build_object('id',j.update_id,'lease',j.lease,'callback',callback_id);
end $$;
