import { render, type State } from "./checklist.ts";
import { geminiGenerator } from "./gemini.ts";
import { planDay } from "./day-store.ts";
import { planWeek, type Product } from "./week.ts";
import { rpc } from "./rpc.ts";
import type { Profile } from "./profile.ts";
import type { ShoppingContext } from "./bea.ts";
export async function replaceMeal(chat: number, state: State, action: string) {
  const [, d, i] = action.split(":");
  const day = Number(d), index = Number(i);
  const original = state.plan.meals[day]?.[index];
  if (!original) return [{ text: "Open /week to choose a current meal." }];
  const snapshot = await rpc("week_stock", { p_chat: chat, p_start: state.plan.start });
  const profile = await rpc("pilot_profile", { p_chat: chat }) as Profile;
  const catalog = state.catalog as Product[];
  const generate = geminiGenerator(
    Deno.env.get("GEMINI_API_KEY") ?? "",
    Deno.env.get("GEMINI_MODEL") ?? "",
  );
  const result = await planDay(
    chat,
    "replace:" + action + ":" + snapshot.revision,
    profile,
    catalog,
    (prompt) =>
      generate(
        JSON.stringify({
          request: JSON.parse(prompt),
          replace: original,
          avoid: state.plan.meals.flat().map((m) => m.title),
        }),
      ),
  );
  if (result.status !== "ready") {
    return [{ text: "I couldn't find a replacement. Your plan is still available in /week." }];
  }
  const candidate = result.meals[index];
  if (!candidate || candidate.title === original.title) {
    return [{ text: "Try a different meal or keep your current plan." }];
  }
  const days = structuredClone(state.plan.meals);
  days[day]![index] = candidate;
  const now = new Date().toISOString();
  const context: ShoppingContext = {
    now,
    shoppingDate: now.slice(0, 10),
    channel: "store",
    member: false,
    selfScan: false,
  };
  let plan;
  try {
    plan = planWeek({
      start: state.plan.start,
      profile,
      days,
      catalog,
      context,
      stock: snapshot.stock,
      spentOre: snapshot.spentOre,
    });
  } catch {
    return [{ text: "That replacement did not fit the plan. Try another meal." }];
  }
  const version = await rpc("propose_week", {
    p_chat: chat,
    p_plan: plan,
    p_catalog: catalog,
    p_revision: snapshot.revision,
    p_previous: state.version,
  });
  return render({ plan, version, checked: [], catalog }, "proposal");
}
