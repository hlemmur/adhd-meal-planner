begin;
insert into public.pilot(chat_id,profile) values (101,'{"budgetSek":500}');
select public.save_catalog(101,'[{"id":"rice","pack":{"ean":["12345678"],"unit":"g","packSize":200}}]');
select public.save_bea('[{"id":"rice","observedAt":"2026-12-01T10:00:00Z","ean":["12345678"],"regularOre":4200},
 {"id":"old","observedAt":"2026-10-25T10:00:00Z","ean":["12345678"],"regularOre":9900},
 {"id":"elsewhere","observedAt":"2026-12-25T10:00:00Z","ean":["99999999"],"regularOre":8500}]');
set local role service_role;
do $$
declare
  prices jsonb;
begin
  prices:=public.bea_history(101,'2026-12-27T10:00:00Z');
  if jsonb_array_length(prices)<>1 or prices->0->>'regularOre' is distinct from '4200' then raise exception 'history'; end if;
  if public.bea_history(102,'2026-12-27T10:00:00Z') <> '[]' then raise exception 'foreign catalog'; end if;
  if has_function_privilege('anon','public.bea_history(bigint,timestamptz)','execute') or
     has_function_privilege('authenticated','public.bea_history(bigint,timestamptz)','execute') then raise exception 'access'; end if;
end $$;
rollback;
