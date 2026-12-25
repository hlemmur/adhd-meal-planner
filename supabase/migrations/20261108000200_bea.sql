create table public.bea_observations (
  offer_id text not null,
  observed_at timestamptz not null,
  observation jsonb not null,
  primary key (offer_id, observed_at)
);
alter table public.bea_observations enable row level security;
revoke all on public.bea_observations from public, anon, authenticated;
grant select,insert,delete on public.bea_observations to service_role;

create function public.save_bea(p_items jsonb) returns void language sql set search_path = '' as $$
  insert into public.bea_observations(offer_id, observed_at, observation)
  select item->>'id', (item->>'observedAt')::timestamptz, item
  from jsonb_array_elements(p_items) as item
  on conflict do nothing;
$$;
revoke execute on function public.save_bea(jsonb) from public, anon, authenticated;
grant execute on function public.save_bea(jsonb) to service_role;
