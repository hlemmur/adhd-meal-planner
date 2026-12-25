begin;
set local role service_role;
do $$
begin
  perform public.provision_pilot(101,'{"store":"BEA"}');
  perform public.save_day(101,'test',0,'{"attempt":1}');
  if (public.load_day(101,'test')->>'attempt')::int <> 1 then raise exception 'missing checkpoint'; end if;
  begin
    perform public.save_day(101,'test',0,'{"attempt":1}');
    raise exception 'stale write accepted';
  exception when serialization_failure then null;
  end;
  perform public.provision_pilot(101,'{"store":"BEA","changed":true}');
  if public.load_day(101,'test') is not null then raise exception 'stale profile'; end if;
end $$;
rollback;
