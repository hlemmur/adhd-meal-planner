import type { planWeek } from "./week.ts";
type Plan = ReturnType<typeof planWeek>;
type Line = Pick<Plan["cart"][number], "id" | "ore" | "packs" | "estimated" | "stock"> & {
  pack: Pick<Plan["cart"][number]["pack"], "name" | "packSize" | "unit" | "category" | "validTo">;
};
type Recipe =
  & Pick<Plan["meals"][number][number], "meal" | "title" | "minutes" | "steps" | "ingredients">
  & { nutrition: { kcal: number; protein: number }; photo?: string };
export type State = {
  version: number;
  checked: string[];
  catalog: { id: string; name: string; unit: string }[];
  plan: Pick<Plan, "start" | "cartOre" | "remainingOre" | "spentOre" | "usesMargin"> & {
    cart: Line[];
    meals: Recipe[][];
    varietyLimited?: boolean;
  };
};
type Button = { text: string; callback_data: string };
export type Message = {
  text?: string;
  photo?: string;
  parse_mode?: "HTML";
  reply_markup?: { inline_keyboard: Button[][] };
};
const money = (ore: number) =>
  Number.isSafeInteger(ore) ? (ore / 100).toFixed(2) + " SEK" : "Price unknown";
const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function buttons(...row: Button[]) {
  return { inline_keyboard: [row] };
}
function split(text: string, markup?: Message["reply_markup"]): Message[] {
  const messages: Message[] = [];
  while (text.length > 4000) {
    let cut = text.lastIndexOf("\n", 4000);
    if (cut < 1) cut = 4000;
    if (/[\uD800-\uDBFF]/.test(text[cut - 1]!)) cut--;
    messages.push({ text: text.slice(0, cut) });
    text = text.slice(cut);
  }
  messages.push({ text, reply_markup: markup });
  return messages;
}
export function render(
  state: State,
  view: "proposal" | "week" | "today" | "shopping" | "change" | "replace",
  day = 0,
  slot?: string,
): Message[] {
  const { plan, version, checked, catalog } = state;
  const result: Message[] = [];
  const button = (text: string, action: string): Button => ({
    text,
    callback_data: action + ":" + version,
  });
  if (view === "change") {
    const rows = plan.meals.flatMap((meals, d) =>
      meals.map((
        m,
        i,
      ) => [
        button((d + 1) + " · " + m.meal + " · " + m.title.slice(0, 40), "change:" + d + ":" + i),
      ])
    );
    return [{
      text: "Which meal would you like to change?",
      reply_markup: { inline_keyboard: rows },
    }];
  }
  if (view === "proposal" || view === "week") {
    const summary = plan.meals.map((meals, i) =>
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i] + " · " +
      meals.map((m) => m.title).join(" / ")
    ).join("\n");
    result.push(
      ...split(
        "Week of " + plan.start + "\n" + summary +
          (plan.varietyLimited ? "\nLimited cuisine variety." : ""),
        view === "proposal"
          ? buttons(button("Use this week", "accept"), button("Change a meal", "change"))
          : undefined,
      ),
    );
  }
  if (view === "today") {
    for (const [index, m] of (plan.meals[day] ?? []).entries()) {
      if (slot && slot !== m.meal) continue;
      if (m.photo) result.push({ photo: m.photo });
      const ingredients = m.ingredients.map((i) => {
        const item = catalog.find((c) => c.id === i.id);
        if (!item) throw Error("Missing ingredient");
        return "• " + item.name + " " + i.amount + " " + item.unit;
      }).join("\n");
      const steps = m.steps.map((s, i) =>
        i + 1 + ". " + s.text + " · " + s.heat + " · " + s.minutes + " min"
      ).join("\n");
      result.push(
        ...split(
          m.meal + " · " + m.title + "\n" + m.minutes + " min · ~" + Math.round(m.nutrition.kcal) +
            " kcal · " + Math.round(m.nutrition.protein) + " g protein\n1 portion\n" + ingredients +
            "\n\n" + steps,
          {
            inline_keyboard: [
              [
                button("❤️ Like", "like:" + day + ":" + index),
                button("✅ Done", "done:" + day + ":" + index),
              ],
              [
                button("Start", "start:" + day + ":" + index),
                button("Snooze", "snooze:" + day + ":" + index),
                button("Swap", "change:" + day + ":" + index),
                button("Skip", "skip:" + day + ":" + index),
              ],
              [button("Low energy", "easy:" + day + ":" + index)],
            ],
          },
        ),
      );
    }
  }
  if (view === "shopping" || view === "proposal") {
    const incomplete = plan.cart.some((c) => !Number.isSafeInteger(c.ore) || c.ore <= 0);
    const collected = plan.cart.filter((c) => checked.includes(c.id));
    const subtotal = collected.reduce((n, c) => n + c.ore, 0);
    const budget = plan.spentOre + plan.cartOre + plan.remainingOre;
    const filled = Math.min(
      10,
      Math.max(0, Math.round((plan.cartOre + plan.spentOre) / budget * 10) || 0),
    );
    result.push({
      text: (incomplete
        ? "Incomplete total · check missing prices"
        : "Planned " + money(plan.cartOre) + " · Remaining " + money(plan.remainingOre) + "\n" +
          "■".repeat(filled) + "□".repeat(10) + (plan.usesMargin ? " · Using buffer" : "") + "\n" +
          collected.length + "/" + plan.cart.length + " collected · " + money(subtotal)) +
        (plan.cart.length ? "" : "\nShopping can wait."),
    });
    for (const group of new Set(plan.cart.map((c) => c.pack.category))) {
      result.push(...split(group));
      for (const [i, c] of plan.cart.entries()) {
        if (c.pack.category !== group) continue;
        const done = checked.includes(c.id);
        const row = escape(c.pack.name.slice(0, 500)) + " · " + c.packs + " × " + c.pack.packSize +
          " " + c.pack.unit + " · " + money(c.ore) + (c.estimated ? " estimated" : "") +
          " · stock " + c.stock + (c.pack.validTo ? " · offer through " + c.pack.validTo : "");
        result.push({
          text: done ? "<s>" + row + "</s>" : row,
          parse_mode: "HTML",
          reply_markup: buttons(
            button(done ? "Undo" : "Collect", "collect:" + i + ":" + Number(!done)),
          ),
        });
      }
    }
  }
  return result;
}
export async function deliver(messages: Message[], send: (body: Message) => Promise<void>) {
  for (const body of messages) {
    try {
      await send(body);
    } catch (e) {
      if (!body.photo) throw e;
    }
  }
}
