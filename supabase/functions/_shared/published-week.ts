import {
  allowed,
  dishHistory,
  dishIdentity,
  mainIngredient,
  mainProtein,
  type Recipe,
} from "./day.ts";
import { deviation, nutritionTargets } from "./nutrition.ts";
import { validSource } from "./published.ts";
import {
  assumedPantry,
  chooseWeek,
  usableAmount,
  weekForPurchase,
  type WeekInput,
} from "./week.ts";
import { pricePacks } from "./bea.ts";

type Input = Omit<WeekInput, "days">;
type Candidate = Recipe & { source: NonNullable<Recipe["source"]> };

function options(input: Input, recipes: Recipe[], slot: string) {
  const { profile, catalog, context, stock } = input;
  const target = nutritionTargets(
    profile,
  )[slot as "breakfast" | "lunch" | "dinner" | "snacks"];
  const start = input.start ?? weekForPurchase(context.shoppingDate);
  const pantry = assumedPantry(profile, stock);
  const known = dishHistory(input.events ?? [], input.history);
  const candidates = [];
  for (const recipe of recipes) {
    if (
      recipe.meal !== slot || !recipe.source || !validSource(recipe.source) ||
      recipe.source.pantry?.some((x) => !pantry.has(x)) ||
      known.disliked.has(dishIdentity(recipe)) || recipe.equipment.some((x) =>
        !profile.equipment.includes(x)
      ) ||
      deviation(
          recipe.steps.reduce((sum, s) => sum + s.minutes, 0),
          profile.cookingMinutes,
          true,
        )
          .tier === null
    ) continue;
    const products = recipe.ingredients.map((i) => catalog.find((p) => p.id === i.id));
    if (
      products.some((p) =>
        !p || !allowed(profile, p) || !(pantry.has(p.id) ||
          p.pack && pricePacks(p.pack, 1, context) || stock.some((lot) =>
            usableAmount(lot, p, start)
          ))
      )
    ) continue;
    const total = (key: keyof typeof target) =>
      recipe.ingredients.reduce(
        (sum, i, n) => sum + i.amount * products[n]!.per100[key] / 100,
        0,
      );
    // Scale the entire serving together. Never change the recipe's ingredient ratios.
    const multiplier = Math.min(2, Math.max(.5, target.kcal / total("kcal")));
    const meal = {
      ...recipe,
      source: {
        ...recipe.source,
        waterMl: recipe.source.waterMl && recipe.source.waterMl * multiplier,
      },
      ingredients: recipe.ingredients.map((i) => ({
        ...i,
        amount: i.amount * multiplier,
      })),
    };
    const errors = (["kcal", "protein", "fat", "carbs"] as const).map((key) =>
      Math.abs(deviation(total(key) * multiplier, target[key]).fraction)
    );
    candidates.push({
      meal,
      score: Math.max(...errors),
      main: mainIngredient(meal),
      group: mainProtein(meal, catalog),
      identity: dishIdentity(meal),
    });
  }
  return candidates.sort((a, b) => a.score - b.score);
}

export function publishedWeek(input: Input, recipes: Recipe[]) {
  return assessCoverage(input, recipes).plan;
}

export function assessCoverage(input: Input, recipes: Recipe[]) {
  const targets = nutritionTargets(input.profile);
  const slots = (["breakfast", "lunch", "dinner", "snacks"] as const).filter((slot) =>
    targets[slot].kcal > 0
  );
  const bySlot = slots.map((slot) => options(input, recipes, slot));
  const sources = new Set(bySlot.flat().map((c) => c.meal.source.url));
  const counts = Object.fromEntries(
    slots.map((slot, i) => [slot, new Set(bySlot[i]!.map((c) => c.meal.source.url)).size]),
  );
  const coverage = { counts, unique: sources.size, required: slots.length * 7 };
  if (sources.size < coverage.required || Object.values(counts).some((n) => n < 7)) {
    return { ...coverage, plan: undefined };
  }
  const complete: Candidate[][][] = [];
  const previous = input.previousDay ?? [];
  const used = new Set(previous.map(dishIdentity));
  const urls = new Set(previous.map((m) => m.source?.url));
  const days: Candidate[][] = [];
  let visited = 0;
  function visit(index: number) {
    if (++visited > 12000 || complete.length >= 24) return;
    if (index === 7 * slots.length) {
      complete.push(days.map((day) => day.slice()));
      return;
    }
    const position = index % slots.length;
    const day = Math.floor(index / slots.length);
    const prior = days[day - 1] ?? previous;
    const today = days[day] ??= [];
    const last = today.at(-1) ?? prior.at(-1);
    const groups = new Set(
      [...prior, ...today].map((m) => mainProtein(m, input.catalog)),
    );
    for (const { meal, group, main, identity } of bySlot[position]!) {
      const url = meal.source.url;
      if (
        urls.has(url) || used.has(identity) || group && groups.has(group) ||
        last && main === mainIngredient(last)
      ) continue;
      urls.add(url);
      used.add(identity);
      today.push(meal);
      visit(index + 1);
      today.pop();
      used.delete(identity);
      urls.delete(url);
      if (visited > 12000 || complete.length >= 24) break;
    }
  }
  visit(0);
  try {
    return { ...coverage, plan: chooseWeek(input, complete) };
  } catch {
    return { ...coverage, plan: undefined };
  }
}

export function publishedReplacement(
  input: Input,
  days: Pick<Recipe, "source" | "ingredients" | "meal" | "steps">[][],
  day: number,
  index: number,
  recipes: Recipe[],
  easy: boolean,
) {
  const original = days[day]?.[index];
  if (!original) return;
  const urls = new Set(days.flat().map((m) => m.source?.url));
  const candidates = options(input, recipes, original.meal).filter(({ meal }) =>
    !urls.has(meal.source.url) &&
    dishIdentity(original) !== dishIdentity(meal) &&
    (!easy || meal.steps.reduce((sum, s) => sum + s.minutes, 0) <
        original.steps.reduce((sum, s) => sum + s.minutes, 0))
  );
  try {
    return chooseWeek(
      input,
      candidates.map(({ meal }) =>
        days.map((meals, d) => d === day ? meals.with(index, meal) : meals)
      ),
    );
  } catch {
    return;
  }
}
