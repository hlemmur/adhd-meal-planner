import { dayCases, receiptCases, weeklyProfiles } from "../evals/cases.ts";
import {
  runEval,
  scoreDayCase,
  scoreHumanReview,
  scoreReceiptCase,
  scoreWeeklyCase,
} from "../evals/score.ts";
Deno.test("weekly profiles exercise distinct constraints and have independently validated witnesses", () => {
  const feasible = weeklyProfiles.filter((c) => c.feasible);
  if (new Set(feasible.map((c) => c.profile.store)).size < 2) throw Error("store coverage");
  if (feasible.length !== 5 || new Set(feasible.map((c) => JSON.stringify(c.profile))).size !== 5) {
    throw Error("profile coverage");
  }
  if (
    !feasible.some((c) => c.profile.allocations?.snacks) ||
    !feasible.some((c) => c.profile.maintenance) || !feasible.some((c) => c.stock.length)
  ) throw Error("missing inputs");
  if (!feasible.some((c) => c.catalog.some((i) => c.profile.exclusions.includes(i.name)))) {
    throw Error("untested exclusion");
  }
  if (!feasible.every((c) => scoreWeeklyCase(c).published)) throw Error("missing valid witness");
});
Deno.test("a live result cannot pass without human scores or with missing quota", () => {
  const report = runEval({
    live: true,
    env: { GEMINI_API_KEY: "test", GEMINI_MODEL: "gemini-2.5-flash" },
  });
  if (report.pass) throw Error("offline data counted as live success");
});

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
