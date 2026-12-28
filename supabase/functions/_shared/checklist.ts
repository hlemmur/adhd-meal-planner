import type { planWeek } from "./week.ts";
import type { CatalogIdentity } from "./catalog.ts";
type Plan = ReturnType<typeof planWeek>;
type Line = Pick<Plan["cart"][number], "id" | "ore" | "packs" | "estimated" | "stock"> & {
  bundles?: number;
  pack: Pick<Plan["cart"][number]["pack"], "name" | "packSize" | "unit" | "category" | "validTo">;
};
type Recipe =
  & Pick<Plan["meals"][number][number], "meal" | "title" | "minutes" | "steps" | "ingredients">
  & { nutrition: { kcal: number; protein: number }; photo?: string };
export type State = {
  version: number;
  checked: string[];
  catalog: CatalogIdentity[];
  plan: Pick<Plan, "start" | "cartOre" | "remainingOre" | "spentOre" | "usesMargin"> & {
    cart: Line[];
    meals: Recipe[][];
    varietyLimited?: boolean;
    discovery?: { new: number };
    exceptions?: Plan["exceptions"];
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
  const { plan, version, catalog } = state;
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
    const discovery = plan.discovery ? " · " + plan.discovery.new + " new recipes" : "";
    const notes = (plan.exceptions ?? []).filter((e) => e.criterion !== "cart_target")
      .sort((a, b) => (b.tier ?? 4) - (a.tier ?? 4));
    const reasons = [...new Set(notes.map((note) => note.reason))].slice(0, 3);
    const summary = plan.meals.map((meals, i) =>
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i] + " · " +
      meals.map((m) => m.title).join(" / ")
    ).join("\n");
    result.push(
      ...split(
        "Week of " + plan.start + discovery + "\n" + summary +
          (reasons.length
            ? "\n\n" + reasons.join("\n")
            : plan.varietyLimited
            ? "\nLimited cuisine variety."
            : ""),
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
    result.push(...shoppingList(plan));
  }
  return result;
}
function shoppingList(plan: State["plan"]): Message[] {
  const incomplete = plan.cart.some((c) => !Number.isSafeInteger(c.ore) || c.ore <= 0);
  const budget = plan.spentOre + plan.cartOre + plan.remainingOre;
  const filled = Math.min(
    10,
    Math.max(0, Math.round((plan.cartOre + plan.spentOre) / budget * 10) || 0),
  );
  const summary = incomplete
    ? "Incomplete total · check missing prices"
    : "<b>Planned " + money(plan.cartOre) + "</b> · " + money(plan.remainingOre) + " left" +
      (plan.spentOre ? "\nAlready spent " + money(plan.spentOre) : "") +
      "\n" + "■".repeat(filled) + "□".repeat(10) + "  " + money(budget) + " limit" +
      (plan.usesMargin
        ? "\nUsing " + money(Math.round(plan.cartOre + plan.spentOre - budget * .8)) +
          " of the reserve"
        : "");
  const unknown = plan.cart.filter((c) => c.stock === "unknown").length;
  const header = "<b>Shopping list · " + escape(plan.start) + "</b>\n" + summary +
    (unknown ? "\nStock unknown for " + unknown + " of " + plan.cart.length + " items." : "");
  if (!plan.cart.length) return [{ text: header + "\n\nShopping can wait.", parse_mode: "HTML" }];
  const messages: Message[] = [];
  let text = header;
  const flush = () => {
    messages.push({ text, parse_mode: "HTML" });
    text = "";
  };
  const groups = new Map<string, Line[]>();
  for (const line of plan.cart) {
    const group = line.pack.category.trim() || "Other";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(line);
  }
  for (const [group, lines] of groups) {
    const heading = "<b>" + escape(group.slice(0, 160)) + "</b>";
    let first = true;
    for (const c of lines) {
      const size = (c.packs > 1 ? c.packs + " × " : "") + c.pack.packSize + " " + c.pack.unit;
      const name = escape(c.pack.name.slice(0, 500));
      const price = c.ore > 0 ? money(c.ore) : "Price unknown";
      const offer = c.bundles && c.pack.validTo && !c.estimated
        ? " · offer through " + escape(c.pack.validTo)
        : "";
      const row = "• " + name + " · " + size + " · " + price +
        (c.estimated && c.ore > 0 ? " estimated" : "") +
        offer +
        (unknown !== plan.cart.length && c.stock === "unknown" ? " · stock unknown" : "");
      const prefix = first ? "\n\n" + heading + "\n" : "\n";
      if (text.length + prefix.length + row.length > 3900) {
        flush();
        text = heading + "\n" + row;
      } else text += prefix + row;
      first = false;
    }
  }
  const hint = "\n\nSend a receipt or type “bought 500 g rice 25 SEK” to review purchases.";
  text += hint;
  flush();
  return messages;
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
