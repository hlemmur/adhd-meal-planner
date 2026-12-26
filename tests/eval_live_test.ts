import { boundReached, liveDay } from "../scripts/eval-helpers.ts";
import { generateDay } from "../supabase/functions/_shared/day.ts";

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
