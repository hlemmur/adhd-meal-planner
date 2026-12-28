import { generateConceptWeek } from "./layout.ts";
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
  run: string,
  input: Omit<WeekInput, "days" | "stock" | "spentOre">,
  generate: MealGenerator,
) {
  const key = { p_chat: chat, p_start: weekForPurchase(input.context.shoppingDate) };
  const snapshot = await rpc("week_stock", key);
  const history = await rpc("meal_history", key);
  const planning = {
    ...input,
    ...history,
    stock: snapshot.stock,
    sunday: snapshot.sunday,
    spentOre: snapshot.spentOre,
  };
  const progressKey = { p_chat: chat, p_run: run + ":concepts:" + snapshot.revision };
  const progress = await rpc("load_day", progressKey);
  const result = await generateConceptWeek(planning, generate, {
    previous: progress?.recipe,
    save: async (recipe) => {
      await rpc("save_day", { ...progressKey, p_revision: 0, p_state: { recipe } });
    },
  });
  if ((await rpc("week_stock", key)).revision !== snapshot.revision) {
    throw Error("Inventory changed. Replan with the latest stock.");
  }
  if (result.status !== "ready") return result;
  const version = await rpc("publish_sunday", {
    p_chat: chat,
    p_plan: result.plan,
    p_catalog: input.catalog,
    p_revision: snapshot.revision,
  });
  if (version === null) return { status: "deferred" as const };
  return { ...result, version };
}

export async function proposeSunday(
  chat: number,
  date: string,
): Promise<State | "deferred" | string> {
  const { geminiGenerator } = await import("./gemini.ts");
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
  const result = await planFromInventory(chat, "sunday:" + date, {
    profile,
    catalog,
    context: snapshot.context,
  }, geminiGenerator(Deno.env.get("GEMINI_API_KEY") ?? "", Deno.env.get("GEMINI_MODEL") ?? ""));
  if (result.status === "deferred") return "deferred";
  if (result.status !== "ready" || !("version" in result) || !result.plan) {
    return "Planning is delayed. Check stock and prices before the next attempt.";
  }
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
