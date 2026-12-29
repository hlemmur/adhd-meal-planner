# ADHD-aware Telegram Meal Planner — canonical MVP specification

This specification incorporates the weekly planning redesign. Track delivery under [RCD-150](https://linear.app/radical-creation/issue/RCD-150/mvp-adhd-aware-telegram-meal-planner). See the [historical plan](../MVP_PLAN.md) and [original tasks](implementation-tasks.md). The [structured models](mvp-models.json) use synthetic data. Examples illustrate the policy. Suggested thresholds and search mechanics are implementation defaults.

## Summary

Build an English-language Telegram bot for one adult pilot using a privately configured profile.

Use **TypeScript, Supabase Free, and Gemini Flash with bounded usage**. Supabase hosts the application workflow, database, scheduled jobs, and queues; Google hosts the model. No continuously running server or paid infrastructure is required.

Launch with **ICA Kvantum BEA Livsmedel only**, maintenance nutrition goals, and fresh daily cooking. Prioritise delicious, varied meals with manageable preparation.

## Weekly planning

**Plan from current facts.** Combine the private profile, recent meals, long-term preferences, usable inventory, confirmed spending and dated ICA prices for the upcoming week. Keep Sunday’s remaining meals and their ingredients reserved.

**Start from published recipes.** Select an original dish with its own photo, ingredients, method, timing and source link. Verify the publisher’s record and use a reviewed translation. Skip changed recipes and missing or inaccessible photos. Scale a serving as a whole and compare complete baskets using the verified catalog. Keep accepted historical plans readable.

**Keep one consistent week.** Use the existing Supabase records, nutrition calculations, pack pricing and Telegram workflow. Link the proposed menu, shopping list, stock reservations and exceptions to one version. Only the accepted version drives reminders. Keep profile values private and use synthetic examples here.

Generate on Sunday only. Aim to deliver a full week even if some preferences cannot be met. Try to improve the plan before relaxing a lower priority rule. Tell the user briefly what changed and why. Defer special handling of Gemini outages until they recur.

**Recovery.** Keep one job per pilot and week. Track planning and delivery separately. Check for an accepted week before retrying. Resume delivery of an existing proposal from its last confirmed message. A delay notice does not complete planning.

## Product behaviour

### Personal pilot

The operator provisions one adult profile and authorises one private Telegram chat. Reject other senders before processing messages or attachments. Start directly with the plan or the next useful action. Defer the onboarding quiz, profile editor and multi-user enrolment.

Keep the pilot's actual values in private storage. Use a typed profile for dietary rules, exclusions, preferences, equipment, cooking targets, nutrition targets, budget, store, timezone and schedules. Validate required fields before planning and report missing field names to the operator. Keep personal values, chat IDs, receipts and feedback out of the public repository, fixtures and logs. Use synthetic examples in tests.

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

Send each recipe with a descriptive title, its original photo, total elapsed time, estimated calories, protein, fat and carbs, portions, a separate ingredient list and numbered steps. Show the cuisine once. Keep regional names for signature dishes. Write heat settings in the instructions and display the total time once. Use spoons for oil, familiar pieces for produce and grams or millilitres for other ingredients. Retain the source’s cooking cues. Include all ingredients named in the title, including seasonings, oils and sauces. Link the original page with the word “source”. Retry failed photo delivery for published recipes.

Place **❤️ Like** and **✅ Done** side by side on every recipe. Keep **Start**, **Snooze**, **Swap** and **Skip** available for meal actions. Use inline buttons as the primary controls. Accept short replies such as “lunch done” or “liked the sauce”. Ask which meal only when ambiguous. Native reactions are optional for a future integration. Telegram requires explicit subscription and administrator status for reaction updates, and its standard reaction list lacks ✅. See the [Bot API](https://core.telegram.org/bots/api#update).

- **Like** records positive feedback independently of cooking. Learn from explicit comments about flavours, techniques, textures, ingredients and effort. Silence conveys no preference or completion.
- **Done** confirms preparation of the displayed portions. Apply any reported substitutions and actual quantities. Deduct ingredients once per meal occurrence across buttons, messages, reminders and retries. Show a short confirmation with a correction option.
- Record confirmed cooked leftovers separately. Eating a leftover reduces that stock without charging the original ingredients again. Corrections adjust the prior entry by the difference. Reject stale actions for superseded recipes and show the current version.
- Use feedback and confirmed meal history to choose future dishes. Preserve both Like and Done when used together.

A dish becomes familiar once the user cooks or eats it. Count the dish actually prepared after corrections. A suggestion, acceptance, like, skip or missing response alone leaves discovery status unchanged. Exclude explicitly disliked dishes. Use long-term dish identities for discovery and the recent four weeks for rotation.

**Repeated skips.** Quietly reduce the rank of a repeatedly skipped dish. Never ask why or infer a permanent dislike. The suggested threshold is three distinct skipped servings of the same dish, excluding missing responses and duplicate updates.

### Inventory and reconciliation

Maintain a running inventory from confirmed starting stock, purchases, preparation, leftovers and corrections. Track ingredient, remaining quantity and unit, storage location, opened status, known opening and expiry dates, confirmed or estimated quantity and use priority. Link each change to its source. Apply inventory changes and their duplicate protection atomically.

Review usable stock before planning. Reserve quantities across the week to avoid double allocation. Proposals and reservations leave actual stock intact. Exclude depleted or unsafe items. Flag uncertain quantities and ask for confirmation before relying on them. Prioritise safe use of opened perishables and plan how to use or freeze the remainder. Never infer consumption or disposal from time alone.

On Thursday and on demand, send a compact inventory grouped by storage location. Highlight uncertain quantities, discrepancies, opened items and approaching expiry. Offer **Approve** and **Adjust**. Ask only about changed or uncertain items. Accept corrections such as “no milk left”. Apply them before further planning. If stock changed since the review was sent, refresh the affected entries before approval.

Assume common condiments, spices, salt and everyday oils are on hand until the user says otherwise. Reconcile specialty herbs and condiments against stock. Ordinary seasoning references are valid.

**Pantry overrides.** Keep a configurable pantry list with explicit missing-item overrides. Count measured oil and other nutrient-bearing staples in recipes while excluding assumed stock from purchases. A missing staple returns to normal pricing and shopping.

**Calculate net needs.** Reserve confirmed, usable lots by expiry across the week. Use each quantity once. Match units and raw or cooked state. For a single pack size, packs = round up(max(0, required − usable stock) ÷ pack size). Check bundle conditions against the packs actually bought. A fully stocked week can have a zero-cost cart.

### Shopping list and receipts

Show the shopping list as a compact message grouped by department. Include the planned total, actual spending, remaining budget, progress bar, item names, pack sizes, quantities, SEK prices, uncertainty and applicable offer dates. Flag incomplete totals. Use receipts or typed purchases for confirmation. Omit per-item collection controls.

Accept a receipt directly in the private chat as a Telegram photo, image document or PDF without a command. Download through Telegram and use Gemini Flash to extract store, date, items, quantities, prices, discounts, rewards and total into structured data. Check file type and size before processing. For oversized files, request a smaller copy within the [Bot API download limit](https://core.telegram.org/bots/api#getfile). For unreadable uploads, request a clearer image or accept a typed purchase summary.

Match purchases to planned items and substitutions. Separate additional food, treats, pantry replenishment and non-food spending. Reconcile line totals and discounts with the receipt total. Show actual food spending against the planned basket, explain differences and flag ambiguous lines or unallocated discounts. Ask only for necessary corrections, then offer **Confirm purchases**. Support manual confirmation without a receipt.

On confirmation, record actual food spending and add purchased stock together. Exclude non-food items from the food budget. Prevent repeated imports using receipt identity and transaction details, including resends as a different file. Flag possible matches for review. Reconcile a receipt against previously confirmed purchases instead of adding them again. If actual spending exceeds the ceiling, report it and block further proposed spending. Recalculate remaining needs before swaps.

Keep the grouped shopping list compact. Suggest alternatives only when the user asks in a natural chat message. A report that a product is missing applies to this shopping trip.

Apply an explicit substitution request immediately after validation. A question or availability report only requests advice. Ask one focused question if the item or intended action is unclear. A plan edit alone never records spending or inventory.

**Example.** “Would cod work?” previews the swap. “Replace it with cod” updates the plan and list when the reference is clear. “I bought 400 g of cod for 69 SEK” confirms a purchase. Match that line on a later receipt before asking the user to confirm any remaining purchases.

Match the request to the current list. Check the replacement against exclusions, usable stock, recipes, nutrition and full-pack cost across all affected future meals. Show the quantity, cost difference and any recipe changes. Preserve completed meals. Recheck the plan version and stock before saving. Record a purchase only after confirmation through chat or receipt review. Reconcile a later receipt against that purchase once.

Process uploads privately with minimal retention. Exclude payment and loyalty identifiers from stored records. Remove raw files after processing and keep only the purchase details needed for reconciliation. Never publish receipt images, extracted personal data or download URLs.

## Planning rules

The synthetic tight-budget runs at commit 564ca72 used 92% portions and delivered about 1,840 kcal daily for 366 SEK. An alternative allocation reached 2,000 kcal for 344 SEK under the previous validator. It repeated one protein throughout each day. Use the [comparison data](mvp-models.json) to test cost and nutrition separately from the new variety rules.

### Nutrition

Use privately configured maintenance targets for the pilot. Support calculation from profile inputs using Mifflin–St Jeor and documented activity multipliers when explicit targets are absent. Apply profile-specific meal allocations, including any planned snack share, before using defaults.

Defaults:

- Maintenance calories.
- Protein/fat/carbohydrate allocation: **20% / 30% / 50%** of energy.
- Breakfast/lunch/dinner allocation: **25% / 35% / 40%**.
- **Nutrition cascade.** Apply ±5%, ±10% and ±15% to each meal, day and weekly average for calories and each macro. Prefer 5%. Record the gain and actual deviation for occasional exceptions. Avoid automatic compensation for skipped meals.

**Measure each deviation separately.** For calories, protein, fat and carbs, divide the absolute difference by the original target. For a week, compare the sums of planned amounts and targets. Skip unplanned slots. For time and cart cost, count only the amount above target. Apply each tier to the original target and round only displayed values.

**Example.** A 2,000 kcal target gives ranges of 1,900–2,100, 1,800–2,200 and 1,700–2,300 kcal. An 80% cart target on 500 SEK gives upper bounds of 420, 440 and 460 SEK. The remaining reserve up to 500 SEK is available for the affordable fallback. Include confirmed spending exactly once.

**Basket comparison.** Keep the portion fitter and planWeek validator. Compare several partial baskets using full pack costs after usable stock, and retain alternatives with different staple and protein choices. Recheck the whole week after each swap. Distinguish a search timeout from a proven conflict.

Use product nutrition labels where available, otherwise matched Livsmedelsverket records. Record provenance and distinguish raw, cooked, and edible quantities. Include oils, sauces, toppings, and planned drinks.

Recalculate and validate after every portion, recipe, ingredient, or profile change. Unresolved nutrition data prevents approval. Present all nutritional values as estimates.

### Taste, effort, and variety

Once every meal and day meets the nutrition tolerances, choose the more enjoyable affordable week over a closer numeric match. Prioritise preferred cuisines and varied flavours and textures. The example at 1,950 kcal and 97 g protein beats the less appealing one at 1,998 kcal and 100 g, provided each meal and day passes. Store priorities privately. Future users will set theirs through a short initial survey.

Explore freely within the user’s taste profile. Preferred cuisines are positive signals. An unfamiliar dish can be a strong match through its ingredients, flavours, textures and preparation. It consumes no exception just because its cuisine is new. Explicit exclusions still apply.

Count distinct compatible cuisine families separately from taste fit. Aim for four, then three, then two when feasible. Test that a dish from an unfamiliar cuisine can outrank a familiar one with weaker flavour and texture matches. Changing a label alone earns no diversity credit.

**Discovery first.** Aim for roughly two thirds new recipes. Even in fallback, at least half the recipes must be new, rounded up. For 21 meals, aim for 14 and require 11. Count variations and returning favourites separately.

**Weekly exception calculation.** Count only meals eligible for each rule. Round the allowed exceptions down. For discovery, subtract the allowance from the target and keep at least half the recipes new. For protein reuse, count the later meal once and require a reason. Keep distinct cuisine families separate from the share of meals matching preferences. A single missed family out of four equals 25%, so the three tiers cannot distinguish that case.

**Cooking effort.** Remove the four-ingredient limit. Include prep, preheating, cooking and assembly. Apply the three overrun limits to the configured time target. For a 20-minute target, allow up to 21, 22 or 23 minutes respectively. Small quantities of herbs and flavourings are allowed.

Keep identical meals out of the week. Prefer different main proteins within a day and on consecutive days. Allow occasional reuse in a genuinely different dish only when a specific inventory, cost or nutrition constraint justifies it. A renamed dish or changed garnish fails this test.

Compare dish identity and protein separately. Check the cooking method, main components and serving style so a new title or garnish alone cannot disguise a repeat. Compare a reuse option with the best valid alternative. Record the benefit and test the Sunday to Monday boundary as well as swaps.

Select among eligible published dishes. Use history, preparation, preferences and ingredient availability to rank or exclude dishes. Price whole packs across the week. Replace a dish with another verified source if an ingredient becomes unavailable. Revalidate the whole basket before proposing the change.

For lunch and dinner, favour a main, vegetables and a sauce or contrasting garnish. Prefer seasonal ingredients and fresh daily cooking. Track active work separately from waiting. Use concise numbered instructions that preserve the published method. Offer a low-energy alternative with less active effort. Default cooking target is 25 minutes. Suggested tier targets for cuisine families, dish formats, dominant flavours and methods are 4/3/2, 7/5/4, 6/5/4 and 5/4/3 respectively.

### Priority and fallback rules

Use a hybrid cascade. Apply 5%, 10% and 15% to numeric deviations and weekly exception counts. For small counts such as cuisine families, use three explicit thresholds. Allergies, excluded products, safe stock, available equipment and the spending ceiling apply at every level.

**Search.** Retain the best candidate. Try two targeted repairs before widening only the criterion in conflict. Prefer relaxing lower priorities. Record why a wider tier improves the result. Recheck all criteria after each change. A search timeout does not prove infeasibility.

If the search finds no week within both the ceiling and nutrition tolerances, send the best affordable proposal. Show the largest deviations in plain language and allow a chat correction. Keep the usual weekly acceptance flow. Avoid extra confirmation for this exception. Preserve exclusions, safe stock and the absolute spending ceiling. Keep the actual nutrition result visible in evaluations.

**Reporting rule.** Count an affordable week outside the nutrition ranges as an explained exception. Keep the actual deviations visible. If no safe meal can be formed from eligible food and remaining funds, identify the missing requirement. Never invent stock, prices or a compliant result.

A 21-meal week targets 14 new dishes and requires 13, 12 or 11 by tier. The 50% floor applies throughout. A 28-meal week targets 19 and requires 18, 17 or 15. A zero denominator makes a criterion inapplicable.

### Budget and BEA data

- Target confirmed spending plus the remaining cart at **80% or less** of the weekly maximum.
- Try cheaper compliant alternatives first. If necessary, automatically use the remaining margin, clearly showing this.
- Never approve a calculated cart above the absolute maximum.
- Cost full purchasable packs, including depleted staples.
- Subtract confirmed usable inventory from shopping needs. Include actual spending for the planning week when checking additional purchases. Associate Sunday purchases with the upcoming plan once.
- Apply offers only when quantity, membership, channel, purchase-limit, and validity conditions are met.
- Keep physical-store and online prices separate.

Store each observation’s source, store, timestamp, pack size, price basis, offer validity, and availability status.

Check offers on the shopping day in the store’s local time. Enforce published validity dates when present. Retry ICA a few times, then plan without discounts.

Use verified current prices first. If unavailable, use labelled conservative estimates based on reliable price history, confirmed receipt lines or comparable products. Include the margin in the full pack cost before checking the ceiling. Substitute a verified alternative when evidence is missing. If the swap changes the dish, revalidate it or choose another recipe.

**Historical estimates.** Keep the [existing 30-day window and 10% uplift](https://github.com/hlemmur/adhd-meal-planner/blob/564ca72/supabase/functions/_shared/bea.ts#L218-L255) for the highest eligible regular price of the same pack. Read the underlying history, store and channel separately from each plan. Never compound estimates. Capture the evaluation time after fetching offers.

Use a receipt only when the item, quantity and undiscounted price are clear. For a comparable product, check product type, quality, pack size and unit before normalising its price to a known purchasable pack. Store source, date and calculation. Check estimates against later receipts to tune margins. Price evidence alone cannot confirm stock.

Refresh before weekly publication. Treat observations older than 24 hours as stale unless explicit validity supports reuse. Missing prices use traceable conservative estimates, clearly labelled; Gemini never supplies retailer prices.

Availability is **available**, **unavailable**, or **unknown**. An advertised offer does not prove stock.

The pilot provides a **budget-checked estimated cart**, not guaranteed checkout prices or stock. If no compliant plan fits the maximum, explain the conflict and offer concrete changes instead of publishing an approved plan.

### Dynamic ingredient discovery

Published recipes may require ingredients beyond the current catalog. Resolve each candidate against nutrition and store evidence. Retain verified records for reuse and refresh time-sensitive facts before planning.

Keep pending discoveries separate from validated catalog rows. Resolve the food identity, allergens, preparation state, unit and nutrition first. Deduct confirmed usable stock, then price only the missing quantity in full packs. Keep the product mapping separate from dated price observations. An absent offer says nothing about stock. Never use a model-generated price.

Discover candidates from recipes, offers, purchases and chat. Match exact products or resolve ambiguity before merging records. Keep the master catalog independent of plan snapshots. A receipt can establish a purchase before a product is eligible for planning. Use verified BEA observations from Matkollen as buffered estimates with a link to the original price, an exact ICA label and a verified pack. Keep unconfirmed store stock visible.

### Example Telegram proposal

Your week is ready · 21 meals · 14 new recipes

Estimated cart 412 SEK · Weekly limit 460 SEK · 48 SEK left

I used 44 SEK of the reserve to keep portions on target. Two dishes use salmon to finish an opened pack. One price is estimated.

**Use this week** · **Change a meal**

The same proposal includes the seven-day menu and a compact list grouped by department. Show pack counts, prices, offer dates, estimated lines, actual spending and remaining budget. Handle substitutions in chat.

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

**Load profile → snapshot inputs → resolve products → verify source and photo → scale servings → compare baskets → validate → publish → deliver.**

Bound model calls separately from the two suggested local repairs per tier. Save progress between stages so timeouts do not restart the whole workflow.

Use durable queue visibility timeouts, retry limits, failed-task records, and delivery deduplication. Accept that an ambiguous Telegram network failure can make perfect exactly-once delivery impossible; minimise duplicates through delivery records and reconciliation.

### Gemini and integrations

Use the official `@google/genai` SDK behind a replaceable `MealGenerator` interface.

- Pin a stable Flash model and verify the project quota before launch.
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

Use free infrastructure and explicit call limits. Paid synthetic evaluations require separate authorisation within the approved cap. On quota exhaustion, preserve progress and report the delay.

## Implementation and acceptance

Use Supabase CLI for real local PostgreSQL, functions, and migrations. Use deterministic fixtures and mocked external boundaries only for code-level tests. There is no runtime mock mode or fabricated fallback data.

Implement one vertical slice at a time using TDD. Test through public interfaces:

- Reject unauthorised uploads, missing profiles, unsafe ingredients and unsupported stores. Verify that changing a synthetic profile changes the plan without code edits.
- Sunday proposals cover the next Monday–Sunday. Verify Thursday approval and correction, the three daily deliveries, daylight saving, pause and recovery.
- Open the shopping list twice and verify stock and spending stay unchanged. Confirm a receipt with substitutions, discounts and non-food items, then resend it and verify one purchase. Test unclear lines, incomplete totals and manual entry.
- Like a recipe, then mark it Done twice via different messages. Verify one deduction for actual portions, separate leftovers and correct inventory after an edit. Check that the next plan respects depleted items and explicit feedback.
- Nutrition conversions, tolerance boundaries, portions, and substitutions.
- Pack rounding, multi-buy eligibility, expired offers, estimates, margin use, and infeasible budgets.
- Meal repetition, cuisine variation, and cooking-time constraints.
- Duplicate updates, retries, worker termination, stale plan versions, timezone changes, and daylight-saving transitions.
- Invalid model output, fabricated product references, API outages, quota exhaustion, project recovery, and deletion.

Before launch, complete a seven-day test with synthetic fixtures locally, validate live BEA data coverage, and test scheduled delivery with a pilot Telegram account. All proposals must pass hard checks and report exceptions, uncertain prices and availability.

Use one focused branch per implementation slice, run relevant checks, and commit intended changes regularly. Require current independent external approval before merging. Track implementation in Linear. No billing, automated ordering, household planning, or additional retailers in this MVP.

## Model eval acceptance

- RCD-168: 20 fixed synthetic cases; explicit quota-bounded live Gemini runner, offline deterministic scorers, reports with model/prompt/case IDs, timings and validator outcomes.
- Weekly evaluation: five representative weekly profiles, two runs each; every published output passes hard constraints; at least 80% of feasible runs publish, infeasible cases fail honestly.
- Human 1–5 anchored review of clarity, likely appeal, flavour/texture variation and effort. For the pilot, rate all meals from one or two complete days in a published week and record the sample scope. Each dimension averages at least 4. Automated scores do not prove taste.
- Include synthetic receipt extraction cases with expected line items, discounts, ambiguous quantities and totals. Check that uncertain results require review before any purchase is recorded. No real user data in fixtures or reports. Ordinary CI never calls live integrations.

Compare the same store and stock with different taste profiles. A preference change should alter ingredients or technique. Check that renaming products preserves the arithmetic, a garnish change cannot disguise a repeat and an unfamiliar cuisine can win on taste.

Check meal, day and week deviations independently. Report the tier and reason for each compromise, actual novelty, repeated proteins, shopping cost and price uncertainty. Keep numerical checks separate from human ratings of clarity, appeal, variety and effort.

Verify that retrying after interrupted delivery resumes the correct version, a typed purchase followed by a receipt is counted once, and an ICA outage still permits a stocked or reliably priced week.

## Environment configuration

Task #0 supplies the root `.env.example`, covering Supabase, Telegram, Gemini, internal scheduler authentication, defaults, and optional deployment/DB/eval tooling. README documents scope, secret classification, loading, reserved Supabase variables and Vault. Validate only the invoked operation; report variable names rather than values. No floating model alias, paid fallback or `MOCK_MODE`.
