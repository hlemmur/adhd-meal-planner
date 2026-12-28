import { checkedDay } from "../supabase/functions/_shared/day.ts";
import { scoreProposal } from "./evidence.ts";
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
  day?: Omit<ReturnType<typeof checkedDay>, "recipes">;
  proposal?: ReturnType<typeof scoreProposal>;
  cpuMs?: number;
  ms: number;
};
export function scoreDayCase(entry: DayCase): Score {
  const started = Date.now();
  try {
    const { daily, meals } = checkedDay(entry.output, entry.profile, entry.catalog);
    return {
      id: entry.id,
      kind: "success",
      outcome: entry.expect === "success" ? "pass" : "fail",
      day: { daily, meals },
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
    const plan = chooseWeek(entry, [entry.days]);
    return {
      id: entry.id,
      kind: "success",
      outcome: entry.feasible ? "pass" : "fail",
      proposal: scoreProposal(entry, plan),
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
  const weeks = options.live ? [] : [
    ...weeklyProfiles.flatMap((entry) =>
      [1, 2].map((run) => scoreWeeklyCase({ ...entry, id: entry.id + ":" + run }))
    ),
    ...refusalCases.map(scoreWeeklyCase),
  ];
  return summarize(
    { days, weeks },
    options.human,
    !!options.live,
    env.GEMINI_MODEL,
    started,
    options.live ? issues.join(", ") || "Live results required" : undefined,
  );
}
type ReviewSample = { caseId: string; days: number[] };
type Review = {
  runId: string;
  scores: Parameters<typeof scoreHumanReview>[0];
  caseId?: string;
  days?: number[];
};

export function reviewLive(
  saved: {
    days: Score[];
    weeks: Score[];
    recipes: Record<string, unknown>;
    live: boolean;
    promptVersion: string;
    runId: string;
    model: string;
    pending?: unknown;
  },
  review: Review,
) {
  const valid = saved.live && !saved.pending && saved.promptVersion === promptVersion &&
    !!saved.runId && saved.runId === review.runId && Array.isArray(review.scores);
  const sample = review.caseId !== undefined || review.days !== undefined
    ? { caseId: review.caseId ?? "", days: review.days ?? [] }
    : undefined;
  return summarize(
    saved,
    valid ? review.scores : [],
    true,
    saved.model,
    Date.now(),
    valid ? undefined : "Review does not match the live evaluation",
    sample,
  );
}

export function summarize(
  rows: { days: Score[]; weeks: Score[]; recipes?: Record<string, unknown> },
  ratings: Parameters<typeof scoreHumanReview>[0] | undefined,
  live: boolean,
  model: string | undefined,
  started: number,
  reason?: string,
  sample?: ReviewSample,
) {
  const { days, weeks } = rows;
  const receipts = receiptCases.map(scoreReceiptCase);
  const human = {
    ...scoreHumanReview(ratings ?? []),
    reviewed: ratings?.length ?? 0,
    published: 0,
    sample,
  };
  if (live) {
    const recipes = rows.recipes ?? {};
    const published = [...days, ...weeks].filter((r) => r.published);
    human.published = published.reduce((total, row) => {
      const meals = recipes[row.id];
      return total + (Array.isArray(meals) ? meals.flat().length : 0);
    }, 0);
    let required = human.published;
    if (sample) {
      const week = recipes[sample.caseId];
      const valid = rows.weeks.some((r) => r.id === sample.caseId && r.published) &&
        Array.isArray(week) && Array.isArray(sample.days) && sample.days.length >= 1 &&
        sample.days.length <= 2 && new Set(sample.days).size === sample.days.length &&
        sample.days.every((day) =>
          Number.isInteger(day) && day >= 1 && day <= 7 && Array.isArray(week[day - 1])
        );
      required = valid && Array.isArray(week)
        ? sample.days.reduce((total, day) => total + week[day - 1].length, 0)
        : -1;
    }
    human.pass &&= published.every((r) => Array.isArray(recipes[r.id])) &&
      required === ratings?.length;
  }
  const feasibleIds = weeklyProfiles.flatMap((c) => [c.id + ":1", c.id + ":2"]);
  const feasible = weeks.filter((r) => feasibleIds.includes(r.id));
  const feasibleRate = feasible.filter((r) => r.published && r.outcome === "pass").length /
    feasibleIds.length;
  const expected = [...feasibleIds, ...refusalCases.map((c) => c.id)];
  const complete = weeks.length === expected.length &&
    expected.every((id) => weeks.some((r) => r.id === id)) &&
    days.length === dayCases.length && dayCases.every((c) => days.some((r) => r.id === c.id));
  const hardPass = complete && feasibleRate >= .8 &&
    (!live || verifyPublished(rows, feasibleIds)) &&
    days.every((r) => r.outcome === "pass" && (!r.published || r.day)) &&
    receipts.every((r) => r.outcome === "pass") &&
    weeks.every((r) =>
      !r.deferred && (!r.published || r.proposal) &&
      (r.outcome === "pass" || !r.published && feasibleIds.includes(r.id))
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
    hardPass,
    ms: Date.now() - started,
  };
}

function verifyPublished(
  rows: { days: Score[]; weeks: Score[]; recipes?: Record<string, unknown> },
  feasibleIds: string[],
) {
  const recipes = rows.recipes ?? {};
  const published = [...rows.days, ...rows.weeks].filter((r) => r.published);
  if (Object.keys(recipes).length !== published.length) return false;
  if (
    !published.every((r) =>
      r.kind === "success" && r.outcome === "pass" &&
      Number.isFinite(r.cpuMs) && r.cpuMs! >= 0 && r.cpuMs! < 2000 &&
      Number.isFinite(r.ms) && r.ms >= 0 && r.ms < 150000
    )
  ) return false;
  for (const entry of dayCases) {
    const row = rows.days.find((r) => r.id === entry.id)!;
    if (row.published !== (entry.expect === "success")) return false;
    if (!row.published) continue;
    const checked = scoreDayCase({ ...entry, output: recipes[row.id] });
    if (!checked.published || JSON.stringify(checked.day) !== JSON.stringify(row.day)) return false;
  }
  for (const row of rows.weeks.filter((r) => r.published)) {
    const entry = weeklyProfiles[Math.floor(feasibleIds.indexOf(row.id) / 2)];
    const days = recipes[row.id];
    if (!entry || !Array.isArray(days)) return false;
    const checked = scoreWeeklyCase({ ...entry, days });
    if (!checked.published || JSON.stringify(checked.proposal) !== JSON.stringify(row.proposal)) {
      return false;
    }
  }
  return true;
}
