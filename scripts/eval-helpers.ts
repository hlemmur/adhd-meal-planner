import {
  generateDay,
  type Ingredient,
  type MealGenerator,
} from "../supabase/functions/_shared/day.ts";
import type { Profile } from "../supabase/functions/_shared/profile.ts";

export function boundReached(used: number, max: number) {
  return used >= max ? Object.assign(Error("Eval quota bound reached"), { status: 429 }) : null;
}
export function weekConstraints(
  history: string,
  catalog: { id: string; proteinGroup?: string }[],
) {
  const week = JSON.parse(history) as {
    previousMeals?: { ingredients?: { id: string; amount: number }[] }[];
  };
  const previousMeals = week.previousMeals ?? [];
  const used = previousMeals.map((meal) =>
    (meal.ingredients ?? []).map((item) => item.id).sort().join("|")
  );
  const previousProteins = [
    ...new Set(
      previousMeals.slice(-3).flatMap((meal) => {
        const ingredients = meal.ingredients ?? [];
        const main = [...ingredients].sort((a, b) => b.amount - a.amount)[0];
        return ingredients.flatMap((item) => {
          const protein = catalog.find((entry) => entry.id === item.id)?.proteinGroup;
          const rotating = !!protein && protein !== "dairy" && protein !== "grain" &&
            protein !== "starch" && protein !== "vegetable";
          return protein && rotating &&
              (item.id === main?.id ||
                ((protein === "fish" || protein === "plant" || protein === "poultry" ||
                  protein === "beef") && item.amount >= 40))
            ? [protein]
            : [];
        });
      }),
    ),
  ];
  const lastMeal = previousMeals.at(-1);
  const previousMain = [...(lastMeal?.ingredients ?? [])].sort((a, b) => b.amount - a.amount)[0]
    ?.id ?? "";
  return { used, previousProteins, previousMain };
}
export async function liveDay(
  profile: Profile,
  catalog: Ingredient[],
  generate: MealGenerator,
  used: string[] = [],
  previousProteins: string[] = [],
  previousMain = "",
) {
  try {
    return await generateDay(
      profile,
      catalog,
      generate,
      () => Promise.resolve(),
      undefined,
      used,
      previousProteins,
      previousMain,
    );
  } catch (error) {
    return {
      status: "failed" as const,
      reason: error instanceof Error ? error.message : "Generation unavailable",
    };
  }
}
