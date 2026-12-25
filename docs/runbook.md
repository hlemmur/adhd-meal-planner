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

## Failed tasks and rollback

- Inspect unfinished `deliveries` and queued Telegram updates. Retry by invoking `telegram-worker` with `x-job-secret`.
- Pause with `/pause` before a rollback.
- Restore the latest private dump from `backups/` into a disposable database first.
- Free projects may pause after inactivity. After restore, suppress stale meal reminders and resume future events only.

## Logs

Operational logs may include task name, state and queue age. Do not log chat IDs, receipts, profile values or message text.
