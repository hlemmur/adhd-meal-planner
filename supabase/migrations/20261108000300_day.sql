create table public.day_progress (
  chat_id bigint references public.pilot(chat_id) on delete cascade,
  run_id text not null,
  revision integer not null,
  state jsonb not null,
  primary key(chat_id,run_id)
);
alter table public.day_progress enable row level security;
revoke all on public.day_progress from public, anon, authenticated;

create function public.invalidate_days() returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.day_progress where chat_id=old.chat_id;
  return new;
end $$;
create trigger invalidate_days after update of profile on public.pilot
for each row when (old.profile is distinct from new.profile) execute function public.invalidate_days();

create function public.load_day(p_chat bigint,p_run text) returns jsonb language sql stable security definer set search_path='' as $$
  select state || jsonb_build_object('revision',revision) from public.day_progress where chat_id=p_chat and run_id=p_run;
$$;
create function public.save_day(p_chat bigint,p_run text,p_revision integer,p_state jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
  if p_revision=0 then
    insert into public.day_progress values(p_chat,p_run,1,p_state) on conflict do nothing;
  else
    update public.day_progress set state=p_state,revision=revision+1 where chat_id=p_chat and run_id=p_run and revision=p_revision;
  end if;
  if not found then raise serialization_failure; end if;
end $$;
revoke execute on function public.load_day(bigint,text),public.save_day(bigint,text,integer,jsonb),public.invalidate_days() from public,anon,authenticated;
grant execute on function public.load_day(bigint,text),public.save_day(bigint,text,integer,jsonb) to service_role;
