import type { MealGenerator, Progress } from "../supabase/functions/_shared/day.ts";
import { generateWeek } from "../supabase/functions/_shared/week.ts";
import { dayCases, refusalCases, weeklyProfiles } from "../evals/cases.ts";
import { type Score, scoreDayCase, scoreWeeklyCase } from "../evals/score.ts";
import { boundReached, liveDay } from "./eval-helpers.ts";

export type Batch = {
  days: Score[];
  weeks: Score[];
  recipes: Record<string, unknown>;
  pending?: Record<string, Progress>;
  calls: number;
};
export async function runLiveEval(
  env: Record<string, string | undefined>,
  model?: MealGenerator,
  previous?: Batch,
) {
  const days = previous?.days ?? dayCases.filter((c) => c.expect === "refuse").map(scoreDayCase);
  const weeks = previous?.weeks ?? refusalCases.map(scoreWeeklyCase);
  const recipes = previous?.recipes ?? {};
  let calls = previous?.calls ?? 0;
  let pending: Record<string, Progress> = previous?.pending ?? {};
  const finish = (deferred = false) => ({
    days,
    weeks,
    recipes,
    calls,
    pending: deferred ? pending : undefined,
  });
  const save = (key: string) => (progress: Progress) => {
    pending[key] = progress;
    return Promise.resolve();
  };
  const generate = boundedGenerator(
    env,
    model ??
      (await import("../supabase/functions/_shared/gemini.ts")).geminiGenerator(
        env.GEMINI_API_KEY ?? "",
        env.GEMINI_MODEL ?? "",
      ),
    () => calls++,
  );
  for (const entry of dayCases.filter((c) => c.expect === "success")) {
    if (days.some((r) => r.id === entry.id)) continue;
    const started = Date.now();
    const result = await liveDay(
      entry.profile,
      entry.catalog,
      generate,
      undefined,
      pending[entry.id],
      save(entry.id),
    );
    if (result.status === "deferred") return finish(true);
    pending = {};
    if (result.status === "ready") recipes[entry.id] = result.meals;
    days.push({
      id: entry.id,
      kind: result.status === "ready" ? "success" : "refuse",
      outcome: result.status === "ready" ? "pass" : "fail",
      published: result.status === "ready",
      reason: result.status === "failed" ? result.reason : undefined,

      ms: Date.now() - started,
    });
  }

  for (const entry of weeklyProfiles) {
    for (const run of [1, 2]) {
      const id = entry.id + ":" + run;
      if (weeks.some((r) => r.id === id)) continue;
      const started = Date.now();
      const result = await generateWeek(
        entry,
        async (_index, _history, _attempt, limits) => {
          const key = id + ":" + _attempt + ":" + _index;
          const day = await liveDay(
            entry.profile,
            entry.catalog,
            generate,
            limits,
            pending[key],
            save(key),
          );
          return day.status === "ready"
            ? { status: "ready" as const, meals: day.meals }
            : day.status === "deferred"
            ? { status: "deferred" as const }
            : { status: "failed" as const, reason: day.reason };
        },
      );
      if (result.status === "deferred") return finish(true);
      pending = {};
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
          reason: result.reason,

          ms: Date.now() - started,
        });
      }
    }
  }
  return finish();
}
export function boundedGenerator(
  env: Record<string, string | undefined>,
  generate: MealGenerator,
  onCall = () => {},
) {
  const max = Number(env.EVAL_MAX_MODEL_CALLS ?? "40");
  let used = 0;
  return (prompt: string) => {
    const bound = boundReached(used, max);
    if (bound) return Promise.reject(bound);
    used++;
    onCall();
    return generate(prompt);
  };
}
