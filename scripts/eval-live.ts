import { geminiGenerator } from "../supabase/functions/_shared/gemini.ts";
import { generateWeek } from "../supabase/functions/_shared/week.ts";
import { dayCases, weeklyProfiles } from "../evals/cases.ts";
import { type Score, scoreDayCase, scoreWeeklyCase } from "../evals/score.ts";
import { boundReached, liveDay, weekConstraints } from "./eval-helpers.ts";

export async function runLiveEval(env: Record<string, string | undefined>) {
  const generate = boundedGenerator(env);
  const days: Score[] = [];
  for (const entry of dayCases.filter((c) => c.expect === "success")) {
    const started = Date.now();
    const result = await liveDay(entry.profile, entry.catalog, generate);
    days.push({
      id: entry.id,
      kind: result.status === "ready" ? "success" : "refuse",
      outcome: result.status === "ready" ? "pass" : "fail",
      published: result.status === "ready",
      reason: result.status === "ready" ? undefined : result.status,
      ms: Date.now() - started,
    });
  }
  days.push(...dayCases.filter((c) => c.expect === "refuse").map(scoreDayCase));
  const weeks: Score[] = [];
  for (const entry of weeklyProfiles) {
    for (const run of [1, 2]) {
      const started = Date.now();
      if (!entry.feasible) {
        weeks.push({ ...scoreWeeklyCase(entry), id: entry.id + ":" + run });
        continue;
      }
      const result = await generateWeek(
        {
          profile: entry.profile,
          catalog: entry.catalog,
          stock: [],
          spentOre: 0,
          context: {
            now: "2026-01-04T10:00:00Z",
            shoppingDate: "2026-01-04",
            channel: "store",
            member: false,
            selfScan: false,
          },
        },
        async (_index, history) => {
          const constraints = weekConstraints(history, entry.catalog);
          const day = await liveDay(
            entry.profile,
            entry.catalog,
            generate,
            constraints.used,
            constraints.previousProteins,
            constraints.previousMain,
          );
          return day.status === "ready"
            ? { status: "ready" as const, meals: day.meals }
            : day.status === "deferred"
            ? { status: "deferred" as const }
            : { status: "failed" as const, reason: day.reason };
        },
      );
      if (result.status === "ready") {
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
          reason: result.status === "failed" ? result.reason : result.status,
          ms: Date.now() - started,
        });
      }
    }
  }
  return { days, weeks };
}
export function boundedGenerator(env: Record<string, string | undefined>) {
  const max = Number(env.EVAL_MAX_MODEL_CALLS ?? "40");
  let used = 0;
  const generate = geminiGenerator(env.GEMINI_API_KEY ?? "", env.GEMINI_MODEL ?? "");
  return (prompt: string) => {
    const bound = boundReached(used, max);
    if (bound) return Promise.reject(bound);
    used++;
    return generate(prompt);
  };
}
