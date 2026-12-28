# Model evaluations

RCD-168 implements the explicit live runner, 20 synthetic day cases, five weekly
profiles and receipt review fixtures. No model calls are made by ordinary CI.

Keep fixed synthetic inputs in version control. Put generated reports in
`evals/results/` (ignored). Never record real user profiles or API keys.
The runner must respect `EVAL_MAX_MODEL_CALLS` and `EVAL_CONCURRENCY`, report model
and prompt versions, and distinguish safe rejection from successful generation.

The five feasible weekly profiles each run twice. Offline runs replay the same
fixture, while live runs generate each week independently. Two additional negative controls
check an impossible budget and a duplicate dish. A successful live run requires
at least eight valid weeks, no deferred calls, all day and receipt checks, and
the [human review](human-review.md). Day refusals and receipt checks use fixed
inputs. Only feasible day and week generation calls the model.

The minimum is 23 calls (three day cases and two requests for each of ten weeks).
Allow extra calls for repairs and alternate baskets only within the approved allowance.
The runner is serial. Each invocation respects the configured cap. Run it again
when quota or a paid allowance is available to resume a pending batch with the same model and
prompt version. Partial runs cannot pass. The final report includes cumulative calls.
Use `npm run eval:live -- --new-run` to start a fresh run after changing the prompt.
Offline results go to `offline.json`. Live results go to `latest.json`.
See the [pilot runbook](../docs/runbook.md) for the automated evidence,
timing limits and delivery checks.
