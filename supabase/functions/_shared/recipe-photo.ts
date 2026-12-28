import type { CatalogIdentity } from "./catalog.ts";
import type { DisplayRecipe } from "./recipe.ts";
import credits from "./photo-credits.json" with { type: "json" };

export type ReferencePhoto = typeof credits[keyof typeof credits];

export function referencePhoto(
  recipe: Pick<DisplayRecipe, "ingredients">,
  catalog: CatalogIdentity[],
) {
  const ingredients = recipe.ingredients.map(({ id }) =>
    catalog.find((item) => item.id === id)?.name ?? id
  ).join(" ").toLowerCase();
  const fish = /fish|pangasius|cod|torsk|salmon|lax|pollock|\bsej\b/.test(ingredients);
  const chickpeas = /chickpea|kikärt/.test(ingredients);
  if (/\b(oats?|grain|havre\w*)\b/.test(ingredients)) return credits.oats;
  if (/couscous/.test(ingredients)) return credits.couscous;
  if (/potat/.test(ingredients)) {
    if (fish) return credits["potato-fish"];
    if (chickpeas) return credits["rice-chickpeas"];
    if (/tomat/.test(ingredients)) return credits["potato-tomato"];
    return credits["potato-baked"];
  }
  if (/pasta|penne|spaghetti/.test(ingredients)) {
    return /beans?|bönor/.test(ingredients) ? credits["pasta-beans"] : credits["pasta-tomato"];
  }
  if (/\b(rice|ris|basmati)\b/.test(ingredients)) {
    if (fish) return credits["rice-fish"];
    if (chickpeas) return credits["rice-chickpeas"];
    if (/tofu/.test(ingredients)) return credits["rice-tofu"];
    return credits["rice-vegetables"];
  }
  if (chickpeas) return credits["rice-chickpeas"];
}

export function hasPhotoCoverage(
  meals: Pick<DisplayRecipe, "ingredients" | "source">[][],
  catalog: CatalogIdentity[],
) {
  return meals.every((day) => day.every((meal) => meal.source || referencePhoto(meal, catalog)));
}
