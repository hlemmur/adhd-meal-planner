import { type NutritionRecord, nutritionTargets, portion } from "./nutrition.ts";
import type { Macros, Profile } from "./profile.ts";
export type Ingredient = NutritionRecord & {
  tags: string[];
  proteinGroup?: string;
  pack?: { regularOre?: number | null };
};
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
      !Number.isFinite(total[k]) ||
      Math.abs(total[k] - target[k]) > target[k] * tolerance + 1e-8
    ) throw Error(meal + " " + k + " outside tolerance");
  }
}
function present(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}
function allowed(profile: Profile, ingredient: Ingredient) {
  return !profile.exclusions.some((x) =>
    [ingredient.name, ingredient.proteinGroup ?? "", ...ingredient.tags].some((
      t,
    ) => t.toLowerCase().includes(x.toLowerCase()))
  );
}
export function validateDay(
  input: unknown,
  profile: Profile,
  catalog: Ingredient[],
): Meal[] {
  const targets = nutritionTargets(profile);
  const slots = [
    "breakfast",
    "lunch",
    "dinner",
    ...(targets.snacks.kcal ? ["snacks"] : []),
  ] as (keyof typeof targets)[];
  if (!Array.isArray(input) || input.length !== slots.length) {
    throw Error("Missing meals");
  }
  const total = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  const meals = slots.map((meal) => {
    const r = input.find((x: Recipe) => x?.meal === meal) as Recipe;
    if (
      !r || !present(r.title) || !present(r.cuisine) ||
      !Array.isArray(r.ingredients) ||
      !r.ingredients.length ||
      !Array.isArray(r.equipment) || r.equipment.some((x) => !profile.equipment.includes(x)) ||
      !Array.isArray(r.steps) || r.steps.length < 3 || r.steps.length > 5
    ) throw Error("Invalid " + meal);
    const minutes = r.steps.reduce((sum, s) => {
      if (
        !present(s?.text) || !present(s.heat) || !Number.isFinite(s.minutes) ||
        s.minutes <= 0
      ) {
        throw Error("Invalid step");
      }
      return sum + s.minutes;
    }, 0);
    if (minutes > profile.cookingMinutes) throw Error("Cooking time exceeded");
    const instructions = [r.title, ...r.steps.map((s) => s.text)].join(" ")
      .toLowerCase();
    if (
      profile.exclusions.some((x) => instructions.includes(x.toLowerCase()))
    ) {
      throw Error("Excluded food");
    }
    const nutrition = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
    const seen = new Set<string>();
    for (const entry of r.ingredients) {
      const matches = catalog.filter((i) => i.id === entry?.id);
      const item = matches[0];
      if (
        !item || matches.length !== 1 || seen.has(item.id) ||
        !allowed(profile, item)
      ) {
        throw Error("Unresolved or excluded ingredient");
      }
      seen.add(item.id);
      const values = portion(item, {
        amount: entry.amount,
        unit: item.unit,
        basis: item.basis,
      });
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
      steps: r.steps.map(({ text, heat, minutes }) => ({
        text,
        heat,
        minutes,
      })),
      nutrition,
      minutes,
    };
  });
  check(total, targets.daily, .1, "daily");
  return meals;
}
export type Progress = {
  attempt: number;
  reason?: string;
  meals?: Meal[];
  recipe?: unknown;
};
export type MealGenerator = (prompt: string) => Promise<string>;
function signature(meal: { ingredients: { id: string }[] }) {
  return meal.ingredients.map((i) => i.id).sort().join("|");
}
function rejectRepeats(meals: Meal[], used: string[]) {
  if (meals.some((meal) => used.includes(signature(meal)))) {
    throw Error("Repeated dish");
  }
  return meals;
}
function mealProteins(
  meal: { ingredients: { id: string; amount: number }[] },
  catalog: Ingredient[],
) {
  const groups = new Set<string>();
  const main = meal.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
  for (const entry of meal.ingredients) {
    const protein = catalog.find((item) => item.id === entry.id)?.proteinGroup;
    const rotating = protein === "fish" || protein === "plant" ||
      protein === "poultry" || protein === "beef";
    if (protein && (entry.id === main.id || (rotating && entry.amount >= 40))) {
      groups.add(protein);
    }
  }
  return groups;
}
function rejectFishCap(
  meals: { ingredients: { id: string; amount: number }[] }[],
  catalog: Ingredient[],
) {
  if (
    meals.some((meal) =>
      meal.ingredients.some((entry) =>
        itemOf(catalog, entry.id)?.proteinGroup === "fish" && entry.amount > 140
      )
    )
  ) throw Error("Salmon portion exceeded");
  return meals;
}
function rejectProteins(
  meals: Meal[],
  catalog: Ingredient[],
  previous: string[],
) {
  if (!previous.length) return meals;
  for (const meal of meals) {
    if ([...mealProteins(meal, catalog)].some((protein) => previous.includes(protein))) {
      throw Error("Repeated protein");
    }
  }
  return meals;
}
function stripBlockedProteins(
  recipes: Recipe[],
  catalog: Ingredient[],
  previous: string[],
) {
  if (!previous.length) return recipes;
  for (const recipe of recipes) {
    if (!Array.isArray(recipe.ingredients)) continue;
    if (!recipe.ingredients.length) continue;
    const main = mainEntry(recipe);
    recipe.ingredients = recipe.ingredients.filter((entry) => {
      const protein = itemOf(catalog, entry.id)?.proteinGroup;
      const rotating = protein === "fish" || protein === "plant" ||
        protein === "poultry" || protein === "beef";
      return entry.id === main.id || !rotating || !previous.includes(protein ?? "");
    });
  }
  return recipes;
}
function packOre(item: Ingredient) {
  return item.pack?.regularOre ?? Number.POSITIVE_INFINITY;
}
function cheaperFish(a: Ingredient, b: Ingredient) {
  if (a.proteinGroup === "fish" && b.proteinGroup === "fish") {
    return packOre(a) - packOre(b) || b.per100.protein - a.per100.protein;
  }
  return b.per100.protein - a.per100.protein;
}
function unblockedMain(
  catalog: Ingredient[],
  profile: Profile,
  previous: string[],
  avoidId: string,
) {
  return allowedItems(profile, catalog)
    .filter((item) =>
      item.id !== avoidId &&
      item.proteinGroup &&
      !previous.includes(item.proteinGroup) &&
      !(avoidNewFish(profile) && item.proteinGroup === "fish")
    )
    .sort(cheaperFish)[0];
}
function rejectMains(
  meals: { ingredients: { id: string; amount: number }[] }[],
  catalog: Ingredient[],
  profile: Profile,
  previous: string[],
  previousMain = "",
) {
  let last = previousMain;
  for (const meal of meals) {
    const main = meal.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b).id;
    if (main === last && unblockedMain(catalog, profile, previous, last)) {
      throw Error("Repeated main ingredient");
    }
    last = main;
  }
  return meals;
}
function separateMains(
  recipes: Recipe[],
  catalog: Ingredient[],
  profile: Profile,
  previous: string[],
  previousMain = "",
) {
  let last = previousMain;
  for (const recipe of recipes) {
    if (!Array.isArray(recipe.ingredients) || !recipe.ingredients.length) continue;
    const main = mainEntry(recipe);
    if (main.id === last) {
      const alternative = [...recipe.ingredients]
        .filter((entry) => {
          const item = itemOf(catalog, entry.id);
          return entry.id !== main.id &&
            !(item?.proteinGroup && previous.includes(item.proteinGroup));
        })
        .sort((a, b) =>
          (itemOf(catalog, b.id)?.per100.protein ?? 0) -
          (itemOf(catalog, a.id)?.per100.protein ?? 0)
        )[0];
      if (alternative) alternative.amount = main.amount + 1;
      else {
        const added = unblockedMain(catalog, profile, previous, last);
        if (added) {
          recipe.ingredients.push({ id: added.id, amount: main.amount + 1 });
        }
      }
    }
    last = mainEntry(recipe).id;
  }
  return recipes;
}
function mealNutrition(recipe: Recipe, catalog: Ingredient[]) {
  const nutrition = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const entry of recipe.ingredients) {
    const item = catalog.find((i) => i.id === entry.id);
    if (!item) throw Error("Unresolved or excluded ingredient");
    const values = portion(item, {
      amount: entry.amount,
      unit: item.unit,
      basis: item.basis,
    });
    for (const k of keys) nutrition[k] += values[k];
  }
  return nutrition;
}
function inTolerance(nutrition: Macros, target: Macros, tolerance: number) {
  return keys.every((k) => Math.abs(nutrition[k] - target[k]) <= target[k] * tolerance + 1e-8);
}
function mainEntry(recipe: Recipe) {
  return recipe.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
}
function itemOf(catalog: Ingredient[], id: string) {
  return catalog.find((item) => item.id === id);
}
function keepMainLargest(recipe: Recipe, mainId?: string) {
  if (!recipe.ingredients.length) return;
  const main = recipe.ingredients.find((entry) => entry.id === mainId) ??
    mainEntry(recipe);
  for (const entry of recipe.ingredients) {
    if (entry.id !== main.id && entry.amount >= main.amount) {
      entry.amount = Math.max(1, main.amount - 1);
    }
  }
  return main.id;
}
function allowedItems(profile: Profile, catalog: Ingredient[]) {
  return catalog.filter((item) => allowed(profile, item));
}
function avoidNewFish(profile: Profile) {
  return profile.preferences.some((preference) =>
    /do not buy more frozen salmon|salmon until explicitly requested/i.test(
      preference,
    )
  );
}
function recipeHasFish(recipe: Recipe, catalog: Ingredient[]) {
  return recipe.ingredients.some((entry) => itemOf(catalog, entry.id)?.proteinGroup === "fish");
}
function chooseMain(
  recipe: Recipe,
  catalog: Ingredient[],
  previous: string[],
  profile: Profile,
) {
  const current = mainEntry(recipe);
  const currentItem = itemOf(catalog, current.id);
  const blocked = !!(currentItem?.proteinGroup &&
    previous.includes(currentItem.proteinGroup));
  if (!blocked) return;
  const usable = allowedItems(profile, catalog).filter((item) =>
    item.proteinGroup && !previous.includes(item.proteinGroup)
  );
  const grains = usable.filter((item) => item.proteinGroup === "grain");
  const mains = usable.filter((item) =>
    !(avoidNewFish(profile) && item.proteinGroup === "fish" &&
      !recipeHasFish(recipe, catalog))
  );
  const preferred = recipe.meal === "breakfast"
    ? grains.find((item) => /oat|havre/i.test(item.name)) ??
      grains.sort((a, b) => b.per100.carbs - a.per100.carbs)[0] ??
      mains.sort(cheaperFish)[0]
    : mains.sort(cheaperFish)[0];
  const existing = recipe.ingredients
    .filter((entry) => {
      const item = itemOf(catalog, entry.id);
      return item && allowed(profile, item) && item.proteinGroup &&
        !previous.includes(item.proteinGroup);
    })
    .sort((a, b) =>
      (itemOf(catalog, b.id)?.per100.protein ?? 0) -
      (itemOf(catalog, a.id)?.per100.protein ?? 0)
    )[0];
  const recipeGrain = recipe.ingredients.find((entry) =>
    itemOf(catalog, entry.id)?.proteinGroup === "grain" &&
    allowed(profile, itemOf(catalog, entry.id)!)
  );
  const pick = recipe.meal === "breakfast" && preferred?.proteinGroup === "grain"
    ? recipeGrain ??
      (preferred ? { id: preferred.id, amount: current.amount + 1 } : existing)
    : existing ??
      (preferred ? { id: preferred.id, amount: current.amount + 1 } : undefined);
  if (!pick) return current.id;
  const target = recipe.ingredients.find((entry) => entry.id === pick.id);
  if (target) target.amount = Math.max(target.amount, current.amount + 1);
  else recipe.ingredients.push({ id: pick.id, amount: current.amount + 1 });
  return pick.id;
}
function addHelper(
  recipe: Recipe,
  catalog: Ingredient[],
  profile: Profile,
  predicate: (item: Ingredient) => boolean,
) {
  const rank = (item: Ingredient) =>
    item.proteinGroup === "dairy"
      ? 0
      : item.proteinGroup === "plant"
      ? 1
      : item.proteinGroup === "fish"
      ? 3
      : 2;
  const existing = recipe.ingredients
    .map((entry) => itemOf(catalog, entry.id))
    .filter((item): item is Ingredient => !!item && allowed(profile, item) && predicate(item))
    .sort((a, b) => rank(a) - rank(b) || cheaperFish(a, b) || b.per100.carbs - a.per100.carbs)[0];
  if (existing) return existing;
  const item = allowedItems(profile, catalog)
    .filter(predicate)
    .filter((candidate) =>
      !(avoidNewFish(profile) && candidate.proteinGroup === "fish" &&
        !recipeHasFish(recipe, catalog))
    )
    .sort((a, b) => rank(a) - rank(b) || cheaperFish(a, b) || b.per100.carbs - a.per100.carbs)[0];
  if (!item || recipe.ingredients.some((entry) => entry.id === item.id)) {
    return item;
  }
  recipe.ingredients.push({ id: item.id, amount: 10 });
  return item;
}
function fitMeal(
  recipe: Recipe,
  profile: Profile,
  catalog: Ingredient[],
  previous: string[],
) {
  const targets = nutritionTargets(profile);
  const target = targets[recipe.meal as keyof typeof targets];
  if (!target || !recipe.ingredients.length) return;
  let mainId = chooseMain(recipe, catalog, previous, profile) ??
    mainEntry(recipe).id;
  const start = mealNutrition(recipe, catalog);
  const startMain = itemOf(catalog, mainId);
  if (
    inTolerance(start, target, 0.15) &&
    !(startMain?.proteinGroup && previous.includes(startMain.proteinGroup))
  ) return;
  if (start.protein < target.protein * 0.85) {
    addHelper(
      recipe,
      catalog,
      profile,
      (item) => item.proteinGroup === "dairy" && item.per100.protein >= 10,
    );
    addHelper(recipe, catalog, profile, (item) => item.per100.protein >= 10);
  }
  if (start.carbs < target.carbs * 0.85) {
    addHelper(recipe, catalog, profile, (item) => item.per100.carbs >= 50);
  }
  if (start.fat < target.fat * 0.85) {
    addHelper(
      recipe,
      catalog,
      profile,
      (item) => !item.proteinGroup && item.per100.fat >= 50,
    );
  }
  mainId = chooseMain(recipe, catalog, previous, profile) ?? mainId;
  keepMainLargest(recipe, mainId);
  for (let i = 0; i < 80; i++) {
    const nutrition = mealNutrition(recipe, catalog);
    if (inTolerance(nutrition, target, 0.15)) break;
    const gaps = keys.map((k) => ({
      k,
      gap: target[k] ? (nutrition[k] - target[k]) / target[k] : 0,
    }));
    const worst = [...gaps].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))[0]!;
    const sameDirection = gaps.every((item) =>
      Math.sign(item.gap) === Math.sign(worst.gap) || Math.abs(item.gap) <= 0.15
    );
    const main = recipe.ingredients.find((entry) => entry.id === mainId) ??
      mainEntry(recipe);
    if ((worst.k === "kcal" || sameDirection) && nutrition.kcal) {
      const factor = target.kcal / nutrition.kcal;
      if (Number.isFinite(factor) && factor > 0) {
        for (const entry of recipe.ingredients) entry.amount *= factor;
      }
    } else {
      const ranked = [...recipe.ingredients].sort((a, b) =>
        (itemOf(catalog, b.id)?.per100[worst.k] ?? 0) -
        (itemOf(catalog, a.id)?.per100[worst.k] ?? 0)
      );
      const chosen = ranked[0];
      if (!chosen) break;
      chosen.amount = Math.max(
        1,
        chosen.amount * (worst.gap > 0 ? 0.95 : 1.05),
      );
      if (chosen.id !== main.id && chosen.amount >= main.amount) {
        main.amount = chosen.amount + 1;
      }
    }
    keepMainLargest(recipe, mainId);
  }
  for (let i = 0; i < 80; i++) {
    const nutrition = mealNutrition(recipe, catalog);
    if (inTolerance(nutrition, target, 0.15)) break;
    const main = recipe.ingredients.find((entry) => entry.id === mainId) ??
      mainEntry(recipe);
    if (nutrition.protein < target.protein * 0.85) {
      addHelper(
        recipe,
        catalog,
        profile,
        (item) => item.proteinGroup === "dairy" && item.per100.protein >= 10,
      );
      const side = [...recipe.ingredients]
        .filter((entry) => entry.id !== main.id)
        .sort((a, b) =>
          (itemOf(catalog, b.id)?.per100.protein ?? 0) -
          (itemOf(catalog, a.id)?.per100.protein ?? 0)
        )[0];
      if (side) {
        const item = itemOf(catalog, side.id);
        const gap = target.protein - nutrition.protein;
        const needed = side.amount +
          (item?.per100.protein ? gap / (item.per100.protein / 100) : 10);
        if (needed >= main.amount) main.amount = needed + 1;
        side.amount = Math.min(main.amount - 1, needed);
      } else {
        main.amount *= 1.05;
      }
    } else if (nutrition.fat < target.fat * 0.85) {
      const oil = addHelper(
        recipe,
        catalog,
        profile,
        (item) => !item.proteinGroup && item.per100.fat >= 50,
      );
      const entry = recipe.ingredients.find((item) => item.id === oil?.id);
      if (entry) {
        entry.amount += (target.fat - nutrition.fat) /
          ((oil?.per100.fat ?? 100) / 100);
      }
    } else if (nutrition.kcal) {
      const factor = target.kcal / nutrition.kcal;
      if (Number.isFinite(factor) && factor > 0) {
        for (const entry of recipe.ingredients) entry.amount *= factor;
      }
    }
    keepMainLargest(recipe, mainId);
  }
  if (!inTolerance(mealNutrition(recipe, catalog), target, 0.15)) {
    searchFit(recipe, target, catalog, mainId);
  }
  if (!inTolerance(mealNutrition(recipe, catalog), target, 0.15)) {
    nudgeFit(recipe, target, catalog, mainId);
  }
  recoverProtein(recipe, target, catalog, profile, mainId);
  if (!inTolerance(mealNutrition(recipe, catalog), target, 0.15)) {
    nudgeFit(recipe, target, catalog, mainId);
  }
}
function recoverProtein(
  recipe: Recipe,
  target: Macros,
  catalog: Ingredient[],
  profile: Profile,
  mainId: string,
) {
  for (let i = 0; i < 20; i++) {
    const nutrition = mealNutrition(recipe, catalog);
    if (nutrition.protein >= target.protein * 0.85) return;
    const helper = addHelper(
      recipe,
      catalog,
      profile,
      (item) => item.proteinGroup === "dairy" && item.per100.protein >= 10,
    ) ?? addHelper(recipe, catalog, profile, (item) => item.per100.protein >= 6);
    const entry = recipe.ingredients.find((item) => item.id === helper?.id);
    const main = recipe.ingredients.find((item) => item.id === mainId) ??
      mainEntry(recipe);
    if (!entry || !helper) return;
    const gap = target.protein * 0.9 - nutrition.protein;
    entry.amount += Math.max(10, gap / (helper.per100.protein / 100));
    if (entry.id !== main.id && entry.amount >= main.amount) {
      main.amount = entry.amount + 1;
    }
    keepMainLargest(recipe, main.id);
  }
}
function nudgeFit(
  recipe: Recipe,
  target: Macros,
  catalog: Ingredient[],
  mainId: string,
) {
  for (let i = 0; i < 40; i++) {
    const nutrition = mealNutrition(recipe, catalog);
    if (inTolerance(nutrition, target, 0.15)) return;
    const worst = keys.map((k) => ({
      k,
      gap: target[k] ? (nutrition[k] - target[k]) / target[k] : 0,
    })).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))[0]!;
    const ranked = [...recipe.ingredients].sort((a, b) =>
      (itemOf(catalog, b.id)?.per100[worst.k] ?? 0) -
      (itemOf(catalog, a.id)?.per100[worst.k] ?? 0)
    );
    const chosen = ranked[0];
    if (!chosen) return;
    chosen.amount = Math.max(1, chosen.amount * (worst.gap > 0 ? 0.97 : 1.03));
    keepMainLargest(recipe, mainId);
  }
}
function spacedAmounts(min: number, max: number, count: number) {
  if (max <= min) return [Math.max(1, Math.round(min))];
  const last = Math.max(min, Math.round(max));
  const first = Math.max(1, Math.round(min));
  const step = Math.max(1, Math.ceil((last - first) / Math.max(1, count - 1)));
  const values: number[] = [];
  for (let amount = first; amount <= last; amount += step) values.push(amount);
  if (values.at(-1) !== last) values.push(last);
  return values;
}
function searchFit(
  recipe: Recipe,
  target: Macros,
  catalog: Ingredient[],
  mainId: string,
) {
  const main = recipe.ingredients.find((entry) => entry.id === mainId);
  if (!main) return;
  const sides = recipe.ingredients.length > 5
    ? recipe.ingredients
      .filter((entry) => entry.id !== mainId)
      .sort((a, b) => {
        const left = itemOf(catalog, a.id)?.per100;
        const right = itemOf(catalog, b.id)?.per100;
        const score = (item?: Macros) => item ? Math.max(item.protein, item.carbs, item.fat) : 0;
        return score(right) - score(left);
      })
      .slice(0, 2)
    : recipe.ingredients.filter((entry) => entry.id !== mainId);
  const original = recipe.ingredients.map((entry) => ({ ...entry }));
  const start = Math.max(40, Math.round(main.amount));
  const mainValues = spacedAmounts(Math.max(40, start - 40), start + 80, 16);
  const sideCount = Math.max(4, Math.min(8, Math.floor(12 / Math.max(1, sides.length))));
  let evaluations = 0;
  const limit = 8000;
  for (const mainAmount of mainValues) {
    main.amount = mainAmount;
    const sideValues = sides.map(() => spacedAmounts(4, Math.max(4, mainAmount - 1), sideCount));
    const walk = (index: number): boolean => {
      if (evaluations >= limit) return false;
      if (index === sides.length) {
        evaluations++;
        return inTolerance(mealNutrition(recipe, catalog), target, 0.15);
      }
      for (const amount of sideValues[index]!) {
        sides[index]!.amount = amount;
        if (walk(index + 1)) return true;
      }
      return false;
    };
    if (walk(0)) return;
    if (evaluations >= limit) break;
  }
  for (const [index, entry] of recipe.ingredients.entries()) {
    entry.amount = original[index]!.amount;
  }
}
function capFish(recipe: Recipe, catalog: Ingredient[]) {
  for (const entry of recipe.ingredients) {
    if (itemOf(catalog, entry.id)?.proteinGroup === "fish" && entry.amount > 140) {
      entry.amount = 140;
    }
  }
}
function fitDay(
  input: unknown,
  profile: Profile,
  catalog: Ingredient[],
  previous: string[],
) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  for (const recipe of recipes) {
    if (!Array.isArray(recipe.ingredients) || !recipe.ingredients.length) {
      continue;
    }
    capFish(recipe, catalog);
    fitMeal(recipe, profile, catalog, previous);
    capFish(recipe, catalog);
  }
  return recipes;
}
function repairCookingTime(input: unknown, profile: Profile) {
  if (!Array.isArray(input)) return input;
  const recipes = structuredClone(input) as Recipe[];
  for (const recipe of recipes) {
    if (!Array.isArray(recipe.steps) || !recipe.steps.length) continue;
    const total = recipe.steps.reduce(
      (sum, step) => sum + Number(step.minutes || 0),
      0,
    );
    if (!(total > profile.cookingMinutes)) continue;
    const factor = profile.cookingMinutes / total;
    for (const step of recipe.steps) {
      step.minutes = Math.max(
        1,
        Math.round(Number(step.minutes || 0) * factor),
      );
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
export async function generateDay(
  profile: Profile,
  catalog: Ingredient[],
  generate: MealGenerator,
  save: (state: Progress) => Promise<void>,
  previous: Progress = { attempt: 0 },
  used: string[] = [],
  previousProteins: string[] = [],
  previousMain = "",
) {
  if (previous.meals) {
    try {
      return {
        status: "ready" as const,
        meals: rejectFishCap(
          rejectMains(
            rejectProteins(
              rejectRepeats(validateDay(previous.meals, profile, catalog), used),
              catalog,
              previousProteins,
            ),
            catalog,
            profile,
            previousProteins,
            previousMain,
          ),
          catalog,
        ) as Meal[],
      };
    } catch (e) {
      previous = {
        attempt: previous.attempt,
        reason: e instanceof Error ? e.message : "Repeated dish",
      };
    }
  }
  const ingredients = catalog.filter((i) => allowed(profile, i)).map((
    { id, name, unit, basis, per100, proteinGroup },
  ) => ({ id, name, unit, basis, per100, proteinGroup }));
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
      response = await generate(
        JSON.stringify({ constraints, previousError: reason }),
      );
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
    let parsed: unknown;
    try {
      parsed = JSON.parse(response);
      try {
        meals = rejectFishCap(
          rejectMains(
            rejectProteins(
              rejectRepeats(validateDay(parsed, profile, catalog), used),
              catalog,
              previousProteins,
            ),
            catalog,
            profile,
            previousProteins,
            previousMain,
          ),
          catalog,
        ) as Meal[];
      } catch (e) {
        if (
          !(e instanceof Error) ||
          !(e.message.includes("outside tolerance") ||
            e.message === "Repeated protein" ||
            e.message === "Repeated main ingredient" ||
            e.message === "Salmon portion exceeded" ||
            e.message === "Cooking time exceeded")
        ) throw e;
        const repaired = fitDay(
          separateMains(
            fitDay(
              separateMains(
                stripBlockedProteins(
                  repairCookingTime(parsed, profile) as Recipe[],
                  catalog,
                  previousProteins,
                ),
                catalog,
                profile,
                previousProteins,
                previousMain,
              ) as Recipe[],
              profile,
              catalog,
              previousProteins,
            ) as Recipe[],
            catalog,
            profile,
            previousProteins,
            previousMain,
          ),
          profile,
          catalog,
          previousProteins,
        );
        meals = rejectFishCap(
          rejectMains(
            rejectProteins(
              rejectRepeats(validateDay(repaired, profile, catalog), used),
              catalog,
              previousProteins,
            ),
            catalog,
            profile,
            previousProteins,
            previousMain,
          ),
          catalog,
        ) as Meal[];
      }
    } catch (e) {
      reason = e instanceof SyntaxError
        ? "Malformed JSON"
        : e instanceof Error
        ? e.message
        : "Invalid recipe";
      await save({ attempt, reason, recipe: parsed });
      continue;
    }
    await save({ attempt, meals });
    return { status: "ready" as const, meals };
  }
  return { status: "failed" as const, reason };
}
