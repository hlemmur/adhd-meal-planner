import { type Ingredient, type Meal, validateDay } from "./day.ts";
import { type Observation, pricePacks, type ShoppingContext } from "./bea.ts";
import type { Profile } from "./profile.ts";
export type Stock = {
  id: string;
  ingredient: string;
  amount: number;
  unit: "g" | "ml";
  location: string;
  opened: boolean;
  openedAt?: string;
  expires?: string;
  confidence: "confirmed" | "estimated";
  priority: number;
  unsafe?: boolean;
  leftover?: boolean;
};
export type Product = Ingredient & { pack?: Observation; proteinGroup?: string };
export type WeekInput = {
  profile: Profile;
  days: unknown[];
  catalog: Product[];
  stock: Stock[];
  context: ShoppingContext;
  spentOre: number;
  history?: Meal[];
  feedback?: { title: string; comment: string | null; liked: boolean }[];
  completed?: { date: string; meal: string }[];
  start?: string;
};
type DayResult = { status: "ready"; meals: unknown } | { status: "deferred" } | {
  status: "failed";
  reason?: string;
};
export async function generateWeek(
  input: Omit<WeekInput, "days">,
  generate: (index: number, context: string, attempt: number) => Promise<DayResult>,
  completed: unknown[] = [],
) {
  const candidates: unknown[][] = [];
  let reason = "No valid week";
  for (let attempt = 0; attempt < 3; attempt++) {
    const days = attempt === 0 ? [...completed] : [];
    const history = input.history ?? [];
    while (days.length < 7) {
      const result = await generate(
        days.length,
        JSON.stringify({
          previousMeals: [...history, ...days.flat()].map((meal) => {
            const r = meal as Meal;
            return { title: r.title, ingredients: r.ingredients, cuisine: r.cuisine };
          }),
          remainingDays: 7 - days.length,
          feedback: input.feedback,
          prioritise: input.stock.filter((s) =>
            s.confidence === "confirmed" && !s.unsafe && s.amount > 0
          ).map((s) => ({
            id: s.ingredient,
            amount: s.amount,
            expires: s.expires,
            opened: s.opened,
          })),
          preferLowCost: true,
          avoidRepeats: true,
          rotateProteins: true,
          preferredCuisineCount: 4,
          previousError: attempt ? reason : undefined,
          budgetOre: Math.max(0, Math.floor(input.profile.budgetSek * 80) - input.spentOre),
          packs: input.catalog.map((i) => ({
            id: i.id,
            packSize: i.pack?.packSize,
            regularOre: i.pack?.regularOre,
            proteinGroup: i.proteinGroup,
          })),
        }),
        attempt,
      );
      if (result.status === "deferred") return result;
      if (result.status === "failed") {
        reason = result.reason ?? "Invalid day";
        break;
      }
      days.push(result.meals);
    }
    if (days.length < 7) continue;
    try {
      const plan = planWeek({ ...input, days });
      candidates.push(days);
      if (!plan.usesMargin && !plan.recentRepeats && !plan.varietyLimited) {
        return { status: "ready" as const, plan };
      }
      reason = plan.usesMargin
        ? "Reduce total pack cost by using existing stock and cheaper ingredients."
        : "Avoid recent dishes and vary cuisine families.";
    } catch (e) {
      reason = e instanceof Error ? e.message : "Invalid week";
    }
  }
  if (!candidates.length) return { status: "failed" as const, reason };
  return { status: "ready" as const, plan: chooseWeek(input, candidates) };
}
export function chooseWeek(input: Omit<WeekInput, "days">, candidates: unknown[][]) {
  let best: ReturnType<typeof planWeek> | undefined;
  let reason = "No candidate week";
  for (const days of candidates.slice(0, 3)) {
    try {
      const plan = planWeek({ ...input, days });
      if (
        !best || Number(best.usesMargin) - Number(plan.usesMargin) > 0 ||
        best.usesMargin === plan.usesMargin && (plan.recentRepeats < best.recentRepeats ||
            plan.recentRepeats === best.recentRepeats &&
              (Number(plan.varietyLimited) < Number(best.varietyLimited) ||
                plan.varietyLimited === best.varietyLimited && plan.cartOre < best.cartOre))
      ) best = plan;
      if (!best.usesMargin && !best.recentRepeats && !best.varietyLimited) return best;
    } catch (error) {
      reason = error instanceof Error ? error.message : "Invalid week";
    }
  }
  if (!best) throw Error(reason);
  return best;
}
function datePlus(date: string, days: number) {
  const d = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
    throw Error("Invalid date");
  }
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function weekForPurchase(date: string) {
  const day = new Date(date + "T00:00:00Z").getUTCDay();
  return datePlus(date, day === 0 ? 1 : 1 - day);
}
function signature(meal: Meal) {
  return meal.ingredients.map((i) => i.id).sort().join("|");
}
function variety(meals: Meal[][], catalog: Product[]) {
  const seen = new Set<string>();
  let lastMain = "";
  let previousProteins = new Set<string>();
  for (const day of meals) {
    const proteins = new Set<string>();
    for (const meal of day) {
      const key = signature(meal);
      if (seen.has(key)) throw Error("Repeated dish");
      seen.add(key);
      const main = meal.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b).id;
      if (main === lastMain) throw Error("Repeated main ingredient");
      lastMain = main;
      const protein = catalog.find((i) => i.id === main)?.proteinGroup;
      const rotatingMain = !!protein && protein !== "dairy" && protein !== "grain" &&
        protein !== "starch" && protein !== "vegetable";
      if (protein && rotatingMain && previousProteins.has(protein)) {
        throw Error("Repeated protein");
      }
      if (protein && rotatingMain) proteins.add(protein);
      for (const item of meal.ingredients) {
        const side = catalog.find((i) => i.id === item.id)?.proteinGroup;
        const rotating = side === "fish" || side === "plant" ||
          side === "poultry" || side === "beef";
        if (side && rotating && item.amount >= 40 && previousProteins.has(side)) {
          throw Error("Repeated protein");
        }
        if (side && rotating && item.amount >= 40) proteins.add(side);
      }
    }
    previousProteins = proteins;
  }
}
export function planWeek(
  {
    profile,
    days,
    catalog,
    stock,
    context,
    spentOre,
    history = [],
    completed = [],
    start: weekStart,
  }: WeekInput,
) {
  if (days.length !== 7 || !Number.isSafeInteger(spentOre) || spentOre < 0) {
    throw Error("Invalid week or spending");
  }
  const start = weekStart ?? weekForPurchase(context.shoppingDate);
  const meals = days.map((day) => validateDay(day, profile, catalog));
  variety(meals, catalog);
  const recent = new Set(history.map(signature));
  if (new Set(stock.map((s) => s.id)).size !== stock.length) throw Error("Duplicate stock lot");
  const lots = stock.filter((s) =>
    s.confidence === "confirmed" && !s.unsafe && s.amount > 0 && (!s.leftover || s.expires)
  )
    .map((s) => ({ ...s })).sort((a, b) =>
      (a.expires ?? "9999").localeCompare(b.expires ?? "9999") || b.priority - a.priority
    );
  const reservations: { lot: string; date: string; meal: string; amount: number }[] = [];
  const needs = new Map<string, number>();
  for (const [index, day] of meals.entries()) {
    const date = datePlus(start, index);
    for (const meal of day) {
      if (completed.some((c) => c.date === date && c.meal === meal.meal)) continue;
      for (const item of meal.ingredients) {
        let needed = item.amount;
        const product = catalog.find((p) => p.id === item.id)!;
        for (const lot of lots) {
          if (
            lot.ingredient !== item.id || lot.unit !== product.unit || lot.amount <= 0 ||
            lot.expires && lot.expires < date
          ) continue;
          const amount = Math.min(needed, lot.amount);
          reservations.push({ lot: lot.id, date, meal: meal.meal, amount });
          lot.amount -= amount;
          needed -= amount;
          if (!needed) break;
        }
        if (needed) needs.set(item.id, (needs.get(item.id) ?? 0) + needed);
      }
    }
  }
  const cart = [...needs].map(([id, amount]) => {
    const product = catalog.find((p) => p.id === id)!;
    const pack = product.pack;
    if (!pack || pack.unit !== product.unit || pack.packSize <= 0) {
      throw Error("Missing price evidence for " + id);
    }
    const packs = Math.ceil(amount / pack.packSize);
    const price = pricePacks(pack, packs, context);
    if (!price) throw Error("Unpriceable pack " + id);
    return { id, amount, packs, pack, ...price };
  });
  const cartOre = cart.reduce((sum, c) => sum + c.ore, 0);
  const budgetOre = Math.round(profile.budgetSek * 100);
  if (cartOre + spentOre > budgetOre) {
    throw Error("Over budget. Change ingredients or increase the ceiling.");
  }
  return {
    start,
    recentRepeats: meals.flat().filter((m) => recent.has(signature(m))).length,
    varietyLimited: new Set(meals.flat().map((m) => m.cuisine.trim().toLowerCase())).size < 4,
    meals,
    reservations,
    cart,
    cartOre,
    spentOre,
    remainingOre: budgetOre - cartOre - spentOre,
    usesMargin: cartOre + spentOre > budgetOre * .8,
  };
}
