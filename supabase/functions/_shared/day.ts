import { type NutritionRecord, nutritionTargets, portion } from "./nutrition.ts";
import type { Macros, Profile } from "./profile.ts";
export type Ingredient = NutritionRecord & { tags: string[]; proteinGroup?: string };
export type Recipe = {
  meal: string;
  title: string;
  cuisine: string;
  ingredients: { id: string; amount: number }[];
  equipment: string[];
  steps: { text: string; minutes: number; heat: string }[];
};
export type Meal = Recipe & { nutrition: Macros; minutes: number };
const keys = ["kcal", "protein", "fat", "carbs"] as const;
function check(total: Macros, target: Macros, tolerance: number, meal: string) {
  for (const k of keys) {
    if (
      !Number.isFinite(total[k]) || Math.abs(total[k] - target[k]) > target[k] * tolerance + 1e-8
    ) throw Error(meal + " " + k + " outside tolerance");
  }
}
function present(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}
function allowed(profile: Profile, ingredient: Ingredient) {
  return !profile.exclusions.some((x) =>
    [ingredient.name, ingredient.proteinGroup ?? "", ...ingredient.tags].some((t) =>
      t.toLowerCase().includes(x.toLowerCase())
    )
  );
}
export function validateDay(input: unknown, profile: Profile, catalog: Ingredient[]): Meal[] {
  const targets = nutritionTargets(profile);
  const slots = [
    "breakfast",
    "lunch",
    "dinner",
    ...(targets.snacks.kcal ? ["snacks"] : []),
  ] as (keyof typeof targets)[];
  if (!Array.isArray(input) || input.length !== slots.length) throw Error("Missing meals");
  const total = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  const meals = slots.map((meal) => {
    const r = input.find((x: Recipe) => x?.meal === meal) as Recipe;
    if (
      !r || !present(r.title) || !present(r.cuisine) || !Array.isArray(r.ingredients) ||
      !r.ingredients.length ||
      !Array.isArray(r.equipment) || r.equipment.some((x) => !profile.equipment.includes(x)) ||
      !Array.isArray(r.steps) || r.steps.length < 3 || r.steps.length > 5
    ) throw Error("Invalid " + meal);
    const minutes = r.steps.reduce((sum, s) => {
      if (!present(s?.text) || !present(s.heat) || !Number.isFinite(s.minutes) || s.minutes <= 0) {
        throw Error("Invalid step");
      }
      return sum + s.minutes;
    }, 0);
    if (minutes > profile.cookingMinutes) throw Error("Cooking time exceeded");
    const instructions = [r.title, ...r.steps.map((s) => s.text)].join(" ").toLowerCase();
    if (profile.exclusions.some((x) => instructions.includes(x.toLowerCase()))) {
      throw Error("Excluded food");
    }
    const nutrition = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
    const seen = new Set<string>();
    for (const entry of r.ingredients) {
      const matches = catalog.filter((i) => i.id === entry?.id);
      const item = matches[0];
      if (!item || matches.length !== 1 || seen.has(item.id) || !allowed(profile, item)) {
        throw Error("Unresolved or excluded ingredient");
      }
      seen.add(item.id);
      const values = portion(item, { amount: entry.amount, unit: item.unit, basis: item.basis });
      for (const k of keys) nutrition[k] += values[k];
    }
    check(nutrition, targets[meal], .15, meal);
    for (const k of keys) total[k] += nutrition[k];
    return {
      meal,
      title: r.title,
      cuisine: r.cuisine,
      equipment: r.equipment,
      ingredients: r.ingredients.map(({ id, amount }) => ({ id, amount })),
      steps: r.steps.map(({ text, heat, minutes }) => ({ text, heat, minutes })),
      nutrition,
      minutes,
    };
  });
  check(total, targets.daily, .1, "daily");
  return meals;
}
export type Progress = { attempt: number; reason?: string; meals?: Meal[] };
export type MealGenerator = (prompt: string) => Promise<string>;
function signature(meal: { ingredients: { id: string }[] }) {
  return meal.ingredients.map((i) => i.id).sort().join("|");
}
function rejectRepeats(meals: Meal[], used: string[]) {
  if (meals.some((meal) => used.includes(signature(meal)))) throw Error("Repeated dish");
  return meals;
}
function rejectProteins(meals: Meal[], catalog: Ingredient[], previous: string[]) {
  if (!previous.length) return meals;
  for (const meal of meals) {
    const main = meal.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    const protein = catalog.find((item) => item.id === main.id)?.proteinGroup;
    if (protein && previous.includes(protein)) throw Error("Repeated protein");
  }
  return meals;
}
function repairProteinMains(
  input: unknown,
  catalog: Ingredient[],
  previous: string[],
  profile: Profile,
) {
  if (!Array.isArray(input) || !previous.length) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    if (!Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const main = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    const protein = catalog.find((item) => item.id === main.id)?.proteinGroup;
    if (!protein || !previous.includes(protein)) continue;
    const alternative = recipe.ingredients
      .filter((entry) => {
        const item = catalog.find((candidate) => candidate.id === entry.id);
        return entry.id !== main.id && item?.proteinGroup && allowed(profile, item) &&
          !previous.includes(item.proteinGroup) &&
          (recipe.meal !== "breakfast" || item.per100.protein >= 15);
      })
      .sort((a, b) =>
        (catalog.find((item) => item.id === b.id)?.per100.protein ?? 0) -
        (catalog.find((item) => item.id === a.id)?.per100.protein ?? 0)
      )[0];
    if (alternative) {
      alternative.amount = Math.max(alternative.amount, main.amount + 1);
      continue;
    }
    const added = [...catalog]
      .filter((item) =>
        allowed(profile, item) && item.proteinGroup && !previous.includes(item.proteinGroup) &&
        !recipe.ingredients.some((entry) => entry.id === item.id)
      )
      .sort((a, b) => b.per100.protein - a.per100.protein)[0];
    if (added) {
      const current = mealNutrition(recipe, catalog);
      const target = targets[recipe.meal as keyof typeof targets];
      const gap = Math.max(0, (target?.protein ?? 0) - current.protein);
      const perGram = added.per100.protein / 100;
      const amount = Math.max(main.amount + 1, perGram ? gap / perGram : main.amount + 1);
      recipe.ingredients.push({ id: added.id, amount });
    }
  }
  return recipes;
}
function keepUnusedMain(
  input: unknown,
  catalog: Ingredient[],
  previous: string[],
  profile: Profile,
) {
  if (!Array.isArray(input) || !previous.length) return input;
  const recipes = structuredClone(input) as Recipe[];
  for (const recipe of recipes) {
    if (!Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const main = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    const protein = catalog.find((item) => item.id === main.id)?.proteinGroup;
    if (!protein || !previous.includes(protein)) continue;
    const unused = recipe.ingredients
      .filter((entry) => {
        const item = catalog.find((candidate) => candidate.id === entry.id);
        return item?.proteinGroup && allowed(profile, item) &&
          !previous.includes(item.proteinGroup);
      })
      .sort((a, b) =>
        (catalog.find((item) => item.id === b.id)?.per100.protein ?? 0) -
        (catalog.find((item) => item.id === a.id)?.per100.protein ?? 0)
      )[0];
    if (unused) unused.amount = Math.max(...recipe.ingredients.map((entry) => entry.amount)) + 1;
    else {
      const added = [...catalog]
        .filter((item) =>
          allowed(profile, item) && item.proteinGroup && !previous.includes(item.proteinGroup) &&
          !recipe.ingredients.some((entry) => entry.id === item.id)
        )
        .sort((a, b) => b.per100.protein - a.per100.protein)[0];
      if (added) {
        recipe.ingredients.push({
          id: added.id,
          amount: Math.max(...recipe.ingredients.map((entry) => entry.amount)) + 1,
        });
      }
    }
  }
  return recipes;
}
function restoreKcalKeepingMain(
  input: unknown,
  profile: Profile,
  catalog: Ingredient[],
  previous: string[],
) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const main = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    const group = catalog.find((item) => item.id === main.id)?.proteinGroup;
    if (!group || previous.includes(group) || !previous.length) continue;
    const current = mealNutrition(recipe, catalog);
    if (keys.every((k) => Math.abs(current[k] - target[k]) <= target[k] * 0.15 + 1e-8)) {
      continue;
    }
    const others = recipe.ingredients.filter((entry) => entry.id !== main.id);
    main.amount = Math.max(main.amount, Math.max(...others.map((entry) => entry.amount), 0) + 1);
    const mainKcal = mealNutrition({ ...recipe, ingredients: [main] }, catalog).kcal;
    const otherKcal = mealNutrition({ ...recipe, ingredients: others }, catalog).kcal;
    if (otherKcal > 0) {
      const factor = Math.max(0.05, (target.kcal - mainKcal) / otherKcal);
      if (Number.isFinite(factor)) {
        for (const entry of others) entry.amount *= factor;
      }
    }
    for (const entry of others) {
      if (entry.amount >= main.amount) entry.amount = Math.max(1, main.amount - 1);
    }
  }
  return recipes;
}
function balanceMeal(input: unknown, profile: Profile, catalog: Ingredient[], previous: string[]) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  const oil = catalog.find((item) => !item.proteinGroup && item.per100.fat >= 50);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const start = mealNutrition(recipe, catalog);
    const startMain = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    const startGroup = catalog.find((item) => item.id === startMain.id)?.proteinGroup;
    if (
      keys.every((k) => Math.abs(start[k] - target[k]) <= target[k] * 0.15 + 1e-8) &&
      !(startGroup && previous.includes(startGroup))
    ) continue;
    for (let i = 0; i < 16; i++) {
      const nutrition = mealNutrition(recipe, catalog);
      if (keys.every((k) => Math.abs(nutrition[k] - target[k]) <= target[k] * 0.15 + 1e-8)) {
        break;
      }
      if (nutrition.protein > target.protein * 1.15) {
        const top = [...recipe.ingredients].sort((a, b) =>
          (catalog.find((item) => item.id === b.id)?.per100.protein ?? 0) -
          (catalog.find((item) => item.id === a.id)?.per100.protein ?? 0)
        )[0]!;
        top.amount = Math.max(1, top.amount * 0.9);
      } else if (nutrition.protein < target.protein * 0.85) {
        const top = [...recipe.ingredients].sort((a, b) =>
          (catalog.find((item) => item.id === b.id)?.per100.protein ?? 0) -
          (catalog.find((item) => item.id === a.id)?.per100.protein ?? 0)
        )[0]!;
        top.amount *= 1.1;
      } else if (nutrition.carbs > target.carbs * 1.15) {
        const top = [...recipe.ingredients].sort((a, b) =>
          (catalog.find((item) => item.id === b.id)?.per100.carbs ?? 0) -
          (catalog.find((item) => item.id === a.id)?.per100.carbs ?? 0)
        )[0]!;
        top.amount = Math.max(1, top.amount * 0.9);
      } else if (nutrition.carbs < target.carbs * 0.85) {
        const top = [...recipe.ingredients].sort((a, b) =>
          (catalog.find((item) => item.id === b.id)?.per100.carbs ?? 0) -
          (catalog.find((item) => item.id === a.id)?.per100.carbs ?? 0)
        )[0]!;
        top.amount *= 1.1;
      } else if (oil && nutrition.fat < target.fat * 0.85) {
        const existing = recipe.ingredients.find((entry) => entry.id === oil.id);
        if (existing) existing.amount *= 1.2;
        else recipe.ingredients.push({ id: oil.id, amount: 3 });
      } else if (nutrition.kcal) {
        const factor = target.kcal / nutrition.kcal;
        for (const entry of recipe.ingredients) entry.amount *= factor;
      }
      const nextMain = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
      const group = catalog.find((item) => item.id === nextMain.id)?.proteinGroup;
      if (group && previous.includes(group)) {
        const unused = recipe.ingredients
          .filter((entry) => {
            const item = catalog.find((candidate) => candidate.id === entry.id);
            return item?.proteinGroup && allowed(profile, item) &&
              !previous.includes(item.proteinGroup);
          })
          .sort((a, b) =>
            (catalog.find((item) => item.id === b.id)?.per100.protein ?? 0) -
            (catalog.find((item) => item.id === a.id)?.per100.protein ?? 0)
          )[0];
        if (unused) {
          unused.amount = Math.max(...recipe.ingredients.map((entry) => entry.amount)) + 1;
        }
      }
    }
  }
  return recipes;
}
function scaleToKcal(input: unknown, profile: Profile, catalog: Ingredient[]) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const nutrition = mealNutrition(recipe, catalog);
    if (!nutrition.kcal) continue;
    const factor = target.kcal / nutrition.kcal;
    if (!Number.isFinite(factor) || factor <= 0) continue;
    if (Math.abs(nutrition.kcal - target.kcal) <= target.kcal * 0.15) continue;
    for (const entry of recipe.ingredients) entry.amount *= factor;
  }
  return recipes;
}
function trimHighProtein(input: unknown, profile: Profile, catalog: Ingredient[]) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const nutrition = mealNutrition(recipe, catalog);
    if (nutrition.protein <= target.protein * 1.15) continue;
    const top = [...recipe.ingredients].sort((a, b) =>
      (catalog.find((item) =>
        item.id === b.id
      )?.per100.protein ?? 0) -
      (catalog.find((item) => item.id === a.id)?.per100.protein ?? 0)
    )[0];
    const item = catalog.find((entry) => entry.id === top?.id);
    if (!top || !item || item.per100.protein <= 0) continue;
    const main = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    top.amount = Math.max(
      1,
      top.amount - (nutrition.protein - target.protein) / (item.per100.protein / 100),
    );
    if (top.id === main.id) {
      for (const entry of recipe.ingredients) {
        if (entry.id !== main.id && entry.amount >= top.amount) {
          entry.amount = Math.max(1, top.amount - 1);
        }
      }
    }
  }
  return recipes;
}
function adjustMainCarbs(input: unknown, profile: Profile, catalog: Ingredient[]) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const nutrition = mealNutrition(recipe, catalog);
    if (Math.abs(nutrition.carbs - target.carbs) <= target.carbs * 0.15) continue;
    const main = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    const item = catalog.find((entry) => entry.id === main.id);
    if (!item || item.per100.carbs <= 0) continue;
    const next = main.amount + (target.carbs - nutrition.carbs) / (item.per100.carbs / 100);
    if (next < main.amount) {
      for (const entry of recipe.ingredients) {
        if (entry.id !== main.id && entry.amount >= next) entry.amount = Math.max(1, next - 1);
      }
    }
    const floor = Math.max(
      ...recipe.ingredients.filter((entry) => entry.id !== main.id).map((entry) => entry.amount),
      1,
    ) + 1;
    main.amount = Math.max(floor, next);
  }
  return recipes;
}
function topUpProtein(
  input: unknown,
  profile: Profile,
  catalog: Ingredient[],
) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients) || recipe.ingredients.length < 2) continue;
    const nutrition = mealNutrition(recipe, catalog);
    if (nutrition.protein >= target.protein * 0.85) continue;
    const main = recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
    const top = recipe.ingredients
      .filter((entry) => entry.id !== main.id)
      .sort((a, b) =>
        (catalog.find((item) => item.id === b.id)?.per100.protein ?? 0) -
        (catalog.find((item) => item.id === a.id)?.per100.protein ?? 0)
      )[0];
    const item = catalog.find((entry) => entry.id === top?.id);
    if (!top || !item || item.per100.protein <= 0) continue;
    const gap = target.protein - nutrition.protein;
    top.amount = Math.min(main.amount - 1, top.amount + gap / (item.per100.protein / 100));
  }
  return recipes;
}
function repairFat(input: unknown, profile: Profile, catalog: Ingredient[]) {
  if (!Array.isArray(input)) return input;
  const oil = catalog.find((item) => !item.proteinGroup && item.per100.fat >= 50);
  if (!oil) return input;
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients)) continue;
    const nutrition = mealNutrition(recipe, catalog);
    if (nutrition.fat >= target.fat * 0.85) continue;
    const gap = target.fat - nutrition.fat;
    const amount = gap / (oil.per100.fat / 100);
    const existing = recipe.ingredients.find((entry) => entry.id === oil.id);
    if (existing) existing.amount += amount;
    else recipe.ingredients.push({ id: oil.id, amount });
  }
  return recipes;
}
function mealNutrition(recipe: Recipe, catalog: Ingredient[]) {
  const nutrition = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const entry of recipe.ingredients) {
    const item = catalog.find((i) => i.id === entry.id);
    if (!item) throw Error("Unresolved or excluded ingredient");
    const values = portion(item, { amount: entry.amount, unit: item.unit, basis: item.basis });
    for (const k of keys) nutrition[k] += values[k];
  }
  return nutrition;
}
function repairCookingTime(input: unknown, profile: Profile) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  for (const recipe of recipes) {
    if (!Array.isArray(recipe.steps) || !recipe.steps.length) continue;
    const total = recipe.steps.reduce((sum, step) => sum + Number(step.minutes || 0), 0);
    if (!(total > profile.cookingMinutes)) continue;
    const factor = profile.cookingMinutes / total;
    for (const step of recipe.steps) {
      step.minutes = Math.max(1, Math.round(Number(step.minutes || 0) * factor));
    }
    let repaired = recipe.steps.reduce((sum, step) => sum + step.minutes, 0);
    while (repaired > profile.cookingMinutes) {
      const longest = recipe.steps.reduce((a, b) => a.minutes >= b.minutes ? a : b);
      if (longest.minutes <= 1) break;
      longest.minutes -= 1;
      repaired -= 1;
    }
  }
  return recipes;
}
function repairPortions(input: unknown, profile: Profile, catalog: Ingredient[]) {
  if (!Array.isArray(input)) return input;
  const targets = nutritionTargets(profile);
  const recipes = structuredClone(input) as Recipe[];
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    for (let i = 0; i < 24; i++) {
      const nutrition = mealNutrition(recipe, catalog);
      const worst = keys.map((k) => ({
        k,
        gap: target[k] ? (nutrition[k] - target[k]) / target[k] : 0,
      })).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))[0]!;
      if (Math.abs(worst.gap) <= 0.15) break;
      if (
        worst.k === "kcal" ||
        keys.every((k) =>
          Math.sign(nutrition[k] - target[k]) === Math.sign(worst.gap) ||
          Math.abs((nutrition[k] - target[k]) / (target[k] || 1)) <= 0.15
        )
      ) {
        const factor = target.kcal / nutrition.kcal;
        if (Number.isFinite(factor) && factor > 0) {
          for (const entry of recipe.ingredients) entry.amount *= factor;
        }
        continue;
      }
      const ranked = [...recipe.ingredients].sort((a, b) => {
        const left = catalog.find((item) => item.id === a.id)?.per100[worst.k] ?? 0;
        const right = catalog.find((item) => item.id === b.id)?.per100[worst.k] ?? 0;
        return right - left;
      });
      const chosen = ranked[0];
      if (!chosen || chosen.amount <= 0) break;
      chosen.amount *= worst.gap > 0 ? 0.9 : 1.1;
    }
  }
  return recipes;
}
export async function generateDay(
  profile: Profile,
  catalog: Ingredient[],
  generate: MealGenerator,
  save: (state: Progress) => Promise<void>,
  previous: Progress = { attempt: 0 },
  used: string[] = [],
  previousProteins: string[] = [],
) {
  if (previous.meals) {
    try {
      return {
        status: "ready" as const,
        meals: rejectProteins(
          rejectRepeats(validateDay(previous.meals, profile, catalog), used),
          catalog,
          previousProteins,
        ),
      };
    } catch (e) {
      previous = {
        attempt: previous.attempt,
        reason: e instanceof Error ? e.message : "Repeated dish",
      };
    }
  }
  const ingredients = catalog.filter((i) => allowed(profile, i)).map((
    { id, name, unit, basis, per100 },
  ) => ({ id, name, unit, basis, per100 }));
  const constraints = {
    targets: nutritionTargets(profile),
    ingredients,
    equipment: profile.equipment,
    preferences: profile.preferences,
    exclusions: profile.exclusions,
    minutes: profile.cookingMinutes,
    avoidDishSignatures: used,
    avoidProteinGroups: previousProteins,
  };
  let reason = previous.reason;
  for (let attempt = previous.attempt + 1; attempt <= 3; attempt++) {
    await save({ attempt, reason });
    let response: string;
    try {
      response = await generate(JSON.stringify({ constraints, previousError: reason }));
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 429) {
        await save({ attempt: attempt - 1, reason });
        return { status: "deferred" as const };
      }
      if (status === 504) {
        reason = "Generation deadline exceeded";
        await save({ attempt, reason });
        continue;
      }
      throw Error("Generation unavailable");
    }
    let meals: Meal[];
    try {
      const parsed = JSON.parse(response);
      try {
        meals = rejectProteins(
          rejectRepeats(validateDay(parsed, profile, catalog), used),
          catalog,
          previousProteins,
        );
      } catch (e) {
        if (
          !(e instanceof Error) ||
          !(e.message.includes("outside tolerance") || e.message === "Repeated protein" ||
            e.message === "Cooking time exceeded")
        ) throw e;
        const repaired = balanceMeal(
          keepUnusedMain(
            scaleToKcal(
              trimHighProtein(
                keepUnusedMain(
                  adjustMainCarbs(
                    topUpProtein(
                      repairPortions(
                        repairFat(
                          restoreKcalKeepingMain(
                            keepUnusedMain(
                              repairFat(
                                repairPortions(
                                  keepUnusedMain(
                                    repairPortions(
                                      repairProteinMains(
                                        repairPortions(
                                          repairProteinMains(
                                            repairCookingTime(parsed, profile),
                                            catalog,
                                            previousProteins,
                                            profile,
                                          ),
                                          profile,
                                          catalog,
                                        ),
                                        catalog,
                                        previousProteins,
                                        profile,
                                      ),
                                      profile,
                                      catalog,
                                    ),
                                    catalog,
                                    previousProteins,
                                    profile,
                                  ),
                                  profile,
                                  catalog,
                                ),
                                profile,
                                catalog,
                              ),
                              catalog,
                              previousProteins,
                              profile,
                            ),
                            profile,
                            catalog,
                            previousProteins,
                          ),
                          profile,
                          catalog,
                        ),
                        profile,
                        catalog,
                      ),
                      profile,
                      catalog,
                    ),
                    profile,
                    catalog,
                  ),
                  catalog,
                  previousProteins,
                  profile,
                ),
                profile,
                catalog,
              ),
              profile,
              catalog,
            ),
            catalog,
            previousProteins,
            profile,
          ),
          profile,
          catalog,
          previousProteins,
        );
        meals = rejectProteins(
          rejectRepeats(validateDay(repaired, profile, catalog), used),
          catalog,
          previousProteins,
        );
      }
    } catch (e) {
      reason = e instanceof SyntaxError
        ? "Malformed JSON"
        : e instanceof Error
        ? e.message
        : "Invalid recipe";
      await save({ attempt, reason });
      continue;
    }
    await save({ attempt, meals });
    return { status: "ready" as const, meals };
  }
  return { status: "failed" as const, reason };
}
