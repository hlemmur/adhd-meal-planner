import type { Macros, Profile } from "./profile.ts";
export function deviation(actual: number, target: number, overrunOnly = false) {
  const difference = actual - target;
  const fraction = (overrunOnly ? Math.max(0, difference) : difference) /
    target;
  const magnitude = Math.abs(fraction);
  // Allow only floating point noise at an inclusive boundary.
  const noise = 8 * Number.EPSILON;
  const tier = magnitude <= .05 + noise
    ? 1
    : magnitude <= .10 + noise
    ? 2
    : magnitude <= .15 + noise
    ? 3
    : null;
  const reason = tier === null
    ? "Outside 15% tolerance"
    : fraction === 0
    ? "Target met"
    : (fraction < 0 ? "Below" : "Above") + " target within " + tier * 5 + "%";
  return { actual, target, fraction, tier, reason };
}
export function nutritionDeviations(actual: Macros, target: Macros) {
  return {
    kcal: deviation(actual.kcal, target.kcal),
    protein: deviation(actual.protein, target.protein),
    fat: deviation(actual.fat, target.fat),
    carbs: deviation(actual.carbs, target.carbs),
  };
}
export type Basis = "raw" | "cooked";
export type NutritionRecord = {
  id: string;
  name: string;
  source: "label" | "Livsmedelsverket";
  version: string;
  ean?: string;
  basis: Basis;
  unit: "g" | "ml";
  per100: Macros;
  url: string;
};
export type Quantity = {
  amount: number;
  unit: "g" | "ml";
  basis: Basis;
  gramsPerMl?: number;
  cookedYield?: number;
  edibleFraction?: number;
};
export const slvUrl = "https://dataportal.livsmedelsverket.se/livsmedel/api/v1/livsmedel";
type Food = { nummer: number; namn: string; version: string };
export function slvRecord(food: Food, values: unknown[], basis: Basis): NutritionRecord {
  if (!Number.isSafeInteger(food.nummer) || !food.version || !food.namn) {
    throw Error("Missing food identity");
  }
  function value(code: string, unit = "g") {
    const matches = values.filter((v): v is Record<string, unknown> => {
      const n = v as Record<string, unknown>;
      return n?.euroFIRkod === code && n.enhet === unit && n.viktGram === 100 &&
        n.matrisenhetkod === "W";
    });
    const value = matches[0]?.varde;
    if (matches.length !== 1 || typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw Error("Unresolved nutrient " + code);
    }
    return value;
  }
  return {
    id: "slv:" + food.nummer,
    name: food.namn,
    source: "Livsmedelsverket",
    version: food.version,
    basis,
    unit: "g",
    url: slvUrl + "/" + food.nummer + "/naringsvarden",
    per100: {
      kcal: value("ENERC", "kcal"),
      protein: value("PROT"),
      fat: value("FAT"),
      carbs: value("CHO"),
    },
  };
}
export async function fetchNutrition(
  id: number,
  expectedName: string,
  basis: Basis,
  request: typeof fetch = fetch,
) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error("Invalid food ID");
  const url = slvUrl + "/" + id;
  const read = async (path: string) => {
    const r = await request(path, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw Error("Food database unavailable");
    return r.json();
  };
  const food = await read(url);
  if (food.nummer !== id || food.namn !== expectedName) throw Error("Unresolved food identity");
  return slvRecord(food, await read(url + "/naringsvarden"), basis);
}
export function resolveNutrition(records: NutritionRecord[], id: string, ean?: string) {
  const labels = records.filter((r) => r.source === "label" && ean && r.ean === ean);
  const candidates = labels.length
    ? labels
    : records.filter((r) => r.source === "Livsmedelsverket" && r.id === id);
  if (candidates.length !== 1) throw Error("Unresolved nutrition mapping");
  return candidates[0]!;
}
export function portion(record: NutritionRecord, q: Quantity): Macros {
  const edible = q.edibleFraction ?? 1;
  if (
    !Number.isFinite(q.amount) || q.amount <= 0 || !(edible > 0 && edible <= 1) ||
    !record.version || !record.url ||
    ![record.per100.kcal, record.per100.fat, record.per100.protein, record.per100.carbs].every(
      (n) => Number.isFinite(n) && n >= 0,
    )
  ) throw Error("Invalid portion or nutrition");
  let amount = q.amount * edible;
  if (q.unit !== record.unit) {
    if (!q.gramsPerMl || !Number.isFinite(q.gramsPerMl) || q.gramsPerMl <= 0) {
      throw Error("Missing density");
    }
    amount *= q.unit === "ml" ? q.gramsPerMl : 1 / q.gramsPerMl;
  }
  if (q.basis !== record.basis) {
    if (!q.cookedYield || !Number.isFinite(q.cookedYield) || q.cookedYield <= 0) {
      throw Error("Missing cooking yield");
    }
    amount *= q.basis === "cooked" ? 1 / q.cookedYield : q.cookedYield;
  }
  return scale(record.per100, amount / 100);
}
export function scale(m: Macros, factor: number): Macros {
  return {
    kcal: m.kcal * factor,
    protein: m.protein * factor,
    fat: m.fat * factor,
    carbs: m.carbs * factor,
  };
}
export function nutritionTargets(
  profile: Pick<Profile, "targets" | "maintenance" | "allocations">,
) {
  let daily = profile.targets;
  if (!daily) {
    const m = profile.maintenance;
    if (
      !m || m.age < 18 ||
      ![m.weightKg, m.heightCm, m.activityFactor, m.age].every((v) => Number.isFinite(v) && v > 0)
    ) throw Error("Missing maintenance inputs");
    const kcal = (10 * m.weightKg + 6.25 * m.heightCm - 5 * m.age + (m.sex === "male" ? 5 : -161)) *
      m.activityFactor;
    if (kcal <= 0) throw Error("Invalid maintenance estimate");
    daily = { kcal, protein: kcal * .2 / 4, fat: kcal * .3 / 9, carbs: kcal * .5 / 4 };
  }
  const a = profile.allocations ?? { breakfast: .25, lunch: .35, dinner: .4, snacks: 0 };
  return {
    daily,
    breakfast: scale(daily, a.breakfast),
    lunch: scale(daily, a.lunch),
    dinner: scale(daily, a.dinner),
    snacks: scale(daily, a.snacks),
  };
}
