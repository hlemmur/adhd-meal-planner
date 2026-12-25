create table public.inventory_events (
  chat_id bigint references public.pilot(chat_id) on delete cascade,
  event_id text not null,
  event_date date not null,
  lot jsonb not null,
  spent_ore integer not null check(spent_ore>=0),
  sequence_id bigint generated always as identity,
  primary key(chat_id,event_id),
  check (length(event_id)>0 and coalesce(length(lot->>'id'),0)>0)
);
alter table public.inventory_events enable row level security;
revoke all on public.inventory_events from public,anon,authenticated;
create function public.record_stock(p_chat bigint,p_event text,p_date date,p_lot jsonb,p_spent integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.pilot where chat_id=p_chat for update;
  if not found then raise exception 'Missing pilot'; end if;
  if not coalesce(jsonb_typeof(p_lot->'amount')='number' and (p_lot->>'amount')::numeric>=0
    and p_lot->>'unit' in ('g','ml') and p_lot->>'confidence' in ('confirmed','estimated')
    and length(p_lot->>'ingredient')>0 and length(p_lot->>'location')>0
    and jsonb_typeof(p_lot->'opened')='boolean' and jsonb_typeof(p_lot->'priority')='number',false)
  then raise exception 'Invalid stock'; end if;
  insert into public.inventory_events(chat_id,event_id,event_date,lot,spent_ore)
    values(p_chat,p_event,p_date,p_lot,p_spent) on conflict do nothing;
  if not found and not exists(select from public.inventory_events where chat_id=p_chat and event_id=p_event
    and event_date=p_date and lot=p_lot and spent_ore=p_spent) then raise exception 'Conflicting event'; end if;
end $$;
create function public.week_stock(p_chat bigint,p_start date) returns jsonb
language sql stable security definer set search_path='' as $$
  with events as (select * from public.inventory_events where chat_id=p_chat),
  latest as (select distinct on (lot->>'id') lot from events order by lot->>'id',sequence_id desc)
  select jsonb_build_object('stock',coalesce((select jsonb_agg(lot) from latest),'[]'),
    'spentOre',coalesce((select sum(spent_ore) from events where event_date between p_start-1 and p_start+5),0),
    'revision',coalesce((select max(sequence_id) from events),0));
$$;
revoke execute on function public.record_stock(bigint,text,date,jsonb,integer),public.week_stock(bigint,date) from public,anon,authenticated;
grant execute on function public.record_stock(bigint,text,date,jsonb,integer),public.week_stock(bigint,date) to service_role;
