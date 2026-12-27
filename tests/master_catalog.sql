begin;
set local role service_role;
do $$
declare
  snapshot jsonb;
  token uuid;
  lots jsonb:='[{"id":"0","ingredient":"cod","amount":400,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":0}]';
begin
  perform public.provision_pilot(101,'{"store":"BEA","budgetSek":500,"timezone":"UTC"}');
  perform public.save_catalog(101,'[{"id":"rice","ean":"12345678"}]');
  perform public.enqueue_update(1,101,'{"text":"I bought 400 g of cod for 69 SEK"}');
  if public.claim_update()->>'view' is distinct from 'receipt' then raise exception 'missing typed purchase'; end if;
  perform public.propose_week(101,'{"start":"2026-12-28","cart":[],"meals":[]}',
     '[{"id":"rice","pack":{"estimate":true}}]',0);
  token:=public.stage_receipt(101,'cod','2026-12-27',lots,6900);
  perform public.confirm_receipt(101,token);
  if public.pending_ingredients(101)->0->>'ingredient' is distinct from 'cod' then raise exception 'missing discovery'; end if;
  perform public.save_catalog(101,'[{"id":"rice","ean":"12345678"},{"id":"cod","unit":"g","ean":"12345679"}]');
  snapshot:=public.master_catalog(101);
  if jsonb_array_length(snapshot)<>2 or snapshot->0->>'ean' is distinct from '12345678' then raise exception 'lost master record'; end if;
  if public.master_catalog(102) is not null or public.pending_ingredients(102)<>'[]' then raise exception 'isolation'; end if;
  if public.pending_ingredients(101)<>'[]' then raise exception 'still pending'; end if;
  if public.stage_receipt(101,'cod','2026-12-27',lots,6900)<>token then raise exception 'purchase duplicated'; end if;
  if (public.week_stock(101,'2026-12-28')->>'spentOre')::integer<>6900 then raise exception 'spending changed'; end if;
  if has_function_privilege('anon','public.master_catalog(bigint)','execute') or
     has_function_privilege('authenticated','public.pending_ingredients(bigint)','execute') then raise exception 'access'; end if;
end $$;
rollback;
