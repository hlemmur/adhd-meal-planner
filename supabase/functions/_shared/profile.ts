export type Macros = {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
};
const defaults = [
  "taste_fit",
  "flavour_variety",
  "texture_contrast",
  "cooking_ease",
  "inventory_use",
  "savings",
] as const;
type Priority = typeof defaults[number];
export type Profile = {
  priorities?: Priority[];
  taste?: { preferred_cuisines: string[]; flavours: string[]; textures: string[] };
  pantry?: { assumed: string[]; missing: string[] };
  store: string;
  exclusions: string[];
  preferences: string[];
  equipment: string[];
  cookingMinutes: number;
  budgetSek: number;
  timezone: string;
  schedule: Record<"sunday" | "thursday" | "morning" | "lunch" | "dinner", string>;
  targets?: Macros;
  maintenance?: {
    age: number;
    weightKg: number;
    heightCm: number;
    sex: "female" | "male";
    activityFactor: number;
  };
  allocations?: {
    breakfast: number;
    lunch: number;
    dinner: number;
    snacks: number;
  };
};
export function planningPriorities(profile: Pick<Profile, "priorities">) {
  return profile.priorities ?? [...defaults];
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
export function validateProfile(value: unknown): string[] {
  const p = (value ?? {}) as Partial<Profile>;
  const errors: string[] = [];
  const priorities = p.priorities;
  if (
    priorities !== undefined &&
    (!Array.isArray(priorities) || !priorities.length ||
      new Set(priorities).size !== priorities.length ||
      !priorities.every((key) => defaults.includes(key)))
  ) {
    errors.push("priorities");
  }
  if (p.store !== "BEA") errors.push("store");
  if (
    p.taste !== undefined &&
    ![p.taste?.preferred_cuisines, p.taste?.flavours, p.taste?.textures].every((list) =>
      Array.isArray(list) && list.every((value) => typeof value === "string" && value.trim())
    )
  ) errors.push("taste");
  if (
    p.pantry !== undefined &&
    ![p.pantry?.assumed, p.pantry?.missing].every((list) =>
      Array.isArray(list) &&
      list.every((id) => typeof id === "string" && id.trim())
    )
  ) errors.push("pantry");
  for (const key of ["exclusions", "preferences", "equipment"] as const) {
    const list = p[key];
    if (
      !Array.isArray(list) || list.some((x) => typeof x !== "string" || !x.trim()) ||
      key === "equipment" && !list.length
    ) errors.push(key);
  }
  if (!positive(p.budgetSek)) errors.push("budgetSek");
  if (!positive(p.cookingMinutes)) errors.push("cookingMinutes");
  try {
    if (!p.timezone || typeof p.timezone !== "string") throw Error();
    new Intl.DateTimeFormat("en", { timeZone: p.timezone });
  } catch {
    errors.push("timezone");
  }
  for (const key of ["sunday", "thursday", "morning", "lunch", "dinner"] as const) {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.schedule?.[key] ?? "")) {
      errors.push("schedule." + key);
    }
  }
  const t = p.targets;
  const m = p.maintenance;
  if (t !== undefined) {
    if (!t || ![t.kcal, t.protein, t.fat, t.carbs].every(positive)) errors.push("targets");
  } else if (
    !m || !Number.isInteger(m.age) || m.age < 18 ||
    ![m.heightCm, m.weightKg, m.activityFactor].every(positive) ||
    !["female", "male"].includes(m.sex)
  ) errors.push("targets");
  if (p.allocations !== undefined) {
    const a = p.allocations;
    if (
      !a || ![a.breakfast, a.lunch, a.dinner].every(positive) || !Number.isFinite(a.snacks) ||
      a.snacks < 0 || Math.abs(a.breakfast + a.lunch + a.dinner + a.snacks - 1) > 1e-8
    ) errors.push("allocations");
  }
  return errors;
}
