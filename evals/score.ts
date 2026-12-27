import { validateDay } from "../supabase/functions/_shared/day.ts";
import { reviewReceipt } from "../supabase/functions/_shared/receipt.ts";
import { chooseWeek } from "../supabase/functions/_shared/week.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";
import {
  type DayCase,
  dayCases,
  promptVersion,
  type ReceiptCase,
  receiptCases,
  refusalCases,
  type WeeklyCase,
  weeklyProfiles,
} from "./cases.ts";

export type Score = {
  id: string;
  kind: "success" | "refuse" | "review";
  outcome: "pass" | "fail";
  published: boolean;
  reason?: string;
  deferred?: boolean;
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
    chooseWeek(entry, [entry.days]);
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
      outcome: !entry.feasible && error instanceof Error &&
          error.message.startsWith(entry.expectedError ?? "INVALID")
        ? "pass"
        : "fail",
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
    pass: rows.length > 0 &&
      rows.every((row) =>
        dims.every((dim) => Number.isInteger(row[dim]) && row[dim] >= 1 && row[dim] <= 5)
      ) && dims.every((dim) => averages[dim] >= 4),
  };
}
export function runEval(options: {
  live?: boolean;
  env?: Record<string, string | undefined>;
  human?: { clarity: number; appeal: number; variety: number; effort: number }[];
} = {}) {
  const env = options.env ?? {};
  const started = Date.now();
  const issues = options.live ? validateConfiguration("eval", env) : [];
  const days = options.live ? [] : dayCases.map(scoreDayCase);
  const weeks = options.live ? [] : [...weeklyProfiles, ...refusalCases].map(scoreWeeklyCase);
  return summarize(
    { days, weeks },
    options.human,
    !!options.live,
    env.GEMINI_MODEL,
    started,
    options.live ? issues.join(", ") || "Live results required" : undefined,
  );
}
export function summarize(
  rows: { days: Score[]; weeks: Score[]; recipes?: Record<string, unknown> },
  ratings: Parameters<typeof scoreHumanReview>[0] | undefined,
  live: boolean,
  model: string | undefined,
  started: number,
  reason?: string,
) {
  const { days, weeks } = rows;
  const receipts = receiptCases.map(scoreReceiptCase);
  const human = scoreHumanReview(ratings ?? []);
  if (live) {
    const recipes = rows.recipes ?? {};
    const published = [...days, ...weeks].filter((r) => r.published);
    const count = published.reduce((total, row) => {
      const meals = recipes[row.id];
      return total + (Array.isArray(meals) ? meals.flat().length : 0);
    }, 0);
    human.pass &&= published.every((r) => Array.isArray(recipes[r.id])) &&
      count === ratings?.length;
  }
  const feasibleIds = weeklyProfiles.flatMap((c) => live ? [c.id + ":1", c.id + ":2"] : [c.id]);
  const feasible = weeks.filter((r) => feasibleIds.includes(r.id));
  const feasibleRate = feasible.filter((r) => r.published && r.outcome === "pass").length /
    feasibleIds.length;
  const expected = [...feasibleIds, ...refusalCases.map((c) => c.id)];
  const complete = weeks.length === expected.length &&
    expected.every((id) => weeks.some((r) => r.id === id)) &&
    days.length === dayCases.length && dayCases.every((c) => days.some((r) => r.id === c.id));
  const hardPass = complete && feasibleRate >= .8 &&
    [...days, ...receipts].every((r) => r.outcome === "pass") &&
    weeks.every((r) =>
      !r.deferred && (r.outcome === "pass" || !r.published && feasibleIds.includes(r.id))
    );
  return {
    pass: !reason && hardPass && (!live && !ratings || human.pass),
    live,
    reason,
    promptVersion,
    model: model ?? "offline-fixture",
    days,
    weeks,
    receipts,
    human,
    feasibleRate,
    ms: Date.now() - started,
  };
}
