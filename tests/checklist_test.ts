import { deliver, render } from "../supabase/functions/_shared/checklist.ts";
import { drain } from "../supabase/functions/telegram/worker.ts";
Deno.test("the Telegram worker sends one list and acknowledges a read-only shopping request", async () => {
  const calls: string[] = [];
  const sent: Record<string, unknown>[] = [];
  await drain((name) => {
    calls.push(name);
    return Promise.resolve(
      name === "claim_update" ? { id: 1, lease: "test", view: "shopping", state } : null,
    );
  }, (body) => {
    sent.push(body);
    return Promise.resolve();
  });
  if (
    calls.join() !== "claim_update,finish_update" || sent.length !== 1 || sent[0]?.reply_markup ||
    sent[0]?.parse_mode !== "HTML"
  ) throw Error("shopping request");
});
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
    nutrition: { kcal: 450, protein: 20, fat: 14.6, carbs: 59.4 },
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
Deno.test("a saved recipe uses kitchen measures, a single cuisine label and plain instructions", () => {
  const recipe = {
    ...plan.meals[0]![0]!,
    meal: "dinner",
    title: "Cantonese Crispy Seitan Fried Rice",
    cuisine: "Cantonese",
    minutes: 16,
    ingredients: [
      { id: "rice", amount: 132.4 },
      { id: "seitan", amount: 137 },
      { id: "carrot", amount: 27.9 },
      { id: "oil", amount: 16 },
      { id: "milk", amount: 80.4 },
    ],
    steps: [
      { text: "Boil the rice base in water.", heat: "low", minutes: 9 },
      {
        text: "Sauté the carrot and seitan main until crisp for 4 minutes.",
        heat: "high",
        minutes: 4,
      },
      { text: "Toss the rice over high heat.", heat: "high", minutes: 3 },
    ],
  };
  const saved = {
    ...state,
    catalog: [
      ...state.catalog,
      { id: "seitan", name: "Seitan", unit: "g" },
      { id: "carrot", name: "Carrot", unit: "g" },
      { id: "oil", name: "Oil", unit: "ml" },
      { id: "milk", name: "Milk", unit: "ml" },
    ],
    plan: { ...plan, meals: [[recipe]] },
  };
  const before = JSON.stringify(saved);
  const text = render(saved, "today", 0, "dinner")[0]!.text!;
  for (
    const phrase of [
      "Dinner · Crispy Seitan Fried Rice",
      "16 min · Cantonese",
      "130 g rice",
      "140 g seitan",
      "20 g protein · 15 g fat · 59 g carbs",
      "⅓ medium carrot",
      "1 tbsp oil",
      "80 ml milk",
      "Sauté the carrot and seitan over high heat until crisp.",
    ]
  ) if (!text.includes(phrase)) throw Error(phrase);
  if (
    text.match(/Cantonese/g)?.length !== 1 || text.match(/\d+ min/g)?.length !== 1 ||
    /· (low|high|off)|rice base|seitan main|27\.9|16 ml/.test(text) ||
    JSON.stringify(saved) !== before
  ) throw Error("unreadable recipe or changed quantities");
  if (
    !render(saved, "week")[0]!.text!.includes("Crispy Seitan Fried Rice") ||
    render(saved, "week")[0]!.text!.includes("Cantonese")
  ) throw Error("inconsistent menu title");
  recipe.title = "Cantonese Char Siu";
  const signature = render(saved, "today")[0]!.text!;
  if (!signature.includes(recipe.title) || signature.match(/Cantonese/g)?.length !== 1) {
    throw Error("signature dish name");
  }
});

Deno.test("measure oil by spoon and retain grams or millilitres for other foods", () => {
  const meal = {
    ...plan.meals[0]![0]!,
    ingredients: [
      { id: "oil", amount: 7.5 },
      { id: "carrot", amount: 80 },
      { id: "flour", amount: 106.3 },
      { id: "juice", amount: 110 },
    ],
  };
  const saved = {
    ...state,
    catalog: [
      { id: "oil", name: "Olive oil", unit: "ml" },
      { id: "carrot", name: "Carrot", unit: "g" },
      { id: "flour", name: "Flour", unit: "g" },
      { id: "juice", name: "Juice", unit: "ml" },
    ],
    plan: { ...plan, meals: [[meal]] },
  };
  const text = render(saved, "today")[0]!.text!;
  for (const phrase of ["1½ tsp olive oil", "1 medium carrot", "110 g flour", "110 ml juice"]) {
    if (!text.includes(phrase)) throw Error(phrase);
  }
  const swedish = render({
    ...saved,
    catalog: [
      { id: "oil", name: "Olivolja", unit: "ml" },
      { id: "carrot", name: "Morot", unit: "g" },
      ...saved.catalog.slice(2),
    ],
  }, "today")[0]!.text!;
  if (!swedish.includes("1½ tsp olive oil") || !swedish.includes("1 medium carrot")) {
    throw Error("missing Swedish catalog conversion");
  }
});

Deno.test("use sensible increments for portions and avoid awkward spoon fractions", () => {
  const meal = {
    ...plan.meals[0]![0]!,
    ingredients: [{ id: "rice", amount: 86 }, { id: "oil", amount: 8.75 }, {
      id: "salt",
      amount: 1.5,
    }],
  };
  const text = render({
    ...state,
    catalog: [...state.catalog, { id: "oil", name: "Oil", unit: "ml" }, {
      id: "salt",
      name: "Salt",
      unit: "g",
    }],
    plan: { ...plan, meals: [[meal]] },
  }, "today")[0]!.text!;
  if (!text.includes("90 g rice") || !text.includes("2 tsp oil") || !text.includes("1.5 g salt")) {
    throw Error("unhelpful measure");
  }
});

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
Deno.test("a typical basket fits one formatted message with no collection controls", () => {
  const cart = Array.from(
    { length: 18 },
    (_, i) => ({
      ...plan.cart[0]!,
      id: String(i),
      packs: 2,
      pack: {
        ...plan.cart[0]!.pack,
        name: "Rice & <beans> " + i,
        category: i % 2 ? "Pantry" : "Fresh",
      },
    }),
  );
  const output = render({
    ...state,
    plan: { ...plan, cart, cartOre: 45000, spentOre: 5000, remainingOre: 10000 },
  }, "shopping");
  const message = output[0]!;
  const text = message.text!;
  if (
    output.length !== 1 || message.parse_mode !== "HTML" || message.reply_markup ||
    text.includes("collected") || text.includes("<s>")
  ) throw Error("cluttered list");
  for (
    const part of [
      "<b>Pantry</b>",
      "<b>Fresh</b>",
      "Rice &amp; &lt;beans&gt;",
      "2 × 500 g",
      "25.00 SEK",
      "estimated",
      "unknown",
      "450.00 SEK",
      "50.00 SEK",
      "100.00 SEK",
      "receipt",
    ]
  ) if (!text.includes(part)) throw Error(part);
  if (text.split("<b>Pantry</b>").length !== 2) throw Error("repeated department");
});
Deno.test("long baskets split on complete rows with escaped headings and one purchase hint", () => {
  const cart = Array.from(
    { length: 80 },
    (_, i) => ({
      ...plan.cart[0]!,
      id: String(i),
      pack: { ...plan.cart[0]!.pack, name: "Item " + i + " & ".repeat(20), category: "A < B" },
    }),
  );
  const output = render({ ...state, plan: { ...plan, cart, cartOre: 200000 } }, "shopping");
  if (
    output.length < 2 ||
    output.some((m) =>
      m.text!.length > 4096 || !m.text!.includes("<b>A &lt; B</b>") || m.reply_markup
    )
  ) throw Error("broken message");
  const text = output.map((m) => m.text).join("\n");
  if (text.split("receipt").length !== 2 || text.split("• Item").length !== 81) {
    throw Error("lost rows");
  }
});
Deno.test("proposal keeps plan buttons only and empty baskets skip the purchase prompt", () => {
  const proposal = render(state, "proposal");
  if (proposal.length !== 2 || !proposal[0]?.reply_markup || proposal[1]?.reply_markup) {
    throw Error("proposal controls");
  }
  const empty = render({ ...state, plan: { ...plan, cart: [], cartOre: 0 } }, "shopping")[0]!.text!;
  if (!empty.includes("Shopping can wait") || empty.includes("receipt")) throw Error("empty cart");
});
Deno.test("unknown prices flag incomplete totals", () => {
  const missing = { ...state, plan: { ...plan, cart: [{ ...plan.cart[0]!, ore: NaN }] } };
  if (!render(missing, "shopping")[0]?.text?.includes("Incomplete")) {
    throw Error("misleading total");
  }
});
Deno.test("a versioned proposal shows reserve use, exception and remaining budget", () => {
  const proposal = render({
    ...state,
    plan: {
      ...plan,
      cartOre: 41200,
      remainingOre: 4800,
      usesMargin: true,
      cart: [{ ...plan.cart[0]!, ore: 41200 }],
      discovery: { new: 14 },
      exceptions: [{ criterion: "protein_rotation", reason: "Finish an opened pack", tier: 1 }],
    },
  }, "proposal");
  const text = proposal.map((m) => m.text).join("\n");
  for (
    const part of [
      "412.00 SEK",
      "48.00 SEK left",
      "44.00 SEK",
      "Finish an opened pack",
      "14 new",
      "accept:3",
    ]
  ) {
    if (!JSON.stringify(proposal).includes(part)) throw Error(part);
  }
  if (!text.includes("reserve")) throw Error("missing reserve");
});
Deno.test("only applied offers display a validity date", () => {
  const item = { ...plan.cart[0]!, estimated: false, bundles: 1 };
  const list = (bundles: number) =>
    render({ ...state, plan: { ...plan, cart: [{ ...item, bundles }] } }, "shopping")[0]!.text!;
  if (!list(1).includes("offer through 2026-01-05") || list(0).includes("offer through")) {
    throw Error("misleading discount");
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
  if (!sent.join().includes("100 g") || !sent.join().includes("low heat")) {
    throw Error("lost recipe");
  }
});
