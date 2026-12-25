create function public.retain_history(p_before date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  observations int;
  deliveries int;
begin
  delete from public.bea_observations where observed_at < p_before;
  get diagnostics observations = row_count;
  delete from public.deliveries where local_day < p_before and finished;
  get diagnostics deliveries = row_count;
  return jsonb_build_object('observations', observations, 'deliveries', deliveries);
end $$;
revoke execute on function public.retain_history(date) from public,anon,authenticated;
grant execute on function public.retain_history(date) to service_role;
