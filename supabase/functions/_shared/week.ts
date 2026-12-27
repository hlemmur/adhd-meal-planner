import {
  allowed,
  checkedDay,
  checkVariety,
  type DayConstraints,
  dishHistory,
  dishIdentity,
  type Ingredient,
  mainIngredient,
  mainProtein,
  type Meal,
  type MealEvent,
  type Recipe,
  validateDay,
} from "./day.ts";
import { type Observation, pricePacks, type ShoppingContext } from "./bea.ts";
import { resolveIngredient } from "./catalog.ts";
import type { Profile } from "./profile.ts";
import { deviation, nutritionDeviations, nutritionTargets, scale } from "./nutrition.ts";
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
  basis?: "raw" | "cooked";
  reserved?: number;
};
export type Product = Ingredient & {
  pack?: Observation;
  proteinGroup?: string;
};
export function assumedPantry(profile: Profile, stock: Stock[]) {
  const assumed = new Set(
    profile.pantry?.assumed ?? ["salt", "pepper", "oil", "cumin"],
  );
  for (const id of profile.pantry?.missing ?? []) assumed.delete(id);
  for (const lot of stock) assumed.delete(lot.ingredient);
  return assumed;
}
export function usableAmount(lot: Stock, product: Product, date: string) {
  const basis = lot.basis ?? (lot.leftover ? "cooked" : "raw");
  if (
    lot.ingredient !== product.id || lot.unit !== product.unit ||
    basis !== product.basis ||
    lot.confidence !== "confirmed" || lot.unsafe ||
    !Number.isFinite(lot.amount) ||
    lot.leftover && !lot.expires || lot.expires && lot.expires < date ||
    !Number.isFinite(lot.reserved ?? 0) || (lot.reserved ?? 0) < 0
  ) return 0;
  return Math.max(0, lot.amount - (lot.reserved ?? 0));
}
export type WeekInput = {
  profile: Profile;
  days: unknown[];
  catalog: Product[];
  stock: Stock[];
  sunday?: Pick<Recipe, "ingredients">[];
  context: ShoppingContext;
  spentOre: number;
  history?: Meal[];
  events?: MealEvent[];
  previousDay?: Recipe[];
  proteinAlternatives?: { date: string; meal: string; alternative: Recipe }[];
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
  generate: (
    index: number,
    context: string,
    attempt: number,
    limits: DayConstraints,
  ) => Promise<DayResult>,
  completed: unknown[] = [],
) {
  const candidates: unknown[][] = [];
  let reason = "No valid week";
  for (let attempt = 0; attempt < 3; attempt++) {
    const days = attempt === 0 ? [...completed] : [];
    const history = input.history ?? [];
    let retries = 0;
    while (days.length < 7) {
      let prefix;
      try {
        prefix = planPrefix({ ...input, days });
      } catch (error) {
        return {
          status: "failed" as const,
          reason: error instanceof Error ? error.message : "Invalid week",
        };
      }
      const limits = rotation(prefix.meals, input.catalog, input.previousDay);
      const week = {
        previousMeals: [...history, ...prefix.meals.flat()].map((
          { title, ingredients, cuisine },
        ) => ({ title, ingredients, cuisine })),
        remainingDays: 7 - days.length,
        feedback: input.feedback,
        prioritise: prefix.available.filter((s) =>
          input.catalog.some((i) =>
            usableAmount(s, i, datePlus(prefix.start, days.length)) &&
            allowed(input.profile, i)
          )
        ).map((s) => ({
          id: s.ingredient,
          amount: s.amount - (s.reserved ?? 0),
          expires: s.expires,
          opened: s.opened,
        })).filter((s) => s.amount > 0),
        preferLowCost: true,
        avoidRepeats: true,
        rotateProteins: true,
        preferredCuisineCount: 4,
        previousError: attempt || retries ? reason : undefined,
        cartOre: prefix.cartOre,
        remainingOre: prefix.remainingOre,
        dailySpendGuideOre: Math.floor(prefix.remainingOre / (7 - days.length)),
        budgetOre: Math.max(
          0,
          Math.floor(input.profile.budgetSek * 80) - input.spentOre - prefix.cartOre,
        ),
        packs: input.catalog.filter((i) => allowed(input.profile, i)).map((i) => {
          const line = prefix.cart.find((c) => c.id === i.id);
          return {
            id: i.id,
            packSize: i.pack?.packSize,
            regularOre: i.pack?.regularOre,
            unit: i.unit,
            firstPackOre: i.pack ? pricePacks(i.pack, 1, input.context)?.ore : null,
            bundle: i.pack?.bundle,
            bundleOre: i.pack ? pricePacks(i.pack, i.pack.bundle, input.context)?.ore : null,
            remainder: line ? line.packs * line.pack.packSize - line.amount : 0,
            proteinGroup: i.proteinGroup,
            rotateProtein: i.rotateProtein,
            stock: i.pack?.stock,
          };
        }),
      };
      const check = (meals: Meal[]) => {
        planPrefix({ ...input, days: [...days, meals] });
      };
      const result = await generate(days.length, JSON.stringify(week), attempt, {
        ...limits,
        week,
        check,
      });
      if (result.status === "deferred") return result;
      if (result.status === "failed") {
        reason = result.reason ?? "Invalid day";
        if (!candidates.length) return { status: "failed" as const, reason };
        break;
      }
      try {
        const meals = validateDay(result.meals, input.profile, input.catalog);
        check(meals);
        days.push(meals);
        retries = 0;
      } catch (e) {
        reason = e instanceof Error ? e.message : "Invalid day";
        if (++retries >= 3) {
          if (!candidates.length) return { status: "failed" as const, reason };
          break;
        }
      }
    }
    if (days.length < 7) continue;
    try {
      const plan = planWeek({ ...input, days });
      candidates.push(days);
      if (
        !plan.usesMargin && !plan.recentRepeats && !plan.varietyLimited &&
        !plan.discovery.repeatedSkips
      ) {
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
        best.usesMargin === plan.usesMargin &&
          (plan.discovery.repeatedSkips < best.discovery.repeatedSkips ||
            plan.discovery.repeatedSkips === best.discovery.repeatedSkips &&
              (plan.recentRepeats < best.recentRepeats ||
                plan.recentRepeats === best.recentRepeats &&
                  (Number(plan.varietyLimited) < Number(best.varietyLimited) ||
                    plan.varietyLimited === best.varietyLimited &&
                      plan.cartOre < best.cartOre)))
      ) best = plan;
      if (
        !best.usesMargin && !best.recentRepeats && !best.varietyLimited &&
        !best.discovery.repeatedSkips
      ) return best;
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
function rotation(
  days: Meal[][],
  catalog: Product[],
  previousDay: Recipe[] = [],
): DayConstraints {
  const previous = days.at(-1) ?? previousDay;
  const last = previous.at(-1);
  return {
    used: [...previousDay, ...days.flat()].map(dishIdentity),
    previousMain: last ? mainIngredient(last) : "",
    previousProteins: [
      ...new Set(
        previous.map((m) => mainProtein(m, catalog)).filter((g): g is string => !!g),
      ),
    ],
  };
}
export function planWeek(input: WeekInput) {
  if (input.days.length !== 7) throw Error("Invalid week or spending");
  const plan = planPrefix(input);
  const proteinExceptions = plan.reuse.map(({ date, meal, group, index }) => {
    const options = input.proteinAlternatives?.filter((a) => a.date === date && a.meal === meal) ??
      [];
    const saved = (reservations: typeof plan.reservations) =>
      reservations.reduce((total, r) => {
        const lot = input.stock.find((s) => s.id === r.lot);
        return total +
          (lot?.opened && lot.unit === "g" && lot.expires === date &&
              input.catalog.some((p) => p.id === lot.ingredient && p.proteinGroup === group)
            ? r.amount
            : 0);
      }, 0);
    const comparisons = options.map(({ alternative }) => {
      if (alternative.meal !== meal) throw Error("Repeated protein");
      const days = plan.meals.map((day, i) =>
        i === index ? day.map((m) => m.meal === meal ? alternative : m) : day
      );
      try {
        return saved(
          planPrefix({ ...input, days, proteinAlternatives: [] }).reservations,
        );
      } catch {
        throw Error("Repeated protein: no valid alternative");
      }
    });
    if (!comparisons.length) throw Error("Repeated protein");
    const usableGramsSaved = saved(plan.reservations) - Math.max(...comparisons);
    if (usableGramsSaved <= 0) throw Error("Repeated protein");
    return {
      date,
      meal,
      group,
      usableGramsSaved,
      reason: "Opened lot expires on " + date,
    };
  });
  const days = plan.reports;
  const totals = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const { daily } of days) {
    for (const key of ["kcal", "protein", "fat", "carbs"] as const) {
      totals[key] += daily[key].actual;
    }
  }
  const weekly = nutritionDeviations(
    totals,
    scale(nutritionTargets(input.profile).daily, days.length),
  );
  const cart = deviation(
    plan.cartOre + plan.spentOre,
    Math.round(input.profile.budgetSek * 100) * .8,
    true,
  );
  const { reports: _, available: __, reuse: ___, ...result } = plan;
  return { ...result, proteinExceptions, evaluation: { days, weekly, cart } };
}
function planPrefix({
  profile,
  days,
  catalog,
  stock,
  sunday = [],
  context,
  spentOre,
  history = [],
  events = [],
  previousDay = [],
  proteinAlternatives = [],
  completed = [],
  start: weekStart,
}: WeekInput) {
  if (days.length > 7 || !Number.isSafeInteger(spentOre) || spentOre < 0) {
    throw Error("Invalid week or spending");
  }
  const start = weekStart ?? weekForPurchase(context.shoppingDate);
  const checked = days.map((day) => checkedDay(day, profile, catalog));
  const meals = checked.map((day) => day.recipes);
  const reuse: { date: string; meal: string; group: string; index: number }[] = [];
  for (const [index, day] of meals.entries()) {
    const limits = rotation(meals.slice(0, index), catalog, previousDay);
    if (proteinAlternatives.length) {
      limits.reviewReuse = (meal, group) => {
        reuse.push({
          date: datePlus(start, index),
          meal: meal.meal,
          group,
          index,
        });
      };
    }
    checkVariety(day, catalog, limits);
  }
  if (reuse.length > 1) throw Error("Repeated protein");
  const recent = new Set(history.map(dishIdentity));
  const known = dishHistory(events, history);
  const identities = meals.flat().map(dishIdentity);
  if (identities.some((id) => known.disliked.has(id))) {
    throw Error("Disliked dish");
  }
  const familiar = identities.filter((id) => known.familiar.has(id)).length;
  const discovery = {
    familiar,
    new: identities.length - familiar,
    repeatedSkips: identities.filter((id) => known.repeatedSkips.has(id)).length,
  };
  if (new Set(stock.map((s) => s.id)).size !== stock.length) {
    throw Error("Duplicate stock lot");
  }
  const lots = stock.map((s) => ({ ...s })).sort((a, b) =>
    (a.expires ?? "9999").localeCompare(b.expires ?? "9999") ||
    Number(b.opened) - Number(a.opened) || b.priority - a.priority ||
    a.id.localeCompare(b.id)
  );
  const reservations: {
    lot: string;
    date: string;
    meal: string;
    amount: number;
  }[] = [];
  const reserve = (
    item: Recipe["ingredients"][number],
    date: string,
    meal?: string,
  ) => {
    let needed = item.amount;
    const product = catalog.find((p) => p.id === item.id);
    if (!product) return needed;
    for (const lot of lots) {
      const amount = Math.min(needed, usableAmount(lot, product, date));
      if (!amount) continue;
      if (meal) reservations.push({ lot: lot.id, date, meal, amount });
      lot.amount -= amount;
      needed -= amount;
      if (!needed) break;
    }
    return needed;
  };
  for (const meal of sunday) {
    for (const item of meal.ingredients) reserve(item, datePlus(start, -1));
  }
  const assumed = assumedPantry(profile, stock);
  const needs = new Map<string, number>();
  for (const [index, day] of meals.entries()) {
    const date = datePlus(start, index);
    for (const meal of day) {
      if (completed.some((c) => c.date === date && c.meal === meal.meal)) {
        continue;
      }
      for (const item of meal.ingredients) {
        if (assumed.has(item.id)) continue;
        const needed = reserve(item, date, meal.meal);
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
    const result = resolveIngredient(
      {
        id,
        unit: product.unit,
        basis: product.basis,
        amount,
        usable: 0,
      },
      catalog,
      undefined,
      context,
      profile.exclusions,
    );
    if (result.status !== "priced") throw Error("Unpriceable pack " + id);
    const { status: _, missing: __, ...price } = result;
    return { id, amount, ...price };
  });
  const cartOre = cart.reduce((sum, c) => sum + c.ore, 0);
  const budgetOre = Math.round(profile.budgetSek * 100);
  if (cartOre + spentOre > budgetOre) {
    throw Error("Over budget. Change ingredients or increase the ceiling.");
  }
  return {
    start,
    discovery,
    reuse,
    recentRepeats: meals.flat().filter((m) => recent.has(dishIdentity(m))).length,
    varietyLimited: new Set(meals.flat().map((m) => m.cuisine.trim().toLowerCase())).size < 4,
    meals,
    reports: checked.map(({ daily, meals }) => ({ daily, meals })),
    reservations,
    available: lots,
    pantry: [...assumed],
    cart,
    cartOre,
    spentOre,
    remainingOre: budgetOre - cartOre - spentOre,
    usesMargin: cartOre + spentOre > budgetOre * .8,
  };
}
