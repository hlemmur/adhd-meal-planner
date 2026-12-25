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
  update public.telegram_inbox set lease=gen_random_uuid(), reply=answer,payload=null
  where update_id=j.update_id returning * into j;
  return answer || jsonb_build_object('id',j.update_id,'lease',j.lease);
end $$;

