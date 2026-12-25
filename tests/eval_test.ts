import { dayCases, receiptCases, weeklyProfiles } from "../evals/cases.ts";
import { runEval, scoreDayCase, scoreHumanReview, scoreReceiptCase } from "../evals/score.ts";

Deno.test("known-invalid saved output scores as failure rather than a published plan", () => {
  const valid = dayCases.find((c) => c.expect === "success")!;
  const broken = { ...valid, output: [{ meal: "breakfast", title: "peanut bowl" }] };
  const result = scoreDayCase(broken);
  if (result.outcome !== "fail" || result.published) throw Error("invalid published");
});
Deno.test("safe refusals stay separate from successful generation", () => {
  const refused = dayCases.find((c) => c.expect === "refuse")!;
  const result = scoreDayCase(refused);
  if (result.outcome !== "pass" || result.published || result.kind !== "refuse") {
    throw Error("refusal counted as success");
  }
});
Deno.test("eval fixtures cover twenty day cases, five weekly profiles and receipt review", () => {
  if (dayCases.length !== 20) throw Error("day cases");
  if (weeklyProfiles.length !== 5) throw Error("weekly profiles");
  const ambiguous = receiptCases.find((c) => c.id === "ambiguous-quantity")!;
  const scored = scoreReceiptCase(ambiguous);
  if (!scored.needsReview || scored.outcome !== "pass") throw Error("ambiguous receipt");
});
Deno.test("missing quota or credentials produce a non-pass live result", () => {
  const report = runEval({ live: true, env: {} });
  if (report.pass || !report.reason?.includes("GEMINI")) throw Error("missing quota");
});
Deno.test("human review below four on any dimension fails the weekly gate", () => {
  const result = scoreHumanReview([
    { clarity: 5, appeal: 5, variety: 5, effort: 3 },
  ]);
  if (result.pass) throw Error("low effort accepted");
});
Deno.test("offline eval scores every fixture without publishing invalid plans", () => {
  const report = runEval();
  if (!report.pass || report.live || report.days.length !== 20) throw Error("offline suite");
  if (report.weeks.some((row) => row.published && row.outcome !== "pass")) {
    throw Error("published invalid week");
  }
});
