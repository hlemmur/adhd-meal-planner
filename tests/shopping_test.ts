import { weeklyProfiles } from "../evals/cases.ts";
import { shoppingSubstitution } from "../supabase/functions/_shared/shopping.ts";
import { chooseWeek } from "../supabase/functions/_shared/week.ts";
import { drain } from "../supabase/functions/telegram/worker.ts";

function fixture() {
  const input = structuredClone(weeklyProfiles[0]!);
  const fish = input.catalog.find((p) => p.id === "white-fish")!;
  fish.name = "Salmon";
  fish.pack!.name = "Salmon";
  input.catalog.push({
    ...fish,
    id: "cod",
    name: "Cod",
    pack: { ...fish.pack!, name: "Cod", regularOre: 3300, bundleOre: 3300 },
  });
  const plan = chooseWeek(input, [input.days]);
  return {
    input,
    state: { plan, catalog: input.catalog, version: 3, checked: [] },
    date: input.context.shoppingDate,
  };
}
Deno.test("availability and questions preview a substitution and only an explicit request changes meals", () => {
  const data = fixture();
  const missed = shoppingSubstitution(data, "They are out of salmon");
  if (missed.change || missed.reference !== "white-fish" || !missed.text.includes("Cod")) {
    throw Error("missing salmon");
  }
  const preview = shoppingSubstitution({ ...data, reference: missed.reference }, "Would cod work?");
  if (preview.change || !preview.text.includes("SEK") || !preview.text.includes("g")) {
    throw Error("preview");
  }
  const result = shoppingSubstitution(
    { ...data, reference: missed.reference },
    "Replace it with cod",
  );
  if (
    !result.change || result.change.cart.some((line) => line.id === "white-fish") ||
    result.change.spentOre !== 0 || result.change.cartOre >= data.state.plan.cartOre ||
    !result.change.meals[1]![0]!.steps.some((step) => step.text.includes("Cod"))
  ) throw Error("explicit");
  if (data.state.plan.cart.some((line) => line.id === "cod")) throw Error("mutated original");
  if (shoppingSubstitution(data, "Replace it with cod").change) throw Error("ambiguous");
});
Deno.test("completed meals survive and exceeding the ceiling or exclusions rejects a swap", () => {
  const data = fixture();
  const existing = data.state.plan.meals[1]![0]!;
  const completed = [{ date: "2026-01-06", meal: "breakfast" }];
  const result = shoppingSubstitution(
    { ...data, input: { ...data.input, completed } },
    "Replace salmon with cod",
  );
  if (!result.change || JSON.stringify(result.change.meals[1]![0]) !== JSON.stringify(existing)) {
    throw Error("completed meal");
  }
  for (
    const profile of [{ ...data.input.profile, budgetSek: 1 }, {
      ...data.input.profile,
      exclusions: ["cod"],
    }]
  ) {
    if (
      shoppingSubstitution(
        { ...data, input: { ...data.input, profile } },
        "Replace salmon with cod",
      ).change
    ) throw Error("hard limit");
  }
});

Deno.test("the worker sends the persisted substitution response and acknowledges after delivery", async () => {
  const { state, date } = fixture();
  const calls: string[] = [];
  const job = {
    id: 1,
    lease: "test",
    view: "substitution",
    state,
    date,
    action: "Would cod work?",
    reference: "white-fish",
  };
  await drain(
    (name) => Promise.resolve(name === "claim_update" ? job : null),
    (body) => {
      calls.push(String(body.text));
      return Promise.resolve();
    },
    undefined,
    undefined,
    undefined,
    (request) => {
      calls.push(request.action);
      return Promise.resolve({ text: "Cod preview" });
    },
  );
  if (calls.join() !== "Would cod work?,Cod preview") throw Error("shopping route");
});

Deno.test("the current stock and confirmed spend determine the new cart delta", () => {
  const data = fixture();
  const original = data.state.plan.cart.find((line) => line.id === "white-fish")!;
  const lot = {
    ingredient: "white-fish",
    id: "purchased",
    amount: original.amount,
    unit: "g" as const,
    opened: false,
    priority: 0,
    location: "fridge",
    confidence: "confirmed" as const,
  };
  const input = { ...data.input, stock: [lot], spentOre: 6900 };
  const result = shoppingSubstitution({ ...data, input }, "Replace salmon with cod");
  if (result.change || !result.text.includes("shopping list")) throw Error("already stocked item");
  const unavailable = shoppingSubstitution(
    { ...data, unavailable: ["cod"] },
    "Replace salmon with cod",
  );
  if (unavailable.change) throw Error("unavailable this trip");
});
