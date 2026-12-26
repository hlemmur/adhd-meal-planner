import type { MealGenerator } from "../supabase/functions/_shared/day.ts";
import { generateWeek } from "../supabase/functions/_shared/week.ts";
import { dayCases, refusalCases, weeklyProfiles } from "../evals/cases.ts";
import { type Score, scoreDayCase, scoreWeeklyCase } from "../evals/score.ts";
import { boundReached, liveDay } from "./eval-helpers.ts";

export async function runLiveEval(env: Record<string, string | undefined>, model?: MealGenerator) {
  const generate = boundedGenerator(
    env,
    model ??
      (await import("../supabase/functions/_shared/gemini.ts")).geminiGenerator(
        env.GEMINI_API_KEY ?? "",
        env.GEMINI_MODEL ?? "",
      ),
  );
  const days: Score[] = [];
  const recipes: Record<string, unknown> = {};
  for (const entry of dayCases.filter((c) => c.expect === "success")) {
    const started = Date.now();
    const result = await liveDay(entry.profile, entry.catalog, generate);
    if (result.status === "ready") recipes[entry.id] = result.meals;
    days.push({
      id: entry.id,
      kind: result.status === "ready" ? "success" : "refuse",
      outcome: result.status === "ready" ? "pass" : "fail",
      published: result.status === "ready",
      reason: result.status === "failed"
        ? result.reason
        : result.status === "deferred"
        ? "Quota deferred"
        : undefined,
      deferred: result.status === "deferred",
      ms: Date.now() - started,
    });
  }
  days.push(...dayCases.filter((c) => c.expect === "refuse").map(scoreDayCase));
  const weeks: Score[] = refusalCases.map(scoreWeeklyCase);
  for (const entry of weeklyProfiles) {
    for (const run of [1, 2]) {
      const started = Date.now();
      const result = await generateWeek(
        entry,
        async (_index, _history, _attempt, limits) => {
          const day = await liveDay(entry.profile, entry.catalog, generate, limits);
          return day.status === "ready"
            ? { status: "ready" as const, meals: day.meals }
            : day.status === "deferred"
            ? { status: "deferred" as const }
            : { status: "failed" as const, reason: day.reason };
        },
      );
      if (result.status === "ready") {
        recipes[entry.id + ":" + run] = result.plan.meals;
        weeks.push({
          ...scoreWeeklyCase({ ...entry, days: result.plan.meals }),
          id: entry.id + ":" + run,
          ms: Date.now() - started,
        });
      } else {
        weeks.push({
          id: entry.id + ":" + run,
          kind: "refuse",
          outcome: "fail",
          published: false,
          reason: result.status === "failed" ? result.reason : "Quota deferred",
          deferred: result.status === "deferred",
          ms: Date.now() - started,
        });
      }
    }
  }
  return { days, weeks, recipes };
}
export function boundedGenerator(env: Record<string, string | undefined>, generate: MealGenerator) {
  const max = Number(env.EVAL_MAX_MODEL_CALLS ?? "40");
  let used = 0;
  return (prompt: string) => {
    const bound = boundReached(used, max);
    if (bound) return Promise.reject(bound);
    used++;
    return generate(prompt);
  };
}
