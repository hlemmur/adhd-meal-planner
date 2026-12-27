import { boundReached, liveDay } from "../scripts/eval-helpers.ts";
import { generateDay, type Recipe } from "../supabase/functions/_shared/day.ts";
import { runLiveEval } from "../scripts/eval-live.ts";
import { dayCases, weeklyProfiles } from "../evals/cases.ts";
import { summarize } from "../evals/score.ts";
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
