import { weeklyProfiles } from "../evals/cases.ts";
import { runEval } from "../evals/score.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";

const live = Deno.args.includes("--live");
const env = live ? Deno.env.toObject() : {};
if (live) {
  const issues = validateConfiguration("eval", env);
  if (issues.length) {
    console.log(JSON.stringify({ pass: false, reason: issues.join(", ") }));
    Deno.exit(1);
  }
  const max = Number(env.EVAL_MAX_MODEL_CALLS ?? "40");
  const concurrency = Number(env.EVAL_CONCURRENCY ?? "1");
  if (!Number.isInteger(max) || max < 1 || !Number.isInteger(concurrency) || concurrency < 1) {
    console.log(JSON.stringify({ pass: false, reason: "Invalid eval bounds" }));
    Deno.exit(1);
  }
}
const report = runEval({ live, env });
if (live && !report.reason) {
  try {
    const liveRows = await (await import("./eval-live.ts")).runLiveEval(env);
    report.days = liveRows.days;
    report.weeks = liveRows.weeks;
    const feasibleIds = new Set(
      weeklyProfiles.filter((entry) => entry.feasible).map((entry) => entry.id),
    );
    const feasible = liveRows.weeks.filter((row) => feasibleIds.has(row.id.split(":")[0]!));
    const publishedFeasible = feasible.filter((row) => row.published && row.outcome === "pass");
    report.feasibleRate = feasible.length ? publishedFeasible.length / feasible.length : 0;
    report.pass = [...liveRows.days, ...liveRows.weeks, ...report.receipts].every((row) =>
      row.outcome === "pass"
    ) && report.feasibleRate >= 0.8;
  } catch (error) {
    report.pass = false;
    report.reason = error instanceof Error ? error.message : "Live eval failed";
  }
}
await Deno.mkdir("evals/results", { recursive: true });
await Deno.writeTextFile(
  "evals/results/latest.json",
  JSON.stringify(report, null, 2),
);
console.log(report.pass ? "Eval pass" : "Eval non-pass");
if (!report.pass) Deno.exit(1);
