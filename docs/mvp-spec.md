# ADHD-aware Telegram Meal Planner — canonical MVP specification

Approved Supabase/free-tier plan with subsequent decisions applied. Historical full plan: [MVP_PLAN.md](../MVP_PLAN.md). Execution tracker: [CAR-150](https://linear.app/radical-creation/issue/CAR-150/mvp-adhd-aware-telegram-meal-planner). Historical task breakdown (predates the personal pilot and inventory changes): [implementation-tasks.md](implementation-tasks.md).

GitHub destination: public `hlemmur/adhd-meal-planner`. Task #0 preserves the original local plan commit.

## Summary

Build an English-language Telegram bot for one adult pilot using a privately configured profile.

Use **TypeScript, Supabase Free, and Gemini Flash’s free API quota**. Supabase hosts the application workflow, database, scheduled jobs, and queues; Google hosts the model. No continuously running server or paid infrastructure is required.

Launch with **ICA Kvantum BEA Livsmedel only**, maintenance nutrition goals, and fresh daily cooking. Prioritise delicious, varied meals with manageable preparation.

## Product behaviour

### Personal pilot

The operator provisions one adult profile and authorises one private Telegram chat. Reject other senders before processing messages or attachments. Start directly with the plan or the next useful action. Defer the onboarding quiz, profile editor and multi-user enrolment.

Keep the pilot's actual values in private storage. Use a typed profile for dietary rules, exclusions, preferences, equipment, cooking limits, nutrition targets, budget, store, timezone and schedules. Validate required fields before planning and report missing field names to the operator. Keep personal values, chat IDs, receipts and feedback out of the public repository, fixtures and logs. Use synthetic examples in tests.

Keep planning and scheduling parameterised by profile. A future onboarding flow can populate the same fields. For the pilot, accept corrections to inventory, purchases and meal feedback through chat. The operator manages profile changes privately. Support maintenance planning for adults outside pregnancy, breastfeeding and condition-specific nutrition.

### Schedule and plan acceptance

Use the profile's local timezone and handle daylight saving. The pilot schedule is:

| When           | Telegram delivery                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sunday         | Propose the following Monday–Sunday plan and grocery checklist. Check inventory and offers first. If supplies cover the week, explain that shopping can wait. |
| Thursday       | Send the current inventory for review and offer approval or corrections.                                                                                      |
| Daily at 09:00 | Send today's complete recipes, including breakfast.                                                                                                           |
| Daily at 13:00 | Remind the user to eat lunch and link to its recipe.                                                                                                          |
| Daily at 19:00 | Remind the user to eat dinner and link to its recipe.                                                                                                         |

Configure Sunday and Thursday send times privately. Sunday planning preserves the current Sunday meals. Offer **Use this week** and **Change a meal**. Only an accepted version drives daily messages. If no plan is active, offer to review the proposal instead of sending a stale reminder. Recheck future meals against confirmed changes and offer validated substitutions. Preserve completed meals and avoid automatic compensation for skips.

Support `/today`, `/week`, `/shopping`, `/inventory`, `/pause`, `/resume` and confirmed `/delete_me`. Pause stops scheduled generation and delivery. Resume schedules future events only. Deduplicate deliveries by profile, local date and event type. Suppress stale reminders after outages.

### Recipes and feedback

Send each recipe with a descriptive title, a reference photo when available, total elapsed time, estimated calories and protein, portions, a separate ingredient list with exact quantities including seasonings, oils and sauces, then 3–5 numbered steps with heat and timing. Include all ingredients named in the title. Preserve the full recipe if a photo fails.

Place **❤️ Like** and **✅ Done** side by side on every recipe. Keep **Start**, **Snooze**, **Swap** and **Skip** available for meal actions. Use inline buttons as the primary controls. Accept short replies such as “lunch done” or “liked the sauce”. Ask which meal only when ambiguous. Native reactions are optional for a future integration. Telegram requires explicit subscription and administrator status for reaction updates, and its standard reaction list lacks ✅. See the [Bot API](https://core.telegram.org/bots/api#update).

- **Like** records positive feedback independently of cooking. Learn from explicit comments about flavours, techniques, textures, ingredients and effort. Silence conveys no preference or completion.
- **Done** confirms preparation of the displayed portions. Apply any reported substitutions and actual quantities. Deduct ingredients once per meal occurrence across buttons, messages, reminders and retries. Show a short confirmation with a correction option.
- Record confirmed cooked leftovers separately. Eating a leftover reduces that stock without charging the original ingredients again. Corrections adjust the prior entry by the difference. Reject stale actions for superseded recipes and show the current version.
- Use feedback and confirmed meal history to choose future dishes. Preserve both Like and Done when used together.

### Inventory and reconciliation

Maintain a running inventory from confirmed starting stock, purchases, preparation, leftovers and corrections. Track ingredient, remaining quantity and unit, storage location, opened status, known opening and expiry dates, confirmed or estimated quantity and use priority. Link each change to its source. Apply inventory changes and their duplicate protection atomically.

Review usable stock before planning. Reserve quantities across the week to avoid double allocation. Proposals and reservations leave actual stock intact. Exclude depleted or unsafe items. Flag uncertain quantities and ask for confirmation before relying on them. Prioritise safe use of opened perishables and plan how to use or freeze the remainder. Never infer consumption or disposal from time alone.

On Thursday and on demand, send a compact inventory grouped by storage location. Highlight uncertain quantities, discrepancies, opened items and approaching expiry. Offer **Approve** and **Adjust**. Ask only about changed or uncertain items. Accept corrections such as “no milk left”. Apply them before further planning. If stock changed since the review was sent, refresh the affected entries before approval.

### Shopping checklist and receipts

Show planned total, remaining budget, a compact progress bar, collected count and running subtotal. Group rows by department. Each row has a toggle, item name, pack size or quantity, SEK price, price confidence and applicable offer dates. Strike through collected rows. Toggling changes collection state only. Flag incomplete totals and allow unchecking. Preserve the checklist across sessions.

Accept a receipt directly in the private chat as a Telegram photo, image document or PDF without a command. Download through Telegram and use Gemini Flash to extract store, date, items, quantities, prices, discounts, rewards and total into structured data. Check file type and size before processing. For oversized files, request a smaller copy within the [Bot API download limit](https://core.telegram.org/bots/api#getfile). For unreadable uploads, request a clearer image or accept a typed purchase summary.

Match purchases to planned items and substitutions. Separate additional food, treats, pantry replenishment and non-food spending. Reconcile line totals and discounts with the receipt total. Show actual food spending against the planned basket, explain differences and flag ambiguous lines or unallocated discounts. Ask only for necessary corrections, then offer **Confirm purchases**. Support manual confirmation without a receipt.

On confirmation, record actual food spending and add purchased stock together. Exclude non-food items from the food budget. Prevent repeated imports using receipt identity and transaction details, including resends as a different file. Flag possible matches for review. Reconcile a receipt against previously confirmed purchases instead of adding them again. If actual spending exceeds the ceiling, report it and block further proposed spending. Recalculate remaining needs before swaps.

Process uploads privately with minimal retention. Exclude payment and loyalty identifiers from stored records. Remove raw files after processing and keep only the purchase details needed for reconciliation. Never publish receipt images, extracted personal data or download URLs.

## Planning rules

### Nutrition

Use privately configured maintenance targets for the pilot. Support calculation from profile inputs using Mifflin–St Jeor and documented activity multipliers when explicit targets are absent. Apply profile-specific meal allocations, including any planned snack share, before using defaults.

Defaults:

- Maintenance calories.
- Protein/fat/carbohydrate allocation: **20% / 30% / 50%** of energy.
- Breakfast/lunch/dinner allocation: **25% / 35% / 40%**.
- Daily calories and each macro: **±10%** tolerance.
- Each meal’s calories and macros: **±15%** of its allocation.

Use product nutrition labels where available, otherwise matched Livsmedelsverket records. Record provenance and distinguish raw, cooked, and edible quantities. Include oils, sauces, toppings, and planned drinks.

Recalculate and validate after every portion, recipe, ingredient, or profile change. Unresolved nutrition data prevents approval. Present all nutritional values as estimates.

### Taste, effort, and variety

- Default cooking-time limit: 25 minutes, overridden by the profile. Enforce total elapsed time including prep, preheating, cooking and assembly.
- No identical meals within the week.
- Target at least four preferred cuisine families weekly, where preferences permit.
- Rotate main ingredients across consecutive meals and main proteins across consecutive days. Vary methods, textures and flavours. Prefer seasonal ingredients where practical.
- Lunch and dinner normally combine a main component, vegetables, and a sauce/dressing or contrasting garnish.
- Use three to five concise recipe steps with clear timings.
- Reuse ingredients across distinct dishes; do not impose the plugin’s ten-ingredient limit.
- Daily fresh cooking is the default; batch cooking and repeated leftovers are optional.
- Use four-week meal history to discourage recent repeats.
- Offer a validated low-energy alternative when requested.

### Budget and BEA data

- Target the cart at **80% or less** of the weekly maximum.
- Try cheaper compliant alternatives first. If necessary, automatically use the remaining margin, clearly showing this.
- Never approve a calculated cart above the absolute maximum.
- Cost full purchasable packs, including pantry replenishment.
- Subtract confirmed usable inventory from shopping needs. Include actual spending for the planning week when checking additional purchases. Associate Sunday purchases with the upcoming plan once.
- Apply offers only when quantity, membership, channel, purchase-limit, and validity conditions are met.
- Keep physical-store and online prices separate.

Store each observation’s source, store, timestamp, pack size, price basis, offer validity, and availability status.

Refresh before weekly publication. Treat observations older than 24 hours as stale unless explicit validity supports reuse. Missing prices use traceable conservative estimates, clearly labelled; Gemini never supplies retailer prices.

Availability is **available**, **unavailable**, or **unknown**. An advertised offer does not prove stock.

The pilot provides a **budget-checked estimated cart**, not guaranteed checkout prices or stock. If no compliant plan fits the maximum, explain the conflict and offer concrete changes instead of publishing an approved plan.

## Architecture and deployment

### Supabase Free

Use one hosted Supabase project in an available EU region:

| Component                 | Responsibility                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| TypeScript Edge Functions | Telegram webhook, receipt processing, planning stages, validation, delivery                                                          |
| PostgreSQL                | Profiles, inventory movements, receipts, spending, checklists, feedback, recipes, nutrition, plan versions, schedules and deliveries |
| Supabase Cron             | Find due reminders, weekly planning events, retries, and data refreshes                                                              |
| Supabase Queues           | Durable planning and delivery tasks                                                                                                  |
| Secrets and Vault         | Telegram/Gemini credentials and authenticated scheduled invocations                                                                  |

Use the included function endpoints; no custom domain is required.

The webhook authenticates Telegram requests, deduplicates updates, persists work, and responds promptly. Queue consumers execute bounded tasks. Cron invokes consumers and checks schedules approximately every minute.

Persist planning stages:

**Load profile → retrieve data → generate recipes → calculate nutrition/cart → validate → repair → publish proposal.**

Allow three generation/repair attempts. Save progress between stages so timeouts do not restart the whole workflow.

Use durable queue visibility timeouts, retry limits, failed-task records, and delivery deduplication. Accept that an ambiguous Telegram network failure can make perfect exactly-once delivery impossible; minimise duplicates through delivery records and reconciliation.

### Gemini and integrations

Use the official `@google/genai` SDK behind a replaceable `MealGenerator` interface.

- Pin a stable Flash model with free quota verified for the project before launch.
- Require structured output and independently validate it.
- Do not silently change models or enable paid fallback.
- Send nutritional targets rather than raw body measurements whenever possible.
- Cache accepted recipes and plans; reminders require no model calls.
- On quota exhaustion, defer generation and continue delivering saved plans.

Define replaceable `StoreProvider`, `NutritionProvider`, and `MessageTransport` interfaces. ICA collection uses public permitted access or an authorised integration, without authentication bypass.

Protect personal data through restricted database permissions, user isolation, minimal logs, deletion support, and secrets excluded from git.

### Free-tier operating constraints

Design stages below Supabase’s current free execution limits: **2 seconds active CPU per request and 150-second worker lifetime**. Benchmark parsing, calculations, and model response handling early.

Use retention limits for price history, queue archives, and operational logs to remain within free storage allowances. Schedule database exports to a developer-controlled backup location.

Free projects may pause after inactivity. Do not assume Cron prevents this or promise uninterrupted reminders. Document manual recovery, and suppress stale meal reminders after restoration.

Keep every provider on its free plan. When quotas are exhausted, fail gracefully rather than incur charges.

## Implementation and acceptance

Use Supabase CLI for real local PostgreSQL, functions, and migrations. Use deterministic fixtures and mocked external boundaries only for code-level tests. There is no runtime mock mode or fabricated fallback data.

Implement one vertical slice at a time using TDD:

1. Private profile provisioning, authorised chat and BEA configuration.
2. Single-day nutrition calculation and validated recipes.
3. Seven-day variety, shopping quantities, and budget enforcement.
4. Plan acceptance, checklist, receipt confirmation, inventory, feedback, reminders and swaps.
5. Live integrations, free-tier benchmarks, and personal pilot deployment.

Test through public interfaces:

- Reject unauthorised uploads, missing profiles, unsafe ingredients and unsupported stores. Verify that changing a synthetic profile changes the plan without code edits.
- Sunday proposals cover the next Monday–Sunday. Verify Thursday approval and correction, the three daily deliveries, daylight saving, pause and recovery.
- Toggle a checklist item twice and verify stock and spending stay unchanged. Confirm a receipt with substitutions, discounts and non-food items, then resend it and verify one purchase. Test unclear lines, incomplete totals and manual entry.
- Like a recipe, then mark it Done twice via different messages. Verify one deduction for actual portions, separate leftovers and correct inventory after an edit. Check that the next plan respects depleted items and explicit feedback.
- Nutrition conversions, tolerance boundaries, portions, and substitutions.
- Pack rounding, multi-buy eligibility, expired offers, estimates, margin use, and infeasible budgets.
- Meal repetition, cuisine variation, and cooking-time constraints.
- Duplicate updates, retries, worker termination, stale plan versions, timezone changes, and daylight-saving transitions.
- Invalid model output, fabricated product references, API outages, quota exhaustion, project recovery, and deletion.

Before launch, complete a seven-day test with synthetic fixtures locally, validate live BEA data coverage, and test scheduled delivery with a pilot Telegram account. All published plans must pass deterministic checks and identify uncertain prices or availability.

Use one focused branch per implementation slice, run relevant checks, and commit intended changes regularly. Require current independent external approval before merging. Track implementation in Linear. No billing, automated ordering, household planning, or additional retailers in this MVP.

## Model eval acceptance

- CAR-168: 20 fixed synthetic cases; explicit quota-bounded live Gemini runner, offline deterministic scorers, reports with model/prompt/case IDs, timings and validator outcomes.
- CAR-169: five representative weekly profiles, two runs each; every published output passes hard constraints; at least 80% of feasible runs publish, infeasible cases fail honestly.
- Human 1–5 anchored review of clarity, likely appeal, flavour/texture variation and effort; each dimension averages at least 4. Automated scores do not prove taste.
- Include synthetic receipt extraction cases with expected line items, discounts, ambiguous quantities and totals. Check that uncertain results require review before any purchase is recorded. No real user data in fixtures or reports. Ordinary CI never calls live integrations.

## Environment configuration

Task #0 supplies the root `.env.example`, covering Supabase, Telegram, Gemini, internal scheduler authentication, defaults, and optional deployment/DB/eval tooling. README documents scope, secret classification, loading, reserved Supabase variables and Vault. Validate only the invoked operation; report variable names rather than values. No floating model alias, paid fallback or `MOCK_MODE`.
