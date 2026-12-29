import { publishedMenu } from "./ica-recipes.ts";
import { assessCoverage } from "./published-week.ts";
import { planDay } from "./day-store.ts";
import type { MealGenerator } from "./day.ts";
import { generateWeek, weekForPurchase, type WeekInput } from "./week.ts";
import type { Profile } from "./profile.ts";
import { rpc } from "./rpc.ts";
import type { State } from "./checklist.ts";
import { type Observation, type ShoppingContext, sundayOffers } from "./bea.ts";
import { resolvePack } from "./catalog.ts";
import { validateProfile } from "./profile.ts";
export async function freshCatalog(
  chat: number,
  context: ShoppingContext,
  { database = rpc, fetchPage = fetch, clock = () => new Date().toISOString() } = {},
) {
  const products = await database("master_catalog", { p_chat: chat }) as
    | WeekInput["catalog"]
    | null;
  if (!products?.length) return { catalog: [], context };
  const offers = await sundayOffers(fetchPage, clock);
  if (offers.length) await database("save_bea", { p_items: offers });
  const pricedAt = { ...context, now: clock() };
  const history = await database("bea_history", { p_chat: chat, p_at: pricedAt.now }) as
    | Observation[]
    | null;
  const catalog = products.map((item) => ({
    ...item,
    pack: resolvePack(item, offers, pricedAt, history ?? []) ??
      (item.pack && { ...item.pack, regularOre: null, validTo: "", bundleOre: 0 }),
  }));
  return { catalog, context: pricedAt };
}

export async function planFromInventory(
  chat: number,
  input: Omit<WeekInput, "days" | "stock" | "spentOre">,
  { database = rpc, menu = publishedMenu } = {},
) {
  const key = { p_chat: chat, p_start: weekForPurchase(input.context.shoppingDate) };
  const snapshot = await database("week_stock", key);
  const history = await database("meal_history", key);
  const planning = {
    ...input,
    ...history,
    stock: snapshot.stock,
    sunday: snapshot.sunday,
    spentOre: snapshot.spentOre,
  };
  const recipes = await menu(planning);
  const { plan, unique, required } = assessCoverage(planning, recipes);
  if (!plan) {
    return {
      status: "deferred" as const,
      reason: unique < required
        ? "I found " + unique + " of " + required +
          " distinct recipes with photos and verified ingredients. Check the catalog and prices."
        : "I couldn't build a full week within the current stock, budget and rotation rules.",
    };
  }
  if ((await database("week_stock", key)).revision !== snapshot.revision) {
    return { status: "deferred" as const };
  }
  const version = await database("publish_sunday", {
    p_chat: chat,
    p_plan: plan,
    p_catalog: input.catalog,
    p_revision: snapshot.revision,
  });
  if (version === null) return { status: "deferred" as const };
  return { status: "ready" as const, plan, version };
}

export async function proposeSunday(
  chat: number,
  date: string,
): Promise<State | "deferred" | string> {
  const profile = await rpc("pilot_profile", { p_chat: chat }) as Profile;
  if (validateProfile(profile).length) return "Check the pilot profile before planning.";
  const context: ShoppingContext = {
    now: new Date().toISOString(),
    shoppingDate: date,
    channel: "store",
    member: false,
    selfScan: false,
  };
  const snapshot = await freshCatalog(chat, context);
  const { catalog } = snapshot;
  if (!catalog.length) return "Update the ingredient catalog before Sunday planning.";
  const result = await planFromInventory(chat, {
    profile,
    catalog,
    context: snapshot.context,
  });
  if (result.status === "deferred") return result.reason ?? "deferred";
  return {
    version: Number(result.version),
    checked: [],
    catalog,
    plan: result.plan,
  } as State;
}

export function planStoredWeek(
  chat: number,
  run: string,
  input: Omit<WeekInput, "days">,
  generate: MealGenerator,
  database = rpc,
) {
  let called = false;
  return generateWeek(
    input,
    (index, _history, attempt, limits) =>
      called ? Promise.resolve({ status: "deferred" as const }) : planDay(
        chat,
        run + ":" + attempt + ":" + index,
        input.profile,
        input.catalog,
        (prompt) => {
          if (called) return Promise.reject({ status: 429 });
          called = true;
          return generate(prompt);
        },
        limits,
        database,
      ),
  );
}
