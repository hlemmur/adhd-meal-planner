import { render, type State } from "./checklist.ts";
import { hasPhotoCoverage } from "./recipe-photo.ts";
import { geminiGenerator } from "./gemini.ts";
import { planDay } from "./day-store.ts";
import { planWeek } from "./week.ts";
import { freshCatalog } from "./week-store.ts";
import { rpc } from "./rpc.ts";
import type { Profile } from "./profile.ts";
import type { ShoppingContext } from "./bea.ts";
import { shoppingSubstitution } from "./shopping.ts";
import type { ShoppingJob } from "../telegram/worker.ts";

export async function replaceShopping(chat: number, job: ShoppingJob) {
  const { state, date, action, reference, unavailable } = job;
  const key = { p_chat: chat, p_start: state.plan.start };
  const snapshot = await rpc("week_stock", key);
  const history = await rpc("meal_history", key);
  const profile = await rpc("pilot_profile", { p_chat: chat }) as Profile;
  const pricing = await freshCatalog(chat, {
    now: new Date().toISOString(),
    shoppingDate: date,
    channel: "store",
    member: false,
    selfScan: false,
  });
  const result = shoppingSubstitution({
    state,
    date,
    reference,
    unavailable,
    input: {
      ...history,
      ...pricing,
      profile,
      stock: snapshot.stock,
      sunday: snapshot.sunday,
      spentOre: snapshot.spentOre,
    },
  }, action);
  const saved = await rpc("shopping_reply", {
    p_chat: chat,
    p_id: job.id,
    p_lease: job.lease,
    p_version: state.version,
    p_revision: snapshot.revision,
    p_reference: result.reference ?? null,
    p_unavailable: result.unavailable ?? unavailable ?? [],
    p_text: result.text,
    p_plan: result.change ?? null,
    p_catalog: result.change ? pricing.catalog : null,
  });
  if (saved) return { text: result.text };
  const stale = { text: "The plan or stock changed. Open /shopping and try again." };
  await rpc("save_review", { p_id: job.id, p_lease: job.lease, p_review: stale });
  return stale;
}
export async function replaceMeal(chat: number, state: State, action: string) {
  const [, d, i] = action.split(":");
  const day = Number(d), index = Number(i);
  const original = state.plan.meals[day]?.[index];
  if (!original) return [{ text: "Open /week to choose a current meal." }];
  const snapshot = await rpc("week_stock", { p_chat: chat, p_start: state.plan.start });
  const profile = await rpc("pilot_profile", { p_chat: chat }) as Profile;
  const history = await rpc("meal_history", { p_chat: chat, p_start: state.plan.start });
  const easy = action.startsWith("easy:");
  if (snapshot.spentOre > profile.budgetSek * 100) {
    return [{
      text: "Food spending is over budget. Check /inventory before planning more purchases.",
    }];
  }
  const now = new Date().toISOString();
  const context: ShoppingContext = {
    now,
    shoppingDate: new Intl.DateTimeFormat("sv-SE", { timeZone: profile.timezone }).format(
      new Date(now),
    ),
    channel: "store",
    member: false,
    selfScan: false,
  };
  const pricing = await freshCatalog(chat, context);
  const { catalog } = pricing;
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
          feedback: history.feedback,
          simpler: easy
            ? "Use fewer steps and less active cooking time than the original."
            : undefined,
          avoid: state.plan.meals.flat().map((m) => m.title),
        }),
      ),
  );
  if (result.status !== "ready") {
    return [{ text: "I couldn't find a replacement. Your plan is still available in /week." }];
  }
  const candidate = result.meals[index];
  if (
    !candidate || candidate.title === original.title ||
    easy && candidate.minutes >= original.minutes
  ) {
    return [{ text: "Try a different meal or keep your current plan." }];
  }
  const days = structuredClone(state.plan.meals);
  days[day]![index] = candidate;
  let plan;
  try {
    plan = planWeek({
      ...history,
      start: state.plan.start,
      profile,
      days,
      catalog,
      context: pricing.context,
      stock: snapshot.stock,
      sunday: snapshot.sunday,
      spentOre: snapshot.spentOre,
    });
  } catch {
    return [{ text: "That replacement did not fit the plan. Try another meal." }];
  }
  if (!hasPhotoCoverage(plan.meals, catalog)) {
    return [{ text: "I couldn't find a matching photo for that replacement. Try another meal." }];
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
