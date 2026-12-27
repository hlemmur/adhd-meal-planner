-- Keep the full 30-day pricing window and leave active requests and leases alone.
select cron.schedule(
  'meal-planner-retention',
  '15 3 * * *',
  $job$
    select public.retain_history(current_date - 30);
    delete from pgmq.a_telegram where archived_at < current_date - 30;
    delete from public.telegram_inbox
      where received_at < current_date - 30
        and queue_id is null and lease is null and payload is null and reply is null;
    delete from cron.job_run_details
      where end_time < current_date - 30
        and jobid in (
          select jobid from cron.job
          where jobname in ('meal-planner-worker', 'meal-planner-retention')
        );
  $job$
);
