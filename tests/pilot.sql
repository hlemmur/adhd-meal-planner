begin;
\i supabase/migrations/20261108000100_pilot.sql
set local role service_role;
do $$
declare
  job jsonb;
  token text;
begin
  if has_function_privilege('anon','public.claim_update()','execute') then raise exception 'public access'; end if;
  perform public.provision_pilot(101, '{"store":"BEA"}');
  perform public.enqueue_update(1,101,'{"text":"/start"}');
  perform public.enqueue_update(1,101,'{"text":"/start"}');
  job := public.claim_update();
  if job->>'text' is distinct from 'Welcome. Your profile is ready. Use /pause to pause reminders.' then raise exception 'start failed'; end if;
  if public.claim_update() is not null then raise exception 'duplicate response'; end if;
  perform public.finish_update(1,(job->>'lease')::uuid);
  perform public.enqueue_update(1,101,'{"text":"/start"}');
  if public.claim_update() is not null then raise exception 'replayed completed job'; end if;
  perform public.enqueue_update(2,101,'{"text":"/pause"}');
  perform public.claim_update();
  if public.scheduling_enabled() then raise exception 'pause failed'; end if;
  perform public.enqueue_update(3,101,'{"text":"/resume"}');
  perform public.claim_update();
  if not public.scheduling_enabled() then raise exception 'resume failed'; end if;
  perform public.enqueue_update(4,101,'{"text":"/delete_me"}');
  job := public.claim_update();
  token := job->>'confirm';
  if token is null or not public.scheduling_enabled() then raise exception 'confirmation missing'; end if;
  perform public.enqueue_update(5,101,jsonb_build_object('data',token));
  perform public.enqueue_update(6,101,'{"text":"private"}');
  job := public.claim_update();
  if job->>'text' is distinct from 'Your profile and stored data have been deleted.' or public.scheduling_enabled() or public.claim_update() is not null then raise exception 'deletion failed'; end if;
end $$;
reset role;
do $$ begin
  if exists(select from public.telegram_inbox) or exists(select from public.pilot) or exists(select from pgmq.q_telegram) then raise exception 'personal data retained'; end if;
end $$;
rollback;
