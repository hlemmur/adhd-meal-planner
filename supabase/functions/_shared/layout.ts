import {
  allowed,
  mainIngredient,
  mainProtein,
  type MealGenerator,
  type Recipe,
  signature,
} from "./day.ts";
import { nutritionTargets } from "./nutrition.ts";
import { planWeek, type Product, type WeekInput } from "./week.ts";
import { pricePacks } from "./bea.ts";
import type { Macros } from "./profile.ts";
type Selection = Pick<Recipe, "meal" | "ingredients">;
type Candidate = { meal: Selection; main: string; group?: string; key: string; cost: number };
const keys = ["kcal", "protein", "fat", "carbs"] as const;
function candidates(products: Product[], target: Macros, meal: string, costs: Map<string, number>) {
  const options: Candidate[] = [];
  const vectors = products.map((p) => keys.map((k) => p.per100[k] / (target[k] * 100)));
  const evaluate = (indices: number[]) => {
    const weights = indices.map((i) => vectors[i]!);
    const amounts = indices.map((i) => Math.max(1, 1 / Math.max(...vectors[i]!) / indices.length));
    const errors = keys.map((_, k) => weights.reduce((sum, w, i) => sum + w[k]! * amounts[i]!, -1));
    for (let pass = 0; pass < 24; pass++) {
      for (const [i, w] of weights.entries()) {
        const norm = w.reduce((sum, v) => sum + v * v, 0);
        if (!norm) continue;
        const change = w.reduce((sum, v, k) => sum + errors[k]! * v, 0) / norm;
        const next = Math.max(0, amounts[i]! - change);
        for (const [k, v] of w.entries()) errors[k]! += v * (next - amounts[i]!);
        amounts[i] = next;
      }
    }
    if (errors.some((v) => Math.abs(v) > .09)) return;
    const ingredients = indices.map((index, i) => ({
      id: products[index]!.id,
      amount: Math.round(amounts[i]! * 10) / 10,
    }));
    if (
      ingredients.some((i) =>
        i.amount < 1 || i.amount < Math.max(...amounts) * .03 || i.amount > target.kcal * 1.5
      )
    ) return;
    const selection = { meal, ingredients };
    const cost = ingredients.reduce((sum, i) => sum + costs.get(i.id)! * i.amount, 0);
    options.push({
      meal: selection,
      main: mainIngredient(selection),
      group: mainProtein(selection, products),
      key: signature(selection),
      cost,
    });
  };
  const visit = (indices: number[], start: number) => {
    if (indices.length >= 2) evaluate(indices);
    if (indices.length === 4) return;
    for (let i = start; i < products.length; i++) visit([...indices, i], i + 1);
  };
  visit([], 0);
  return options.sort((a, b) => a.cost - b.cost);
}
export function buildLayout(input: Omit<WeekInput, "days">): Selection[][] | null {
  const { profile, context, catalog, stock } = input;
  const targets = nutritionTargets(profile);
  const slots = (["breakfast", "lunch", "dinner", "snacks"] as const).filter((slot) =>
    targets[slot].kcal > 0
  );
  const costs = new Map<string, number>();
  const products = catalog.filter((i) => {
    if (!allowed(profile, i)) return false;
    const pack = i.pack;
    const price = pack && pricePacks(pack, pack.bundle, context);
    const available = stock.some((s) =>
      s.ingredient === i.id && s.confidence === "confirmed" && !s.unsafe && s.amount > 0
    );
    if (!price && !available) return false;
    costs.set(i.id, price && pack ? price.ore / (pack.packSize * pack.bundle) : 0);
    return true;
  }).sort((a, b) => costs.get(a.id)! / a.per100.kcal - costs.get(b.id)! / b.per100.kcal).slice(
    0,
    24,
  );
  const choices = slots.map((slot) => candidates(products, targets[slot], slot, costs));
  const used = new Set<string>();
  const recent = new Set((input.history ?? []).map(signature));
  const days: Selection[][] = [];
  let last = "";
  let previous = new Set<string>();
  for (let d = 0; d < 7; d++) {
    const today: Selection[] = [];
    const groups = new Set<string>();
    for (const options of choices) {
      const viable = options.filter((c) =>
        c.main !== last && !used.has(c.key) && (!c.group || !previous.has(c.group))
      );
      const selected = viable.find((c) =>
        !recent.has(c.key) && (!c.group || !groups.size || groups.has(c.group)) &&
        c.meal.ingredients.some((i) =>
          products.find((p) => p.id === i.id)!.per100.kcal < 100
        )
      ) ??
        viable.find((c) =>
          !recent.has(c.key) && (!c.group || !groups.size || groups.has(c.group))
        ) ?? viable[0];
      if (!selected) return null;
      today.push(selected.meal);
      used.add(selected.key);
      if (selected.group) groups.add(selected.group);
      last = selected.main;
    }
    previous = groups;
    days.push(today);
  }
  try {
    planWeek({
      ...input,
      days: days.map((day) =>
        day.map((meal) => ({
          ...meal,
          title: "Draft",
          cuisine: "Draft",
          equipment: [],
          steps: Array.from(
            { length: 3 },
            () => ({ text: "Draft", heat: "off", minutes: profile.cookingMinutes / 3 }),
          ),
        }))
      ),
    });
    return days;
  } catch {
    return null;
  }
}
export async function writeWeek(
  input: Omit<WeekInput, "days">,
  layout: Selection[][],
  generate: MealGenerator,
) {
  const { profile, catalog } = input;
  const meals = layout.flat().map((m, index) => ({
    index,
    meal: m.meal,
    ingredients: m.ingredients.map((i) => {
      const product = catalog.find((p) => p.id === i.id)!;
      return { name: product.name, unit: product.unit, amount: i.amount, basis: product.basis };
    }),
  }));
  const request = {
    weeklyRecipes: meals,
    equipment: profile.equipment,
    minutes: profile.cookingMinutes,
    preferences: profile.preferences,
    exclusions: profile.exclusions,
    feedback: input.feedback,
    history: input.history?.map((m) => m.title),
  };
  let reason = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await generate(JSON.stringify({ ...request, previousError: reason }));
      const output = JSON.parse(response);
      if (!Array.isArray(output) || output.length !== meals.length) throw Error("Missing recipes");
      let index = 0;
      const days = layout.map((day) =>
        day.map((meal) => {
          const recipe = output[index];
          if (!recipe || recipe.index !== index++ || "ingredients" in recipe) {
            throw Error("Invalid recipe index or ingredients");
          }
          return {
            ...meal,
            title: recipe.title,
            cuisine: recipe.cuisine,
            equipment: recipe.equipment,
            steps: recipe.steps,
          };
        })
      );
      const plan = planWeek({ ...input, days });
      if (plan.varietyLimited) throw Error("Use at least four distinct cuisines");
      return { status: "ready" as const, plan };
    } catch (error) {
      if ((error as { status?: number }).status === 429) return { status: "deferred" as const };
      reason = error instanceof SyntaxError
        ? "Malformed JSON"
        : error instanceof Error
        ? error.message
        : "Invalid week";
    }
  }
  return { status: "failed" as const, reason };
}
