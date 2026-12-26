import { promptVersion } from "../evals/cases.ts";
import type { Batch } from "./eval-live.ts";
import { runEval, summarize } from "../evals/score.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";

const review = Deno.args.includes("--review");
const live = Deno.args.includes("--live") || review;
const path = "evals/results/latest.json";
if (review) {
  const saved = JSON.parse(await Deno.readTextFile(path));
  const ratings = JSON.parse(await Deno.readTextFile("evals/results/human-review.json"));
  if (
    !saved.live || !saved.recipes || saved.pending || saved.promptVersion !== promptVersion ||
    !saved.runId ||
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
let report: ReturnType<typeof runEval> & Partial<Batch> & { runId?: string } = runEval({
  live,
  env,
});
if (live) {
  const started = Date.now();
  const prior = await Deno.readTextFile(path).then((t) => JSON.parse(t)).catch(() => null);
  if (
    prior?.pending && !Deno.args.includes("--new-run") &&
    (prior.model !== env.GEMINI_MODEL || prior.promptVersion !== promptVersion)
  ) throw Error("Pending run uses a different model or prompt version");
  const previous = prior?.pending && !Deno.args.includes("--new-run") ? prior : undefined;
  try {
    const rows = await (await import("./eval-live.ts")).runLiveEval(env, undefined, previous);
    report = {
      ...summarize(rows, undefined, true, env.GEMINI_MODEL, started),
      ...rows,
      runId: previous?.runId ?? crypto.randomUUID(),
    };
    report.ms += previous?.ms ?? 0;
    report.reason = rows.pending
      ? "Paused at call or provider limit"
      : report.feasibleRate < .8
      ? "Weekly threshold missed"
      : "Human review required";
  } catch {
    if (previous) throw Error("Live eval unavailable. Previous checkpoint retained.");
    report.reason = "Live eval unavailable";
  }
}
await Deno.mkdir("evals/results", { recursive: true });
await Deno.writeTextFile(
  live ? "evals/results/latest.json" : "evals/results/offline.json",
  JSON.stringify(report, null, 2),
);
console.log(report.pass ? "Eval pass" : "Eval non-pass", report.reason ?? "", report.calls ?? 0);
if (!report.pass) Deno.exit(1);
