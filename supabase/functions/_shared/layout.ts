import {
  allowed,
  type Concept,
  dishHistory,
  dishIdentity,
  fitConceptPortions,
  mainIngredient,
  mainProtein,
  type MealGenerator,
  type Recipe,
  signature,
} from "./day.ts";
import { nutritionTargets } from "./nutrition.ts";
import { hasPhotoCoverage, referencePhoto } from "./recipe-photo.ts";
import {
  assumedPantry,
  chooseWeek,
  OverBudgetError,
  planWeek,
  type Product,
  usableAmount,
  weekForPurchase,
  type WeekInput,
} from "./week.ts";
import { pricePacks } from "./bea.ts";
import { type Macros, planningPriorities } from "./profile.ts";
type Selection = Pick<Recipe, "meal" | "ingredients"> & { concept?: Concept };
function eligibleProducts(input: Omit<WeekInput, "days">) {
  const { profile, catalog, stock, context } = input;
  const assumed = assumedPantry(profile, stock);
  const start = input.start ?? weekForPurchase(context.shoppingDate);
  return catalog.filter((item) =>
    assumed.has(item.id) ||
    item.pack && pricePacks(item.pack, 1, context) ||
    stock.some((lot) => usableAmount(lot, item, start))
  );
}
export function fitConcept(input: Omit<WeekInput, "days">, concept: Concept) {
  const { profile, stock } = input;
  const assumed = assumedPantry(profile, stock);
  const result = fitConceptPortions(concept, profile, eligibleProducts(input));
  if (
    result.ingredients.some((i) =>
      i.role === "pantry" && !assumed.has(i.id) &&
      !profile.pantry?.assumed.includes(i.id)
    )
  ) throw Error("Unlisted pantry ingredient");
  return result;
}
type Candidate = {
  meal: Selection;
  main: string;
  group?: string;
  key: string;
  cost: number;
};
const keys = ["kcal", "protein", "fat", "carbs"] as const;
function candidates(
  products: Product[],
  target: Macros,
  costs: Map<string, number>,
) {
  const options: Candidate[] = [];
  const vectors = products.map((p) => keys.map((k) => p.per100[k] / (target[k] * 100)));
  const evaluate = (indices: number[]) => {
    const weights = indices.map((i) => vectors[i]!);
    const amounts = indices.map((i) => Math.max(1, 1 / Math.max(...vectors[i]!) / indices.length));
    const errors = keys.map((_, k) => weights.reduce((sum, w, i) => sum + w[k]! * amounts[i]!, -1));
    for (let pass = 0; pass < 24; pass++) {
      for (const [i, w] of weights.entries()) {
        const norm = w.reduce((sum, v) => sum + v * v, 0);
        if (!norm) continue;
        const change = w.reduce((sum, v, k) => sum + errors[k]! * v, 0) / norm;
        const next = Math.max(0, amounts[i]! - change);
        for (const [k, v] of w.entries()) {
          errors[k]! += v * (next - amounts[i]!);
        }
        amounts[i] = next;
      }
    }
    if (errors.some((v) => Math.abs(v) > .09)) return;
    const ingredients = indices.map((index, i) => ({
      id: products[index]!.id,
      amount: Math.round(amounts[i]! * 10) / 10,
    }));
    if (
      ingredients.some((i) =>
        i.amount < 1 || i.amount < Math.max(...amounts) * .03 ||
        i.amount > target.kcal * 1.5
      )
    ) return;
    const selection = { meal: "", ingredients };
    const cost = ingredients.reduce(
      (sum, i) => sum + costs.get(i.id)! * i.amount,
      0,
    );
    options.push({
      meal: selection,
      main: mainIngredient(selection),
      group: mainProtein(selection, products),
      key: signature(selection),
      cost,
    });
  };
  const visit = (indices: number[], start: number) => {
    if (indices.length >= 2) evaluate(indices);
    if (indices.length === 4) return;
    for (let i = start; i < products.length; i++) visit([...indices, i], i + 1);
  };
  visit([], 0);
  return options.sort((a, b) => a.cost - b.cost);
}
export function buildLayout(
  input: Omit<WeekInput, "days">,
): Selection[][] | null {
  const { profile, context, catalog, stock } = input;
  const targets = nutritionTargets(profile);
  const slots = (["breakfast", "lunch", "dinner", "snacks"] as const).filter((
    slot,
  ) => targets[slot].kcal > 0);
  const costs = new Map<string, number>();
  const assumed = assumedPantry(profile, stock);
  const start = input.start ?? weekForPurchase(context.shoppingDate);
  const products = catalog.filter((i) => {
    if (!allowed(profile, i)) return false;
    const pack = i.pack;
    const price = pack && pricePacks(pack, pack.bundle, context);
    const available = assumed.has(i.id) ||
      stock.some((s) => usableAmount(s, i, start));
    if (!price && !available) return false;
    costs.set(
      i.id,
      price && pack && !assumed.has(i.id) ? price.ore / (pack.packSize * pack.bundle) : 0,
    );
    return true;
  }).sort((a, b) => costs.get(a.id)! / a.per100.kcal - costs.get(b.id)! / b.per100.kcal).slice(
    0,
    24,
  );
  // All slots have the same macro ratios. Solve once for the largest portion.
  const largest = slots.reduce((a, b) => targets[a].kcal > targets[b].kcal ? a : b);
  const options = candidates(products, targets[largest], costs);
  const choices = slots.map((slot) => {
    const scale = targets[slot].kcal / targets[largest].kcal;
    return options.map((candidate) => ({
      ...candidate,
      meal: {
        meal: slot,
        ingredients: candidate.meal.ingredients.map(({ id, amount }) => ({
          id,
          amount: Math.round(amount * scale * 10) / 10,
        })),
      },
    })).filter((candidate) => candidate.meal.ingredients.every((item) => item.amount >= 1));
  });
  const lightSides = new Set(
    products.filter((p) => p.per100.kcal < 100).map((p) => p.id),
  );
  const packSizes = new Map(products.map((p) => [p.id, p.pack?.packSize ?? 0]));
  const recent = new Set((input.history ?? []).map(signature));
  const known = dishHistory(input.events ?? []);
  const select = (groupsAllowed?: Set<string>, variety = .25) => {
    const usage = new Map<string, number>();
    const amounts = new Map<string, number>();
    const used = new Set<string>();
    const days: Selection[][] = [];
    let last = "";
    let previous = new Set(
      (input.previousDay ?? []).map((m) => mainProtein(m, catalog)),
    );
    for (let d = 0; d < 7; d++) {
      const today: Selection[] = [];
      const groups = new Set<string>();
      for (const options of choices) {
        const viable = options.filter((c) =>
          c.main !== last && !used.has(c.key) && !known.disliked.has(c.key) &&
          (!c.group || !previous.has(c.group) &&
              (!groupsAllowed || groupsAllowed.has(c.group)))
        );
        let selected: Candidate | undefined;
        let lowest = Infinity;
        for (const candidate of viable) {
          if (candidate.group && groups.size && !groups.has(candidate.group)) {
            continue;
          }
          const items = candidate.meal.ingredients;
          const repeats = items.reduce((sum, item) => {
            const count = usage.get(item.id) ?? 0;
            const pack = packSizes.get(item.id)!;
            if (!groupsAllowed || !lightSides.has(item.id) || !pack) {
              return sum + count;
            }
            const next = (amounts.get(item.id) ?? 0) + item.amount;
            return sum + Math.max(0, Math.ceil(next / (pack * 2)) - 1);
          }, 0);
          const penalty = (recent.has(candidate.key) ? 2 : 0) +
            (known.repeatedSkips.has(candidate.key) ? 4 : 0) +
            (items.some((item) => lightSides.has(item.id)) ? 0 : 20);
          const score = candidate.cost * (1 + penalty + repeats * variety);
          if (score < lowest) {
            selected = candidate;
            lowest = score;
          }
        }
        selected ??= viable[0];
        if (!selected) return null;
        for (const item of selected.meal.ingredients) {
          usage.set(item.id, (usage.get(item.id) ?? 0) + 1);
          amounts.set(
            item.id,
            (amounts.get(item.id) ?? 0) + item.amount,
          );
        }
        today.push({
          ...selected.meal,
          ingredients: selected.meal.ingredients.map(({ id, amount }) => ({
            id,
            amount: Math.round(amount * 10) / 10,
          })),
        });
        used.add(selected.key);
        if (selected.group) groups.add(selected.group);
        last = selected.main;
      }
      previous = groups;
      days.push(today);
    }
    try {
      const plan = planWeek({
        ...input,
        days: days.map((day) =>
          day.map((meal) => ({
            ...meal,
            title: "Draft",
            cuisine: "Draft",
            equipment: [],
            steps: Array.from(
              { length: 3 },
              () => ({
                text: "Draft",
                heat: "off",
                minutes: profile.cookingMinutes / 3,
              }),
            ),
          }))
        ),
      });
      return { days, usesMargin: plan.usesMargin, cost: plan.cartOre };
    } catch {
      return null;
    }
  };
  let fallback: ReturnType<typeof select> = null;
  const cheapest = new Set(options.flatMap((c) => c.group ? [c.group] : []));
  const lowCost = new Set([...cheapest].slice(0, 2));
  for (
    const run of [
      () => select(),
      () => select(lowCost),
      () => select(undefined, 0),
    ]
  ) {
    const result = run();
    if (!result) continue;
    if (!result.usesMargin) return result.days;
    if (!fallback || result.cost < fallback.cost) fallback = result;
  }
  return fallback?.days ?? null;
}
export async function writeWeek(
  input: Omit<WeekInput, "days">,
  layout: Selection[][],
  generate: MealGenerator,
) {
  const { profile, catalog } = input;
  const selections = layout.flat();
  const meals = selections.map((m, index) => ({
    index,
    meal: m.meal,
    method: m.concept?.method,
    style: m.concept?.style,
    cuisine: m.concept?.cuisine,
    flavour: m.concept?.flavour,
    texture: m.concept?.texture,
    equipment: m.concept?.equipment,
    ingredients: m.ingredients.map((i) => {
      const product = catalog.find((p) => p.id === i.id)!;
      return {
        name: product.name,
        role: m.concept?.ingredients.find((entry) => entry.id === i.id)?.role,
        unit: product.unit,
        amount: i.amount,
        basis: product.basis,
      };
    }),
  }));
  const request = {
    weeklyRecipes: meals,
    equipment: profile.equipment,
    minutes: profile.cookingMinutes,
    preferences: profile.preferences,
    priorities: planningPriorities(profile),
    exclusions: profile.exclusions,
    feedback: input.feedback,
    history: input.history?.map((m) => m.title),
  };
  let reason = "";
  const drafts: Recipe[] = [];
  let pending = meals;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await generate(
        JSON.stringify({ ...request, weeklyRecipes: pending, previousError: reason }),
      );
      const output = JSON.parse(response);
      if (!Array.isArray(output) || output.length !== pending.length) {
        throw Error("Missing recipes");
      }
      const repairs: typeof meals = [];
      for (const [i, recipe] of output.entries()) {
        const requestMeal = pending[i]!;
        if (!recipe || recipe.index !== requestMeal.index || "ingredients" in recipe) {
          throw Error("Invalid recipe index or ingredients");
        }
        const selection = selections[recipe.index]!;
        if (selection.concept) {
          const instructions = Array.isArray(recipe.steps)
            ? recipe.steps.map((step: { text: string }) => step.text).join(" ").toLowerCase()
            : "";
          const missing = requestMeal.ingredients.some((item) =>
            ["main", "base"].includes(item.role ?? "") &&
            !instructions.includes(item.name.toLowerCase())
          );
          if (
            missing || !Array.isArray(recipe.equipment) ||
            recipe.equipment.some((tool: string) => !selection.concept!.equipment.includes(tool))
          ) {
            repairs.push(requestMeal);
            continue;
          }
        }
        drafts[recipe.index] = recipe;
      }
      if (repairs.length) {
        pending = repairs;
        reason = "Include each main and base by name in the steps and use the selected equipment.";
        continue;
      }
      let index = 0;
      const days = layout.map((day) =>
        day.map((meal) => {
          const recipe = drafts[index++]!;
          return {
            ...meal,
            title: recipe.title,
            cuisine: meal.concept?.cuisine ?? recipe.cuisine,
            method: meal.concept?.method ?? recipe.method,
            style: meal.concept?.style ?? recipe.style,
            flavour: meal.concept?.flavour,
            texture: meal.concept?.texture,
            equipment: recipe.equipment,
            steps: recipe.steps,
          };
        })
      );
      const plan = layout[0]?.[0]?.concept
        ? chooseWeek(input, [days])
        : planWeek({ ...input, days });
      if (plan.varietyLimited && !layout[0]?.[0]?.concept) {
        throw Error("Use at least four distinct cuisines");
      }
      return { status: "ready" as const, plan };
    } catch (error) {
      if ((error as { status?: number }).status === 429) {
        return { status: "deferred" as const };
      }
      reason = error instanceof SyntaxError
        ? "Malformed JSON"
        : error instanceof Error
        ? error.message
        : "Invalid week";
    }
  }
  return { status: "failed" as const, reason };
}
function conceptConflicts(
  input: Omit<WeekInput, "days">,
  layout: { concept: Concept }[][],
) {
  const previous = input.previousDay ?? [];
  const used = new Set(previous.map(dishIdentity));
  const meals = layout.flat().map((m) => m.concept);
  const slots = layout[0]!.length;
  const conflicts = [];
  const invalid = new Set<Pick<Recipe, "ingredients">>();
  for (const [index, concept] of meals.entries()) {
    const day = Math.floor(index / slots);
    const start = day * slots;
    const prior = day ? meals.slice(start - slots, start) : previous;
    const neighbours = [...prior, ...meals.slice(start, index)].filter((m) => !invalid.has(m));
    const groups = neighbours.map((m) => mainProtein(m, input.catalog));
    const protein = mainProtein(concept, input.catalog);
    const repeated = !input.proteinAlternatives?.length && protein && groups.includes(protein);
    const missingPhoto = !referencePhoto(concept, input.catalog);
    const last = index ? meals[index - 1] : previous.at(-1);
    const duplicate = used.has(dishIdentity(concept));
    const sameMain = last && !invalid.has(last) &&
      mainIngredient(last) === mainIngredient(concept);
    if (duplicate || sameMain || repeated || missingPhoto) {
      invalid.add(concept);
      const adjacent = [...neighbours, ...meals.slice(index + 1, start + slots * 2)];
      conflicts.push({
        index,
        selected: concept,
        avoidProteins: [
          ...new Set(adjacent.map((m) => mainProtein(m, input.catalog)).filter(Boolean)),
        ],
        avoidMain: [last, meals[index + 1]].filter((m) => m !== undefined).map(mainIngredient),
        duplicate,
        missingPhoto,
      });
    } else used.add(dishIdentity(concept));
  }
  return conflicts;
}

export async function generateConceptWeek(
  input: Omit<WeekInput, "days">,
  generate: MealGenerator,
  checkpoint: { previous?: unknown; save?: (value: unknown) => Promise<void> } = {},
) {
  const { profile, stock } = input;
  const targets = nutritionTargets(profile);
  const slots = (["breakfast", "lunch", "dinner", "snacks"] as const).filter((slot) =>
    targets[slot].kcal > 0
  );
  const prompt = {
    concepts: Array.from(
      { length: 7 },
      (_, day) => slots.map((meal, i) => ({ index: day * slots.length + i, day: day + 1, meal })),
    ).flat(),
    targets,
    ingredientGuidance:
      "Vary the number of ingredients by dish. Include seasonings, aromatics, sauces or contrasting toppings when they improve the dish. Use only eligible ingredients and measure each one. Avoid padding the list.",
    preferences: profile.preferences,
    taste: profile.taste,
    equipment: profile.equipment,
    minutes: profile.cookingMinutes,
    budgetOre: Math.round(profile.budgetSek * 100) - input.spentOre,
    priorities: planningPriorities(profile),
    exclusions: profile.exclusions,
    feedback: input.feedback,
    history: input.history?.map((m) => ({ title: m.title, method: m.method, style: m.style })),
    pantry: [...assumedPantry(profile, stock)],
    ingredients: eligibleProducts(input).filter((i) => allowed(profile, i)).map((
      { id, name, unit, basis, proteinGroup, per100, pack },
    ) => ({
      id,
      name,
      unit,
      basis,
      proteinGroup,
      per100,
      packSize: pack?.packSize,
      packOre: pack && pricePacks(pack, 1, input.context)?.ore,
    })),
  };
  try {
    const photoIngredients = prompt.ingredients.filter(({ id }) =>
      referencePhoto({ ingredients: [{ id, amount: 1 }] }, input.catalog)
    ).map(({ id }) => id);
    const output = checkpoint.previous ?? JSON.parse(
      await generate(JSON.stringify({
        ...prompt,
        photoIngredients,
        photoRule: "Include at least one of the listed photoIngredients in each dish.",
      })),
    );
    if (!Array.isArray(output) || output.length !== prompt.concepts.length) {
      throw Error("Missing concepts");
    }
    const build = (drafts: unknown[]) =>
      Array.from({ length: 7 }, (_, day) =>
        slots.map((meal, i) => {
          const index = day * slots.length + i;
          const draft = drafts[index] as Concept & { index: number };
          if (!draft || draft.index !== index || draft.meal !== meal) {
            throw Error("Invalid concept slot");
          }
          const concept = fitConcept(input, draft);
          return { meal, ingredients: concept.ingredients, concept };
        }));
    const preview = (layout: ReturnType<typeof build>) =>
      layout.map((day) =>
        day.map(({ concept }) => ({
          ...concept,
          title: concept.method,
          steps: Array.from(
            { length: 3 },
            () => ({ text: concept.method, heat: "off", minutes: profile.cookingMinutes / 3 }),
          ),
        }))
      );
    let layout = build(output);
    if (!checkpoint.previous) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const conflicts = conceptConflicts(input, layout);
        if (!conflicts.length) break;
        const response = await generate(JSON.stringify({
          ...prompt,
          photoIngredients,
          concepts: conflicts.map(({ index }) => prompt.concepts[index]),
          repair: {
            criterion: "rotation",
            reason:
              "Replace only the listed slots. Change repeated dishes and avoid the listed protein groups and largest ingredients for each index. Include a photoIngredient in each replacement.",
            conflicts,
            existing: layout.flat().map(({ concept }, index) => ({
              index,
              protein: mainProtein(concept, input.catalog),
              method: concept.method,
              style: concept.style,
              ingredients: concept.ingredients.map((item) => item.id),
            })),
          },
        }));
        try {
          const replacements = JSON.parse(response);
          if (!Array.isArray(replacements) || replacements.length !== conflicts.length) continue;
          const proposed = [...output];
          for (const [i, { index }] of conflicts.entries()) proposed[index] = replacements[i];
          const next = build(proposed);
          if (conceptConflicts(input, next).length >= conflicts.length) continue;
          layout = next;
          output.splice(0, output.length, ...proposed);
        } catch {
          // A malformed repair consumes one attempt without replacing the original concepts.
        }
      }
    }
    if (!hasPhotoCoverage(layout, input.catalog)) throw Error("No matching recipe photo");
    let preferred: ReturnType<typeof chooseWeek> | undefined;
    let overBudget: OverBudgetError | undefined;
    try {
      preferred = chooseWeek(input, [preview(layout)]);
    } catch (error) {
      if (!(error instanceof OverBudgetError)) throw error;
      overBudget = error;
    }
    const conflict = overBudget
      ? { criterion: "cart_target", reason: overBudget.message }
      : preferred?.exceptions.find((e) => e.criterion === "nutrition" && e.tier === null) ??
        preferred?.exceptions.find((e) => e.criterion === "cart_target") ??
        preferred?.exceptions.find((e) =>
          e.criterion === "nutrition" || e.criterion === "discovery"
        );
    if (conflict && !checkpoint.previous) {
      const cart = preferred?.cart ?? overBudget!.cart;
      const highestCost = [...cart].sort((a, b) => b.ore - a.ore)[0];
      const index = Math.max(
        0,
        layout.flat().findIndex((m, i) =>
          conflict.criterion === "cart_target"
            ? m.ingredients.some((item) => item.id === highestCost?.id)
            : conflict.reason.startsWith("Day " + (Math.floor(i / slots.length) + 1) + " " + m.meal)
        ),
      );
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await generate(
            JSON.stringify({
              ...prompt,
              concepts: [prompt.concepts[index]],
              repair: {
                criterion: conflict.criterion,
                reason: conflict.reason,
                selected: layout.flat()[index]?.concept,
                cart: cart.map(({ id, amount, packs, ore }) => ({
                  id,
                  amount,
                  packs,
                  ore,
                })),
              },
            }),
          );
          const replacements = JSON.parse(response);
          if (!Array.isArray(replacements) || replacements.length !== 1) continue;
          const proposed = [...output];
          proposed[index] = replacements[0];
          const next = build(proposed);
          if (!hasPhotoCoverage(next, input.catalog)) continue;
          const selected = chooseWeek(input, [preview(layout), preview(next)]);
          if (!preferred || JSON.stringify(selected.meals) !== JSON.stringify(preferred.meals)) {
            layout = next;
            preferred = selected;
            output[index] = replacements[0];
          }
          if (!preferred.exceptions.some((e) => e.criterion === conflict.criterion)) break;
        } catch (error) {
          if ((error as { status?: number }).status === 429) throw error;
          // A failed alternative leaves the previously validated basket available.
        }
      }
    }
    if (!preferred) throw overBudget;
    if (!checkpoint.previous) await checkpoint.save?.(output);
    return await writeWeek(input, layout, generate);
  } catch (error) {
    if ((error as { status?: number }).status === 429) return { status: "deferred" as const };
    return {
      status: "failed" as const,
      reason: error instanceof Error ? error.message : "Invalid concepts",
    };
  }
}
