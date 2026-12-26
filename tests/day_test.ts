import { generateDay, validateDay } from "../supabase/functions/_shared/day.ts";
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
  try {
    validateDay(over, profile, catalog);
  } catch (e) {
    if (String(e).includes("daily")) return;
  }
  throw Error("daily deviation accepted");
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
Deno.test("repair does not add excluded chicken when a blocked dairy main needs a replacement", async () => {
  const mixedCatalog = [
    { ...catalog[0]!, proteinGroup: "grain" },
    { ...catalog[0]!, id: "milk", name: "Milk", proteinGroup: "dairy" },
    {
      ...catalog[0]!,
      id: "chicken",
      name: "Chicken breast",
      proteinGroup: "poultry",
      per100: { kcal: 104, protein: 23, carbs: 0, fat: 1 },
    },
  ];
  const dairyOnly = day.map((meal) => ({
    ...meal,
    ingredients: [{ id: "milk", amount: Number(meal.ingredients[0]?.amount) }],
  }));
  const pescatarian = { ...profile, exclusions: ["poultry"] };
  const result = await generateDay(
    pescatarian,
    mixedCatalog,
    () => Promise.resolve(JSON.stringify(dairyOnly)),
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy"],
  );
  if (result.status !== "ready") throw Error("excluded chicken blocked repair");
  if (
    result.meals.some((meal) => meal.ingredients.some((item) => item.id === "chicken"))
  ) {
    throw Error("excluded chicken added");
  }
  validateDay(result.meals, pescatarian, mixedCatalog);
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
Deno.test("planner Gemini calls use low thinking for free-tier latency", async () => {
  if (plannerThinkingLevel !== "LOW") throw Error("thinking level");
  const source = await Deno.readTextFile(
    "supabase/functions/_shared/gemini.ts",
  );
  if (!source.includes("thinkingLevel: ThinkingLevel[plannerThinkingLevel]")) {
    throw Error("gemini thinking config");
  }
  if (!source.includes("prefer cheaper packs such as Alaska pollock, pangasius and sej")) {
    throw Error("gemini fish variety instruction");
  }
  if (source.includes("use only salmon")) {
    throw Error("gemini salmon-only instruction");
  }
});
Deno.test("a repeated dish signature is repaired instead of published", async () => {
  const variedCatalog = [...catalog, {
    ...catalog[0]!,
    id: "bean",
    name: "Bean",
  }];
  const varied = day.map((meal) => ({
    ...meal,
    title: "Bean",
    ingredients: [{ id: "bean", amount: meal.ingredients[0]!.amount }],
  }));
  let calls = 0;
  const result = await generateDay(
    profile,
    variedCatalog,
    (prompt) => {
      calls++;
      if (
        !prompt.includes("avoidDishSignatures") || !prompt.includes("grain")
      ) {
        throw Error("missing used signatures");
      }
      return Promise.resolve(JSON.stringify(calls === 1 ? day : varied));
    },
    () => Promise.resolve(),
    { attempt: 0 },
    ["grain"],
  );
  if (result.status !== "ready" || calls !== 2) throw Error("repeat accepted");
  if (result.meals.some((meal) => meal.ingredients[0]?.id !== "bean")) {
    throw Error("repeat not repaired");
  }
});
Deno.test("a repeated consecutive protein group is repaired instead of published", async () => {
  const proteinCatalog = [
    { ...catalog[0]!, proteinGroup: "grain" },
    { ...catalog[0]!, id: "bean", name: "Bean", proteinGroup: "plant" },
  ];
  const varied = day.map((meal) => ({
    ...meal,
    title: "Bean",
    ingredients: [{ id: "bean", amount: meal.ingredients[0]!.amount }],
  }));
  let calls = 0;
  const result = await generateDay(
    profile,
    proteinCatalog,
    () => {
      calls++;
      return Promise.resolve(JSON.stringify(calls === 1 ? day : varied));
    },
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["grain"],
  );
  if (result.status !== "ready" || calls !== 1) {
    throw Error("protein repeat accepted");
  }
  if (
    result.meals.some((meal) => meal.ingredients.every((item) => item.id !== "bean"))
  ) {
    throw Error("protein main not repaired");
  }
});
Deno.test("a repeated breakfast protein main is repaired by promoting another ingredient", async () => {
  const mixedCatalog = [
    { ...catalog[0]!, proteinGroup: "grain" },
    { ...catalog[0]!, id: "milk", name: "Milk", proteinGroup: "dairy" },
  ];
  const dairyMain = day.map((meal) => {
    const amount = Number(meal.ingredients[0]?.amount);
    return {
      ...meal,
      ingredients: [
        { id: "grain", amount: amount * 0.4 },
        { id: "milk", amount: amount * 0.6 },
      ],
    };
  });
  let calls = 0;
  const result = await generateDay(
    profile,
    mixedCatalog,
    () => {
      calls++;
      return Promise.resolve(JSON.stringify(dairyMain));
    },
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy"],
  );
  if (result.status !== "ready" || calls !== 1) {
    throw Error("protein main not repaired");
  }
  const breakfast = result.meals.find((meal) => meal.meal === "breakfast")!;
  const main = breakfast.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
  if (main.id !== "grain") throw Error("dairy remained breakfast main");
});
Deno.test("a dairy-only breakfast gains a non-dairy main from the catalog", async () => {
  const mixedCatalog = [
    { ...catalog[0]!, proteinGroup: "grain" },
    { ...catalog[0]!, id: "milk", name: "Milk", proteinGroup: "dairy" },
  ];
  const dairyOnly = day.map((meal) => ({
    ...meal,
    ingredients: [{ id: "milk", amount: Number(meal.ingredients[0]?.amount) }],
  }));
  let calls = 0;
  const result = await generateDay(
    profile,
    mixedCatalog,
    () => {
      calls++;
      return Promise.resolve(JSON.stringify(dairyOnly));
    },
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy"],
  );
  if (result.status !== "ready" || calls !== 1) {
    throw Error("catalog main not added");
  }
  const breakfast = result.meals.find((meal) => meal.meal === "breakfast")!;
  const main = breakfast.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
  if (main.id !== "grain") throw Error("dairy remained breakfast main");
});
Deno.test("a blocked grain breakfast uses the highest-protein unused catalog group", async () => {
  const mixedCatalog = [
    { ...catalog[0]!, proteinGroup: "grain" },
    { ...catalog[0]!, id: "milk", name: "Milk", proteinGroup: "dairy" },
    {
      ...catalog[0]!,
      id: "chicken",
      name: "Chicken",
      proteinGroup: "poultry",
      per100: { kcal: 200, protein: 10, carbs: 25, fat: 6 },
    },
  ];
  const dairyOnly = day.map((meal) => ({
    ...meal,
    ingredients: [{ id: "milk", amount: Number(meal.ingredients[0]?.amount) }],
  }));
  const result = await generateDay(
    profile,
    mixedCatalog,
    () => Promise.resolve(JSON.stringify(dairyOnly)),
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy", "grain"],
  );
  if (result.status !== "ready") throw Error("high protein main missing");
  const breakfast = result.meals.find((meal) => meal.meal === "breakfast")!;
  const main = breakfast.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
  if (main.id !== "chicken") throw Error("unused protein group not used");
});
Deno.test("portion repair keeps an unused protein main after scaling", async () => {
  const mixedCatalog = [
    { ...catalog[0]!, proteinGroup: "grain" },
    { ...catalog[0]!, id: "milk", name: "Milk", proteinGroup: "dairy" },
    { ...catalog[0]!, id: "chicken", name: "Chicken", proteinGroup: "poultry" },
  ];
  const dairyMain = day.map((meal) => {
    const amount = Number(meal.ingredients[0]?.amount);
    return {
      ...meal,
      ingredients: meal.meal === "breakfast"
        ? [
          { id: "grain", amount: amount * 0.4 },
          { id: "milk", amount: amount * 0.6 },
        ]
        : [{ id: "grain", amount }],
    };
  });
  const result = await generateDay(
    profile,
    mixedCatalog,
    () => Promise.resolve(JSON.stringify(dairyMain)),
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy"],
  );
  if (result.status !== "ready") throw Error("scaled protein main lost");
  const breakfast = result.meals.find((meal) => meal.meal === "breakfast")!;
  const main = breakfast.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
  if (main.id === "milk") throw Error("dairy remained breakfast main");
});
Deno.test("overlong cooking steps are repaired without another model call", async () => {
  const slow = structuredClone(day);
  slow[0]!.steps[1]!.minutes = 30;
  let calls = 0;
  const result = await generateDay(profile, catalog, () => {
    calls++;
    return Promise.resolve(JSON.stringify(slow));
  }, () => Promise.resolve());
  if (result.status !== "ready" || calls !== 1) {
    throw Error("cooking time not repaired");
  }
  validateDay(result.meals, profile, catalog);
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
