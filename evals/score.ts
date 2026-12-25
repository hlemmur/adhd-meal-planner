import { validateDay } from "../supabase/functions/_shared/day.ts";
import { reviewReceipt } from "../supabase/functions/_shared/receipt.ts";
import { planWeek } from "../supabase/functions/_shared/week.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";
import {
  type DayCase,
  dayCases,
  promptVersion,
  type ReceiptCase,
  receiptCases,
  type WeeklyCase,
  weeklyProfiles,
} from "./cases.ts";

export type Score = {
  id: string;
  kind: "success" | "refuse" | "review";
  outcome: "pass" | "fail";
  published: boolean;
  reason?: string;
  ms: number;
};
export function scoreDayCase(entry: DayCase): Score {
  const started = Date.now();
  try {
    validateDay(entry.output, entry.profile, entry.catalog);
    return {
      id: entry.id,
      kind: "success",
      outcome: entry.expect === "success" ? "pass" : "fail",
      published: true,
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      id: entry.id,
      kind: "refuse",
      outcome: entry.expect === "refuse" ? "pass" : "fail",
      published: false,
      reason: error instanceof Error ? error.message : "Invalid recipe",
      ms: Date.now() - started,
    };
  }
}
export function scoreWeeklyCase(entry: WeeklyCase): Score {
  const started = Date.now();
  try {
    planWeek({
      profile: entry.profile,
      days: entry.days,
      catalog: entry.catalog,
      stock: [],
      spentOre: 0,
      context: {
        now: "2026-01-04T10:00:00Z",
        shoppingDate: "2026-01-04",
        channel: "store",
        member: false,
        selfScan: false,
      },
    });
    return {
      id: entry.id,
      kind: "success",
      outcome: entry.feasible ? "pass" : "fail",
      published: true,
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      id: entry.id,
      kind: "refuse",
      outcome: entry.feasible ? "fail" : "pass",
      published: false,
      reason: error instanceof Error ? error.message : "Invalid week",
      ms: Date.now() - started,
    };
  }
}
export function scoreReceiptCase(entry: ReceiptCase): Score & { needsReview: boolean } {
  const started = Date.now();
  const review = reviewReceipt(entry.receipt, entry.cart);
  const needsReview = review.issues.length > 0;
  return {
    id: entry.id,
    kind: needsReview ? "review" : "success",
    outcome: needsReview === entry.needsReview ? "pass" : "fail",
    published: !needsReview,
    needsReview,
    reason: review.issues.join("; ") || undefined,
    ms: Date.now() - started,
  };
}
export function scoreHumanReview(
  rows: { clarity: number; appeal: number; variety: number; effort: number }[],
) {
  const dims = ["clarity", "appeal", "variety", "effort"] as const;
  const averages = Object.fromEntries(dims.map((dim) => [
    dim,
    rows.reduce((n, row) => n + row[dim], 0) / (rows.length || 1),
  ])) as Record<typeof dims[number], number>;
  return {
    averages,
    pass: rows.length > 0 && dims.every((dim) => averages[dim] >= 4),
  };
}
export function runEval(options: {
  live?: boolean;
  env?: Record<string, string | undefined>;
  human?: { clarity: number; appeal: number; variety: number; effort: number }[];
} = {}) {
  const env = options.env ?? {};
  const started = Date.now();
  if (options.live) {
    const issues = validateConfiguration("eval", env);
    if (issues.length) {
      return {
        pass: false,
        live: true,
        reason: issues.join(", "),
        promptVersion,
        model: env.GEMINI_MODEL ?? "",
        days: [] as Score[],
        weeks: [] as Score[],
        receipts: [],
        human: scoreHumanReview([]),
        feasibleRate: 0,
        ms: Date.now() - started,
      };
    }
  }
  const days = dayCases.map(scoreDayCase);
  const weeks = weeklyProfiles.map(scoreWeeklyCase);
  const receipts = receiptCases.map(scoreReceiptCase);
  const feasibleIds = new Set(
    weeklyProfiles.filter((entry) => entry.feasible).map((entry) => entry.id),
  );
  const feasible = weeks.filter((row) => feasibleIds.has(row.id.split(":")[0]!));
  const publishedFeasible = feasible.filter((row) => row.published && row.outcome === "pass");
  const human = scoreHumanReview(options.human ?? []);
  const hardPass = [...days, ...weeks, ...receipts].every((row) => row.outcome === "pass") &&
    publishedFeasible.length / feasible.length >= 0.8 &&
    weeks.filter((row) => row.published).every((row) => row.outcome === "pass");
  return {
    pass: hardPass && (!options.human || human.pass),
    live: !!options.live,
    promptVersion,
    model: env.GEMINI_MODEL ?? "offline-fixture",
    days,
    weeks,
    receipts,
    human,
    feasibleRate: feasible.length ? publishedFeasible.length / feasible.length : 0,
    ms: Date.now() - started,
  };
}
