# Human recipe review

Score each published eval recipe from 1 to 5. Automated validators do not prove taste.

| Dimension | 1              | 3                  | 5                            |
| --------- | -------------- | ------------------ | ---------------------------- |
| Clarity   | Hard to follow | Usable with effort | Immediately cookable         |
| Appeal    | Unappetising   | Acceptable         | Want to cook it              |
| Variety   | Repetitive     | Some contrast      | Distinct flavour and texture |
| Effort    | Too much work  | Manageable         | Fits a tired weekday         |

Record scores in `evals/results/human-review.json` as
`[{ "clarity": 4, "appeal": 4, "variety": 4, "effort": 4 }]`.
Each dimension must average at least 4 before the weekly eval can pass.
