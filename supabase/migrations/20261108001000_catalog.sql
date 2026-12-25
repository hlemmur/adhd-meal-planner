create table public.pilot_catalog (
  chat_id bigint primary key references public.pilot(chat_id) on delete cascade,
  catalog jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.pilot_catalog enable row level security;
revoke all on public.pilot_catalog from public, anon, authenticated;

create function public.save_catalog(p_chat bigint, p_catalog jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select from public.pilot where chat_id = p_chat) then
    raise exception 'Unknown pilot';
  end if;
  if jsonb_typeof(p_catalog) <> 'array' or jsonb_array_length(p_catalog) < 1 then
    raise exception 'Catalog required';
  end if;
  insert into public.pilot_catalog(chat_id, catalog)
  values (p_chat, p_catalog)
  on conflict (chat_id) do update set catalog = excluded.catalog, updated_at = now();
end $$;

create or replace function public.latest_catalog(p_chat bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select catalog from public.week_plans where chat_id = p_chat order by version desc limit 1),
    (select catalog from public.pilot_catalog where chat_id = p_chat)
  );
$$;

revoke execute on function public.save_catalog(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.save_catalog(bigint, jsonb) to service_role;
