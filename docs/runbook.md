# Pilot runbook

Ordinary tests never deploy, migrate hosted resources or load secrets.

## Local recovery drill

1. Start local Supabase with `npm run local:start`.
2. Apply migrations.
3. Run `tests/schedule.sql` and `tests/recovery.sql` against the disposable local database.
4. Confirm pause stops delivery and resume schedules only future events.

## Hosted deploy

Use one authorised Supabase Free project in an EU region.

```sh
npm run config:check -- deploy
npm run supabase -- link --project-ref YOUR_PROJECT_REF
npm run supabase -- db push
npm run supabase -- functions deploy telegram --no-verify-jwt
npm run supabase -- functions deploy telegram-worker --no-verify-jwt
npm run supabase -- functions deploy bea-refresh --no-verify-jwt
npm run supabase -- functions deploy health --no-verify-jwt
npm run supabase -- secrets set --env-file .env.functions
```

Store `consumer_function_url` and `internal_job_secret` in Vault. Cron calls `dispatch_worker` every minute.

Check `cron.job` for the active `meal-planner-worker` and `meal-planner-retention`
jobs. The latter runs at 03:15 in the Cron timezone. It retains the last 30 days
of observations, finished deliveries, completed inbox entries, queue archives
and run details for these two jobs. Check `cron.job_run_details` for failures.
Pending requests, unfinished deliveries and meal history survive cleanup.

## Private exports and recovery

Schedule `npm run backup` daily from the repository root on the operator's
computer with the local `.env`, linked project and PostgreSQL client available.
Alternatively run `npm run backup -- --docker` with Docker running and the
local Supabase PostgreSQL 17 image available. The job checks the project
reference and exports the public application and queue schemas. Keep the
directory private and encrypted. Verify the newest export before rotating
older copies. The export can include personal data and private queue payloads.

For a restore drill, use a throwaway PostgreSQL instance with networking
disabled. Load the matching application schema, then load the dump's
`COPY public.pilot` block first, followed by the other application tables
and public sequence values. The dump's alphabetical order can violate foreign
keys on a migrated schema. Compare each restored table's row count with its
source block and check for orphaned deliveries. Destroy the drill instance
after verification. This checks application data recovery. For a full
recovery, also verify queue state and configure Vault and Cron separately
before enabling dispatch. Reconcile pending work against completed deliveries
before resuming.

## Failed tasks and rollback

- Inspect unfinished `deliveries` and queued Telegram updates. Retry by invoking `telegram-worker` with `x-job-secret`.
- Pause with `/pause` before a rollback.
- Restore the latest private dump from `backups/` into a disposable database first.
- Free projects may pause after inactivity. After restore, suppress stale meal reminders and resume future events only.

## Logs

Operational logs may include task name, state and queue age. Do not log chat IDs, receipts, profile values or message text.
