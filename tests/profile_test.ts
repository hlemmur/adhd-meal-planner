import { validateProfile } from "../supabase/functions/_shared/profile.ts";
const profile = {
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
