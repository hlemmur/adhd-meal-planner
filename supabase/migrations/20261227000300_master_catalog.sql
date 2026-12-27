create function public.master_catalog(p_chat bigint) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(
    (select catalog from public.pilot_catalog where chat_id=p_chat),
    public.latest_catalog(p_chat)
  );
$$;

create function public.pending_ingredients(p_chat bigint) returns jsonb
language sql stable security definer set search_path='' as $$
  with known as (
    select item->>'id' as id, item->>'unit' as unit
    from jsonb_array_elements(public.master_catalog(p_chat)) item
  ), candidates as (
    select distinct lot->>'ingredient' as ingredient, lot->>'unit' as unit
    from public.purchases p cross join lateral jsonb_array_elements(p.lots) lot
    where p.chat_id=p_chat and p.confirmed
  )
  select coalesce(jsonb_agg(candidates order by ingredient,unit),'[]'::jsonb)
  from candidates
  where not exists (select from known where known.id=candidates.ingredient and known.unit=candidates.unit);
$$;

revoke execute on function public.master_catalog(bigint),public.pending_ingredients(bigint)
  from public,anon,authenticated;
grant execute on function public.master_catalog(bigint),public.pending_ingredients(bigint)
  to service_role;
create or replace function public.bea_history(p_chat bigint, p_at timestamptz) returns jsonb
language sql stable security definer set search_path='' as $$
  with products as (
    select coalesce(item->'ean',item->'pack'->'ean'->0) as ean
      from jsonb_array_elements(public.master_catalog(p_chat)) item
  ), observations as (
    select observation as pack
      from public.bea_observations
      where observed_at between p_at - interval '720 hours' and p_at
    union
    select item->'pack'
      from public.pilot_catalog c cross join lateral jsonb_array_elements(c.catalog) item
      where c.chat_id=p_chat
  )
  select coalesce(jsonb_agg(pack), '[]'::jsonb)
    from observations
    where jsonb_array_length(pack->'ean')=1 and pack->'ean'->0 in (select ean from products)
      and pack->>'regularOre' is not null
      and pack->>'estimate' is distinct from 'true'
      and (pack->>'observedAt')::timestamptz between p_at - interval '720 hours' and p_at;
$$;
revoke execute on function public.bea_history(bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.bea_history(bigint,timestamptz) to service_role;

create or replace function public.enqueue_update(p_id bigint, p_chat bigint, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.pilot where chat_id=p_chat for update;
  if not found then raise exception 'Pilot unavailable'; end if;
  if p_payload->>'text' ilike 'I bought %' then
    p_payload:=jsonb_set(p_payload,'{text}',to_jsonb(substr(p_payload->>'text',3)));
  end if;
  insert into public.telegram_inbox(update_id,chat_id,payload) values(p_id,p_chat,p_payload)
  on conflict (update_id) do nothing;
  if found then
    update public.telegram_inbox set queue_id=(select pgmq.send('telegram',jsonb_build_object('id',p_id)))
    where update_id=p_id;
  end if;
end $$;
