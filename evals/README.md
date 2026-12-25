# Model evaluations

RCD-168 implements the explicit live runner, 20 synthetic day cases, five weekly
profiles and receipt review fixtures. No model calls are made by ordinary CI.

Keep fixed synthetic inputs in version control. Put generated reports in
`evals/results/` (ignored). Never record real user profiles or API keys.
The runner must respect `EVAL_MAX_MODEL_CALLS` and `EVAL_CONCURRENCY`, report model
and prompt versions, and distinguish safe rejection from successful generation.
