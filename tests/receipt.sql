begin;
set local role service_role;
do $$
declare
  lots jsonb:='[{"id":"0","ingredient":"rice","amount":500,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":1}]';
  token uuid;
begin
  perform public.provision_pilot(101,'{"store":"BEA","budgetSek":20,"timezone":"UTC"}');
  perform public.enqueue_update(1,101,'{"photo":[{"file_id":"test"}]}');
  if public.claim_update()->>'view'<>'receipt' then raise exception 'missing upload'; end if;
  perform public.enqueue_update(2,101,'{"text":"bought 500 g rice 25 SEK"}');
  if public.claim_update()->>'view'<>'receipt' then raise exception 'missing manual'; end if;
  token:=public.stage_receipt(101,'same','2026-01-04',lots,2500);
  if (public.week_stock(101,'2026-01-05')->>'spentOre')::int<>0 then raise exception 'early purchase'; end if;
  if public.confirm_receipt(101,token)->>'text' not like '%over%' then raise exception 'missing budget alert'; end if;
  perform public.confirm_receipt(101,token);
  if public.stage_receipt(101,'same','2026-01-04',lots,2500)<>token then raise exception 'duplicate'; end if;
  if (public.week_stock(101,'2026-01-05')->>'spentOre')::int<>2500 then raise exception 'spending'; end if;
  token:=public.stage_receipt(101,'other','2026-01-04',lots||'[{"id":"1"}]',100);
  if public.confirm_receipt(101,token)->>'confirm' not like 'distinct:%' then raise exception 'missing duplicate warning'; end if;
  begin
    perform public.confirm_receipt(101,token,true);
    raise exception 'bad lot accepted';
  exception when raise_exception then
    if sqlerrm='bad lot accepted' then raise; end if;
  end;
  if (public.week_stock(101,'2026-01-05')->>'spentOre')::int<>2500 then raise exception 'partial purchase'; end if;
  token:=public.stage_receipt(101,'combined','2026-01-04',lots||'[{"id":"1","ingredient":"beans","amount":300,"unit":"g","location":"pantry","confidence":"confirmed","opened":false,"priority":1}]',4000);
  if public.confirm_receipt(101,token)->>'confirm' not like 'reconcile:%' then raise exception 'missing manual match'; end if;
  perform public.confirm_receipt(101,token,false,true);
  if (public.week_stock(101,'2026-01-05')->>'spentOre')::int<>4000 or
    jsonb_array_length(public.week_stock(101,'2026-01-05')->'stock')<>2 then raise exception 'duplicate manual stock'; end if;
  perform public.confirm_receipt(101,token,false,true);
  if (public.week_stock(101,'2026-01-05')->>'spentOre')::int<>4000 then raise exception 'duplicate reconciliation'; end if;
end $$;
rollback;
