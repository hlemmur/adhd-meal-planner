# ADHD Meal Planner

An ADHD-aware Telegram meal planner for one private pilot in Sweden. The MVP
targets ICA Kvantum BEA, fresh varied meals, calculated maintenance nutrition and
a grocery cart aiming at 80% of a strict weekly maximum.

**Current state:** RCD-152 provides private Telegram ingress, queued replies and
profile lifecycle commands. RCD-156 adds BEA price observations. RCD-159 supplies
nutrition targets and ingredient calculations. RCD-165 adds timezone-aware
scheduled delivery, inventory review and `/inventory`. RCD-168 adds offline eval
scoring and an explicit quota-bounded live runner. There is no runtime mock
mode and no fabricated live data.

## Single-day planning

Use `planDay` with a unique run ID, a validated profile, a resolved ingredient
catalogue and the Gemini generator. The run ID must identify a single profile
and catalogue snapshot. The database checkpoints attempts and validated meals.
Profile changes invalidate saved runs. A quota error defers the run. The model
receives calculated targets and food constraints instead of body measurements.

Run `npm run smoke:day` explicitly with a free-quota Flash model and Gemini key
in the ignored environment. The smoke check uses synthetic targets and live
food records. Run `tests/day.sql` against a migrated disposable local database
to verify checkpoint conflicts and profile invalidation.

## Nutrition inputs

Use explicit daily targets when available. Otherwise the Mifflin–St Jeor estimate
uses weight in kg, height in cm, age in years and the profile's activity factor.
Suggested planning factors are 1.2 for sedentary, 1.375 for light, 1.55 for moderate,
1.725 for very active and 1.9 for exceptionally active routines. These are rough
estimates. The default split is 20% protein, 30% fat and 50% carbohydrate.
Meal allocations are fractions of the day and must sum to one including snacks.

Run `npm run smoke:nutrition` to verify versioned records for oil and two rice
preparations. Source: [Livsmedelsverkets Livsmedelsdatabas](https://www.livsmedelsverket.se/en/about-us/open-data/food-composition-data/),
version date recorded on each food. Use an exact product label for the selected
EAN when available. Otherwise match the database number and Swedish name.
Quantities use edible weight. For volume conversions provide grams per ml.
For raw-to-cooked conversion provide the documented cooked weight divided by
raw weight. Missing conversions or conflicting records stop calculation.

## BEA price evidence

Run `npm run smoke:bea` for a read-only check of [BEA's public offers](https://www.ica.se/erbjudanden/ica-kvantum-bea-livsmedel-1003686/).
The authenticated `bea-refresh` function takes a POST with the internal job secret
and saves observations. The source is public, requires no login and exposes
weekly offers. ICA's robots file does not exclude this page for general clients.
The adapter checks the store name and ID, reads only the weekly offers array and
never executes scripts. Refresh before publishing a plan.

The sample returned 18 supported food offers, 16 with a single regular price.
Stock was unknown for all 18. The feed covers promotions, with no full catalogue,
personal offers or reliable shelf availability. Ambiguous packs, price ranges
for regular pricing, unrecognised restrictions and complex promotions cannot
support a definitive cart price. Match exact products before using a group offer.
Prices expire after 24 hours. Historical estimates use the highest regular price
for the same pack and channel in the last 30 days plus 10%, with the basis retained.
This buffer is a planning assumption. A line with no usable evidence blocks approval.

For staples, an operator can use `npm run bea:import` with an ignored `.bea.json`
array of verified BEA observations. Each record requires a numeric barcode string
(`ean`), `name`, `brand`, `category`, `packSize`, `unit` (g or ml), `channel`
(store or online), `regularOre` in öre, ISO `observedAt`, ICA `source` URL and
short `evidence` description. Keep personal information out of evidence.
For a verified in-store estimate, replace `regularOre` with one of these fields.

- `receipt` contains `amount`, `unit` and `undiscountedOre` for a confirmed line
  with an exact number of the target packs.
- `comparable` contains the other product's `ean`, `packSize`, `unit`, `regularOre`,
  `productType` and `quality`. Set `sameTypeAndQuality` to true only after checking
  both products. Use the same unit for both packs.

The planner normalises indirect prices to the target pack and adds 10% when
direct evidence is unavailable. It retries the offer page three times in total
and uses regular evidence if the page stays unavailable. Run `tests/bea.sql`
and `tests/price_history.sql` on a migrated local stack to check imports and access.

For a BEA shelf-price observation from [Matkollen](https://matkollen.nu/butik/ica/ica-kvantum-bea-livsmedel-1003686),
match the exact product, brand and pack to the published ICA label. Include
the specific Matkollen product URL as `source`, the BEA listing URL as `store`,
the canonical ICA product URL as `label` and the time of observation. Only
use an unconditional store price, with the original amount in `regularOre`.
The planner applies the existing 10% estimate margin and 30-day expiry and
links each such price in the shopping list.

## Architecture and references

- TypeScript in Supabase Edge Functions (Deno); PostgreSQL stores durable state.
- Supabase Cron dispatches due work; Queues provide persistent planning/delivery tasks.
- The planned `@google/genai` adapter calls a pinned stable Gemini Flash model with
  verified free quota. The application validates nutrition and budget independently.
- [Canonical specification](docs/mvp-spec.md), [historical tasks](docs/implementation-tasks.md),
  [original full plan](MVP_PLAN.md), [Linear parent RCD-150](https://linear.app/radical-creation/issue/RCD-150/mvp-adhd-aware-telegram-meal-planner).

## Private pilot setup

After applying the migration, set the private numeric Telegram user ID in
`PILOT_CHAT_ID` in the operator's ignored `.env` and the function secrets.
Copy `.pilot.json.example` to ignored `.pilot.json` and replace the synthetic values
with the private pilot profile. The schema is in [profile.ts](supabase/functions/_shared/profile.ts). Run
`npm run pilot:provision` with the correct project URL and server key. Repeat to
update the profile. A different chat cannot replace an existing pilot.
Copy `.catalog.json.example` to ignored `.catalog.json` and replace the synthetic
rows with verified nutrition records and BEA pack prices. Run `npm run catalog:import`
before the first Sunday proposal.

The master catalog takes precedence over older week snapshots for new planning
and receipt matching. Keep a stable ingredient ID across imports. Include
verified allergens in `allergens` or `tags`. A nutrition record may omit its
pack while the price is unknown. An exact `ean` can link it to a verified BEA
pack later. Only confirmed usable stock can cover a need without a price.
The service-role function `pending_ingredients` lists confirmed purchases still
missing a matching catalog ID and unit. Review these privately before importing
the updated catalog. Use the existing purchase ID to retain the stock history.

Set `proteinGroup` per product to identify comparable sources of protein. Groups
rotate by protein contribution across adjacent days. Set `rotateProtein` to false
for supporting staples. The planner uses the supplied nutrition and pack evidence
and supports other store data through the same input contract. The pilot adapter
and provisioning remain ICA BEA specific.

Point Telegram at `/functions/v1/telegram` with the configured webhook secret.
Invoke `/functions/v1/telegram-worker` by POST with the separate
`x-job-secret` header for each queued update. The worker sends one reply per
call, then claims one due scheduled delivery. Cron invokes that worker every
minute through `dispatch_worker` after Vault has `consumer_function_url` and
`internal_job_secret`. A failed send leaves the job available for retry after
60 seconds. A network timeout after delivery may result in a repeated message.
Sunday planning and meal swaps use the saved catalogue, current confirmed stock
and reviewed [published recipes](supabase/functions/_shared/ica-recipes.ts). Each
recipe's source page and original image must be accessible. If the ingredient
mapping or publisher's record changes, the planner skips that dish. An incomplete
week stays pending. The legacy model evaluation measures the earlier planner. Pause
stops generation and delivery. Resume schedules future events only.

To run the database test on a fresh local Supabase stack, run
`psql -h 127.0.0.1 -p 54322 -U postgres -v ON_ERROR_STOP=1 -f tests/pilot.sql`
against a disposable database before applying the migration. The test rolls back.

```text
supabase/functions/health/       Public liveness handler + runtime entry point
supabase/functions/_shared/      Operation-specific configuration validation
supabase/migrations/             Future schema migrations
scripts/                        Config check and localhost-only smoke probe
tests/                          Deterministic code tests
evals/                          Future explicit live model evals (CAR-168/169)
docs/                           Product spec and implementation requirements
```

## Prerequisites and checks

Install Node.js 22 or newer, npm, and Docker Desktop (or a compatible local Docker
daemon). The lockfile installs project-local **Deno 2.9.6** and **Supabase CLI 3.0.0**;
no global CLI installation is needed. Check versions on upgrade against Supabase's
supported Edge Runtime. Install downloads require network access once.

```sh
npm ci
npm run check
npm run config:check -- health
```

`check` runs formatting, lint, TypeScript checking and deterministic tests. It
requires neither external credentials, Docker nor integration network access.
Run `npm run eval` for the offline fixture suite. Run `npm run eval:live` only
with a pinned free-quota Flash model; missing credentials or quota is a non-pass.
Hosted deploy, backup and recovery steps are in [docs/runbook.md](docs/runbook.md).
Ordinary checks never deploy or migrate hosted resources.
Tests use fixtures/mock boundaries only where necessary. Deno tests have no
network, environment or filesystem permissions by default.

Other commands: `npm run format`, `npm run lint`, `npm run typecheck`, `npm test`.
GitHub Actions runs the same gate on PRs and pushes to `main`, without secrets.

## Run real local Supabase

Start Docker, then in one terminal:

```sh
npm run local:start
npm run local:serve
```

The initial start downloads Supabase images and creates local database volumes.
`local:serve` remains running with hot reload. In another terminal:

```sh
npm run smoke:local
curl --fail http://127.0.0.1:54321/functions/v1/health
```

Expected JSON: `{"status":"ok","service":"adhd-meal-planner"}`. This endpoint is
public and reports liveness only, not database/Telegram/Gemini readiness. Its
`verify_jwt=false` setting applies only to health; future ingress validates the
Telegram secret separately. No integration credentials are needed for this probe.

The local configuration disables Studio, Realtime, Storage, SMTP and analytics,
which this Telegram MVP does not consume, to reduce Docker memory use. PostgreSQL,
the API gateway, Auth and Edge Functions remain real services. Enable additional
services explicitly in `supabase/config.toml` only when a task needs them.
Inspect local credentials with `npm run supabase -- status` and keep its output private. Stop function serve
with Ctrl+C and stop containers with `npm run local:stop`. Local volumes persist;
do not use destructive database-reset flags to work around unrelated failures.

If ports 54321–54322 are occupied by another project, stop only the conflicting
stack you own or update this project's port configuration and fixed smoke target.
If startup fails, inspect Docker and container health rather than ignoring checks.

## Environment configuration

```sh
cp .env.example .env
npm run config:check -- planning
```

Fill the private `.env` for the operation being used. The example deliberately
leaves secrets/model/hosted identifiers empty. `config:check` loads `.env`, validates
only the selected operation, makes no external requests and reports names/fixed
reasons without echoing values. Passing the check is not authentication, quota
verification or proof of integration readiness.

| Variable                    | Scope / consumer                           | Source / handling                                                             |
| --------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------- |
| `SUPABASE_URL`              | Webhook, planning, scheduler               | Non-secret local status URL or hosted API settings; injected into functions   |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only database access                | Secret from local status / hosted API settings; never give to clients         |
| `TELEGRAM_BOT_TOKEN`        | Webhook, scheduler, registration           | Secret from Telegram `@BotFather`                                             |
| `TELEGRAM_WEBHOOK_SECRET`   | Webhook / registration                     | Independently generated secret for Telegram webhook authentication            |
| `TELEGRAM_WEBHOOK_URL`      | Registration tooling                       | Non-secret public HTTPS function URL; not needed for local health             |
| `GEMINI_API_KEY`            | Planning / explicit live evals             | Secret from Google AI Studio, using a free-quota project                      |
| `GEMINI_MODEL`              | Planning / explicit live evals             | Explicit stable Flash model ID; confirm project availability/free quota first |
| `INTERNAL_JOB_SECRET`       | Scheduler / consumers                      | Separate generated secret, also stored in Vault for scheduled invocations     |
| `DEFAULT_TIMEZONE`          | Future onboarding default                  | Non-secret `Europe/Stockholm`; saved user choice takes precedence             |
| `LOG_LEVEL`                 | Future runtime logging                     | Non-secret `info`; never log secret values or personal payloads               |
| `SUPABASE_PROJECT_REF`      | Hosted deployment tooling only             | Non-secret dashboard project reference                                        |
| `SUPABASE_ACCESS_TOKEN`     | Hosted CLI authentication only             | Secret from Supabase account access-token settings                            |
| `SUPABASE_DB_PASSWORD`      | Hosted DB operations if required           | Secret project database password                                              |
| `DATABASE_URL`              | Direct SQL / export / restore tooling only | Secret connection string from project Connect settings                        |
| `EVAL_MAX_MODEL_CALLS`      | Explicit live eval runner                  | Non-secret bound; ordinary CI never calls the model                           |
| `EVAL_CONCURRENCY`          | Explicit live eval runner                  | Non-secret bound 1 unless raised for a live run                               |

Available validator operations: `health`, `webhook`, `webhook-registration`,
`planning`, `scheduler`, `eval`, `deploy`, `backup`. Optional deployment/database
fields are not required to run tests or local health. Validate a pinned model ID
without `latest`/preview aliases; free quota must still be checked manually in AI Studio.
No ICA API key is invented before its actual access method is established in CAR-156.

### Loading function secrets safely

The root `.env` is for the config CLI/tooling; it is not automatically a hosted
function secret store. The Supabase local CLI normally reads
`supabase/functions/.env`; an explicit `--env-file` selects another file. For
future real functions, create an ignored `.env.functions` containing **only custom
function secrets** needed by those functions, then:

```sh
npm run supabase -- functions serve --env-file .env.functions
```

Do not copy `SUPABASE_*` values into custom secret commands. Supabase reserves
that prefix and injects platform values such as `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` itself. Local status values are not hosted credentials.

Real `.env` files at any depth, logs, generated eval results and backups are
ignored; `.env.example` is tracked. Do not place actual credentials in shell
arguments, issue descriptions or public CI logs.

### Hosted setup (later deployment task; not run by checks)

Use an existing authorised free EU-region project. After privately supplying the
tooling credentials and reviewing the target, the operator can link and apply
custom function secrets:

```sh
npm run supabase -- link --project-ref YOUR_PROJECT_REF
npm run supabase -- secrets set --env-file .env.functions --project-ref YOUR_PROJECT_REF
```

The file must contain no reserved `SUPABASE_*` names. Do not deploy, apply hosted
migrations or register the Telegram webhook automatically from install/tests.
Operational deployment/queues/cron are CAR-171; Telegram registration is CAR-152.

When scheduler authentication is implemented, store its function URL and
`INTERNAL_JOB_SECRET` in Supabase Vault via the authenticated dashboard or a
private operator session. Use placeholders in committed SQL, for example:

```sql
-- Operator template only; never commit the populated statements.
select vault.create_secret('<PRIVATE_INTERNAL_SECRET>', 'internal_job_secret');
select vault.create_secret('<CONSUMER_FUNCTION_URL>', 'consumer_function_url');
```

Cron should read those values from Vault and invoke the consumer with the
expected authentication header. Never grant client access to decrypted Vault
secrets. The function must validate the secret before processing jobs. Task #0
does not create Vault records or schedules.

## Free-tier limits and next work

No paid fallback or model alias is enabled. Free quotas change: recheck
[Supabase limits](https://supabase.com/docs/guides/functions/limits) and
[Gemini quota/pricing](https://ai.google.dev/gemini-api/docs/pricing) before launch.
The approved design budgets for 2 seconds active CPU per function request and a
150-second free worker lifetime; long work uses persisted stages, not detached
promises. Free projects may pause after inactivity and automatic database backups
are not included. CAR-170 covers retention, private exports and restore drills.
Reminders cannot promise uninterrupted service while a free project is paused.

CAR-152 implements Telegram ingress; CAR-156 establishes actual BEA data access.
Missing retailer facts remain explicit; price estimates do not guarantee checkout
prices or stock. Live evals in CAR-168/169 remain opt-in, quota-bounded and use
synthetic profiles; ordinary CI never calls the model.

## Contributing

Read [AGENTS.md](AGENTS.md) and the live Linear issue. One task per branch/PR,
behaviour-first TDD, scoped validation and descriptive commits. External approval
of the current head and green required checks are mandatory before merge.

Technical references: [local Supabase](https://supabase.com/docs/guides/local-development),
[function environment](https://supabase.com/docs/guides/functions/secrets),
[Deno](https://docs.deno.com/runtime/),
[official Gemini SDK](https://ai.google.dev/gemini-api/docs/libraries).
