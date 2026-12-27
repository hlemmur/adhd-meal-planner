import {
  planningPriorities,
  type Profile,
  validateProfile,
} from "../supabase/functions/_shared/profile.ts";
const profile: Profile = {
  store: "BEA",
  exclusions: [],
  preferences: ["mild"],
  equipment: ["oven"],
  cookingMinutes: 20,
  budgetSek: 500,
  timezone: "UTC",
  schedule: {
    sunday: "10:00",
    thursday: "10:00",
    morning: "09:00",
    lunch: "13:00",
    dinner: "19:00",
  },
  targets: { kcal: 1800, protein: 90, fat: 60, carbs: 225 },
};
Deno.test("profile changes are data, and invalid settings return field names only", () => {
  if (validateProfile(profile).length || validateProfile({ ...profile, budgetSek: 800 }).length) {
    throw Error("valid profile rejected");
  }
  const errors = validateProfile({
    ...profile,
    timezone: "invalid",
    schedule: {},
    targets: undefined,
    budgetSek: -1,
  });
  for (const name of ["timezone", "schedule.sunday", "targets", "budgetSek"]) {
    if (!errors.includes(name)) throw Error(name);
  }
  if (errors.includes("invalid")) throw Error("leaked value");
});

Deno.test("private priorities preserve order and old profiles use defaults", () => {
  const chosen = ["savings", "taste_fit"] as const;
  if (
    planningPriorities(profile).join() !==
      "taste_fit,flavour_variety,texture_contrast,cooking_ease,inventory_use,savings"
  ) throw Error("defaults");
  const custom = { ...profile, priorities: [...chosen] };
  if (
    validateProfile(custom).length ||
    planningPriorities(custom).join() !== chosen.join()
  ) throw Error("custom");
  for (
    const priorities of [[], ["savings", "savings"], ["ignore_allergies"], null]
  ) {
    if (!validateProfile({ ...profile, priorities }).includes("priorities")) {
      throw Error("invalid priorities");
    }
  }
});
