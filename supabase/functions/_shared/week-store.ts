import { planDay } from "./day-store.ts";
import type { MealGenerator } from "./day.ts";
import { generateWeek, weekForPurchase, type WeekInput } from "./week.ts";
import { geminiGenerator } from "./gemini.ts";
import type { Profile } from "./profile.ts";
import { rpc } from "./rpc.ts";
import type { State } from "./checklist.ts";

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

export async function proposeSunday(
  chat: number,
  date: string,
): Promise<State | "deferred" | string> {
  const profile = await rpc("pilot_profile", { p_chat: chat }) as Profile;
  const catalog = await rpc("latest_catalog", { p_chat: chat }) as WeekInput["catalog"] | null;
  if (!catalog?.length) return "Add ingredient prices before Sunday planning.";
  const result = await planFromInventory(chat, "sunday:" + date, {
    profile,
    catalog,
    context: {
      now: new Date().toISOString(),
      shoppingDate: date,
      channel: "store",
      member: false,
      selfScan: false,
    },
  }, geminiGenerator(Deno.env.get("GEMINI_API_KEY") ?? "", Deno.env.get("GEMINI_MODEL") ?? ""));
  if (result.status === "deferred") return "deferred";
  if (result.status !== "ready" || !("version" in result) || !result.plan) {
    return "Could not plan next week. Open /week after checking stock and prices.";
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
) {
  return generateWeek(
    input,
    (index, history, attempt) => {
      const week = JSON.parse(history) as {
        previousMeals?: { ingredients?: { id: string; amount: number }[] }[];
      };
      const previousMeals = week.previousMeals ?? [];
      const used = previousMeals.map((meal) =>
        (meal.ingredients ?? []).map((item) => item.id).sort().join("|")
      );
      const previousProteins = [
        ...new Set(
          previousMeals.slice(-3).flatMap((meal) => {
            const ingredients = meal.ingredients ?? [];
            const main = [...ingredients].sort((a, b) => b.amount - a.amount)[0];
            return ingredients.flatMap((item) => {
              const protein = input.catalog.find((entry) => entry.id === item.id)
                ?.proteinGroup;
              const rotating = !!protein && protein !== "dairy" && protein !== "grain" &&
                protein !== "starch" && protein !== "vegetable";
              return protein && rotating &&
                  (item.id === main?.id ||
                    ((protein === "fish" || protein === "plant" || protein === "poultry" ||
                      protein === "beef") && item.amount >= 40))
                ? [protein]
                : [];
            });
          }),
        ),
      ];
      const lastMeal = previousMeals.at(-1);
      const previousMain =
        [...(lastMeal?.ingredients ?? [])].sort((a, b) => b.amount - a.amount)[0]?.id ?? "";
      return planDay(
        chat,
        run + ":" + attempt + ":" + index,
        input.profile,
        input.catalog,
        (prompt) => generate(JSON.stringify({ day: JSON.parse(prompt), week })),
        used,
        previousProteins,
        previousMain,
      );
    },
  );
}
