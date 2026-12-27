import {
  allowed,
  dishHistory,
  mainIngredient,
  mainProtein,
  type MealGenerator,
  type Recipe,
  signature,
} from "./day.ts";
import { nutritionTargets } from "./nutrition.ts";
import {
  assumedPantry,
  planWeek,
  type Product,
  usableAmount,
  weekForPurchase,
  type WeekInput,
} from "./week.ts";
import { pricePacks } from "./bea.ts";
import { type Macros, planningPriorities } from "./profile.ts";
type Selection = Pick<Recipe, "meal" | "ingredients">;
type Candidate = {
  meal: Selection;
  main: string;
  group?: string;
  key: string;
  cost: number;
};
const keys = ["kcal", "protein", "fat", "carbs"] as const;
function candidates(
  products: Product[],
  target: Macros,
  costs: Map<string, number>,
) {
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
        for (const [k, v] of w.entries()) {
          errors[k]! += v * (next - amounts[i]!);
        }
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
        i.amount < 1 || i.amount < Math.max(...amounts) * .03 ||
        i.amount > target.kcal * 1.5
      )
    ) return;
    const selection = { meal: "", ingredients };
    const cost = ingredients.reduce(
      (sum, i) => sum + costs.get(i.id)! * i.amount,
      0,
    );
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
export function buildLayout(
  input: Omit<WeekInput, "days">,
): Selection[][] | null {
  const { profile, context, catalog, stock } = input;
  const targets = nutritionTargets(profile);
  const slots = (["breakfast", "lunch", "dinner", "snacks"] as const).filter((
    slot,
  ) => targets[slot].kcal > 0);
  const costs = new Map<string, number>();
  const assumed = assumedPantry(profile, stock);
  const start = input.start ?? weekForPurchase(context.shoppingDate);
  const products = catalog.filter((i) => {
    if (!allowed(profile, i)) return false;
    const pack = i.pack;
    const price = pack && pricePacks(pack, pack.bundle, context);
    const available = assumed.has(i.id) ||
      stock.some((s) => usableAmount(s, i, start));
    if (!price && !available) return false;
    costs.set(
      i.id,
      price && pack && !assumed.has(i.id) ? price.ore / (pack.packSize * pack.bundle) : 0,
    );
    return true;
  }).sort((a, b) => costs.get(a.id)! / a.per100.kcal - costs.get(b.id)! / b.per100.kcal).slice(
    0,
    24,
  );
  // All slots have the same macro ratios. Solve once for the largest portion.
  const largest = slots.reduce((a, b) => targets[a].kcal > targets[b].kcal ? a : b);
  const options = candidates(products, targets[largest], costs);
  const choices = slots.map((slot) => {
    const scale = targets[slot].kcal / targets[largest].kcal;
    return options.map((candidate) => ({
      ...candidate,
      meal: {
        meal: slot,
        ingredients: candidate.meal.ingredients.map(({ id, amount }) => ({
          id,
          amount: Math.round(amount * scale * 10) / 10,
        })),
      },
    })).filter((candidate) => candidate.meal.ingredients.every((item) => item.amount >= 1));
  });
  const lightSides = new Set(
    products.filter((p) => p.per100.kcal < 100).map((p) => p.id),
  );
  const packSizes = new Map(products.map((p) => [p.id, p.pack?.packSize ?? 0]));
  const recent = new Set((input.history ?? []).map(signature));
  const known = dishHistory(input.events ?? []);
  const select = (groupsAllowed?: Set<string>, portion = 1, variety = .25) => {
    const usage = new Map<string, number>();
    const amounts = new Map<string, number>();
    const used = new Set<string>();
    const days: Selection[][] = [];
    let last = "";
    let previous = new Set(
      (input.previousDay ?? []).map((m) => mainProtein(m, catalog)),
    );
    for (let d = 0; d < 7; d++) {
      const today: Selection[] = [];
      const groups = new Set<string>();
      for (const options of choices) {
        const viable = options.filter((c) =>
          c.main !== last && !used.has(c.key) && !known.disliked.has(c.key) &&
          (!c.group || !previous.has(c.group) &&
              (!groupsAllowed || groupsAllowed.has(c.group)))
        );
        let selected: Candidate | undefined;
        let lowest = Infinity;
        for (const candidate of viable) {
          if (candidate.group && groups.size && !groups.has(candidate.group)) {
            continue;
          }
          const items = candidate.meal.ingredients;
          const repeats = items.reduce((sum, item) => {
            const count = usage.get(item.id) ?? 0;
            const pack = packSizes.get(item.id)!;
            if (!groupsAllowed || !lightSides.has(item.id) || !pack) {
              return sum + count;
            }
            const next = (amounts.get(item.id) ?? 0) + item.amount * portion;
            return sum + Math.max(0, Math.ceil(next / (pack * 2)) - 1);
          }, 0);
          const penalty = (recent.has(candidate.key) ? 2 : 0) +
            (known.repeatedSkips.has(candidate.key) ? 4 : 0) +
            (items.some((item) => lightSides.has(item.id)) ? 0 : 20);
          const score = candidate.cost * (1 + penalty + repeats * variety);
          if (score < lowest) {
            selected = candidate;
            lowest = score;
          }
        }
        selected ??= viable[0];
        if (!selected) return null;
        for (const item of selected.meal.ingredients) {
          usage.set(item.id, (usage.get(item.id) ?? 0) + 1);
          amounts.set(
            item.id,
            (amounts.get(item.id) ?? 0) + item.amount * portion,
          );
        }
        today.push({
          ...selected.meal,
          ingredients: selected.meal.ingredients.map(({ id, amount }) => ({
            id,
            amount: Math.round(amount * portion * 10) / 10,
          })),
        });
        used.add(selected.key);
        if (selected.group) groups.add(selected.group);
        last = selected.main;
      }
      previous = groups;
      days.push(today);
    }
    try {
      const plan = planWeek({
        ...input,
        days: days.map((day) =>
          day.map((meal) => ({
            ...meal,
            title: "Draft",
            cuisine: "Draft",
            equipment: [],
            steps: Array.from(
              { length: 3 },
              () => ({
                text: "Draft",
                heat: "off",
                minutes: profile.cookingMinutes / 3,
              }),
            ),
          }))
        ),
      });
      return { days, usesMargin: plan.usesMargin, cost: plan.cartOre };
    } catch {
      return null;
    }
  };
  let fallback: ReturnType<typeof select> = null;
  const cheapest = new Set(options.flatMap((c) => c.group ? [c.group] : []));
  const lowCost = new Set([...cheapest].slice(0, 2));
  for (
    const run of [
      () => select(),
      () => select(lowCost),
      () => select(lowCost, .92),
      () => select(undefined, 1, 0),
    ]
  ) {
    const result = run();
    if (!result) continue;
    if (!result.usesMargin) return result.days;
    if (!fallback || result.cost < fallback.cost) fallback = result;
  }
  return fallback?.days ?? null;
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
      return {
        name: product.name,
        unit: product.unit,
        amount: i.amount,
        basis: product.basis,
      };
    }),
  }));
  const request = {
    weeklyRecipes: meals,
    equipment: profile.equipment,
    minutes: profile.cookingMinutes,
    preferences: profile.preferences,
    priorities: planningPriorities(profile),
    exclusions: profile.exclusions,
    feedback: input.feedback,
    history: input.history?.map((m) => m.title),
  };
  let reason = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await generate(
        JSON.stringify({ ...request, previousError: reason }),
      );
      const output = JSON.parse(response);
      if (!Array.isArray(output) || output.length !== meals.length) {
        throw Error("Missing recipes");
      }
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
            method: recipe.method,
            style: recipe.style,
            equipment: recipe.equipment,
            steps: recipe.steps,
          };
        })
      );
      const plan = planWeek({ ...input, days });
      if (plan.varietyLimited) {
        throw Error("Use at least four distinct cuisines");
      }
      return { status: "ready" as const, plan };
    } catch (error) {
      if ((error as { status?: number }).status === 429) {
        return { status: "deferred" as const };
      }
      reason = error instanceof SyntaxError
        ? "Malformed JSON"
        : error instanceof Error
        ? error.message
        : "Invalid week";
    }
  }
  return { status: "failed" as const, reason };
}
