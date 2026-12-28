import { cpuUsage } from "node:process";
import type { MealGenerator, Progress } from "../supabase/functions/_shared/day.ts";
import { generateConceptWeek } from "../supabase/functions/_shared/layout.ts";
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
function timer() {
  const start = performance.now();
  const cpu = cpuUsage();
  return () => {
    const { user, system } = cpuUsage(cpu);
    return { ms: performance.now() - start, cpuMs: (user + system) / 1000 };
  };
}

export async function runLiveEval(
  env: Record<string, string | undefined>,
  model?: MealGenerator,
  previous?: Batch,
) {
  const max = Number(env.EVAL_MAX_MODEL_CALLS);
  if (!Number.isSafeInteger(max) || max < 1 || Number(env.EVAL_CONCURRENCY ?? "1") !== 1) {
    throw Error("Invalid eval bounds");
  }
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
    max,
    model ??
      (await import("../supabase/functions/_shared/gemini.ts")).geminiGenerator(
        env.GEMINI_API_KEY ?? "",
        env.GEMINI_MODEL ?? "",
      ),
    () => calls++,
  );
  for (const entry of dayCases.filter((c) => c.expect === "success")) {
    if (days.some((r) => r.id === entry.id)) continue;
    const elapsed = timer();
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
    if (result.status === "ready") {
      const score = scoreDayCase({ ...entry, output: result.meals });
      if (score.published) recipes[entry.id] = result.meals;
      days.push({ ...score, ...elapsed() });
    } else {
      days.push({
        id: entry.id,
        kind: "refuse",
        outcome: "fail",
        published: false,
        reason: result.reason,
        ...elapsed(),
      });
    }
  }

  for (const entry of weeklyProfiles) {
    for (const run of [1, 2]) {
      const id = entry.id + ":" + run;
      if (weeks.some((r) => r.id === id)) continue;
      const elapsed = timer();
      const result = await generateConceptWeek(entry, generate, {
        previous: pending[id]?.recipe,
        save: (recipe) => save(id)({ attempt: 1, recipe }),
      });
      if (result.status === "deferred") return finish(true);
      pending = {};
      if (result.status === "ready") {
        const score = scoreWeeklyCase({ ...entry, id, days: result.plan.meals });
        if (score.published) recipes[id] = result.plan.meals;
        weeks.push({ ...score, ...elapsed() });
      } else {
        weeks.push({
          id: entry.id + ":" + run,
          kind: "refuse",
          outcome: "fail",
          published: false,
          reason: result.reason,
          ...elapsed(),
        });
      }
    }
  }
  return finish();
}
function boundedGenerator(
  max: number,
  generate: MealGenerator,
  onCall = () => {},
) {
  let used = 0;
  return (prompt: string) => {
    const bound = boundReached(used, max);
    if (bound) return Promise.reject(bound);
    used++;
    onCall();
    return generate(prompt);
  };
}
