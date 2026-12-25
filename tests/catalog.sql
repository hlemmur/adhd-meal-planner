begin;
insert into public.pilot(chat_id, profile) values (
  101,
  '{"store":"BEA","exclusions":[],"preferences":[],"equipment":["stove"],"cookingMinutes":25,"budgetSek":500,"timezone":"UTC","schedule":{"sunday":"10:00","thursday":"11:00","morning":"09:00","lunch":"13:00","dinner":"19:00"}}'
);
do $$
begin
  if public.latest_catalog(101) is not null then raise exception 'empty catalog'; end if;
  perform public.save_catalog(101, '[{"id":"rice"}]');
  if public.latest_catalog(101)->0->>'id' is distinct from 'rice' then
    raise exception 'imported catalog';
  end if;
  perform public.propose_week(
    101,
    '{"start":"2026-12-28","cart":[],"meals":[]}',
    '[{"id":"beans"}]',
    (public.week_stock(101, '2026-12-28')->>'revision')::bigint
  );
  if public.latest_catalog(101)->0->>'id' is distinct from 'beans' then
    raise exception 'week catalog preferred';
  end if;
end $$;
rollback;
