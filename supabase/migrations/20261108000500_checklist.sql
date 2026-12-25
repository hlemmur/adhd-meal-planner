create table public.week_plans (
  version bigint generated always as identity primary key,
  chat_id bigint references public.pilot(chat_id) on delete cascade,
  start_date date not null,
  plan jsonb not null,
  catalog jsonb not null,
  stock_revision bigint not null,
  checked jsonb not null default '[]',
  status text not null default 'proposed' check(status in ('proposed','accepted','superseded'))
);
alter table public.week_plans enable row level security;
revoke all on public.week_plans from public,anon,authenticated;
create unique index week_current on public.week_plans(chat_id,start_date,status) where status<>'superseded';
create function public.pilot_profile(p_chat bigint) returns jsonb language sql stable security definer set search_path='' as $$
  select profile from public.pilot where chat_id=p_chat;
$$;
revoke execute on function public.pilot_profile(bigint) from public,anon,authenticated;
grant execute on function public.pilot_profile(bigint) to service_role;
create function public.propose_week(p_chat bigint,p_plan jsonb,p_catalog jsonb,p_revision bigint,p_previous bigint default null)
returns bigint language plpgsql security definer set search_path='' as $$
declare v bigint; start_day date := (p_plan->>'start')::date;
begin
  perform 1 from public.pilot where chat_id=p_chat for update;
  if not found or p_revision is distinct from (public.week_stock(p_chat,start_day)->>'revision')::bigint then raise serialization_failure; end if;
  if p_previous is not null and not exists(select from public.week_plans where chat_id=p_chat and version=p_previous and status<>'superseded' and start_date=start_day) then raise serialization_failure; end if;
  update public.week_plans set status='superseded' where chat_id=p_chat and start_date=start_day and status='proposed';
  insert into public.week_plans(chat_id,start_date,plan,catalog,stock_revision)
    values(p_chat,start_day,p_plan,p_catalog,p_revision) returning version into v;
  return v;
end $$;
create function public.week_action(p_chat bigint,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  w public.week_plans;
  today date;
  view_name text;
  item text;
  stale jsonb:='{"text":"This plan has changed. Open /week."}';
begin
  select (now() at time zone (profile->>'timezone'))::date into today from public.pilot where chat_id=p_chat for update;
  if p_action in ('/today','/week','/shopping','/start') then
    select * into w from public.week_plans where chat_id=p_chat and status<>'superseded'
      and (p_action<>'/today' or (status='accepted' and today between start_date and start_date+6))
      order by case when p_action='/shopping' then 0 when status='accepted' and today between start_date and start_date+6 then 1
      when status='accepted' then 2 else 3 end, start_date desc,version desc limit 1;
    if not found then return '{"text":"No active meals yet. Open /week to review your plan."}'; end if;
    view_name:=case when p_action='/shopping' then 'shopping' when w.status='proposed' then 'proposal'
      when p_action='/today' or (p_action='/start' and today between w.start_date and w.start_date+6) then 'today' else 'week' end;
  elsif p_action ~ '^(accept|change|collect:[0-9]{1,4}:[01]|change:[0-6]:[0-3]):[0-9]{1,18}$' then
    select * into w from public.week_plans where chat_id=p_chat and version=split_part(p_action,':',array_length(string_to_array(p_action,':'),1))::bigint and status<>'superseded';
    if not found then return stale; end if;
    if p_action like 'accept:%' then
      if w.status='proposed' then
        if w.stock_revision<>(public.week_stock(p_chat,w.start_date)->>'revision')::bigint then return stale; end if;
        update public.week_plans set status='superseded' where chat_id=p_chat and start_date=w.start_date and status='accepted';
        update public.week_plans set status='accepted' where version=w.version;
      end if;
      return '{"text":"Week accepted. Open /shopping for your checklist."}';
    elsif p_action like 'collect:%' then
      item:=w.plan->'cart'->(split_part(p_action,':',2)::int)->>'id';
      if item is null then return stale; end if;
      w.checked:=w.checked-item;
      if split_part(p_action,':',3)='1' then w.checked:=w.checked||jsonb_build_array(item); end if;
      update public.week_plans set checked=w.checked where version=w.version;
      view_name:='shopping';
    else
      view_name:=case when p_action like 'change:%:%:%' then 'replace' else 'change' end;
    end if;
  else return stale;
  end if;
  return jsonb_build_object('view',view_name,'day',today-w.start_date,'action',p_action,'state',jsonb_build_object('version',w.version,'checked',w.checked,'catalog',w.catalog,'plan',w.plan));
end $$;
revoke execute on function public.propose_week(bigint,jsonb,jsonb,bigint,bigint),public.week_action(bigint,text) from public,anon,authenticated;
grant execute on function public.propose_week(bigint,jsonb,jsonb,bigint,bigint),public.week_action(bigint,text) to service_role;
