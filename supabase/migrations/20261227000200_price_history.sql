create function public.bea_history(p_chat bigint, p_at timestamptz) returns jsonb
language sql stable security definer set search_path='' as $$
  with products as (
    select item->'pack'->'ean' as ean
      from jsonb_array_elements(public.latest_catalog(p_chat)) item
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
    where pack->'ean' in (select ean from products)
      and pack->>'regularOre' is not null
      and pack->>'estimate' is distinct from 'true'
      and (pack->>'observedAt')::timestamptz between p_at - interval '720 hours' and p_at;
$$;
revoke execute on function public.bea_history(bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.bea_history(bigint,timestamptz) to service_role;
