import { dayCases, receiptCases, weeklyProfiles } from "../evals/cases.ts";
import { scoreProposal } from "../evals/evidence.ts";
import { chooseWeek } from "../supabase/functions/_shared/week.ts";
import type { Recipe } from "../supabase/functions/_shared/day.ts";
import {
  runEval,
  scoreDayCase,
  scoreHumanReview,
  scoreReceiptCase,
  scoreWeeklyCase,
} from "../evals/score.ts";
Deno.test("weekly profiles exercise distinct constraints and have independently validated witnesses", () => {
  const feasible = weeklyProfiles.filter((c) => c.feasible);
  if (new Set(feasible.map((c) => c.profile.store)).size < 2) throw Error("store coverage");
  if (feasible.length !== 5 || new Set(feasible.map((c) => JSON.stringify(c.profile))).size !== 5) {
    throw Error("profile coverage");
  }
  if (
    !feasible.some((c) => c.profile.allocations?.snacks) ||
    !feasible.some((c) => c.profile.maintenance) || !feasible.some((c) => c.stock.length)
  ) throw Error("missing inputs");
  if (!feasible.some((c) => c.catalog.some((i) => c.profile.exclusions.includes(i.name)))) {
    throw Error("untested exclusion");
  }
  if (!feasible.every((c) => scoreWeeklyCase(c).published)) throw Error("missing valid witness");
});
Deno.test("a live result cannot pass without human scores or with missing quota", () => {
  const report = runEval({
    live: true,
    env: { GEMINI_API_KEY: "test", GEMINI_MODEL: "gemini-2.5-flash" },
  });
  if (report.pass) throw Error("offline data counted as live success");
});

Deno.test("known-invalid saved output scores as failure rather than a published plan", () => {
  const valid = dayCases.find((c) => c.expect === "success")!;
  const broken = { ...valid, output: [{ meal: "breakfast", title: "peanut bowl" }] };
  const result = scoreDayCase(broken);
  if (result.outcome !== "fail" || result.published) throw Error("invalid published");
});
Deno.test("safe refusals stay separate from successful generation", () => {
  const refused = dayCases.find((c) => c.expect === "refuse")!;
  const result = scoreDayCase(refused);
  if (result.outcome !== "pass" || result.published || result.kind !== "refuse") {
    throw Error("refusal counted as success");
  }
});
Deno.test("eval fixtures cover twenty day cases, five weekly profiles and receipt review", () => {
  if (dayCases.length !== 20) throw Error("day cases");
  if (weeklyProfiles.length !== 5) throw Error("weekly profiles");
  const ambiguous = receiptCases.find((c) => c.id === "ambiguous-quantity")!;
  const scored = scoreReceiptCase(ambiguous);
  if (!scored.needsReview || scored.outcome !== "pass") throw Error("ambiguous receipt");
});
Deno.test("missing quota or credentials produce a non-pass live result", () => {
  const report = runEval({ live: true, env: {} });
  if (report.pass || !report.reason?.includes("GEMINI")) throw Error("missing quota");
});
Deno.test("human review below four on any dimension fails the weekly gate", () => {
  const result = scoreHumanReview([
    { clarity: 5, appeal: 5, variety: 5, effort: 3 },
  ]);
  if (result.pass) throw Error("low effort accepted");
});
Deno.test("offline eval scores every fixture without publishing invalid plans", () => {
  const report = runEval();
  if (!report.pass || report.live || report.days.length !== 20) throw Error("offline suite");
  if (report.weeks.some((row) => row.published && row.outcome !== "pass")) {
    throw Error("published invalid week");
  }
});

Deno.test("weekly evidence preserves independent tiers, discovery, reserve and uncertain prices", () => {
  const entry = structuredClone(weeklyProfiles[1]!);
  const days = entry.days as Recipe[][];
  const meal = days[0]![0]!;
  meal.steps[1]!.minutes = 18;
  entry.profile.cookingMinutes = 20;
  entry.history = days.flat().slice(0, 7) as typeof entry.history;
  entry.spentOre = 10500;
  entry.catalog.find((p) => p.id === "rice")!.pack!.estimate = true;
  const plan = chooseWeek(entry, [days]);
  const evidence = scoreProposal(entry, plan);
  if (
    evidence.evaluation.days[0]!.meals[0]!.time.tier !== 2 ||
    evidence.evaluation.days[0]!.meals[0]!.time.actual !== 22 ||
    evidence.evaluation.weekly.kcal.target !== 14000 ||
    evidence.discovery.new !== 14 || evidence.proteins.flat().length !== 21 ||
    !evidence.exceptions.some((x) => x.criterion === "prep_time" && x.reason) ||
    !evidence.exceptions.some((x) => x.criterion === "cart_target") ||
    evidence.spending.remainingOre !== 4800 || evidence.spending.reserveOre !== 4400 ||
    evidence.prices.filter((line) => line.estimated).length !== 1 ||
    !evidence.prices.every((line) => line.source && line.observedAt && line.stock === "unknown") ||
    evidence.delivery.status !== "rendered" || !evidence.delivery.shoppingMessages
  ) throw Error("missing proposal evidence");
});

Deno.test("the offline report covers both runs and retains day and weekly diagnostics", () => {
  const report = runEval();
  if (
    report.weeks.filter((row) => row.published).length !== 10 ||
    !report.weeks.every((row) => !row.published || row.proposal?.evaluation.days.length === 7) ||
    !report.days.every((row) => !row.published || row.day?.meals.length)
  ) throw Error("incomplete evidence");
});

Deno.test("a renamed catalog in another store preserves the arithmetic and a stocked week needs no purchases", () => {
  const original = weeklyProfiles[0]!;
  const other = structuredClone(original);
  other.profile.store = "example-online";
  other.context.channel = "online";
  other.profile.pantry = { assumed: ["alt-oil", "alt-pepper"], missing: [] };
  for (const product of other.catalog) {
    product.id = "alt-" + product.id;
    product.name = "Alternate " + product.name;
    product.pack!.name = product.name;
    product.pack!.source = "https://other.example.invalid/shop";
  }
  for (const meal of (other.days as Recipe[][]).flat()) {
    for (const ingredient of meal.ingredients) ingredient.id = "alt-" + ingredient.id;
  }
  const before = scoreWeeklyCase(original).proposal!;
  const after = scoreWeeklyCase(other).proposal!;
  if (
    before.store === after.store ||
    JSON.stringify(before.evaluation) !== JSON.stringify(after.evaluation) ||
    JSON.stringify(before.spending) !== JSON.stringify(after.spending) ||
    JSON.stringify(before.proteins) !== JSON.stringify(after.proteins)
  ) throw Error("store or names changed the result");
  other.stock = other.catalog.map(({ id, unit }) => ({
    id,
    ingredient: id,
    amount: 10000,
    unit,
    location: "pantry",
    opened: false,
    priority: 1,
    confidence: "confirmed",
  }));
  for (const product of other.catalog) product.pack = undefined;
  const stocked = scoreWeeklyCase(other).proposal!;
  if (stocked.prices.length || stocked.spending.cartOre || !stocked.delivery.shoppingMessages) {
    throw Error("unexpected purchases or missing empty list");
  }
  other.stock = [];
  if (scoreWeeklyCase(other).published) throw Error("unpriceable week published");
});
