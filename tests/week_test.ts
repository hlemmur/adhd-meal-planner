import {
  chooseWeek,
  discoveryLimits,
  generateWeek,
  planWeek,
  type Stock,
  weekForPurchase,
} from "../supabase/functions/_shared/week.ts";
import { verifiedPack } from "../supabase/functions/_shared/bea.ts";
import type { Profile } from "../supabase/functions/_shared/profile.ts";
import { planStoredWeek } from "../supabase/functions/_shared/week-store.ts";
Deno.test("a worker restart resumes saved days with one model call per invocation", async () => {
  const saved = new Map<string, object>();
  const db = (name: string, args: Record<string, unknown> = {}) => {
    const key = String(args.p_run);
    if (name === "load_day") return Promise.resolve(saved.get(key) ?? null);
    saved.set(key, { ...args.p_state as object, revision: Number(args.p_revision) + 1 });
    return Promise.resolve(null);
  };
  let calls = 0;
  for (let i = 0; i < 7; i++) {
    const result = await planStoredWeek(
      101,
      "test",
      { ...input, profile: { ...profile, budgetSek: 300 } },
      () => Promise.resolve(JSON.stringify(days[calls++])),
      db,
    );
    if (calls !== i + 1 || result.status !== (i === 6 ? "ready" : "deferred")) {
      throw Error("worker checkpoint");
    }
  }
});
const profile: Profile = {
  store: "BEA",
  exclusions: [],
  preferences: [],
  equipment: ["stove"],
  cookingMinutes: 20,
  budgetSek: 150,
  timezone: "UTC",
  schedule: {
    sunday: "10:00",
    thursday: "11:00",
    morning: "09:00",
    lunch: "13:00",
    dinner: "19:00",
  },
  targets: { kcal: 2000, protein: 100, carbs: 250, fat: 60 },
};
const date = "2026-01-04";
const context = {
  now: date + "T10:00:00Z",
  shoppingDate: date,
  channel: "store" as const,
  member: false,
  selfScan: false,
};
const catalog = Array.from({ length: 7 }, (_, i) => {
  const id = "food" + i;
  const pack = verifiedPack({
    ean: "1234567" + i,
    name: id,
    brand: "Test",
    category: "pantry",
    packSize: 500,
    unit: "g",
    channel: "store",
    regularOre: 1000,
    observedAt: context.now,
    source: "https://www.ica.se/produkt/example/",
    evidence: "fixture",
  });
  return {
    id,
    name: id,
    source: "label" as const,
    version: "test",
    url: "https://example.invalid",
    basis: "raw" as const,
    unit: "g" as const,
    per100: { kcal: 200, protein: 10, carbs: 25, fat: 6 },
    tags: [],
    pack,
    proteinGroup: id,
  };
});
const days = Array.from(
  { length: 7 },
  (_, i) =>
    ["breakfast", "lunch", "dinner"].map((meal, j) => ({
      meal,
      title: meal + i,
      cuisine: "style" + (i % 4),
      ingredients: [{ id: "food" + ((i + 2 * j) % 7), amount: [250, 350, 400][j]! * 0.9 }, {
        id: "food" + ((i + 2 * j + j + 1) % 7),
        amount: [250, 350, 400][j]! * 0.1,
      }],
      equipment: ["stove"],
      steps: [{ text: "Prepare", minutes: 3, heat: "off" }, {
        text: "Cook",
        minutes: 10,
        heat: "medium",
      }, { text: "Serve", minutes: 1, heat: "off" }],
    })),
);
const stock: Stock[] = [{
  id: "lot",
  ingredient: "food0",
  amount: 600,
  unit: "g",
  location: "pantry",
  confidence: "confirmed",
  opened: false,
  priority: 1,
}];
const input = { profile, days, catalog, stock, context, spentOre: 1000 };
Deno.test("renaming all products and changing stores leaves the cart and nutrition unchanged", () => {
  const renamed = structuredClone(input);
  renamed.profile.store = "different-shop";
  for (const product of renamed.catalog) {
    product.id = "new:" + product.id;
    product.name = "Item " + product.id;
    product.pack.source = "https://example.invalid/shop";
  }
  for (const meal of renamed.days.flat()) {
    for (const item of meal.ingredients) item.id = "new:" + item.id;
  }
  renamed.stock[0]!.ingredient = "new:food0";
  const original = planWeek(input), changed = planWeek(renamed);
  if (
    original.cartOre !== changed.cartOre ||
    JSON.stringify(original.meals.map((d) => d.map((m) => m.nutrition))) !==
      JSON.stringify(changed.meals.map((d) => d.map((m) => m.nutrition)))
  ) throw Error("store-dependent calculation");
});
Deno.test("weekly planning accounts for purchased packs and retries only a rejected day", async () => {
  const calls: number[] = [];
  const result = await generateWeek(
    { ...input, profile: { ...profile, budgetSek: 300 } },
    (index, context) => {
      const info = JSON.parse(context);
      if (
        index === 1 &&
        (!info.cartOre || info.remainingOre !== 30000 - 1000 - info.cartOre ||
          !info.packs.some((p: { remainder: number }) => p.remainder > 0))
      ) throw Error("missing running pack costs");
      calls.push(index);
      const repeat = index === 2 && calls.filter((i) => i === 2).length === 1;
      return Promise.resolve({ status: "ready", meals: days[repeat ? 0 : index]! });
    },
  );
  if (result.status !== "ready" || calls.join() !== "0,1,2,2,3,4,5,6") {
    throw Error("failed to retry a single day");
  }
});
Deno.test("an impossible pack budget stops before generating the rest of the week", async () => {
  let calls = 0;
  const result = await generateWeek(
    { ...input, stock: [], profile: { ...profile, budgetSek: 20 } },
    (index) => {
      calls++;
      if (index !== 0) throw Error("spent quota on a doomed week");
      return Promise.resolve({ status: "ready", meals: days[index]! });
    },
  );
  if (result.status !== "failed" || !result.reason.includes("budget") || calls > 3) {
    throw Error("wrong budget outcome");
  }
});
Deno.test("swaps omit cooked and skipped meals from remaining purchases and preserve recipe checks", () => {
  const completed = [{ date: "2026-01-05", meal: "breakfast" }];
  const revised = planWeek({ ...input, completed, stock: [] });
  const original = planWeek({ ...input, stock: [] });
  const total = (p: typeof revised) => p.cart.reduce((n, c) => n + c.amount, 0);
  if (total(original) - total(revised) !== 250 || revised.meals[0]?.[0]?.title !== "breakfast0") {
    throw Error("charged twice");
  }
});
Deno.test("planning includes feedback as data", async () => {
  const feedback = [{ title: "soup", comment: "liked the sauce", liked: true }];
  await generateWeek({ ...input, feedback }, (_, prompt) => {
    if (!prompt.includes("liked the sauce")) throw Error("missing feedback");
    return Promise.resolve({ status: "deferred" });
  });
});
Deno.test("prefer fresh dishes over recent repeats and report limited cuisine variety", () => {
  const recent = planWeek(input).meals.flat();
  const same = planWeek({ ...input, history: recent });
  if (same.recentRepeats !== 21) throw Error("history");
  const limited = days.map((day) => day.map((m) => ({ ...m, cuisine: "single" })));
  if (!planWeek({ ...input, days: limited }).varietyLimited) throw Error("missing warning");
});
Deno.test("resume a week from completed days and defer on quota limits", async () => {
  const generated: number[] = [];
  const result = await generateWeek(input, (index, context) => {
    generated.push(index);
    if (index > 0 && !context.includes("breakfast0")) throw Error("missing meal history");
    return Promise.resolve({ status: "ready", meals: days[index]! });
  }, days.slice(0, 3));
  if (result.status !== "ready" || generated.join() !== "3,4,5,6,0,1,2,3,4,5,6,0,1,2,3,4,5,6") {
    throw Error("resume and budget alternatives");
  }
  const deferred = await generateWeek(input, () => Promise.resolve({ status: "deferred" }));
  if (deferred.status !== "deferred") throw Error("quota");
});
Deno.test("weekly generation stops once a cheaper valid alternative fits the target", async () => {
  const cheaper = structuredClone(days);
  for (const meal of cheaper.flat()) for (const item of meal.ingredients) item.amount *= .9;
  const result = await generateWeek(
    { ...input, profile: { ...profile, budgetSek: 175 }, stock: [{ ...stock[0]!, amount: 450 }] },
    (index, _, attempt) =>
      Promise.resolve({ status: "ready", meals: (attempt === 0 ? days : cheaper)[index]! }),
  );
  if (result.status !== "ready" || result.plan.cartOre !== 13000 || result.plan.usesMargin) {
    throw Error("budget target");
  }
});
Deno.test("prefer feasible lower-cost alternatives and reserve cooked leftovers only once", () => {
  const enough = catalog.map((p, i) => ({
    ...stock[0]!,
    id: "lot" + i,
    ingredient: p.id,
    amount: 1100,
    leftover: true,
    expires: "2026-01-11",
  }));
  const best = chooseWeek({
    ...input,
    catalog: catalog.map((p) => ({ ...p, basis: "cooked" as const })),
    stock: enough,
  }, [days]);
  if (best.cart.length || best.usesMargin) throw Error("unnecessary purchase");
  const cheaper = structuredClone(days);
  for (const meal of cheaper.flat()) for (const item of meal.ingredients) item.amount *= .9;
  const choice = chooseWeek({ ...input, stock: [{ ...stock[0]!, amount: 450 }] }, [days, cheaper]);
  if (choice.cartOre !== 13000) throw Error("did not compare alternatives");
});
Deno.test("rotation is a catalog rule and applies to arbitrary protein groups", () => {
  const staples = catalog.map((item) => ({ ...item, proteinGroup: "base", rotateProtein: false }));
  planWeek({ ...input, catalog: staples, stock: [] });
  const rotating = catalog.map((item) => ({ ...item, proteinGroup: "local-protein" }));
  try {
    planWeek({ ...input, catalog: rotating, stock: [] });
  } catch (e) {
    if (String(e).includes("Repeated protein")) return;
    throw e;
  }
  throw Error("consecutive protein accepted");
});
Deno.test("reject renamed duplicates, adjacent main ingredients and consecutive protein groups", () => {
  const duplicate = structuredClone(days);
  duplicate[0]![2] = {
    ...duplicate[0]![0]!,
    meal: "dinner",
    title: "Different name",
    ingredients: duplicate[0]![0]!.ingredients.map((i) => ({ ...i, amount: i.amount * 1.6 })),
  };
  for (const candidate of [duplicate, days]) {
    const products = candidate === days
      ? catalog.map((i) => ({ ...i, proteinGroup: "same" }))
      : catalog;
    try {
      planWeek({ ...input, days: candidate, catalog: products });
    } catch {
      continue;
    }
    throw Error("repeat accepted");
  }
});
Deno.test("unsafe and uncertain lots do not count, and spending has a hard ceiling", () => {
  const unusable = [{ ...stock[0]!, unsafe: true }, { ...stock[0]!, id: "old", expires: date }, {
    ...stock[0]!,
    id: "uncertain",
    confidence: "estimated" as const,
  }];
  if (planWeek({ ...input, stock: unusable }).cartOre !== 14000) throw Error("unusable stock");
  try {
    planWeek({ ...input, spentOre: 2001 });
  } catch {
    return;
  }
  throw Error("budget exceeded");
});
Deno.test("reserve each lot once and charge full packs against the upcoming week", () => {
  const plan = planWeek({ profile, days, catalog, stock, context, spentOre: 1000 });
  if (
    plan.start !== "2026-01-05" || weekForPurchase(date) !== plan.start ||
    weekForPurchase("2026-01-08") !== plan.start
  ) throw Error("week");
  if (plan.reservations.reduce((n, r) => n + r.amount, 0) !== 600 || stock[0]!.amount !== 600) {
    throw Error("stock");
  }
  if (
    plan.cart.find((c) => c.id === "food0")?.packs !== 1 || plan.cartOre !== 13000 ||
    !plan.usesMargin
  ) throw Error("cart");
});

Deno.test("weekly totals use original targets and cart includes spending once", () => {
  const week = structuredClone(input);
  week.profile.budgetSek = 500;
  for (const recipe of week.days[0]!) {
    for (const item of recipe.ingredients) item.amount *= 1.12;
  }
  const first = planWeek(week);
  const target = 40000;
  for (
    const [total, tier] of [
      [42000, 1],
      [42001, 2],
      [44000, 2],
      [44001, 3],
      [46000, 3],
      [46001, null],
      [50000, null],
    ] as const
  ) {
    const report = planWeek({ ...week, spentOre: total - first.cartOre }).evaluation;
    if (
      report.cart.tier !== tier || report.cart.target !== target ||
      report.cart.actual !== total
    ) throw Error("cart " + total);
    if (
      report.days[0]!.daily.kcal.tier !== 3 || report.weekly.kcal.tier !== 1 ||
      report.weekly.kcal.actual !== 14240
    ) throw Error("week");
    if (
      report.weekly.protein.target !== 700 ||
      report.weekly.fat.target !== 420 || report.weekly.carbs.target !== 1750
    ) throw Error("targets");
  }
});

Deno.test("Sunday allocations protect confirmed stock and match preparation state in expiry order", () => {
  const lots = [
    {
      ...stock[0]!,
      id: "early",
      expires: "2026-01-05",
      amount: 120,
      reserved: 100,
    },
    { ...stock[0]!, id: "late", expires: "2026-01-07", amount: 100 },
    {
      ...stock[0]!,
      id: "unknown",
      amount: 100,
      confidence: "estimated" as const,
    },
    {
      ...stock[0]!,
      id: "cooked",
      amount: 300,
      basis: "cooked" as const,
      leftover: true,
      expires: "2026-01-06",
    },
    { ...stock[0]!, id: "expired", amount: 300, expires: date },
  ];
  const plan = planWeek({
    ...input,
    stock: lots,
    profile: { ...profile, budgetSek: 300 },
  });
  const used = plan.reservations.map((r) => [r.lot, r.amount]);
  if (
    JSON.stringify(used) !== '[["early",20],["late",100]]' ||
    lots[0]!.amount !== 120
  ) throw Error("Sunday stock");
  if (plan.cart.find((c) => c.id === "food0")?.packs !== 2) {
    throw Error("pack rounding");
  }
  const cooked = catalog.map((p) => p.id === "food0" ? { ...p, basis: "cooked" as const } : p);
  const leftover = planWeek({
    ...input,
    catalog: cooked,
    stock: lots,
    profile: { ...profile, budgetSek: 300 },
  });
  if (
    leftover.reservations.some((r) => r.lot !== "cooked") ||
    !leftover.reservations.length
  ) throw Error("cooked stock");
});

Deno.test("assumed pantry oil counts in nutrition and missing overrides restore full pack costs", () => {
  const oil = { ...profile, pantry: { assumed: ["food0"], missing: [] } };
  const assumed = planWeek({ ...input, stock: [], profile: oil });
  if (
    assumed.cart.some((line) => line.id === "food0") ||
    assumed.evaluation.weekly.fat.actual !== 420
  ) throw Error("oil");
  const missing = planWeek({
    ...input,
    stock: [],
    profile: { ...oil, pantry: { ...oil.pantry, missing: ["food0"] } },
  });
  if (
    missing.cart.find((line) => line.id === "food0")?.packs !== 2 ||
    missing.remainingOre !== 0
  ) throw Error("missing");
  const depleted = planWeek({
    ...input,
    profile: oil,
    stock: [{ ...stock[0]!, amount: 0 }],
  });
  if (depleted.cartOre !== missing.cartOre) throw Error("depleted");
  const partial = planWeek({
    ...input,
    profile: oil,
    stock: [{ ...stock[0]!, amount: 600 }],
  });
  if (partial.cartOre !== 13000) throw Error("partial");
  if (planWeek({ ...input, profile: oil, stock: [] }).cartOre !== 12000) {
    throw Error("repeat");
  }
});

Deno.test("unfinished Sunday meals reserve stock bought after the previous proposal", () => {
  const sunday = [{
    meal: "dinner",
    ingredients: [{ id: "food0", amount: 150 }],
  }];
  const plan = planWeek({
    ...input,
    sunday,
    profile: { ...profile, budgetSek: 300 },
  });
  if (
    plan.reservations.reduce((n, r) => n + r.amount, 0) !== 450 ||
    plan.cartOre !== 14000 ||
    plan.remainingOre !== 15000 || stock[0]!.amount !== 600
  ) throw Error("Sunday reserve");
  const expired = { ...stock[0]!, id: "short", amount: 150, expires: date };
  const covered = planWeek({ ...input, stock: [expired, ...stock], sunday });
  if (covered.cartOre !== 13000) throw Error("Sunday expiry");
});

Deno.test("discovery counts actual cooking and skips once per dated slot, including old history", () => {
  const recipes = planWeek(input).meals.flat();
  const events = [
    { date: "2025-01-01", slot: "lunch", status: "done", recipe: recipes[0]! },
    { date: "2025-01-02", slot: "lunch", status: "liked", recipe: recipes[1]! },
    ...["2025-05-01", "2025-05-01", "2025-06-02", "2025-08-03"].map((date) => ({
      date,
      slot: "lunch",
      status: "skip",
      recipe: recipes[2]!,
    })),
  ];
  const plan = planWeek({ ...input, events });
  if (
    plan.discovery.familiar !== 1 || plan.discovery.new !== 20 ||
    plan.discovery.repeatedSkips !== 1 ||
    plan.recentRepeats !== 0
  ) throw Error("history or skip count");
  const duplicate = planWeek({ ...input, events: events.slice(0, 5) });
  if (duplicate.discovery.repeatedSkips !== 0) throw Error("duplicate skip");
  try {
    planWeek({ ...input, events: [{ ...events[0]!, disliked: true }] });
  } catch (e) {
    if (String(e).includes("Disliked")) return;
    throw e;
  }
  throw Error("disliked dish included");
});

Deno.test("Sunday to Monday rotation requires a verified benefit for protein reuse", () => {
  const prior = [{
    ...days[0]![0]!,
    title: "Sunday plate",
    ingredients: [{ id: "sunday", amount: 100 }],
  }];
  const week = {
    ...input,
    catalog: [...catalog, { ...catalog[0]!, id: "sunday" }],
    previousDay: prior,
    profile: { ...profile, budgetSek: 300 },
  };
  const reject = (candidate: Parameters<typeof planWeek>[0]) => {
    try {
      planWeek(candidate);
    } catch (e) {
      if (String(e).includes("Repeated protein")) return;
      throw e;
    }
    throw Error("unjustified reuse");
  };
  reject(week);
  const opened = {
    ...stock[0]!,
    opened: true,
    expires: "2026-01-05",
    amount: 160,
  };
  const alternative = {
    ...days[0]![0]!,
    title: "Different staple",
    ingredients: [{ id: "food6", amount: 250 }],
  };
  const request = { date: "2026-01-05", meal: "breakfast", alternative };
  reject({
    ...week,
    stock: [opened],
    proteinAlternatives: [{ ...request, alternative: days[0]![0]! }],
  });
  const changed = structuredClone(week.days);
  changed[0]![0]! = alternative;
  const valid = planWeek({ ...week, days: changed, stock: [opened] });
  if (valid.reservations.reduce((n, r) => n + r.amount, 0) !== 40) {
    throw Error("unexpected stock");
  }
  const plan = planWeek({
    ...week,
    stock: [opened],
    proteinAlternatives: [{ ...request, alternative: changed[0]![0]! }],
  });
  if (plan.proteinExceptions[0]?.usableGramsSaved !== 120) {
    throw Error("missing benefit");
  }
});

Deno.test("discovery tier boundaries use eligible counts and a strict half floor", () => {
  for (const [count, expected] of [[21, [13, 12, 11]], [28, [18, 17, 15]]] as const) {
    const limits = discoveryLimits(count);
    if (limits.minimum !== Math.ceil(count / 2) || limits.tiers.join() !== expected.join()) {
      throw Error("discovery");
    }
  }
  const meals = planWeek(input).meals.flat();
  try {
    chooseWeek({ ...input, history: meals.slice(0, 11) }, [days]);
  } catch (e) {
    if (String(e).includes("discovery")) return;
    throw e;
  }
  throw Error("below discovery floor");
});

Deno.test("a preferred affordable week beats a closer numeric match inside tolerance", () => {
  const preferred = structuredClone(days).map((day) =>
    day.map((meal) => ({
      ...meal,
      flavour: "lemon",
      texture: "crisp",
      ingredients: meal.ingredients.map((i) => ({ ...i, amount: i.amount * .975 })),
    }))
  );
  const profileWithTaste = {
    ...profile,
    budgetSek: 300,
    taste: { preferred_cuisines: [], flavours: ["lemon"], textures: ["crisp"] },
  };
  const chosen = chooseWeek({ ...input, profile: profileWithTaste }, [days, preferred]);
  if (chosen.meals[0]![0]!.flavour !== "lemon" || chosen.evaluation.weekly.kcal.actual !== 13650) {
    throw Error("taste");
  }
});

Deno.test("best affordable shortfall is explained and never overrides a hard constraint", () => {
  const under = structuredClone(days);
  for (const item of under[0]![0]!.ingredients) item.amount *= .75;
  const proposal = chooseWeek(input, [under]);
  if (
    !proposal.exceptions.some((e) =>
      e.criterion === "nutrition" && e.reason.includes("breakfast")
    ) ||
    proposal.evaluation.days[0]!.meals[0]!.nutrition.kcal.fraction !== -.25
  ) throw Error("unexplained shortfall");
  if (
    chooseWeek(input, [under, days]).evaluation.days[0]!.meals[0]!.nutrition.kcal.fraction !== 0
  ) throw Error("lost valid alternative");
  const worse = structuredClone(under);
  for (const item of worse[0]![0]!.ingredients) item.amount *= .8;
  if (
    chooseWeek(input, [worse, under]).evaluation.days[0]!.meals[0]!.nutrition.kcal.fraction !== -.25
  ) {
    throw Error("lost closest affordable fallback");
  }
  for (const change of [{ budgetSek: 1 }, { exclusions: ["food0"] }, { equipment: ["oven"] }]) {
    try {
      chooseWeek({ ...input, profile: { ...profile, ...change } }, [under]);
    } catch {
      continue;
    }
    throw Error("overrode a hard rule");
  }
});
