import { boundReached, liveDay } from "../scripts/eval-helpers.ts";
import { generateDay } from "../supabase/functions/_shared/day.ts";
import { runLiveEval } from "../scripts/eval-live.ts";
import { dayCases, weeklyProfiles } from "../evals/cases.ts";
import { summarize } from "../evals/score.ts";
Deno.test("bounded runs resume at the next unfinished day without replaying successful model calls", async () => {
  const outputs = [
    ...dayCases.filter((c) => c.expect === "success").map((c) => c.output),
    ...weeklyProfiles.flatMap((c) => [...c.days, ...c.days]),
  ];
  let calls = 0;
  const model = () => Promise.resolve(JSON.stringify(outputs[calls++]));
  const first = await runLiveEval({ EVAL_MAX_MODEL_CALLS: "40" }, model);
  if (calls !== 40 || !first.pending || first.weeks.filter((c) => c.published).length !== 5) {
    throw Error("partial run");
  }
  const resumed = await runLiveEval(
    { EVAL_MAX_MODEL_CALLS: "40" },
    model,
    JSON.parse(JSON.stringify(first)),
  );
  if (
    Number(calls) !== 73 || resumed.pending ||
    resumed.weeks.filter((c) => c.published).length !== 10
  ) throw Error("replayed partial week");
});
Deno.test("quota exhaustion stops the batch immediately and preserves the partial result", async () => {
  let calls = 0;
  const result = await runLiveEval({ EVAL_MAX_MODEL_CALLS: "40" }, () => {
    calls++;
    return Promise.reject({ status: 429 });
  });
  if (calls !== 1 || !result.pending || result.weeks.some((c) => c.published)) {
    throw Error("quota loop");
  }
});
Deno.test("full runner uses ten independent weekly runs and rejects incomplete or deferred evidence", async () => {
  const outputs = [
    ...dayCases.filter((c) => c.expect === "success").map((c) => c.output),
    ...weeklyProfiles.flatMap((c) => [...c.days, ...c.days]),
  ];
  let calls = 0;
  const run = (limit: number) =>
    runLiveEval({ EVAL_MAX_MODEL_CALLS: String(limit) }, (prompt) => {
      const data = JSON.parse(prompt);
      if (
        data.week && data.week.remainingDays < 7 && !data.constraints.avoidDishSignatures.length
      ) throw Error("missing rotation");
      return Promise.resolve(JSON.stringify(outputs[calls++]));
    });
  const result = await run(73);
  if (calls !== 73 || result.weeks.filter((c) => c.published).length !== 10) {
    throw Error(JSON.stringify(result.weeks));
  }
  const score = () =>
    summarize(result, [{ clarity: 4, appeal: 4, variety: 4, effort: 4 }], true, "test", Date.now());
  if (!score().pass || summarize(result, [], true, "test", Date.now()).pass) {
    throw Error("human gate");
  }
  for (const row of result.weeks.filter((r) => r.published).slice(0, 2)) {
    row.outcome = "fail";
    row.published = false;
    row.kind = "refuse";
  }
  if (!score().pass || score().feasibleRate !== .8) throw Error("80% threshold");
  result.weeks.find((r) => r.outcome === "fail")!.deferred = true;
  if (score().pass) throw Error("deferred pass");
  calls = 0;
  const limited = await run(10);
  if (calls !== 10 || !limited.pending) throw Error("quota");
});

const profile = {
  store: "BEA" as const,
  exclusions: [],
  preferences: [],
  equipment: ["stove"],
  cookingMinutes: 20,
  budgetSek: 500,
  timezone: "UTC",
  schedule: {
    sunday: "10:00",
    thursday: "11:00",
    morning: "09:00",
    lunch: "13:00",
    dinner: "19:00",
  },
  targets: { kcal: 2000, protein: 100, carbs: 250, fat: 60 },
};

Deno.test("live eval quota bound defers instead of crashing generation", () => {
  const error = boundReached(0, 0);
  if (error?.status !== 429) throw Error("quota bound is not a deferrable 429");
  if (boundReached(0, 1)) throw Error("bound fired too early");
});

Deno.test("live eval records generation outages as failed days", async () => {
  const result = await liveDay(
    profile,
    [],
    () => Promise.reject(Error("Generation unavailable")),
  );
  if (result.status !== "failed") throw Error("outage crashed live eval");
});

Deno.test("planner still treats quota errors as deferred", async () => {
  const result = await generateDay(
    profile,
    [],
    () => Promise.reject({ status: 429 }),
    () => Promise.resolve(),
  );
  if (result.status !== "deferred") throw Error("quota");
});
