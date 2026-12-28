# Human recipe review

Score each recipe in the review from 1 to 5. Automated validators do not prove taste.

| Dimension | 1              | 3                  | 5                            |
| --------- | -------------- | ------------------ | ---------------------------- |
| Clarity   | Hard to follow | Usable with effort | Immediately cookable         |
| Appeal    | Unappetising   | Acceptable         | Want to cook it              |
| Variety   | Repetitive     | Some contrast      | Distinct flavour and texture |
| Effort    | Too much work  | Manageable         | Fits a tired weekday         |

For the pilot, select one or two entire days from a published weekly case. Record
the case ID, one-based day numbers and a score for every recipe on those days
in `evals/results/two-day-review.json`. Use the live report's run ID. For example,
`{ "runId": "<runId>", "caseId": "balanced:1", "days": [5, 6], "scores": [...] }`.
Run `npm run eval:review -- --sample` to validate the sample. The report records
the sampled days, reviewed count and total published count. Every published
recipe still goes through the automated validators.

For a full review, record scores in `evals/results/human-review.json` as
`{ "runId": "<runId from latest.json>", "scores": [{ "clarity": 4, "appeal": 4, "variety": 4, "effort": 4 }] }`.
Review the synthetic recipes in `latest.json` and run `npm run eval:review` to rescore that run locally without more model calls.
Use one score per recipe in the order shown in the report. Each dimension must average at least 4 before the weekly eval can pass.
