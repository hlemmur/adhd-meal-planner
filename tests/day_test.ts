import {
  dishIdentity,
  evaluateDay,
  generateDay,
  type Ingredient,
  validateDay,
} from "../supabase/functions/_shared/day.ts";
import { plannerThinkingLevel } from "../supabase/functions/_shared/gemini-config.ts";
import type { Profile } from "../supabase/functions/_shared/profile.ts";
const profile: Profile = {
  store: "BEA",
  exclusions: ["peanut"],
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
const catalog = [{
  id: "grain",
  name: "Grain",
  source: "label" as const,
  version: "test",
  url: "https://example.invalid",
  basis: "raw" as const,
  unit: "g" as const,
  per100: { kcal: 200, protein: 10, carbs: 25, fat: 6 },
  tags: [],
}];
const day = ["breakfast", "lunch", "dinner"].map((meal, i) => ({
  meal,
  title: "Grain",
  cuisine: "test",
  ingredients: [{ id: "grain", amount: [250, 350, 400][i] }],
  equipment: ["stove"],
  steps: [{ text: "Prepare grain", minutes: 3, heat: "off" }, {
    text: "Cook grain",
    minutes: 10,
    heat: "medium",
  }, { text: "Serve", minutes: 1, heat: "off" }],
}));
Deno.test("a resumed repair uses the remaining attempt and persists a validated result", async () => {
  let saved = 0;
  const result = await generateDay(profile, catalog, (prompt) => {
    if (!prompt.includes("Malformed JSON") || prompt.includes("budgetSek")) {
      throw Error("wrong context");
    }
    return Promise.resolve(JSON.stringify(day));
  }, (state) => {
    if (state.meals) saved = state.attempt;
    return Promise.resolve();
  }, { attempt: 2, reason: "Malformed JSON" });
  if (result.status !== "ready" || saved !== 3) throw Error("repair failed");
  const over = day.map((m) => ({
    ...m,
    ingredients: m.ingredients.map((i) => ({ ...i, amount: i.amount! * 1.12 })),
  }));
  validateDay(over, profile, catalog);
  if (evaluateDay(over, profile, catalog).daily.kcal.tier !== 3) {
    throw Error("daily tier");
  }
});
Deno.test("validate known quantities and independently reject diet, time and target violations", () => {
  if (validateDay(day, profile, catalog)[0]?.nutrition.kcal !== 500) {
    throw Error("wrong nutrition");
  }
  for (
    const change of [
      { ingredients: [{ id: "fake", amount: 250 }] },
      { ingredients: [{ id: "grain", amount: 300 }] },
      { title: "Peanut grain" },
      { equipment: ["oven"] },
      { steps: day[0]!.steps.map((s) => ({ ...s, minutes: 10 })) },
    ]
  ) {
    try {
      validateDay(
        [{ ...day[0], ...change }, ...day.slice(1)],
        profile,
        catalog,
      );
    } catch {
      continue;
    }
    throw Error("invalid meal accepted");
  }
});
Deno.test("pescatarian exclusions reject chicken and beef catalog items", () => {
  const meatCatalog = [
    catalog[0]!,
    {
      ...catalog[0]!,
      id: "chicken",
      name: "Chicken breast",
      proteinGroup: "poultry",
    },
    {
      ...catalog[0]!,
      id: "beef",
      name: "Beef mince",
      proteinGroup: "beef",
    },
  ];
  const pescatarian = {
    ...profile,
    exclusions: ["poultry", "beef"],
  };
  for (const id of ["chicken", "beef"]) {
    try {
      validateDay(
        day.map((meal) => ({
          ...meal,
          ingredients: [{ id, amount: meal.ingredients[0]!.amount }],
        })),
        pescatarian,
        meatCatalog,
      );
    } catch (error) {
      if (String(error).includes("Unresolved or excluded ingredient")) continue;
    }
    throw Error(id + " accepted");
  }
  validateDay(day, pescatarian, meatCatalog);
});
Deno.test("planner constraints omit excluded chicken and keep allowed fish", async () => {
  const mixedCatalog = [
    catalog[0]!,
    {
      ...catalog[0]!,
      id: "chicken",
      name: "Chicken breast",
      proteinGroup: "poultry",
    },
    {
      ...catalog[0]!,
      id: "fish",
      name: "Salmon",
      proteinGroup: "fish",
    },
  ];
  await generateDay(
    { ...profile, exclusions: ["poultry"], preferences: ["Pescatarian"] },
    mixedCatalog,
    (prompt) => {
      if (prompt.includes("chicken") || prompt.includes("Chicken breast")) {
        throw Error("excluded chicken sent to planner");
      }
      if (!prompt.includes("fish") || !prompt.includes("Pescatarian")) {
        throw Error("allowed fish or preference missing");
      }
      return Promise.resolve(JSON.stringify(day));
    },
    () => Promise.resolve(),
  );
});
Deno.test("repair is bounded and quota exhaustion defers without another request", async () => {
  let calls = 0;
  const result = await generateDay(profile, catalog, () => {
    calls++;
    return Promise.resolve("[]");
  }, () => Promise.resolve());
  if (result.status !== "failed" || calls !== 3) {
    throw Error("unbounded repair");
  }
  const deferred = await generateDay(
    profile,
    catalog,
    () => Promise.reject({ status: 429 }),
    () => Promise.resolve(),
  );
  if (deferred.status !== "deferred") throw Error("quota");
});
Deno.test("a slow recipe must be regenerated with different instructions", async () => {
  const slow = structuredClone(day);
  slow[0]!.steps[1]!.minutes = 30;
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify(slow)),
    () => Promise.resolve(),
  );
  if (result.status !== "failed" || result.reason !== "Cooking time exceeded") {
    throw Error("invented shorter timings");
  }
});
Deno.test("allowed ingredients keep the same rules regardless of name or group", async () => {
  for (const proteinGroup of ["fish", "legume", "new-group"]) {
    const products = [{ ...catalog[0]!, proteinGroup }];
    const result = await generateDay(
      profile,
      products,
      () => Promise.resolve(JSON.stringify(day)),
      () => Promise.resolve(),
    );
    if (result.status !== "ready" || result.meals[2]?.ingredients[0]?.amount !== 400) {
      throw Error("ingredient-specific portion cap");
    }
  }
});
Deno.test("planner Gemini calls use low thinking for free-tier latency", async () => {
  if (plannerThinkingLevel !== "LOW") throw Error("thinking level");
  const source = await Deno.readTextFile(
    "supabase/functions/_shared/gemini.ts",
  );
  if (!source.includes("thinkingLevel: ThinkingLevel[plannerThinkingLevel]")) {
    throw Error("gemini thinking config");
  }
  if (/salmon|kvarg|pangasius|tofu|oats/i.test(source)) {
    throw Error("profile-specific instructions");
  }
});
Deno.test("repeated recipes are retried without rewriting ingredients", async () => {
  const products = ["grain", "a", "b", "c"].map((id) => ({ ...catalog[0]!, id, name: id }));
  const varied = day.map((meal, i) => ({
    ...meal,
    title: "Recipe " + i,
    ingredients: [{ id: products[i + 1]!.id, amount: meal.ingredients[0]!.amount }],
  }));
  let calls = 0;
  const result = await generateDay(
    profile,
    products,
    (prompt) => {
      calls++;
      if (!prompt.includes("avoidDishSignatures") || !prompt.includes("grain")) {
        throw Error(
          "missing signatures",
        );
      }
      return Promise.resolve(JSON.stringify(calls === 1 ? day : varied));
    },
    () => Promise.resolve(),
    undefined,
    { used: ['["grain"]'], previousProteins: [], previousMain: "" },
  );
  if (result.status !== "ready" || calls !== 2) throw Error("repeat accepted");
});
Deno.test("out-of-tolerance portions are repaired without another model call", async () => {
  const over = structuredClone(day);
  over[0]!.ingredients[0]!.amount = 300;
  let calls = 0;
  const result = await generateDay(profile, catalog, () => {
    calls++;
    return Promise.resolve(JSON.stringify(over));
  }, () => Promise.resolve());
  if (result.status !== "ready" || calls !== 1) {
    throw Error("portion repair skipped");
  }
  validateDay(result.meals, profile, catalog);
});
Deno.test("a deadline error retries within the attempt budget", async () => {
  let calls = 0;
  const result = await generateDay(profile, catalog, () => {
    calls++;
    if (calls === 1) return Promise.reject({ status: 504 });
    return Promise.resolve(JSON.stringify(day));
  }, () => Promise.resolve());
  if (result.status !== "ready" || calls !== 2) throw Error("deadline retry");
});

Deno.test("a malformed first response is repaired without carrying private measurements", async () => {
  const saved: number[] = [];
  let calls = 0;
  const result = await generateDay(
    {
      ...profile,
      maintenance: {
        age: 37,
        weightKg: 71,
        heightCm: 172,
        sex: "male",
        activityFactor: 1.55,
      },
    },
    catalog,
    (prompt) => {
      if (prompt.includes("weightKg") || prompt.includes("heightCm")) {
        throw Error("private input");
      }
      calls++;
      return Promise.resolve(calls === 1 ? "invalid" : JSON.stringify(day));
    },
    (state) => {
      saved.push(state.attempt);
      return Promise.resolve();
    },
  );
  if (result.status !== "ready" || calls !== 2 || saved.join() !== "1,1,2,2") {
    throw Error("repair checkpoint");
  }
});
Deno.test("a failed day saves the invalid recipe for replay", async () => {
  const saved: { reason?: string; recipe?: unknown }[] = [];
  const invalid = [{
    meal: "breakfast",
    title: "Broken",
    cuisine: "test",
    ingredients: [],
  }];
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify(invalid)),
    (state) => {
      saved.push(state);
      return Promise.resolve();
    },
  );
  if (result.status !== "failed") throw Error("invalid day accepted");
  if (!saved.some((state) => Array.isArray(state.recipe))) {
    throw Error("invalid recipe not saved");
  }
});

Deno.test("elapsed time uses independent tiers and keeps hard restrictions", () => {
  for (
    const [minutes, tier] of [[21, 1], [21.001, 2], [22, 2], [22.001, 3], [
      23,
      3,
    ], [23.001, null]] as const
  ) {
    const recipes = structuredClone(day);
    recipes[0]!.steps[1]!.minutes = minutes - 4;
    const time = evaluateDay(recipes, profile, catalog).meals[0]!.time;
    if (
      time.tier !== tier || time.fraction !== (minutes - 20) / 20 ||
      !time.reason
    ) throw Error("time " + minutes);
    for (
      const change of [{ equipment: ["oven"] }, { title: "Peanut grain" }, {
        ingredients: [{ id: "grain", amount: 250 }],
      }]
    ) {
      const bad = [{ ...recipes[0], ...change }, ...recipes.slice(1)];
      const foods = change.ingredients ? [{ ...catalog[0]!, tags: ["peanut"] }] : catalog;
      if (accepts(bad, foods)) throw Error("hard restriction bypassed");
    }
    if (accepts(recipes, catalog) !== (tier !== null)) {
      throw Error("time limit");
    }
  }
});
function accepts(recipes: unknown, foods: Ingredient[]) {
  try {
    validateDay(recipes, profile, foods);
    return true;
  } catch {
    return false;
  }
}

Deno.test("meal and daily nutrition retain signed deviations for each nutrient", () => {
  for (
    const [factor, tier] of [[1.05, 1], [1.05001, 2], [.90, 2], [.89999, 3], [
      1.15,
      3,
    ], [1.15001, null]] as const
  ) {
    const recipes = structuredClone(day);
    for (const recipe of recipes) {
      const food = recipe.ingredients[0]!;
      food.amount = food.amount! * factor;
    }
    const result = evaluateDay(recipes, profile, catalog);
    if (
      result.meals.length !== 3 || accepts(recipes, catalog) !== (tier !== null)
    ) throw Error("daily boundary");
    for (
      const item of [
        result.daily,
        ...result.meals.map((m) => m.nutrition),
      ]
    ) {
      for (const key of ["protein", "kcal", "fat", "carbs"] as const) {
        if (
          item[key].tier !== tier ||
          Math.abs(item[key].fraction - (factor - 1)) > 1e-12
        ) throw Error(key);
      }
    }
  }
  const foods = [{
    ...catalog[0]!,
    per100: { kcal: 200, protein: 9, carbs: 26.5, fat: 6.9 },
  }];
  const { daily } = evaluateDay(day, profile, foods);
  if (
    daily.protein.tier !== 2 || daily.carbs.tier !== 2 ||
    daily.fat.tier !== 3 || daily.kcal.tier !== 1
  ) throw Error("independent tiers");
});

Deno.test("dish identity ignores titles and garnish but distinguishes preparation", () => {
  const bowl = {
    ...day[0]!,
    method: "pan crisp",
    style: "bowl",
    ingredients: [{ id: "grain", amount: 220 }, { id: "beans", amount: 130 }, {
      id: "lemon",
      amount: 3,
    }],
  };
  const renamed = {
    ...bowl,
    title: "New name",
    cuisine: "Different",
    ingredients: [{ id: "beans", amount: 100 }, { id: "grain", amount: 190 }, {
      id: "parsley",
      amount: 3,
    }],
  };
  if (dishIdentity(bowl) !== dishIdentity(renamed)) {
    throw Error("garnish changed identity");
  }
  if (
    dishIdentity(bowl) ===
      dishIdentity({ ...renamed, method: "bake", style: "cakes" })
  ) throw Error("distinct preparation lost");
  if (
    dishIdentity(bowl) ===
      dishIdentity({
        ...renamed,
        ingredients: [{ id: "grain", amount: 180 }, {
          id: "fish",
          amount: 120,
        }],
      })
  ) throw Error("substitution");
});
