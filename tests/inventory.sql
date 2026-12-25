begin;
set local role service_role;
do $$
declare lot jsonb := '{"id":"lot","ingredient":"rice","amount":500,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":1}';
begin
  perform public.provision_pilot(101,'{"store":"BEA"}');
  perform public.record_stock(101,'purchase-1','2026-01-04',lot,1000);
  perform public.record_stock(101,'purchase-1','2026-01-04',lot,1000);
  perform public.record_stock(101,'correction-1','2026-01-06',lot||'{"amount":300}',0);
  if (public.week_stock(101,'2026-01-05')->>'spentOre')::int<>1000 then raise exception 'wrong spending'; end if;
  if (public.week_stock(101,'2026-01-05')->'stock'->0->>'amount')::int<>300 then raise exception 'wrong stock'; end if;
  if (public.week_stock(101,'2025-12-29')->>'spentOre')::int<>0 then raise exception 'wrong week'; end if;
end $$;
rollback;
