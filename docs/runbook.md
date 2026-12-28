# Pilot runbook

Ordinary tests never deploy, migrate hosted resources or load secrets.

## Pilot acceptance

Run `npm run check` and `npm run eval`. Inspect the ignored
`evals/results/offline.json` for 20 day cases, two runs of each of five
weekly fixtures, the negative controls and receipt checks. The duplicate
offline runs replay fixed inputs. Only the explicit live runner requests
independent model outputs.

Check each published proposal's meal, day and week deviations, exceptions,
discovery counts, protein groups, cart total, remaining budget, price evidence
and stock flags. The delivery field records rendered messages. Use
`node_modules/.bin/deno test tests/eval_live_test.ts` to exercise interrupted
Sunday sends and 21 daily events at the mocked Telegram boundary. The test
prints peak process CPU and elapsed milliseconds for synthetic generation.

Run `npm run smoke:bea` separately to verify current supported offers and
unknown stock. Validate the private profile and master catalog before launch.
Check that a usable pack or confirmed stock covers each required ingredient.

## Live evaluation

Confirm the pinned Flash model and remaining free calls or approved paid allowance. Set
`EVAL_CONCURRENCY=1` and an explicit `EVAL_MAX_MODEL_CALLS` within the verified
allowance. A fresh run needs at least 23 calls. Repairs may require more.
Run `npm run config:check -- eval`, then `npm run eval:live` only with approval.
Consult [the eval guide](../evals/README.md) before resuming or replacing
a run. The cap applies to each invocation. Recheck remaining quota before
resuming. A pending batch cannot pass.

Inspect `evals/results/latest.json` for `hardPass`, `feasibleRate` of at least
0.8 and the model, prompt version, call count and timings. Each completed
generation records local process CPU and elapsed time, including provider
wait, for that attempt. Compare with 2,000 ms CPU and 150,000 ms lifetime.
These measurements exclude hosted startup, database access and Telegram
delivery. Check the actual Edge Function timings separately.

Have a human review one or two complete days using the [rubric](../evals/human-review.md).
Record scores privately under the matching run ID and run `npm run eval:review -- --sample`.
The review revalidates the saved recipes and requires an average of at least
four in each dimension. Keep the report and scores private.

## Local recovery drill

1. Start local Supabase with `npm run local:start`.
2. Apply migrations.
3. Run `tests/schedule.sql`, `tests/sunday_recovery.sql` and `tests/recovery.sql` against the disposable local database.
4. Confirm pause stops delivery and resume schedules only future events.

## Hosted deploy

Use one authorised Supabase Free project in an EU region.
Check the linked reference against the private configuration. Before applying
pending migrations, verify a private backup, pause delivery and review the
pending migration list. Confirm that the deployed worker and schema match the
same revision before resuming.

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

Verify the hosted health response, active functions and migration versions.
Confirm the Telegram webhook and both Cron jobs. In the authorised pilot chat,
verify a scheduled Sunday proposal and shopping list, accept the week and
check the morning recipes, lunch and dinner reminders and Thursday inventory
approval. Confirm that duplicate events do not resend messages. Record only
counts, timings and outcomes. Keep private profile values and messages out of
the repository. Mark acceptance complete only after the actual delivery and
human review pass.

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
