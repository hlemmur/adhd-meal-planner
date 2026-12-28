import { matchIngredient } from "./catalog.ts";
import { hasPhotoCoverage } from "./recipe-photo.ts";
import type { State } from "./checklist.ts";
import { chooseWeek, OverBudgetError, type Product, type WeekInput } from "./week.ts";

export type ShoppingRequest = {
  input: Omit<WeekInput, "days">;
  state: State;
  date: string;
  reference?: string;
  unavailable?: string[];
};
type Response = {
  text: string;
  reference?: string;
  unavailable?: string[];
  change?: ReturnType<typeof chooseWeek>;
};
function parseRequest(text: string) {
  const request = text.trim().replace(/[?.!]+$/, "");
  const missing = request.match(/^(?:they(?: are|'re) out of|no|can't find|missing) (.+)$/i);
  if (missing) return { from: missing[1], missing: true };
  const preview = request.match(/^(?:would|could) (.+?) work(?: instead of (.+))?$/i);
  if (preview) return { from: preview[2], to: preview[1] };
  const replace = request.match(/^(?:replace|swap) (.+?) (?:with|for) (.+)$/i);
  if (replace) return { from: replace[1], to: replace[2], apply: true };
  return null;
}
function replaceNames(text: string, from: Product, to: Product) {
  const names = [from.name, from.pack?.name, from.id].filter((v): v is string => !!v);
  const pattern = names.map((name) => RegExp.escape(name)).join("|");
  return text.replace(
    new RegExp("(?<![\\p{L}\\p{N}])(?:" + pattern + ")(?![\\p{L}\\p{N}])", "giu"),
    () => to.name,
  );
}
export function shoppingSubstitution(
  { input, state, date, reference, unavailable = [] }: ShoppingRequest,
  text: string,
): Response {
  const request = parseRequest(text);
  if (!request) return { text: "Which item should I replace, and with what?" };
  const completed = [...input.completed ?? []];
  for (const [index, day] of state.plan.meals.entries()) {
    const served = new Date(Date.parse(state.plan.start) + index * 86400000).toISOString().slice(
      0,
      10,
    );
    if (served < date) {
      for (const meal of day) completed.push({ date: served, meal: meal.meal });
    }
  }
  const current = { ...input, start: state.plan.start, completed };
  let cart: typeof state.plan.cart;
  try {
    cart = chooseWeek(current, [state.plan.meals]).cart;
  } catch (error) {
    if (!(error instanceof OverBudgetError)) {
      return { text: "Check the current shopping list and prices first." };
    }
    cart = error.cart;
  }
  const products = input.catalog.filter((p) => cart.some((line) => line.id === p.id));
  const source = request.from && !/^it$/i.test(request.from)
    ? matchIngredient(products, request.from)
    : products.filter((p) => p.id === reference);
  if (source.length !== 1) return { text: "Which item on the shopping list do you mean?" };
  const from = source[0]!;
  const missing = request.missing ? [...new Set([...unavailable, from.id])] : unavailable;
  const response = { reference: from.id, unavailable: missing };
  if (
    state.plan.meals.flat().some((m) => m.source && m.ingredients.some((i) => i.id === from.id))
  ) {
    return {
      ...response,
      text: "Choose Swap on the affected meal to find a different recipe with its own photo.",
    };
  }
  const candidates = request.to
    ? matchIngredient(input.catalog, request.to)
    : input.catalog.filter((p) => p.proteinGroup === from.proteinGroup);
  if (request.to && candidates.length !== 1) {
    return { ...response, text: "Which replacement product do you mean?" };
  }
  let best: Response | undefined;
  let cost = Infinity;
  for (const to of candidates) {
    if (
      from.id === to.id || missing.includes(to.id) || from.unit !== to.unit ||
      from.basis !== to.basis
    ) continue;
    const days = structuredClone(state.plan.meals);
    const changed: string[] = [];
    let amount = 0;
    for (const [index, day] of days.entries()) {
      const served = new Date(Date.parse(state.plan.start) + index * 86400000).toISOString().slice(
        0,
        10,
      );
      for (const meal of day) {
        if (
          served < date || input.completed?.some((c) => c.date === served && c.meal === meal.meal)
        ) continue;
        const item = meal.ingredients.find((i) => i.id === from.id);
        if (!item) continue;
        item.id = to.id;
        amount += item.amount;
        meal.title = replaceNames(meal.title, from, to);
        for (const step of meal.steps) step.text = replaceNames(step.text, from, to);
        changed.push(meal.title);
      }
    }
    if (!changed.length) continue;
    try {
      const plan = chooseWeek(current, [days]);
      if (plan.shortfall || plan.cartOre >= cost || !hasPhotoCoverage(plan.meals, input.catalog)) {
        continue;
      }
      const delta = plan.cartOre - cart.reduce((total, line) => total + line.ore, 0);
      const summary = to.name + " · " + Math.round(amount * 10) / 10 + " " + to.unit + " for " +
        changed.length + " meals. Cart " + (delta >= 0 ? "+" : "") + (delta / 100).toFixed(2) +
        " SEK. " + changed.join(" / ");
      best = {
        ...response,
        text: (request.apply ? "Updated: " : "Preview: ") + summary,
        change: request.apply ? plan : undefined,
      };
      cost = plan.cartOre;
    } catch {
      // An incompatible product cannot be offered or applied.
    }
  }
  return best ??
    {
      ...response,
      text: "No verified replacement fits the current meals and budget. Try another product.",
    };
}
