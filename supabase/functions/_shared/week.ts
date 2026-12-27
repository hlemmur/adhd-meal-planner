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
import { planningPriorities, type Profile } from "./profile.ts";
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
export function discoveryLimits(count: number) {
  const minimum = Math.ceil(count / 2);
  const target = Math.ceil(count * 2 / 3);
  const tiers = [5, 10, 15].map((percent) =>
    Math.max(minimum, target - Math.floor(count * percent / 100))
  );
  return { minimum, target, tiers };
}

function rankWeek(profile: Profile, planCatalog: Product[], plan: ReturnType<typeof planWeek>) {
  const meals = plan.meals.flat();
  for (const day of plan.meals) {
    const groups = new Set<string>();
    for (const meal of day) {
      const group = mainProtein(meal, planCatalog);
      if (group && groups.has(group)) throw Error("Repeated protein within day");
      if (group) groups.add(group);
    }
  }
  const levels = discoveryLimits(meals.length);
  if (plan.discovery.new < levels.minimum) throw Error("Below discovery floor");
  const matches = (values: string[] | undefined, value: string | undefined) =>
    !!value && values?.some((v) => v.toLowerCase() === value.toLowerCase());
  const distinct = (values: (string | undefined)[]) =>
    new Set(values.filter(Boolean).map((v) => v!.toLowerCase())).size;
  const scores = {
    taste_fit: meals.reduce(
      (sum, m) =>
        sum + Number(matches(profile.taste?.preferred_cuisines ?? profile.preferences, m.cuisine)) +
        Number(matches(profile.taste?.flavours, m.flavour)) +
        Number(matches(profile.taste?.textures, m.texture)),
      0,
    ),
    flavour_variety: distinct(meals.map((m) => m.flavour)),
    texture_contrast: distinct(meals.map((m) => m.texture)),
    cooking_ease: -meals.reduce((sum, m) => sum + m.minutes, 0),
    inventory_use: plan.reservations.reduce((sum, r) => sum + r.amount, 0),
    savings: -plan.cartOre,
  };
  const worstDeviation = plan.shortfall
    ? Math.max(
      ...plan.evaluation.days.flatMap((day) =>
        day.meals.flatMap((meal) =>
          Object.values(meal.nutrition).map((value) => Math.abs(value.fraction))
        )
      ),
    )
    : 0;
  return [
    -Number(plan.shortfall),
    -worstDeviation,
    -Number(plan.usesMargin),
    -(plan.evaluation.cart.tier ?? 4),
    -plan.discovery.repeatedSkips,
    -(plan.evaluation.discovery.tier ?? 4),
    -plan.recentRepeats,
    -Number(plan.varietyLimited),
    ...planningPriorities(profile).map((key) => scores[key]),
    -plan.cartOre,
  ];
}

export function chooseWeek(input: Omit<WeekInput, "days">, candidates: unknown[][]) {
  let best: ReturnType<typeof planWeek> | undefined;
  let ranking: number[] = [];
  let failure = new Error("No candidate week");
  for (const days of candidates) {
    try {
      const plan = assessWeek({ ...input, days }, true);
      const score = rankWeek(input.profile, input.catalog, plan);
      const difference = score.findIndex((value, i) => value !== ranking[i]);
      if (difference >= 0 && (!best || score[difference]! > ranking[difference]!)) {
        best = plan;
        ranking = score;
      }
    } catch (error) {
      failure = error instanceof Error ? error : new Error("Invalid week");
    }
  }
  if (!best) throw failure;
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
  return assessWeek(input, false);
}
function assessWeek(input: WeekInput, allowShortfall: boolean) {
  if (input.days.length !== 7) throw Error("Invalid week or spending");
  const plan = planPrefix(input, allowShortfall);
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
  const exceptions: { criterion: string; tier: number | null; reason: string }[] = [];
  const nutrition = [
    ...days.flatMap((day, index) => [
      ...day.meals.map((m) => ({
        scope: "Day " + (index + 1) + " " + m.meal,
        values: m.nutrition,
      })),
      { scope: "Day " + (index + 1), values: day.daily },
    ]),
    { scope: "Week", values: weekly },
  ];
  for (const { scope, values } of nutrition) {
    for (const [key, value] of Object.entries(values)) {
      if (value.tier !== 1) {
        exceptions.push({
          criterion: "nutrition",
          tier: value.tier,
          reason: scope + " " + key + " " + (value.fraction * 100).toFixed(1) + "% from target",
        });
      }
    }
  }
  const shortfall = exceptions.some((x) => x.tier === null);
  const count = plan.meals.flat().length;
  const limits = discoveryLimits(count);
  const discoveryTier = limits.tiers.findIndex((n) => plan.discovery.new >= n) + 1;
  if (plan.discovery.new < limits.target) {
    exceptions.push({
      criterion: "discovery",
      tier: discoveryTier || null,
      reason: plan.discovery.new + " new dishes out of " + count + " with a target of " +
        limits.target,
    });
  }
  const families = new Set(plan.meals.flat().map((m) => m.cuisine.trim().toLowerCase())).size;
  if (families < 4) {
    exceptions.push({
      criterion: "cuisine_families",
      tier: families === 3 ? 2 : families === 2 ? 3 : null,
      reason: families + " cuisine families instead of four",
    });
  }
  for (const [index, day] of days.entries()) {
    for (const meal of day.meals) {
      if (meal.time.fraction > 0) {
        exceptions.push({
          criterion: "prep_time",
          tier: meal.time.tier,
          reason: "Day " + (index + 1) + " " + meal.meal + " takes " + meal.time.actual +
            " minutes",
        });
      }
    }
  }
  if (cart.fraction > 0) {
    exceptions.push({
      criterion: "cart_target",
      tier: cart.tier,
      reason: "Using " + (cart.actual - cart.target) / 100 + " SEK of the reserve",
    });
  }
  for (const reuse of proteinExceptions) {
    exceptions.push({
      criterion: "protein_rotation",
      tier: 1,
      reason: reuse.reason + " and saves " + reuse.usableGramsSaved + " g",
    });
  }
  return {
    ...result,
    proteinExceptions,
    shortfall,
    exceptions,
    evaluation: {
      days,
      weekly,
      cart,
      discovery: { ...limits, actual: plan.discovery.new, tier: discoveryTier || null },
      cuisineFamilies: families,
    },
  };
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
}: WeekInput, allowShortfall = false) {
  if (days.length > 7 || !Number.isSafeInteger(spentOre) || spentOre < 0) {
    throw Error("Invalid week or spending");
  }
  const start = weekStart ?? weekForPurchase(context.shoppingDate);
  const checked = days.map((day) => checkedDay(day, profile, catalog, allowShortfall));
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
  const cart = priceBasket(needs, catalog, context, profile);
  const cartOre = cart.reduce((sum, c) => sum + c.ore, 0);
  const budgetOre = Math.round(profile.budgetSek * 100);
  if (cartOre + spentOre > budgetOre) {
    throw new OverBudgetError(cart);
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

export class OverBudgetError extends Error {
  constructor(readonly cart: ReturnType<typeof priceBasket>) {
    super("Over budget. Change ingredients or increase the ceiling.");
  }
}

export function priceBasket(
  needs: Map<string, number>,
  catalog: Product[],
  context: ShoppingContext,
  profile: Profile,
) {
  return [...needs].map(([id, amount]) => {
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
}
