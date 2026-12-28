import type { CatalogIdentity } from "./catalog.ts";
import type { Meal } from "./day.ts";

export type DisplayRecipe =
  & Pick<Meal, "title" | "meal" | "ingredients" | "minutes" | "steps">
  & Partial<Pick<Meal, "cuisine" | "source">>
  & {
    nutrition:
      & Pick<Meal["nutrition"], "kcal" | "protein">
      & Partial<Pick<Meal["nutrition"], "fat" | "carbs">>;
  };

export function recipeTitle(recipe: DisplayRecipe) {
  const cuisine = recipe.cuisine?.trim();
  const title = recipe.title.trim();
  if (!cuisine || !title.toLowerCase().startsWith(cuisine.toLowerCase() + " ")) return title;
  const name = title.slice(cuisine.length).trim();
  // Keep regional names for signature dishes and remove redundant tags on generic formats.
  return /\b(fried rice|bowl|salad|stir[- ]fry|wrap|sandwich|soup|toast|pasta|scramble|skillet)$/i
      .test(name)
    ? name
    : title;
}

const pieces: Record<string, number> = {
  carrot: 80,
  onion: 110,
  tomato: 120,
  cucumber: 300,
  pepper: 150,
  apple: 150,
  banana: 120,
  egg: 50,
};
const englishNames: Record<string, string> = {
  olivolja: "olive oil",
  rapsolja: "rapeseed oil",
  morot: "carrot",
  "gul lök": "onion",
  tomat: "tomato",
  gurka: "cucumber",
  paprika: "bell pepper",
  ägg: "egg",
};

function measure(item: CatalogIdentity, amount: number) {
  const raw = item.name.trim().toLowerCase();
  const name = englishNames[raw] ?? raw;
  if (item.unit === "ml" && /\boil\b/.test(name) && amount >= 1.25) {
    const tablespoons = amount >= 12.5;
    const halves = Math.round(amount / (tablespoons ? 7.5 : 2.5));
    const quantity = (Math.floor(halves / 2) || "") + (halves % 2 ? "½" : "");
    return quantity + (tablespoons ? " tbsp " : " tsp ") + name;
  }
  const size = pieces[name];
  if (item.unit === "g" && size) {
    const count = amount / size;
    const portions = [[.25, "¼"], [1 / 3, "⅓"], [.5, "½"], [2 / 3, "⅔"], [.75, "¾"]] as const;
    const whole = Math.round(count);
    if (whole && Math.abs(whole - count) <= .15) {
      return whole + " medium " + name + (whole > 1 ? "s" : "");
    }
    const part = portions.find(([value]) => Math.abs(count - value) < .045);
    if (part) return part[1] + " medium " + name;
  }
  const increment = amount >= 50 ? 10 : amount >= 10 ? 5 : 1;
  const rounded = amount < 10
    ? Math.round(amount * 10) / 10
    : Math.round(amount / increment) * increment;
  return (rounded || amount) + " " + item.unit + " " + name;
}

function instruction(step: DisplayRecipe["steps"][number], ingredients: string[]) {
  let text = step.text.trim().replace(
    /\s+for (?:about |around )?\d+(?:[–-]\d+)? min(?:ute)?s?\b(?=[.,;]|$)/gi,
    "",
  );
  for (const name of ingredients) {
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp("(" + literal + ") (base|main)\\b", "gi"), "$1");
  }
  if (
    !/^(low|medium|high)$/.test(step.heat) ||
    /\b(heat|flame|temperature|boil|simmer)\b/i.test(text)
  ) return text;
  if (/\s+until\s+/i.test(text)) {
    return text.replace(/\s+until\s+/i, " over " + step.heat + " heat until ");
  }
  return text.replace(/[.]?$/, " over " + step.heat + " heat.");
}

export function recipeText(recipe: DisplayRecipe, catalog: CatalogIdentity[]) {
  const title = recipeTitle(recipe);
  const cuisine = recipe.cuisine?.trim();
  const tags = [
    Math.round(recipe.minutes) + " min",
    cuisine && !title.toLowerCase().includes(cuisine.toLowerCase()) ? cuisine : "",
    "1 portion",
  ].filter(Boolean);
  const macros = [
    "~" + Math.round(recipe.nutrition.kcal) + " kcal",
    ...(["protein", "fat", "carbs"] as const).flatMap((key) => {
      const grams = recipe.nutrition[key];
      return grams === undefined ? [] : [Math.round(grams) + " g " + key];
    }),
  ];
  const items = recipe.ingredients.map(({ id, amount }, i) => {
    const item = catalog.find((c) => c.id === id);
    if (!item) throw Error("Missing ingredient");
    return { item: { ...item, name: recipe.source?.labels?.[i] ?? item.name }, amount };
  });
  const ingredients = items.map(({ item, amount }) => "• " + measure(item, amount));
  if (recipe.source?.waterMl) {
    ingredients.push(
      "• " + measure({ id: "water", name: "water", unit: "ml" }, recipe.source.waterMl),
    );
  }
  for (const staple of recipe.source?.pantry ?? []) ingredients.push("• " + staple);
  const names = items.map(({ item }) => item.name);
  const steps = recipe.steps.map((step, index) =>
    index + 1 + ". " + (recipe.source ? step.text.trim() : instruction(step, names))
  );
  const meal = recipe.meal.charAt(0).toUpperCase() + recipe.meal.slice(1);
  return [
    meal + " · " + title,
    tags.join(" · "),
    macros.join(" · "),
    "",
    ...ingredients,
    "",
    ...steps,
  ].join("\n");
}
