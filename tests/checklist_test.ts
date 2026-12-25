import { deliver, render } from "../supabase/functions/_shared/checklist.ts";
const plan = {
  start: "2026-01-05",
  cartOre: 2500,
  remainingOre: 7500,
  spentOre: 0,
  usesMargin: false,
  cart: [{
    id: "rice",
    ore: 2500,
    packs: 1,
    estimated: true,
    stock: "unknown" as const,
    pack: {
      name: "Rice",
      packSize: 500,
      unit: "g" as const,
      category: "Pantry",
      validTo: "2026-01-05",
    },
  }],
  meals: [[{
    meal: "lunch",
    title: "Rice",
    minutes: 10,
    nutrition: { kcal: 450, protein: 20 },
    ingredients: [{ id: "rice", amount: 100 }],
    steps: [{ text: "Cook", minutes: 10, heat: "low" }],
  }]],
};
const state = {
  version: 3,
  plan,
  checked: ["rice"],
  catalog: [{ id: "rice", name: "Rice", unit: "g" }],
};
Deno.test("long recipes keep the action on the last message and allow a specific change", () => {
  const large = {
    ...state,
    plan: { ...plan, meals: [[{ ...plan.meals[0]![0]!, title: "A".repeat(4200) }]] },
  };
  const messages = render(large, "today");
  const rows = messages.at(-1)?.reply_markup?.inline_keyboard;
  if (
    rows?.[0]?.map((b) => b.callback_data).join() !== "like:0:0:3,done:0:0:3" ||
    rows[1]?.map((b) => b.text).join() !== "Start,Snooze,Swap,Skip"
  ) throw Error("meal actions");
  if (messages.some((m) => m.text!.length > 4096) || !messages.at(-1)?.reply_markup) {
    throw Error("split");
  }
  const options = render(state, "change");
  if (options[0]?.reply_markup?.inline_keyboard[0]?.[0]?.callback_data !== "change:0:0:3") {
    throw Error("select meal");
  }
});
Deno.test("shopping state shows a checked line, running subtotal and uncertainty", () => {
  const output = render(state, "shopping");
  const text = output.map((x) => x.text).join("\n");
  if (
    !text.includes("1/1") || !text.includes("25.00") || !text.includes("<s>") ||
    !text.includes("estimated") || !text.includes("unknown")
  ) throw Error("missing shopping information");
});
Deno.test("unknown prices flag incomplete totals", () => {
  const missing = { ...state, plan: { ...plan, cart: [{ ...plan.cart[0]!, ore: NaN }] } };
  if (!render(missing, "shopping")[0]?.text?.includes("Incomplete")) {
    throw Error("misleading total");
  }
});
Deno.test("a failed reference photo preserves the complete recipe", async () => {
  const sent: string[] = [];
  const messages = render(
    {
      ...state,
      plan: {
        ...plan,
        meals: [[{ ...plan.meals[0]![0]!, photo: "https://example.invalid/photo" }]],
      },
    },
    "today",
    0,
  );
  await deliver(messages, (body) => {
    if (body.photo) return Promise.reject(Error("photo"));
    sent.push(String(body.text));
    return Promise.resolve();
  });
  if (!sent.join().includes("100 g") || !sent.join().includes("low")) throw Error("lost recipe");
});
