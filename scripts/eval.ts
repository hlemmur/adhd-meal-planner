import { dayCases, promptVersion, weeklyProfiles } from "../evals/cases.ts";
import { runEval, summarize } from "../evals/score.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";

const review = Deno.args.includes("--review");
const live = Deno.args.includes("--live") || review;
const path = "evals/results/latest.json";
if (review) {
  const saved = JSON.parse(await Deno.readTextFile(path));
  const ratings = JSON.parse(await Deno.readTextFile("evals/results/human-review.json"));
  if (
    !saved.live || !saved.recipes || saved.promptVersion !== promptVersion || !saved.runId ||
    ratings.runId !== saved.runId
  ) throw Error("Review does not match the live evaluation");
  const report = summarize(saved, ratings.scores, true, saved.model, Date.now());
  await Deno.writeTextFile(
    path,
    JSON.stringify(
      { ...saved, pass: report.pass, human: report.human, reason: report.reason },
      null,
      2,
    ),
  );
  console.log(report.pass ? "Eval pass" : "Eval non-pass");
  Deno.exit(report.pass ? 0 : 1);
}
const env = live ? Deno.env.toObject() : {};
if (live) {
  const issues = validateConfiguration("eval", env);
  if (issues.length) {
    console.log(JSON.stringify({ pass: false, reason: issues.join(", ") }));
    Deno.exit(1);
  }
  const max = Number(env.EVAL_MAX_MODEL_CALLS ?? "40");
  const concurrency = Number(env.EVAL_CONCURRENCY ?? "1");
  if (!Number.isSafeInteger(max) || max < 1 || concurrency !== 1) {
    console.log(JSON.stringify({ pass: false, reason: "Invalid eval bounds" }));
    Deno.exit(1);
  }
}
let report: ReturnType<typeof runEval> & { recipes?: Record<string, unknown>; runId?: string } =
  runEval({ live, env });
if (live) {
  const started = Date.now();
  const minimum = dayCases.filter((c) => c.expect === "success").length +
    weeklyProfiles.length * 14;
  if (Number(env.EVAL_MAX_MODEL_CALLS ?? 40) < minimum) {
    report.reason = "Call limit below the minimum " + minimum + " for a full run";
  } else {
    try {
      const rows = await (await import("./eval-live.ts")).runLiveEval(env);
      report = {
        ...summarize(rows, undefined, true, env.GEMINI_MODEL, started),
        recipes: rows.recipes,
        runId: crypto.randomUUID(),
      };
      report.reason = rows.weeks.some((r) => r.deferred) || rows.days.some((r) => r.deferred)
        ? "Quota deferred"
        : "Human review required";
    } catch {
      report.reason = "Live eval unavailable";
    }
  }
}
await Deno.mkdir("evals/results", { recursive: true });
await Deno.writeTextFile(
  live ? "evals/results/latest.json" : "evals/results/offline.json",
  JSON.stringify(report, null, 2),
);
console.log(report.pass ? "Eval pass" : "Eval non-pass");
if (!report.pass) Deno.exit(1);
