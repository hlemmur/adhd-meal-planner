import {
  deviation,
  nutritionDeviations,
  type NutritionRecord,
  nutritionTargets,
  portion,
} from "./nutrition.ts";
import { type Macros, planningPriorities, type Profile } from "./profile.ts";
import { type RecipeSource, validSource } from "./published.ts";
export type Ingredient = NutritionRecord & {
  tags: string[];
  proteinGroup?: string;
  rotateProtein?: boolean;
  pack?: { regularOre?: number | null };
};
export type Recipe = {
  source?: RecipeSource;
  meal: string;
  method?: string;
  style?: string;
  flavour?: string;
  texture?: string;
  title: string;
  cuisine: string;
  ingredients: { id: string; amount: number }[];
  equipment: string[];
  steps: { text: string; minutes: number; heat: string }[];
};
export type Meal = Recipe & { nutrition: Macros; minutes: number };
export type Concept = {
  meal: string;
  method: string;
  style: string;
  cuisine: string;
  flavour: string;
  texture: string;
  equipment: string[];
  ingredients: { id: string; amount: number; role: string }[];
};
const keys = ["kcal", "protein", "fat", "carbs"] as const;
function check(report: ReturnType<typeof nutritionDeviations>, meal: string) {
  for (const k of keys) {
    if (report[k].tier === null) {
      throw Error(meal + " " + k + " outside tolerance");
    }
  }
}
function present(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}
export function allowed(profile: Pick<Profile, "exclusions">, ingredient: Ingredient) {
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
  return checkedDay(input, profile, catalog).recipes;
}
export function checkedDay(
  input: unknown,
  profile: Profile,
  catalog: Ingredient[],
  allowShortfall = false,
) {
  const result = evaluateDay(input, profile, catalog);
  for (const meal of result.meals) {
    if (meal.time.tier === null) throw Error("Cooking time exceeded");
    if (!allowShortfall) check(meal.nutrition, meal.meal);
  }
  if (!allowShortfall) check(result.daily, "daily");
  return result;
}
export function evaluateDay(
  input: unknown,
  profile: Profile,
  catalog: Ingredient[],
) {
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
  const meals: Meal[] = slots.map((meal) => {
    const r = input.find((x: Recipe) => x?.meal === meal) as Recipe;
    if (
      !r || !present(r.title) || !present(r.cuisine) ||
      r.source !== undefined && !validSource(r.source) ||
      r.source?.labels && r.source.labels.length !== r.ingredients?.length ||
      r.method !== undefined && !present(r.method) ||
      r.style !== undefined && !present(r.style) ||
      !Array.isArray(r.ingredients) ||
      !r.ingredients.length ||
      !Array.isArray(r.equipment) || r.equipment.some((x) => !profile.equipment.includes(x)) ||
      !Array.isArray(r.steps) || r.steps.length < (r.source ? 1 : 3) || r.steps.length > 5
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
    const instructions = [r.title, ...r.source?.labels ?? [], ...r.steps.map((s) => s.text)].join(
      " ",
    )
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
    for (const k of keys) total[k] += nutrition[k];
    return {
      meal,
      title: r.title,
      ...(r.source ? { source: r.source } : {}),
      cuisine: r.cuisine,
      method: r.method,
      style: r.style,
      flavour: r.flavour,
      texture: r.texture,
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
  return {
    recipes: meals,
    daily: nutritionDeviations(total, targets.daily),
    meals: meals.map((m, i) => ({
      meal: m.meal,
      time: deviation(m.minutes, profile.cookingMinutes, true),
      nutrition: nutritionDeviations(m.nutrition, targets[slots[i]!]),
    })),
  };
}
export type Progress = {
  attempt: number;
  reason?: string;
  meals?: Meal[];
  recipe?: unknown;
};
export type MealGenerator = (prompt: string) => Promise<string>;
export function signature(meal: Pick<Recipe, "ingredients">) {
  return JSON.stringify(meal.ingredients.map((i) => i.id).sort());
}
export function dishIdentity(
  meal: Pick<Recipe, "ingredients" | "method" | "style">,
) {
  const largest = Math.max(...meal.ingredients.map((i) => i.amount));
  const main = meal.ingredients.filter((i) => i.amount >= largest * .05).map(
    (i) => i.id,
  ).sort();
  const method = meal.method?.trim().toLowerCase();
  const style = meal.style?.trim().toLowerCase();
  return JSON.stringify(
    method || style ? [main, method ?? "", style ?? ""] : main,
  );
}
export function mainIngredient(meal: Pick<Recipe, "ingredients">) {
  return meal.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b).id;
}
export type MealEvent = {
  date: string;
  slot: string;
  recipe: Recipe;
  status: string;
  disliked?: boolean;
};
export function dishHistory(events: MealEvent[], history: Recipe[] = []) {
  const familiar = new Set(history.map(dishIdentity));
  const disliked = new Set<string>();
  const skips = new Map<string, Set<string>>();
  for (const event of events) {
    const key = dishIdentity(event.recipe);
    if (event.status === "done" || event.status === "eaten") familiar.add(key);
    if (event.disliked) disliked.add(key);
    if (event.status === "skip") {
      const slots = skips.get(key) ?? new Set<string>();
      slots.add(event.date + ":" + event.slot);
      skips.set(key, slots);
    }
  }
  const repeatedSkips = new Set(
    [...skips].filter(([, slots]) => slots.size >= 3).map(([key]) => key),
  );
  return { familiar, disliked, repeatedSkips };
}
export function mainProtein(
  meal: Pick<Recipe, "ingredients">,
  catalog: Ingredient[],
) {
  // Rank by protein contributed, independent of the product's name or unit.
  const contributions = new Map<string, number>();
  for (const entry of meal.ingredients) {
    const food = catalog.find((i) => i.id === entry.id);
    if (!food?.proteinGroup || food.rotateProtein === false) continue;
    const value = entry.amount * food.per100.protein / 100;
    contributions.set(food.proteinGroup, (contributions.get(food.proteinGroup) ?? 0) + value);
  }
  return [...contributions].sort((a, b) => b[1] - a[1]).find(([, amount]) => amount > 0)?.[0];
}
export function fitConceptPortions(concept: Concept, profile: Profile, catalog: Ingredient[]) {
  const targets = nutritionTargets(profile);
  const target = targets[concept.meal as keyof typeof targets];
  if (
    !target?.kcal || concept.meal === "daily" ||
    ![concept.method, concept.style, concept.cuisine, concept.flavour, concept.texture].every(
      present,
    ) ||
    !Array.isArray(concept.equipment) ||
    concept.equipment.some((x) => !profile.equipment.includes(x)) ||
    !Array.isArray(concept.ingredients) || !concept.ingredients.length ||
    concept.ingredients.length > 16
  ) throw Error("Invalid dish concept");
  const seen = new Set<string>();
  const items = concept.ingredients.map((entry) => {
    const food = catalog.find((i) => i.id === entry?.id);
    if (
      !food || !allowed(profile, food) || seen.has(entry.id) ||
      !Number.isFinite(entry.amount) || entry.amount <= 0 ||
      !["main", "base", "vegetable", "accent", "sauce", "pantry"].includes(entry.role)
    ) {
      throw Error("Unresolved concept ingredient");
    }
    seen.add(entry.id);
    const fixed = ["accent", "sauce", "pantry"].includes(entry.role);
    if (fixed && entry.amount > (entry.role === "sauce" ? 100 : 30)) {
      throw Error("Excessive accent");
    }
    return { ...entry, fixed, weights: keys.map((k) => food.per100[k] / (100 * target[k])) };
  });
  if (!items.some((i) => i.role === "main")) throw Error("Missing main component");
  const errors = keys.map((_, k) => items.reduce((sum, i) => sum + i.weights[k]! * i.amount, -1));
  for (let pass = 0; pass < 40; pass++) {
    if (errors.every((error) => Math.abs(error) <= .05)) break;
    for (const item of items) {
      if (item.fixed) continue;
      const norm = item.weights.reduce((sum, w) => sum + w * w, 0);
      if (!norm) continue;
      const delta = item.weights.reduce((sum, w, k) => sum + w * errors[k]!, 0) / norm;
      const next = Math.max(10, Math.min(600, item.amount - delta));
      for (const [k, w] of item.weights.entries()) errors[k]! += w * (next - item.amount);
      item.amount = next;
    }
  }
  return {
    ...concept,
    ingredients: items.map(({ id, amount, role, fixed }) => ({
      id,
      role,
      amount: fixed ? amount : Math.round(amount * 10) / 10,
    })),
  };
}
function fitPortions(input: unknown, profile: Profile, catalog: Ingredient[]) {
  if (!Array.isArray(input)) throw Error("Missing meals");
  const recipes = structuredClone(input) as Recipe[];
  const targets = nutritionTargets(profile);
  for (const recipe of recipes) {
    const target = targets[recipe.meal as keyof typeof targets];
    if (!target || !Array.isArray(recipe.ingredients)) throw Error("Invalid meal");
    const ingredients = recipe.ingredients.map((entry) => {
      const item = catalog.find((i) => i.id === entry.id);
      if (!item || !allowed(profile, item) || !Number.isFinite(entry.amount) || entry.amount <= 0) {
        throw Error("Invalid portion");
      }
      return {
        entry,
        original: entry.amount,
        values: keys.map((k) => item.per100[k] / (100 * target[k])),
      };
    });
    // Coordinate descent on relative macro errors. Keep the original ingredient
    // set and bound changes so a repair does not turn into a different dish.
    const errors = keys.map((_, k) =>
      ingredients.reduce((sum, i) => sum + i.values[k]! * i.entry.amount, -1)
    );
    for (let pass = 0; pass < 40; pass++) {
      for (const { entry, original, values } of ingredients) {
        const norm = values.reduce((sum, v) => sum + v * v, 0);
        if (!norm) continue;
        const delta = values.reduce((sum, v, k) => sum + v * errors[k]!, 0) / norm;
        const next = Math.min(original * 1.5, Math.max(original * .5, entry.amount - delta));
        for (const [k, v] of values.entries()) errors[k]! += v * (next - entry.amount);
        entry.amount = next;
      }
    }
    for (const { entry } of ingredients) entry.amount = Math.round(entry.amount * 10) / 10;
  }
  return recipes;
}
export type DayConstraints = {
  used: string[];
  previousProteins: string[];
  previousMain: string;
  reviewReuse?: (meal: Meal, group: string) => void;
  week?: unknown;
  check?: (meals: Meal[]) => void;
};
export function checkVariety(meals: Meal[], catalog: Ingredient[], limits: DayConstraints) {
  let last = limits.previousMain;
  const seen = new Set(limits.used);
  for (const meal of meals) {
    const key = dishIdentity(meal);
    if (seen.has(key)) throw Error("Repeated dish");
    seen.add(key);
    const main = mainIngredient(meal);
    if (main === last) throw Error("Repeated main ingredient");
    last = main;
    const group = mainProtein(meal, catalog);
    if (group && limits.previousProteins.includes(group)) {
      if (!limits.reviewReuse) throw Error("Repeated protein");
      limits.reviewReuse(meal, group);
    }
  }
}
export async function generateDay(
  profile: Profile,
  catalog: Ingredient[],
  generate: MealGenerator,
  save: (state: Progress) => Promise<void>,
  previous: Progress = { attempt: 0 },
  limits?: DayConstraints,
) {
  const validate = (input: unknown) => {
    const meals = validateDay(input, profile, catalog);
    if (limits) {
      checkVariety(meals, catalog, limits);
      limits.check?.(meals);
    }
    return meals;
  };
  if (previous.meals) {
    try {
      return { status: "ready" as const, meals: validate(previous.meals) };
    } catch (e) {
      previous = {
        attempt: previous.attempt,
        reason: e instanceof Error ? e.message : "Invalid recipe",
      };
    }
  }
  const ingredients = catalog.filter((i) => allowed(profile, i)).map((
    { id, name, unit, basis, per100, proteinGroup, rotateProtein },
  ) => ({ id, name, unit, basis, per100, proteinGroup, rotateProtein }));
  const constraints = {
    targets: nutritionTargets(profile),
    ingredients,
    equipment: profile.equipment,
    preferences: profile.preferences,
    priorities: planningPriorities(profile),
    exclusions: profile.exclusions,
    minutes: profile.cookingMinutes,
    avoidDishSignatures: limits?.used.map((key) => JSON.parse(key)),
    avoidProteinGroups: limits?.previousProteins,
    previousMain: limits?.previousMain,
  };
  let reason = previous.reason;
  for (let attempt = previous.attempt + 1; attempt <= 3; attempt++) {
    await save({ attempt, reason });
    let response: string;
    try {
      response = await generate(
        JSON.stringify({ constraints, week: limits?.week, previousError: reason }),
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
      return { status: "failed" as const, reason: "Generation unavailable" };
    }
    let meals: Meal[];
    let parsed: unknown;
    try {
      parsed = JSON.parse(response);
      try {
        meals = validate(parsed);
      } catch (e) {
        if (!(e instanceof Error) || !e.message.includes("outside tolerance")) throw e;
        meals = validate(fitPortions(parsed, profile, catalog));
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
