import { refusalCases, weeklyProfiles } from "../evals/cases.ts";
import {
  buildLayout,
  fitConcept,
  generateConceptWeek,
  writeWeek,
} from "../supabase/functions/_shared/layout.ts";
import { mainProtein, type Recipe } from "../supabase/functions/_shared/day.ts";
import { chooseWeek, planWeek, priceBasket } from "../supabase/functions/_shared/week.ts";

Deno.test("equally priced staples rotate even when vegetables alone could satisfy uniqueness", () => {
  const entry = structuredClone(weeklyProfiles[0]!);
  entry.profile.store = "different-shop";
  for (const [index, product] of entry.catalog.entries()) {
    product.id = "item-" + index;
    product.name = product.id;
  }
  const meals = buildLayout(entry)!.flat();
  const produce = new Set(entry.catalog.filter((p) => p.per100.kcal < 100).map((p) => p.id));
  if (meals.some((meal) => !meal.ingredients.some((item) => produce.has(item.id)))) {
    throw Error("A second staple displaced the vegetables");
  }
  const staples = entry.catalog.filter((p) => p.per100.carbs >= 60);
  for (const staple of staples) {
    const uses = meals.filter((m) => m.ingredients.some((i) => i.id === staple.id)).length;
    if (uses > 7) throw Error("One staple dominates the week");
  }
  if (new Set(meals.map((m) => mainProtein(m, entry.catalog))).size < 3) {
    throw Error("The same two proteins alternate all week");
  }
});
Deno.test("one request writes a validated week and cannot change the measured ingredients", async () => {
  const entry = weeklyProfiles[0]!;
  const layout = buildLayout(entry)!;
  const draft = layout.flat().map((_, index) => ({
    index,
    title: "Dish " + index,
    cuisine: "style" + index % 4,
    equipment: [],
    steps: (entry.days[0] as Recipe[])[0]!.steps,
  }));
  const result = await writeWeek(entry, layout, () => Promise.resolve(JSON.stringify(draft)));
  if (result.status !== "ready" || result.plan.meals.length !== 7) throw Error("missing week");
  const invalid = await writeWeek(
    entry,
    layout,
    () =>
      Promise.resolve(
        JSON.stringify(draft.map((d) => ({ ...d, ingredients: [{ id: "invented", amount: 2 }] }))),
      ),
  );
  if (invalid.status !== "failed") throw Error("changed ingredients");
});
Deno.test("weekly ingredient selections meet all hard checks before recipe generation", () => {
  for (const entry of weeklyProfiles) {
    const layout = buildLayout(entry);
    if (!layout) throw Error(entry.id);
    const days = layout.map((day) =>
      day.map((meal) => ({
        ...meal,
        title: "Test",
        cuisine: "test",
        equipment: [],
        steps: [{ text: "Prep", minutes: 1, heat: "off" }, {
          text: "Cook",
          minutes: 1,
          heat: "low",
        }, { text: "Serve", minutes: 1, heat: "off" }],
      }))
    );
    const plan = planWeek({ ...entry, days });
    if (plan.cartOre + entry.spentOre > entry.profile.budgetSek * 100) throw Error("budget");
    if (plan.usesMargin) throw Error("A cheaper valid week fits the target for " + entry.id);
  }
  if (buildLayout(refusalCases[0]!)) throw Error("infeasible");
});

Deno.test("fit eight verified ingredients while preserving 3 g herbs and measured oil", () => {
  const entry = structuredClone(weeklyProfiles[0]!);
  const ingredients = [
    { id: "rice", role: "base", amount: 100 },
    { id: "turkey", role: "main", amount: 100 },
    { id: "carrot", role: "vegetable", amount: 60 },
    { id: "oil", role: "pantry", amount: 5 },
    { id: "herb", role: "accent", amount: 3 },
    { id: "salt", role: "pantry", amount: 1 },
    { id: "cumin", role: "pantry", amount: 1 },
    { id: "tomato", role: "sauce", amount: 10 },
  ];
  for (const id of ["herb", "salt", "cumin"]) {
    entry.catalog.push({
      ...entry.catalog[0]!,
      id,
      name: id,
      per100: { kcal: 0, carbs: 0, protein: 0, fat: 0 },
      pack: id === "herb" ? entry.catalog[0]!.pack : undefined,
    });
  }
  const dish = {
    meal: "breakfast",
    method: "pan crisp",
    style: "bowl",
    cuisine: "Greek",
    flavour: "lemon",
    texture: "crisp",
    equipment: ["stove"],
    ingredients,
  };
  const fitted = fitConcept(entry, dish);
  if (
    fitted.ingredients.length !== 8 ||
    fitted.ingredients.find((i) => i.id === "herb")?.amount !== 3 ||
    fitted.ingredients.find((i) => i.id === "oil")?.amount !== 5 ||
    fitted.ingredients[0]!.amount === 100
  ) throw Error("fixed accents");
  for (
    const change of [{ equipment: ["oven"] }, {
      ingredients: [...ingredients, { id: "specialty-sauce", role: "sauce", amount: 12 }],
    }]
  ) {
    try {
      fitConcept(entry, { ...dish, ...change });
    } catch {
      continue;
    }
    throw Error("invalid concept");
  }
});

Deno.test("taste shapes the concept before prose and a lost main triggers one targeted repair", async () => {
  const entry = weeklyProfiles[0]!;
  const run = async (preference: string) => {
    const calls: number[] = [];
    const result = await generateConceptWeek({
      ...entry,
      profile: {
        ...entry.profile,
        taste: { preferred_cuisines: [], flavours: [], textures: [preference] },
      },
    }, (prompt) => {
      const data = JSON.parse(prompt);
      if (data.concepts) {
        const concepts = (entry.days as Recipe[][]).flat().map((recipe, index) => ({
          index,
          meal: recipe.meal,
          cuisine: recipe.cuisine,
          method: data.taste.textures[0],
          style: "bowl",
          flavour: "citrus",
          texture: "crisp",
          equipment: recipe.equipment,
          ingredients: recipe.ingredients.map((item, i) => ({
            ...item,
            role: ["base", "main", "vegetable", "pantry"][i],
          })),
        }));
        return Promise.resolve(JSON.stringify(concepts));
      }
      calls.push(data.weeklyRecipes.length);
      const output = data.weeklyRecipes.map(
        (item: { index: number; method: string; ingredients: { name: string }[] }) => {
          if (item.method !== preference) throw Error("missing culinary direction");
          const names = item.ingredients.map((i) => i.name).join(" ");
          return {
            index: item.index,
            title: names,
            cuisine: (entry.days as Recipe[][]).flat()[item.index]!.cuisine,
            equipment: ["stove"],
            steps: [{ text: "Prep", heat: "off", minutes: 2 }, {
              text: calls.length === 1 && item.index === 2 ? "Cook" : item.method + " " + names,
              heat: "medium",
              minutes: 10,
            }, { text: "Serve", heat: "off", minutes: 1 }],
          };
        },
      );
      return Promise.resolve(JSON.stringify(output));
    });
    if (result.status !== "ready" || calls.join() !== "21,1") {
      throw Error(
        "repair " + JSON.stringify(calls) + " " +
          (result.status === "failed" ? result.reason : result.status),
      );
    }
    return result.plan.meals[0]![0]!.method;
  };
  if (await run("pan crisp") === await run("steam")) throw Error("taste did not change concept");
});

Deno.test("resume a deferred recipe request from fitted concepts without calling the concept model twice", async () => {
  const entry = weeklyProfiles[0]!;
  let checkpoint: unknown;
  let calls = 0;
  const first = await generateConceptWeek(entry, (prompt) => {
    calls++;
    const data = JSON.parse(prompt);
    if (!data.concepts) return Promise.reject({ status: 429 });
    return Promise.resolve(
      JSON.stringify(
        (entry.days as Recipe[][]).flat().map((recipe, index) => ({
          index,
          meal: recipe.meal,
          cuisine: recipe.cuisine,
          method: "pan crisp",
          style: "bowl",
          flavour: "citrus",
          texture: "crisp",
          equipment: recipe.equipment,
          ingredients: recipe.ingredients.map((item, i) => ({
            ...item,
            role: ["base", "main", "vegetable", "pantry"][i],
          })),
        })),
      ),
    );
  }, {
    save: (value: unknown) => {
      checkpoint = value;
      return Promise.resolve();
    },
  });
  if (first.status !== "deferred" || !checkpoint) throw Error("missing checkpoint");
  const second = await generateConceptWeek(entry, (prompt) => {
    calls++;
    const data = JSON.parse(prompt);
    return Promise.resolve(
      JSON.stringify(
        data.weeklyRecipes.map((item: { index: number; ingredients: { name: string }[] }) => ({
          index: item.index,
          title: "Dish " + item.index,
          cuisine: "example",
          equipment: ["stove"],
          steps: [{ text: "Prep", heat: "off", minutes: 2 }, {
            text: "Cook " + item.ingredients.map((i) => i.name).join(" "),
            heat: "medium",
            minutes: 10,
          }, { text: "Serve", heat: "off", minutes: 1 }],
        })),
      ),
    );
  }, { previous: checkpoint });
  if (calls !== 3 || second.status !== "ready") throw Error("replayed concepts");
});

Deno.test("344 SEK pack arithmetic is independent of the single-protein day rule", () => {
  const entry = weeklyProfiles[1]!;
  const needs = new Map<string, number>();
  const grains = ["rice", "couscous", "pasta", "oats"];
  const veg = ["carrot", "tomato", "cucumber", "pepper", "spinach", "cabbage", "leek"];
  const meals = structuredClone(entry.days) as Recipe[][];
  for (const [d, day] of meals.entries()) {
    for (const [i, meal] of day.entries()) {
      meal.ingredients = [
        { id: grains[(d + i) % 4]!, amount: 310 },
        { id: d % 2 ? "seitan" : "soy-strips", amount: 327 },
        { id: veg[(3 * d + i) % 7]!, amount: 350 },
        { id: "oil", amount: 46.4 },
      ].map((item) => ({
        ...item,
        amount: Math.round(item.amount * [.25, .35, .4][i]! * 10) / 10,
      }));
      for (const item of meal.ingredients) {
        needs.set(item.id, (needs.get(item.id) ?? 0) + item.amount);
      }
    }
  }
  const cart = priceBasket(needs, entry.catalog, entry.context, entry.profile);
  if (cart.reduce((sum, c) => sum + c.ore, 0) !== 34400) throw Error("arithmetic");
  try {
    chooseWeek({
      ...entry,
      profile: { ...entry.profile, pantry: { assumed: [], missing: ["oil"] } },
    }, [meals]);
  } catch (e) {
    if (String(e).includes("Repeated protein")) return;
    throw e;
  }
  throw Error("single protein day accepted");
});

Deno.test("a failed rotation repair stays bounded and never publishes repeated dishes", async () => {
  const entry = weeklyProfiles[0]!;
  const drafts = (entry.days as Recipe[][]).flat().map((meal, index) => ({
    ...meal,
    index,
    method: "pan crisp",
    style: "bowl",
    flavour: "citrus",
    texture: "crisp",
    ingredients: meal.ingredients.map((item, i) => ({
      ...item,
      role: ["base", "main", "vegetable", "pantry"][i],
    })),
  }));
  drafts[6]!.ingredients = structuredClone(drafts[0]!.ingredients);
  let attempts = 0;
  const result = await generateConceptWeek(entry, (prompt) => {
    const request = JSON.parse(prompt);
    if (!request.repair) return Promise.resolve(JSON.stringify(drafts));
    attempts++;
    return Promise.resolve(attempts === 1 ? "invalid" : JSON.stringify([drafts[6]]));
  });
  if (attempts !== 2 || result.status !== "failed" || result.reason !== "Repeated dish") {
    throw Error("unsafe or unbounded repair");
  }
});

Deno.test("repair duplicate dishes and protein conflicts before requesting recipe prose", async () => {
  const entry = weeklyProfiles[0]!;
  const originals = (entry.days as Recipe[][]).flat().map((meal, index) => ({
    ...meal,
    index,
    method: "pan crisp",
    style: "bowl",
    flavour: "citrus",
    texture: "crisp",
    ingredients: meal.ingredients.map((item, i) => ({
      ...item,
      role: ["base", "main", "vegetable", "pantry"][i],
    })),
  }));
  const drafts = structuredClone(originals);
  drafts[6]!.ingredients = structuredClone(originals[0]!.ingredients);
  drafts[10]!.ingredients[1]!.id = drafts[9]!.ingredients[1]!.id;
  drafts[15]!.ingredients[1]!.id = drafts[12]!.ingredients[1]!.id;
  let repairs = 0;
  let prose = 0;
  const result = await generateConceptWeek(entry, (prompt) => {
    const request = JSON.parse(prompt);
    if (request.repair) {
      repairs++;
      const indices = request.concepts.map((c: { index: number }) => c.index);
      if (
        indices.join() !== "6,10,15" || !request.repair.conflicts.every(
          (c: { avoidProteins: string[] }) => c.avoidProteins.length,
        )
      ) throw Error("missing rotation context " + indices.join());
      return Promise.resolve(JSON.stringify(indices.map((index: number) => originals[index])));
    }
    if (request.concepts) return Promise.resolve(JSON.stringify(drafts));
    prose++;
    return Promise.resolve(
      JSON.stringify(originals.map(({ index, title, equipment, cuisine }, i) => ({
        index,
        title,
        equipment,
        cuisine,
        steps: [{ text: "Prep", heat: "off", minutes: 2 }, {
          text: "Cook " +
            request.weeklyRecipes[i].ingredients.map((x: { name: string }) => x.name).join(" "),
          heat: "low",
          minutes: 10,
        }, { text: "Serve", heat: "off", minutes: 1 }],
      }))),
    );
  });
  if (result.status !== "ready" || repairs !== 1 || prose !== 1) {
    throw Error(
      "rotation repair failed " +
        JSON.stringify({
          repairs,
          prose,
          status: result.status,
          reason: result.status === "failed" ? result.reason : undefined,
        }),
    );
  }
});

Deno.test("two targeted repair attempts keep a viable affordable week when repairs fail", async () => {
  const entry = weeklyProfiles[0]!;
  const profile = { ...entry.profile, budgetSek: 350 };
  const calls: string[] = [];
  const result = await generateConceptWeek({ ...entry, profile }, (prompt) => {
    const data = JSON.parse(prompt);
    if (data.concepts && !data.repair) {
      return Promise.resolve(
        JSON.stringify(
          (entry.days as Recipe[][]).flat().map((recipe, index) => ({
            index,
            meal: recipe.meal,
            cuisine: recipe.cuisine,
            method: "pan crisp",
            style: "bowl",
            flavour: "citrus",
            texture: "crisp",
            equipment: recipe.equipment,
            ingredients: recipe.ingredients.map((item, i) => ({
              ...item,
              role: ["base", "main", "vegetable", "pantry"][i],
            })),
          })),
        ),
      );
    }
    if (data.repair) {
      calls.push(data.repair.criterion);
      if (data.concepts.length !== 1) throw Error("not targeted");
      return Promise.resolve("[]");
    }
    return Promise.resolve(
      JSON.stringify(
        data.weeklyRecipes.map((item: { index: number; ingredients: { name: string }[] }) => ({
          index: item.index,
          title: "Dish " + item.index,
          cuisine: "example",
          equipment: ["stove"],
          steps: [{ text: "Prep", heat: "off", minutes: 2 }, {
            text: "Cook " + item.ingredients.map((i) => i.name).join(" "),
            heat: "medium",
            minutes: 10,
          }, { text: "Serve", heat: "off", minutes: 1 }],
        })),
      ),
    );
  });
  if (
    result.status !== "ready" || calls.join() !== "cart_target,cart_target" ||
    result.plan.cartOre !== 34200 ||
    !result.plan.exceptions.some((e) => e.criterion === "cart_target")
  ) throw Error("lost viable week");
});

Deno.test("an over-ceiling concept can be replaced without publishing a costly basket", async () => {
  const entry = structuredClone(weeklyProfiles[0]!);
  const base = entry.catalog[0]!;
  entry.catalog.push({
    ...base,
    id: "special",
    name: "Special",
    pack: { ...base.pack!, regularOre: 50000, bundleOre: 50000 },
  });
  const drafts = (entry.days as Recipe[][]).flat().map((recipe, index) => ({
    index,
    meal: recipe.meal,
    cuisine: recipe.cuisine,
    method: "pan crisp",
    style: "bowl",
    flavour: "citrus",
    texture: "crisp",
    equipment: recipe.equipment,
    ingredients: recipe.ingredients.map((item, i) => ({
      ...item,
      role: ["base", "main", "vegetable", "pantry"][i],
    })),
  }));
  const costly = structuredClone(drafts);
  costly[0]!.ingredients[0]!.id = "special";
  let repairs = 0;
  const result = await generateConceptWeek(entry, (prompt) => {
    const data = JSON.parse(prompt);
    if (data.repair) {
      repairs++;
      return Promise.resolve(JSON.stringify([drafts[0]]));
    }
    if (data.concepts) return Promise.resolve(JSON.stringify(costly));
    return Promise.resolve(
      JSON.stringify(
        data.weeklyRecipes.map((item: { index: number; ingredients: { name: string }[] }) => ({
          index: item.index,
          title: "Dish " + item.index,
          cuisine: "example",
          equipment: ["stove"],
          steps: [{ text: "Prep", heat: "off", minutes: 2 }, {
            text: "Cook " + item.ingredients.map((i) => i.name).join(" "),
            heat: "medium",
            minutes: 10,
          }, { text: "Serve", heat: "off", minutes: 1 }],
        })),
      ),
    );
  });
  if (result.status !== "ready" || repairs !== 1 || result.plan.cartOre !== 34200) {
    throw Error("failed hard budget repair");
  }
});
