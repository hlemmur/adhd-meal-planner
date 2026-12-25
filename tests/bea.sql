begin;
set local role service_role;
do $$
declare
  record jsonb := '[{"id":"test-pack","observedAt":"2026-01-01T10:00:00Z","regularOre":2400}]';
begin
  perform public.save_bea(record);
  perform public.save_bea(record);
  if (select count(*) from public.bea_observations where offer_id='test-pack') <> 1 then raise exception 'duplicate'; end if;
  if has_table_privilege('anon','public.bea_observations','select') then raise exception 'public access'; end if;
end $$;
rollback;
