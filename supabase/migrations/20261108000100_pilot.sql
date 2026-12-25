create extension if not exists pgmq;
select pgmq.create('telegram');

create table public.pilot (
  singleton boolean primary key default true check (singleton),
  chat_id bigint unique not null check (chat_id > 0),
  profile jsonb not null,
  paused boolean not null default false,
  resume_after timestamptz not null default now(),
  deletion_token uuid
);
create table public.telegram_inbox (
  update_id bigint primary key,
  chat_id bigint not null references public.pilot(chat_id) on delete cascade,
  payload jsonb,
  reply jsonb,
  lease uuid,
  queue_id bigint unique,
  received_at timestamptz not null default now()
);
alter table public.pilot enable row level security;
alter table public.telegram_inbox enable row level security;
revoke all on public.pilot, public.telegram_inbox from public, anon, authenticated;

create function public.provision_pilot(p_chat bigint, p_profile jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.pilot(chat_id,profile) values (p_chat,p_profile)
  on conflict (chat_id) do update set profile=excluded.profile, deletion_token=null;
$$;

create function public.scheduling_enabled() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.pilot where not paused);
$$;

create function public.enqueue_update(p_id bigint, p_chat bigint, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.pilot where chat_id=p_chat for update;
  if not found then raise exception 'Pilot unavailable'; end if;
  insert into public.telegram_inbox(update_id,chat_id,payload) values(p_id,p_chat,p_payload)
  on conflict (update_id) do nothing;
  if found then
    update public.telegram_inbox set queue_id=(select pgmq.send('telegram',jsonb_build_object('id',p_id)))
    where update_id=p_id;
  end if;
end $$;

create function public.claim_update() returns jsonb language plpgsql security definer set search_path = '' as $$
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

create function public.finish_update(p_id bigint,p_lease uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare qid bigint;
begin
  select queue_id into qid from public.telegram_inbox where update_id=p_id and lease=p_lease for update;
  if found then
    perform pgmq.delete('telegram',qid);
    update public.telegram_inbox set reply=null,lease=null,queue_id=null where update_id=p_id;
  end if;
end $$;

revoke execute on function public.provision_pilot(bigint,jsonb), public.scheduling_enabled(),
  public.enqueue_update(bigint,bigint,jsonb), public.claim_update(), public.finish_update(bigint,uuid)
from public, anon, authenticated;
grant execute on function public.provision_pilot(bigint,jsonb), public.scheduling_enabled(),
  public.enqueue_update(bigint,bigint,jsonb), public.claim_update(), public.finish_update(bigint,uuid)
to service_role;
