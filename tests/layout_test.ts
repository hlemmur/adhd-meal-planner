import { refusalCases, weeklyProfiles } from "../evals/cases.ts";
import { buildLayout, writeWeek } from "../supabase/functions/_shared/layout.ts";
import { type Recipe } from "../supabase/functions/_shared/day.ts";
Deno.test("one request writes a validated week and cannot change the measured ingredients", async () => {
  const entry = weeklyProfiles[0]!;
  const layout = buildLayout(entry)!;
  const draft = layout.flat().map((_, index) => ({
    index,
    title: "Dish " + index,
    cuisine: "style" + index % 4,
    equipment: [],
    steps: (entry.days[0] as Recipe[])[0]!.steps,
  }));
  const result = await writeWeek(entry, layout, () => Promise.resolve(JSON.stringify(draft)));
  if (result.status !== "ready" || result.plan.meals.length !== 7) throw Error("missing week");
  const invalid = await writeWeek(
    entry,
    layout,
    () =>
      Promise.resolve(
        JSON.stringify(draft.map((d) => ({ ...d, ingredients: [{ id: "invented", amount: 2 }] }))),
      ),
  );
  if (invalid.status !== "failed") throw Error("changed ingredients");
});
import { planWeek } from "../supabase/functions/_shared/week.ts";
Deno.test("weekly ingredient selections meet all hard checks before recipe generation", () => {
  for (const entry of weeklyProfiles) {
    const layout = buildLayout(entry);
    if (!layout) throw Error(entry.id);
    const days = layout.map((day) =>
      day.map((meal) => ({
        ...meal,
        title: "Test",
        cuisine: "test",
        equipment: [],
        steps: [{ text: "Prep", minutes: 1, heat: "off" }, {
          text: "Cook",
          minutes: 1,
          heat: "low",
        }, { text: "Serve", minutes: 1, heat: "off" }],
      }))
    );
    const plan = planWeek({ ...entry, days });
    if (plan.cartOre + entry.spentOre > entry.profile.budgetSek * 100) throw Error("budget");
  }
  if (buildLayout(refusalCases[0]!)) throw Error("infeasible");
});
