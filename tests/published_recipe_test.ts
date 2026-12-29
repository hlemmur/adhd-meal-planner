import {
  parsePublishedRecipe,
  selectPublishedRecipes,
} from "../supabase/functions/_shared/published.ts";
import { render } from "../supabase/functions/_shared/checklist.ts";
import { sendTelegram } from "../supabase/functions/telegram-worker/send.ts";
import { validateDay } from "../supabase/functions/_shared/day.ts";
import { weeklyProfiles } from "../evals/cases.ts";

const url = "https://www.ica.se/recept/potato-test-100001/";
const image = "https://assets.icanet.se/meal.jpg";
const data = {
  "@type": "Recipe",
  url,
  image,
  name: "Potato test",
  totalTime: "PT15M",
  recipeYield: "1",
  recipeIngredient: ["200 g potatoes", "10 ml olive oil"],
  recipeInstructions: [{ text: "Cut potatoes" }, { text: "Cook in oil" }, { text: "Serve" }],
};
const page = (obj: unknown) =>
  '<script type="application/ld+json">' + JSON.stringify(obj) + "</script>";

Deno.test("read an original recipe and its own image from the same structured record", () => {
  const found = parsePublishedRecipe(page(data), url);
  const encoded = parsePublishedRecipe(
    page({ ...data, image: image.replace("meal", "soup–hot") }),
    url,
  );
  if (encoded?.source.image !== image.replace("meal", "soup%E2%80%93hot")) {
    throw Error("publisher filename lost");
  }
  if (
    !found || found.source.image !== image || found.source.url !== url ||
    found.ingredients.join() !== data.recipeIngredient.join() || found.minutes !== 15
  ) throw Error("missing recipe evidence");
  for (
    const invalid of [
      { ...data, image: "" },
      { ...data, image: "https://example.invalid/other.jpg" },
      { ...data, url: "https://www.ica.se/recept/another-100002/" },
      { ...data, recipeIngredient: [] },
      { ...data, recipeInstructions: [] },
      { ...data, totalTime: "" },
      { ...data, "@type": "Article" },
    ]
  ) if (parsePublishedRecipe(page(invalid), url)) throw Error("unsupported source accepted");
});

Deno.test("skip missing images and use a different published source without guessing a photo", async () => {
  const fallback = "https://www.ica.se/recept/another-100002/";
  const sources = await selectPublishedRecipes([url, fallback], (request) => {
    const source = String(request);
    if (source === image) {
      return Promise.resolve(new Response(null, { headers: { "content-type": "image/jpeg" } }));
    }
    return Promise.resolve(
      new Response(page({ ...data, url: source, image: source === url ? "" : image })),
    );
  });
  if (sources.length !== 1 || sources[0]?.source.url !== fallback) {
    throw Error("incorrect fallback");
  }
});

Deno.test("source survives validation and Telegram uses the original photo and recipe link", async () => {
  const entry = weeklyProfiles[0]!;
  const day = validateDay(entry.days[0], entry.profile, entry.catalog);
  const source = { url, image };
  const validated = validateDay(
    day.map((meal) => ({ ...meal, source })),
    entry.profile,
    entry.catalog,
  );
  const card = render(
    {
      catalog: entry.catalog,
      version: 1,
      checked: [],
      plan: {
        meals: [validated],
        start: "2026-01-05",
        cart: [],
        cartOre: 0,
        spentOre: 0,
        remainingOre: 0,
        usesMargin: false,
      },
    },
    "today",
    0,
    "lunch",
  )[0]!;
  let delivered = false;
  await sendTelegram("test", 101, card, (request, init) => {
    const body = JSON.parse(String(init?.body));
    delivered = String(request).endsWith("sendPhoto") && body.photo === image &&
      body.caption?.includes('<a href="' + url + '">source</a>') && !!body.reply_markup;
    return Promise.resolve(Response.json({ ok: true }));
  });
  if (!delivered) throw Error("unrelated image or source lost");
});

import {
  publishedReplacement,
  publishedWeek,
} from "../supabase/functions/_shared/published-week.ts";
import { shoppingSubstitution } from "../supabase/functions/_shared/shopping.ts";
import { chooseWeek } from "../supabase/functions/_shared/week.ts";
import { recipeText } from "../supabase/functions/_shared/recipe.ts";

const input = weeklyProfiles[0]!;
const examples = chooseWeek(input, [input.days]).meals.flat().map((meal, i) => ({
  ...meal,
  source: {
    url: "https://www.ica.se/recept/test-" + (100100 + i) + "/",
    image: image.replace(".jpg", i + ".jpg"),
  },
}));

Deno.test("published planning selects only original dishes, skipping infeasible candidates", () => {
  const sources = [...examples, {
    ...examples[0]!,
    title: "Not available",
    ingredients: [{ id: "missing", amount: 1 }],
  }];
  const plan = publishedWeek(input, sources);
  if (
    !plan || plan.meals.length !== 7 || plan.shortfall || plan.meals.flat().some((m) => {
      const original = examples.find((e) => e.source.url === m.source?.url);
      return !original || original.source.image !== m.source?.image || original.title !== m.title ||
        original.steps.map((s) => s.text).join() !== m.steps.map((s) => s.text).join() ||
        original.ingredients.map((i) => i.id).join() !== m.ingredients.map((i) => i.id).join();
    })
  ) throw Error("unverified recipe");
  for (
    const bad of [
      examples.slice(1),
      examples.map((e) => ({ ...e, source: { ...e.source, image: "" } })),
      examples.map((e) => ({ ...e, source: examples[0]!.source })),
    ]
  ) {
    if (publishedWeek(input, bad)) throw Error("missing or repeated source");
  }
  if (publishedWeek({ ...input, profile: { ...input.profile, budgetSek: 1 } }, examples)) {
    throw Error("over budget");
  }
  if (
    publishedWeek({ ...input, profile: { ...input.profile, exclusions: ["turkey"] } }, examples)
  ) throw Error("allergen");
});

Deno.test("a meal swap requires another original recipe and shopping cannot relabel a source", () => {
  const plan = publishedWeek(input, examples)!;
  const original = plan.meals[0]![0]!;
  const alternate = {
    ...examples.find((m) => m.source.url === original.source?.url)!,
    title: "Another dish",
    source: { url: "https://www.ica.se/recept/new-12345/", image },
    ingredients: original.ingredients.map((i) => ({
      ...i,
      id: i.id === "carrot" ? "cabbage" : i.id,
    })),
    steps: original.steps.map((s) => ({ ...s, text: s.text.replaceAll("Carrot", "Cabbage") })),
  };
  const replaced = publishedReplacement(input, plan.meals, 0, 0, [alternate], false);
  if (
    replaced?.meals[0]?.[0]?.source?.url !== alternate.source.url ||
    publishedReplacement(input, plan.meals, 0, 0, [alternate], true)
  ) throw Error("invalid replacement");
  const state = { version: 1, checked: [], catalog: input.catalog, plan };
  const change = shoppingSubstitution(
    { input, state, date: input.context.shoppingDate },
    "Replace carrot with cabbage",
  );
  if (change.change) throw Error("source linked to a different ingredient");
});

Deno.test("published instructions retain the original timing and quantities in prose", () => {
  const recipe = examples[0]!;
  const text = recipeText({
    ...recipe,
    steps: [{ text: "Simmer for 2 minutes.", heat: "off", minutes: recipe.minutes }],
  }, input.catalog);
  if (!text.includes("Simmer for 2 minutes.")) throw Error("lost source instruction");
});

import { publishedMenu } from "../supabase/functions/_shared/ica-recipes.ts";
Deno.test("verified source includes a full serving and skips changes to ingredients, steps or missing photos", async () => {
  const oatmeal = {
    ...data,
    url: "https://www.ica.se/recept/havregrynsgrot-730321/",
    name: "Havregrynsgröt",
    recipeYield: "1",
    recipeIngredient: [
      "1 dl havregryn",
      "2 1/2 dl vatten",
      "1/2 krm salt",
      "mjölk",
      "lingonsylt eller äppelmos",
      "rårivna eller hackade äpplen",
      "honung",
    ],
    recipeInstructions: [{ text: "Blanda havregryn, vatten och salt i en kastrull." }, {
      text: "Koka upp och låt det koka sakta i ca 2 minuter, rör om då och då.",
    }, { text: "Serveringsförslag: Servera gröten varm med valfri topping." }],
  };
  const catalog = [{ ...input.catalog[0]!, name: "Havregryn fullkorn" }, {
    ...input.catalog[1]!,
    name: "Mjölk fett 3% berikad",
    unit: "ml" as const,
  }];
  const load = (obj: unknown, available = true) =>
    publishedMenu({ ...input, catalog }, (request) => {
      if (String(request) === oatmeal.url) return Promise.resolve(new Response(page(obj)));
      if (String(request) === image && available) {
        return Promise.resolve(new Response(null, { headers: { "content-type": "image/jpeg" } }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });
  const result = await load(oatmeal);
  if (
    !result.some((m) =>
      m.meal === "breakfast" && m.source?.image === image && m.ingredients.length === 2
    )
  ) throw Error("missing mapped serving");
  for (
    const bad of [{ ...oatmeal, recipeIngredient: [...oatmeal.recipeIngredient, "peanut"] }, {
      ...oatmeal,
      recipeInstructions: [{ text: "serve raw" }],
    }]
  ) {
    if ((await load(bad)).length) throw Error("source changed");
  }
  if ((await load(oatmeal, false)).length) throw Error("dead image");
});
Deno.test("a failed published photo cannot complete delivery as a text-only meal", async () => {
  let failed = false;
  try {
    await sendTelegram(
      "test",
      101,
      { source: { url, image }, text: "Breakfast" },
      () => Promise.resolve(new Response(null, { status: 400 })),
    );
  } catch {
    failed = true;
  }
  if (!failed) throw Error("lost required photo");
});

import { planFromInventory } from "../supabase/functions/_shared/week-store.ts";
Deno.test("Sunday publishes only complete sourced weeks and checks stock revision before saving", async () => {
  for (const mode of ["ready", "missing", "stale"]) {
    let calls = 0;
    let published = false;
    const database = (name: string, args?: Record<string, unknown>) => {
      if (name === "week_stock") {
        return Promise.resolve({
          stock: [],
          sunday: [],
          spentOre: 0,
          revision: mode === "stale" ? calls++ : 1,
        });
      }
      if (name === "meal_history") return Promise.resolve({});
      if (name === "publish_sunday") {
        published = true;
        const plan = args?.p_plan as ReturnType<typeof chooseWeek>;
        if (!plan.meals.flat().every((m) => m.source?.image)) throw Error("missing photo");
        return Promise.resolve(7);
      }
      throw Error("unexpected operation");
    };
    const result = await planFromInventory(1, input, {
      database,
      menu: () => Promise.resolve(mode === "missing" ? examples.slice(1) : examples),
    });
    if (
      published !== (mode === "ready") ||
      result.status !== (mode === "ready" ? "ready" : "deferred")
    ) throw Error("invalid publication");
  }
});

Deno.test("accept reviewed publisher metadata only when the recipe and original photo share the approved site", () => {
  const url = "https://carbgirl.com/pesto-spaghetti-tomatoes/";
  const image = "https://carbgirl.com/wp-content/uploads/2026/04/pesto.jpg";
  const record = {
    ...data,
    url: undefined,
    mainEntityOfPage: url,
    recipeYield: ["2", "2 servings"],
    image: [image],
  };
  const html = (obj: unknown) => page({ "@graph": [{ "@type": "WebPage" }, obj] });
  const result = parsePublishedRecipe(html(record), url);
  if (result?.source.image !== image || result.portions !== 2) {
    throw Error("missing original recipe");
  }
  for (
    const bad of [{ ...record, image: [image.replace("carbgirl.com", "earthtoveg.com")] }, {
      ...record,
      mainEntityOfPage: url + "other/",
    }, { ...record, image: [] }]
  ) {
    if (parsePublishedRecipe(html(bad), url)) throw Error("unverified source");
  }
});

import { assessCoverage } from "../supabase/functions/_shared/published-week.ts";
Deno.test("coverage reports distinct meals per slot after exclusions and pricing, without publishing an incomplete week", () => {
  const missing = examples.filter((m) => m.meal !== "dinner");
  const invalid = {
    ...examples[2]!,
    source: { ...examples[2]!.source, url: "https://www.ica.se/recept/invalid-123/" },
    ingredients: [{ id: "not-in-catalog", amount: 5 }],
  };
  const trial = assessCoverage(input, [...missing, missing[0]!, invalid]);
  if (
    trial.plan || trial.counts.breakfast !== 7 || trial.counts.lunch !== 7 ||
    trial.counts.dinner !== 0 || trial.unique !== 14
  ) throw Error("coverage counted unusable recipes");
  const ready = assessCoverage(input, examples);
  if (!ready.plan || ready.unique !== 21 || ready.plan.meals.length !== 7) {
    throw Error("full week unavailable");
  }
  const unpriced = assessCoverage({
    ...input,
    catalog: input.catalog.map((i) => ({ ...i, pack: undefined })),
  }, examples);
  if (unpriced.unique || unpriced.plan) throw Error("unpriced recipes counted");
});
