import {
  type DayConstraints,
  generateDay,
  type Ingredient,
  type MealGenerator,
} from "../supabase/functions/_shared/day.ts";
import type { Profile } from "../supabase/functions/_shared/profile.ts";

export function boundReached(used: number, max: number) {
  return used >= max ? Object.assign(Error("Eval quota bound reached"), { status: 429 }) : null;
}
export async function liveDay(
  profile: Profile,
  catalog: Ingredient[],
  generate: MealGenerator,
  limits?: DayConstraints,
) {
  try {
    return await generateDay(
      profile,
      catalog,
      generate,
      () => Promise.resolve(),
      undefined,
      limits,
    );
  } catch (error) {
    return {
      status: "failed" as const,
      reason: error instanceof Error ? error.message : "Generation unavailable",
    };
  }
}
