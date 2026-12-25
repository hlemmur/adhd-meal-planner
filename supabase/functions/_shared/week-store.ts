import { planDay } from "./day-store.ts";
import type { MealGenerator } from "./day.ts";
import { generateWeek, weekForPurchase, type WeekInput } from "./week.ts";
import { rpc } from "./rpc.ts";

export async function planFromInventory(
  chat: number,
  run: string,
  input: Omit<WeekInput, "days" | "stock" | "spentOre">,
  generate: MealGenerator,
) {
  const key = { p_chat: chat, p_start: weekForPurchase(input.context.shoppingDate) };
  const snapshot = await rpc("week_stock", key);
  const history = await rpc("meal_history", key);
  const result = await planStoredWeek(chat, run + ":" + snapshot.revision, {
    ...input,
    ...history,
    stock: snapshot.stock,
    spentOre: snapshot.spentOre,
  }, generate);
  if ((await rpc("week_stock", key)).revision !== snapshot.revision) {
    throw Error("Inventory changed. Replan with the latest stock.");
  }
  if (result.status !== "ready") return result;
  const version = await rpc("propose_week", {
    p_chat: chat,
    p_plan: result.plan,
    p_catalog: input.catalog,
    p_revision: snapshot.revision,
  });
  return { ...result, version };
}

export function planStoredWeek(
  chat: number,
  run: string,
  input: Omit<WeekInput, "days">,
  generate: MealGenerator,
) {
  return generateWeek(
    input,
    (index, history, attempt) =>
      planDay(
        chat,
        run + ":" + attempt + ":" + index,
        input.profile,
        input.catalog,
        (prompt) =>
          generate(JSON.stringify({ day: JSON.parse(prompt), week: JSON.parse(history) })),
      ),
  );
}
