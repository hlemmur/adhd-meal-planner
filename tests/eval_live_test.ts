import { boundReached, liveDay } from "../scripts/eval-helpers.ts";
import { generateDay, type Recipe } from "../supabase/functions/_shared/day.ts";
import { runLiveEval } from "../scripts/eval-live.ts";
import { dayCases, promptVersion, weeklyProfiles } from "../evals/cases.ts";
import { reviewLive, summarize } from "../evals/score.ts";
import { runSchedule } from "../supabase/functions/_shared/schedule.ts";
import { chooseWeek } from "../supabase/functions/_shared/week.ts";
import { render } from "../supabase/functions/_shared/checklist.ts";
function mockModel() {
  let calls = 0;
  const model = (prompt: string) => {
    const data = JSON.parse(prompt);
    calls++;
    if (data.concepts) {
      const fixture = weeklyProfiles[Math.floor((calls - 4) / 4)]!;
      return Promise.resolve(
        JSON.stringify(
          (fixture.days as Recipe[][]).flat().map((recipe, index) => ({
            index,
            meal: recipe.meal,
            cuisine: recipe.cuisine,
            method: "pan crisp",
            style: "bowl",
            flavour: "citrus",
            texture: "crisp",
            equipment: recipe.equipment,
            ingredients: recipe.ingredients.map((item, i) => ({
              ...item,
              role: ["base", "main", "vegetable", "pantry"][i],
            })),
          })),
        ),
      );
    }
    if (!data.weeklyRecipes) return Promise.resolve(JSON.stringify(dayCases[0]!.output));
    return Promise.resolve(
      JSON.stringify(
        data.weeklyRecipes.map((
          { index, ingredients }: { index: number; ingredients: { name: string }[] },
        ) => ({
          index,
          title: "Dish " + index,
          cuisine: "style" + index % 4,
          equipment: [],
          steps: [{ text: "Prep", minutes: 1, heat: "off" }, {
            text: "Cook " + ingredients.map((item) => item.name).join(" "),
            minutes: 1,
            heat: "low",
          }, { text: "Serve", minutes: 1, heat: "off" }],
        })),
      ),
    );
  };
  return { model, count: () => calls };
}
Deno.test("bounded runs resume at the next unfinished case without replaying successful model calls", async () => {
  const { model, count } = mockModel();
  const first = await runLiveEval({ EVAL_MAX_MODEL_CALLS: "14" }, model);
  if (count() !== 14 || !first.pending || first.weeks.filter((c) => c.published).length !== 5) {
    throw Error("partial run");
  }
  const resumed = await runLiveEval(
    { EVAL_MAX_MODEL_CALLS: "14" },
    model,
    JSON.parse(JSON.stringify(first)),
  );
  if (count() !== 23 || resumed.pending || resumed.weeks.filter((c) => c.published).length !== 10) {
    throw Error("replayed partial week");
  }
});
Deno.test("missing or invalid live bounds fail before any model calls", async () => {
  const { model, count } = mockModel();
  for (
    const env of [
      {},
      { EVAL_MAX_MODEL_CALLS: "0" },
      { EVAL_MAX_MODEL_CALLS: "1.5" },
      { EVAL_MAX_MODEL_CALLS: "23", EVAL_CONCURRENCY: "2" },
    ]
  ) {
    const refused = await runLiveEval(env, model).then(() => false, () => true);
    if (!refused || count()) throw Error("unbounded live attempt");
  }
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
  const { model, count } = mockModel();
  const result = await runLiveEval({ EVAL_MAX_MODEL_CALLS: "23" }, model);
  if (count() !== 23 || result.weeks.filter((c) => c.published).length !== 10) {
    throw Error("coverage");
  }
  const rating = { clarity: 4, appeal: 4, variety: 4, effort: 4 };
  const scores = Object.values(result.recipes).flat(2).map(() => rating);
  const score = () => summarize(result, scores, true, "test", Date.now());
  const generated = [...result.days, ...result.weeks].filter((row) => row.published);
  console.log("Synthetic generation peak", {
    cpuMs: Math.max(...generated.map((row) => row.cpuMs ?? 0)),
    wallMs: Math.max(...generated.map((row) => row.ms)),
  });
  if (!generated.every((row) => row.cpuMs !== undefined && row.cpuMs >= 0 && row.ms >= 0)) {
    throw Error("missing per-request timing");
  }
  const day = result.days.find((row) => row.published)!;
  const original = result.recipes[day.id];
  result.recipes[day.id] = [{}, {}, {}];
  if (score().pass) throw Error("review accepted invalid saved output");
  result.recipes[day.id] = original;
  const week = result.weeks.find((row) => row.published)!;
  const saved = week.proposal;
  delete week.proposal;
  if (score().pass) throw Error("review accepted missing weekly evidence");
  week.proposal = saved;
  const cpu = week.cpuMs;
  week.cpuMs = 2000;
  if (score().pass) throw Error("CPU limit ignored");
  week.cpuMs = cpu;
  const wall = week.ms;
  week.ms = 150000;
  if (score().pass) throw Error("worker lifetime ignored");
  week.ms = wall;
  if (summarize(result, [rating], true, "test", Date.now()).pass) {
    throw Error("A single rating cannot cover the full batch");
  }
  if (!score().pass || summarize(result, [], true, "test", Date.now()).pass) {
    throw Error("human gate");
  }
  for (const row of result.weeks.filter((r) => r.published).slice(0, 2)) {
    row.outcome = "fail";
    row.published = false;
    row.kind = "refuse";
    delete result.recipes[row.id];
  }
  scores.length = Object.values(result.recipes).flat(2).length;
  if (!score().pass || score().feasibleRate !== .8) throw Error("80% threshold");
  result.weeks.find((r) => r.outcome === "fail")!.deferred = true;
  if (score().pass) throw Error("deferred pass");
  const limited = await runLiveEval({ EVAL_MAX_MODEL_CALLS: "10" }, model);
  if (limited.calls !== 10 || !limited.pending) throw Error("quota");
});

Deno.test("the pilot review accepts only complete identified days and rechecks the full batch", async () => {
  const { model } = mockModel();
  const result = await runLiveEval({ EVAL_MAX_MODEL_CALLS: "23" }, model);
  const saved = { ...result, live: true, runId: "test-run", model: "test", promptVersion };
  const rating = { clarity: 4, appeal: 4, variety: 4, effort: 4 };
  const sample = {
    runId: saved.runId,
    caseId: "balanced:1",
    days: [5, 6],
    scores: Array(6).fill(rating),
  };
  const report = reviewLive(saved, sample);
  if (
    !report.pass || report.human.reviewed !== 6 || report.human.published !== 233 ||
    report.human.sample?.caseId !== sample.caseId
  ) throw Error("missing sample scope");
  if (!reviewLive(saved, { ...sample, days: [1], scores: sample.scores.slice(0, 3) }).pass) {
    throw Error("single full day");
  }
  for (
    const ratings of [
      { ...sample, runId: "another" },
      { ...sample, days: [5, 5] },
      { ...sample, days: [5, 8] },
      { ...sample, caseId: "missing" },
      { ...sample, scores: sample.scores.slice(0, 5) },
      { ...sample, scores: Array(6).fill({ ...rating, variety: 3 }) },
    ]
  ) {
    if (reviewLive(saved, ratings).pass) throw Error("invalid sample passed");
  }
  const published = saved.weeks.find((week) => week.id === "maintenance:1")!;
  delete published.proposal;
  if (reviewLive(saved, sample).pass) throw Error("unreviewed case bypassed validation");
});

Deno.test("a generated proposal survives an interrupted send and drives seven days of delivery", async () => {
  const { model } = mockModel();
  const batch = await runLiveEval({ EVAL_MAX_MODEL_CALLS: "5" }, model);
  const entry = weeklyProfiles[0]!;
  const id = entry.id + ":1";
  const state = {
    version: 3,
    checked: [],
    catalog: entry.catalog,
    plan: chooseWeek(entry, [batch.recipes[id] as Recipe[][]]),
  };
  const evidence = batch.weeks.find((row) => row.id === id)!.proposal!;
  const expected = render(state, "proposal");
  let cursor = 0;
  let event = "sunday";
  let day = 0;
  let completed = 0;
  const rpc = (name: string, args?: Record<string, unknown>) => {
    if (name === "claim_schedule") {
      return Promise.resolve({ event, slot: event, state, cursor, day, lease: "test" });
    }
    if (name === "finish_schedule") {
      if (event === "sunday" && args?.p_version !== state.version) throw Error("stale version");
      if (args?.p_cursor) cursor = Number(args.p_cursor);
      else completed++;
    }
    return Promise.resolve(true);
  };
  const sent: string[] = [];
  let interrupt = true;
  const send = (message: { text?: string }) => {
    if (interrupt && cursor === 1) {
      interrupt = false;
      return Promise.reject(Error("offline"));
    }
    sent.push(message.text!);
    return Promise.resolve();
  };
  await runSchedule(101, rpc, send).catch((e) => {
    if (e.message !== "offline") throw e;
  });
  if (cursor !== 1 || completed) throw Error("lost checkpoint");
  await runSchedule(101, rpc, send);
  if (
    sent.length !== evidence.delivery.menuMessages + evidence.delivery.shoppingMessages ||
    sent.some((message, i) => message !== expected[i]!.text)
  ) throw Error("missing or repeated proposal");
  for (day = 0; day < 7; day++) {
    for (event of ["morning", "lunch", "dinner"]) {
      cursor = 0;
      const start = sent.length;
      await runSchedule(101, rpc, send);
      const messages = sent.slice(start);
      const meals = state.plan.meals[day]!.filter((meal) =>
        event === "morning" || meal.meal === event
      );
      if (
        messages.length !== meals.length ||
        meals.some((meal, i) => !messages[i]!.includes(meal.title))
      ) {
        throw Error("missing daily delivery");
      }
    }
  }
  if (completed !== 22) throw Error("incomplete week");
  console.log("Synthetic deliveries", { proposal: "resumed", daily: completed - 1 });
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
