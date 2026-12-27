create or replace function public.meal_history(p_chat bigint,p_start date) returns jsonb
language sql stable security definer set search_path='' as $$
  with logged as (
    select *,coalesce(actual,recipe) as served_recipe
    from public.meal_log where chat_id=p_chat and served<=p_start+6
  ), recent as (
    select * from logged where served>=p_start-28
  )
  select jsonb_build_object(
    'history',coalesce((select jsonb_agg(served_recipe order by served,slot)
      from recent where status='done'),'[]'),
    'feedback',coalesce((select jsonb_agg(jsonb_build_object('title',served_recipe->>'title',
      'liked',liked,'comment',comment) order by served,slot)
      from recent where liked or comment is not null),'[]'),
    'completed',coalesce((select jsonb_agg(jsonb_build_object('date',served,'meal',slot))
      from recent where status in ('done','skip')),'[]'),
    'events',coalesce((select jsonb_agg(jsonb_build_object('date',served,'slot',slot,
      'status',status,'recipe',served_recipe,'disliked',not liked and coalesce(comment ~* '^[^ ]+ disliked ',false))
      order by served,slot) from logged where status in ('done','skip') or liked or comment is not null),'[]'),
    'previousDay',coalesce((
      select jsonb_agg(coalesce(m.actual,meal) order by position)
      from public.week_plans w
      cross join lateral jsonb_array_elements(w.plan->'meals'->6) with ordinality as x(meal,position)
      left join logged m on m.served=p_start-1 and m.slot=meal->>'meal'
      where w.chat_id=p_chat and w.start_date=p_start-7 and w.status='accepted'
        and m.status is distinct from 'skip'
    ),'[]')
  );
$$;
