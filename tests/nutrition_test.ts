import {
  nutritionTargets,
  portion,
  resolveNutrition,
  slvRecord,
} from "../supabase/functions/_shared/nutrition.ts";

Deno.test("use exact records and explicit conversion factors for cooked portions, oils and sauces", () => {
  const food = { nummer: 1, namn: "Test grain", version: "2026-01-01" };
  const nutrients = [["ENERC", "kcal", 350], ["PROT", "g", 8], ["FAT", "g", 2], ["CHO", "g", 75]]
    .map(([euroFIRkod, enhet, varde]) => ({
      euroFIRkod,
      enhet,
      varde,
      viktGram: 100,
      matrisenhetkod: "W",
    }));
  const grain = slvRecord(food, nutrients, "raw");
  const amount = portion(grain, { amount: 150, unit: "g", basis: "cooked", cookedYield: 3 });
  if (amount.kcal !== 175 || amount.carbs !== 37.5) throw Error("cooked yield");
  const oil = { ...grain, per100: { kcal: 900, fat: 100, protein: 0, carbs: 0 } };
  if (portion(oil, { amount: 10, unit: "ml", basis: "raw", gramsPerMl: 0.9 }).fat !== 9) {
    throw Error("oil");
  }
  const label = {
    ...grain,
    source: "label" as const,
    id: "label",
    ean: "123",
    unit: "ml" as const,
  };
  if (
    resolveNutrition([grain, label], grain.id, "123") !== label ||
    portion(label, { amount: 20, unit: "ml", basis: "raw" }).kcal !== 70
  ) throw Error("label");
  for (
    const invalid of [
      () => resolveNutrition([grain, grain], grain.id),
      () => portion(grain, { amount: 50, unit: "g", basis: "cooked" }),
      () => slvRecord(food, nutrients.slice(1), "raw"),
    ]
  ) {
    try {
      invalid();
    } catch {
      continue;
    }
    throw Error("accepted unresolved nutrition");
  }
});

Deno.test("maintenance and snack targets use profile overrides before defaults", () => {
  const maintenance = {
    age: 30,
    heightCm: 170,
    weightKg: 70,
    sex: "female" as const,
    activityFactor: 1.55,
  };
  const calculated = nutritionTargets({ maintenance });
  if (
    Math.abs(calculated.daily.kcal - 2249.825) > 0.001 ||
    Math.abs(calculated.lunch.protein - 39.3719375) > 0.001
  ) throw Error("maintenance");
  const targets = { kcal: 2000, protein: 100, carbs: 250, fat: 65 };
  const plan = nutritionTargets({
    maintenance,
    targets,
    allocations: { breakfast: 0.2, lunch: 0.3, dinner: 0.4, snacks: 0.1 },
  });
  if (plan.snacks.kcal !== 200 || plan.breakfast.fat !== 13 || plan.dinner.protein !== 40) {
    throw Error("allocation");
  }
});
