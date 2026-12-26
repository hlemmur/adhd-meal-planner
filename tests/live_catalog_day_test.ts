import { generateDay, type Ingredient, validateDay } from "../supabase/functions/_shared/day.ts";
import type { Profile } from "../supabase/functions/_shared/profile.ts";

const profile: Profile = {
  store: "BEA",
  exclusions: ["poultry", "beef", "chicken", "kyckling", "nötfärs"],
  preferences: ["Pescatarian"],
  equipment: ["stove", "oven", "blender"],
  cookingMinutes: 30,
  budgetSek: 700,
  timezone: "Europe/Stockholm",
  schedule: {
    sunday: "10:00",
    thursday: "11:00",
    morning: "09:00",
    lunch: "13:00",
    dinner: "19:00",
  },
  targets: { kcal: 2000, protein: 100, fat: 67, carbs: 250 },
  allocations: { breakfast: 0.2, lunch: 0.35, dinner: 0.45, snacks: 0 },
};

function food(
  id: string,
  name: string,
  proteinGroup: string | undefined,
  per100: Ingredient["per100"],
  unit: "g" | "ml" = "g",
): Ingredient {
  return {
    id,
    name,
    source: "Livsmedelsverket",
    version: "2026-06-29",
    url: "https://dataportal.livsmedelsverket.se/livsmedel/api/v1/livsmedel/1/naringsvarden",
    basis: "raw",
    unit,
    per100,
    tags: [],
    proteinGroup,
  };
}

const catalog: Ingredient[] = [
  food("slv:702", "Havregryn fullkorn", "grain", {
    kcal: 375,
    protein: 9.5,
    fat: 7,
    carbs: 64.1,
  }),
  food("label:kvarg", "Lättkvarg Naturell 0,2%", "dairy", {
    kcal: 60,
    protein: 11,
    fat: 0.2,
    carbs: 3.4,
  }),
  food("slv:123", "Mjölk fett 3%", "dairy", {
    kcal: 60,
    protein: 3.6,
    fat: 3,
    carbs: 4.6,
  }),
  food("slv:35", "Olivolja", undefined, { kcal: 884, protein: 0, fat: 100, carbs: 0 }, "ml"),
  food("slv:1173", "Kyckling bröstfilé", "poultry", {
    kcal: 104,
    protein: 23.1,
    fat: 1.2,
    carbs: 0,
  }),
  food("slv:1255", "Lax odlad", "fish", {
    kcal: 210,
    protein: 20.2,
    fat: 14.1,
    carbs: 0.7,
  }),
  food("slv:905", "Tofu fast", "plant", { kcal: 70, protein: 6.6, fat: 4.2, carbs: 1.2 }),
  food("label:beef", "Nötfärs Färsk 12%", "beef", {
    kcal: 184,
    protein: 19,
    fat: 12,
    carbs: 0.5,
  }),
  food("slv:2475", "Ris basmati okokt", "grain", {
    kcal: 359,
    protein: 9.2,
    fat: 1,
    carbs: 76.7,
  }),
  food("slv:326", "Broccoli frysvara", "vegetable", {
    kcal: 18,
    protein: 2.2,
    fat: 0,
    carbs: 0.8,
  }),
  food("slv:4457", "Potatis rå", "starch", {
    kcal: 79,
    protein: 1.7,
    fat: 0.1,
    carbs: 16.4,
  }),
  food("slv:289", "Morot", "vegetable", {
    kcal: 36,
    protein: 0.7,
    fat: 0.2,
    carbs: 6.6,
  }),
  food("slv:3815", "Kikärtor konserv. u. lag", "plant", {
    kcal: 128,
    protein: 7.5,
    fat: 2.5,
    carbs: 15.7,
  }),
  food("slv:845", "Pasta okokt", "grain", {
    kcal: 358,
    protein: 11.9,
    fat: 1.3,
    carbs: 71.5,
  }),
  food("slv:364", "Tomat", "vegetable", {
    kcal: 18,
    protein: 0.8,
    fat: 0.1,
    carbs: 2.6,
  }),
  food("slv:344", "Lök gul", "vegetable", {
    kcal: 39,
    protein: 1.2,
    fat: 0.1,
    carbs: 7.3,
  }),
  food("slv:339", "Gurka", "vegetable", {
    kcal: 13,
    protein: 0.8,
    fat: 0.1,
    carbs: 2.3,
  }),
];

const steps = [
  { text: "Prepare ingredients", minutes: 5, heat: "off" },
  { text: "Cook the main components", minutes: 12, heat: "medium" },
  { text: "Assemble and serve", minutes: 3, heat: "off" },
];

function meal(
  slot: string,
  title: string,
  ingredients: { id: string; amount: number }[],
) {
  return {
    meal: slot,
    title,
    cuisine: "swedish",
    ingredients,
    equipment: ["stove"],
    steps,
  };
}

const lunch = meal("lunch", "Salmon rice plate", [
  { id: "slv:1255", amount: 114 },
  { id: "slv:2475", amount: 112 },
  { id: "slv:326", amount: 60 },
  { id: "slv:35", amount: 6 },
]);
const dinner = meal("dinner", "Salmon rice dinner", [
  { id: "slv:1255", amount: 160 },
  { id: "slv:2475", amount: 142 },
  { id: "slv:326", amount: 40 },
  { id: "slv:35", amount: 6 },
]);

Deno.test("live pescatarian lunch and dinner fixtures validate", () => {
  const breakfast = meal("breakfast", "Oat kvarg bowl", [
    { id: "slv:702", amount: 84 },
    { id: "label:kvarg", amount: 83 },
    { id: "slv:35", amount: 6 },
  ]);
  validateDay([breakfast, lunch, dinner], profile, catalog);
});

Deno.test("oats breakfast with too little kvarg is rejected", () => {
  const breakfast = meal("breakfast", "Thin oat porridge", [
    { id: "slv:702", amount: 70 },
    { id: "label:kvarg", amount: 30 },
    { id: "slv:35", amount: 5 },
  ]);
  try {
    validateDay([breakfast, lunch, dinner], profile, catalog);
  } catch (error) {
    if (String(error).includes("breakfast")) return;
  }
  throw Error("low-protein oats breakfast accepted");
});

Deno.test("a blocked dairy breakfast is repaired without meat on live catalog macros", async () => {
  const blocked = [
    meal("breakfast", "Milk porridge", [
      { id: "slv:123", amount: 250 },
      { id: "slv:702", amount: 40 },
      { id: "label:kvarg", amount: 50 },
    ]),
    lunch,
    dinner,
  ];
  let calls = 0;
  const result = await generateDay(
    profile,
    catalog,
    () => {
      calls++;
      return Promise.resolve(JSON.stringify(blocked));
    },
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy"],
  );
  if (result.status !== "ready" || calls !== 1) {
    throw Error("live dairy breakfast was not repaired");
  }
  validateDay(result.meals, profile, catalog);
  const breakfast = result.meals.find((item) => item.meal === "breakfast")!;
  const main = breakfast.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
  const group = catalog.find((item) => item.id === main.id)?.proteinGroup;
  if (group === "dairy") throw Error("dairy remained breakfast main");
  if (
    result.meals.some((item) =>
      item.ingredients.some((entry) => entry.id === "slv:1173" || entry.id === "label:beef")
    )
  ) {
    throw Error("excluded meat used");
  }
});

Deno.test("a blocked dairy and grain breakfast uses fish or tofu on live catalog macros", async () => {
  const blocked = [
    meal("breakfast", "Milk porridge", [
      { id: "slv:123", amount: 250 },
      { id: "slv:702", amount: 40 },
      { id: "label:kvarg", amount: 50 },
    ]),
    lunch,
    meal("dinner", "Tofu rice dinner", [
      { id: "slv:905", amount: 280 },
      { id: "slv:2475", amount: 140 },
      { id: "slv:326", amount: 80 },
      { id: "slv:35", amount: 8 },
    ]),
  ];
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify(blocked)),
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy", "grain"],
  );
  if (result.status !== "ready") throw Error("blocked grain breakfast was not repaired");
  validateDay(result.meals, profile, catalog);
  const breakfast = result.meals.find((item) => item.meal === "breakfast")!;
  const main = breakfast.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b);
  const group = catalog.find((item) => item.id === main.id)?.proteinGroup;
  if (group !== "fish" && group !== "plant") {
    throw Error("breakfast main was not fish or tofu");
  }
});

Deno.test("five-ingredient portion repair finishes within one second", async () => {
  const breakfast = meal("breakfast", "Oat kvarg bowl", [
    { id: "slv:702", amount: 84 },
    { id: "label:kvarg", amount: 83 },
    { id: "slv:35", amount: 6 },
  ]);
  const crowdedDinner = meal("dinner", "Crowded salmon plate", [
    { id: "slv:1255", amount: 220 },
    { id: "slv:2475", amount: 180 },
    { id: "slv:326", amount: 90 },
    { id: "slv:905", amount: 80 },
    { id: "slv:35", amount: 15 },
  ]);
  const started = Date.now();
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify([breakfast, lunch, crowdedDinner])),
    () => Promise.resolve(),
  );
  const elapsed = Date.now() - started;
  if (elapsed > 1000) {
    throw Error("portion repair took " + elapsed + "ms");
  }
  if (result.status !== "ready") {
    throw Error("five-ingredient dinner was not repaired");
  }
  validateDay(result.meals, profile, catalog);
  if (
    result.meals.some((item) =>
      item.ingredients.some((entry) => entry.id === "slv:1173" || entry.id === "label:beef")
    )
  ) {
    throw Error("excluded meat used");
  }
});

Deno.test("large five-ingredient portions cannot stall day repair", async () => {
  const breakfast = meal("breakfast", "Oat kvarg bowl", [
    { id: "slv:702", amount: 84 },
    { id: "label:kvarg", amount: 83 },
    { id: "slv:35", amount: 6 },
  ]);
  const oversized = meal("dinner", "Oversized salmon plate", [
    { id: "slv:1255", amount: 420 },
    { id: "slv:2475", amount: 380 },
    { id: "slv:326", amount: 200 },
    { id: "slv:905", amount: 160 },
    { id: "slv:35", amount: 30 },
  ]);
  const started = Date.now();
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify([breakfast, lunch, oversized])),
    () => Promise.resolve(),
  );
  const elapsed = Date.now() - started;
  if (elapsed > 1000) {
    throw Error("portion repair took " + elapsed + "ms");
  }
  if (result.status === "ready") validateDay(result.meals, profile, catalog);
  else if (result.status !== "failed") {
    throw Error("oversized dinner neither repaired nor failed");
  }
});

Deno.test("consecutive potato mains are repaired before a day is published", async () => {
  const breakfast = meal("breakfast", "Oat kvarg bowl", [
    { id: "slv:702", amount: 84 },
    { id: "label:kvarg", amount: 83 },
    { id: "slv:35", amount: 6 },
  ]);
  const potatoLunch = meal("lunch", "Potato chickpea hash", [
    { id: "slv:4457", amount: 320 },
    { id: "slv:3815", amount: 200 },
    { id: "slv:289", amount: 100 },
    { id: "slv:364", amount: 90 },
    { id: "slv:344", amount: 50 },
    { id: "slv:35", amount: 15 },
    { id: "label:kvarg", amount: 80 },
  ]);
  const potatoDinner = meal("dinner", "Potato tofu mash", [
    { id: "slv:4457", amount: 450 },
    { id: "slv:905", amount: 230 },
    { id: "slv:123", amount: 100 },
    { id: "label:kvarg", amount: 120 },
    { id: "slv:326", amount: 150 },
    { id: "slv:344", amount: 60 },
    { id: "slv:35", amount: 20 },
    { id: "slv:2475", amount: 10 },
  ]);
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify([breakfast, potatoLunch, potatoDinner])),
    () => Promise.resolve(),
  );
  if (result.status !== "ready") {
    throw Error("repeated potato mains were not repaired");
  }
  validateDay(result.meals, profile, catalog);
  const mains = result.meals.map((item) =>
    item.ingredients.reduce((a, b) => a.amount >= b.amount ? a : b).id
  );
  if (mains[1] === mains[2]) throw Error("lunch and dinner still share a main");
});

Deno.test("a low-carb potato tofu lunch is repaired onto live catalog targets", async () => {
  const day = [
    meal("breakfast", "Oat kvarg bowl", [
      { id: "slv:702", amount: 60 },
      { id: "label:kvarg", amount: 100 },
      { id: "slv:123", amount: 80 },
      { id: "slv:35", amount: 6 },
      { id: "slv:339", amount: 60 },
    ]),
    meal("lunch", "Potato tofu skillet", [
      { id: "slv:4457", amount: 250 },
      { id: "slv:905", amount: 220 },
      { id: "slv:289", amount: 100 },
      { id: "slv:326", amount: 120 },
      { id: "slv:35", amount: 12 },
    ]),
    meal("dinner", "Salmon pasta", [
      { id: "slv:845", amount: 120 },
      { id: "slv:1255", amount: 110 },
      { id: "slv:3815", amount: 110 },
      { id: "slv:364", amount: 140 },
      { id: "slv:344", amount: 60 },
      { id: "slv:35", amount: 12 },
    ]),
  ];
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify(day)),
    () => Promise.resolve(),
  );
  if (result.status !== "ready") {
    throw Error("low-carb potato lunch was not repaired");
  }
  validateDay(result.meals, profile, catalog);
});

Deno.test("a chickpea lunch cannot keep salmon after the previous day used fish", async () => {
  const day = [
    meal("breakfast", "Oat kvarg bowl", [
      { id: "slv:702", amount: 84 },
      { id: "label:kvarg", amount: 83 },
      { id: "slv:35", amount: 6 },
    ]),
    meal("lunch", "Chickpea pasta with salmon", [
      { id: "slv:845", amount: 90 },
      { id: "slv:3815", amount: 180 },
      { id: "slv:1255", amount: 50 },
      { id: "slv:364", amount: 80 },
      { id: "slv:35", amount: 8 },
    ]),
    meal("dinner", "Tofu potato plate", [
      { id: "slv:905", amount: 260 },
      { id: "slv:4457", amount: 280 },
      { id: "slv:326", amount: 80 },
      { id: "slv:35", amount: 10 },
    ]),
  ];
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify(day)),
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["fish"],
  );
  if (result.status !== "ready") {
    throw Error("salmon side after a fish day was not repaired");
  }
  validateDay(result.meals, profile, catalog);
  if (
    result.meals.some((item) =>
      item.ingredients.some((entry) => entry.id === "slv:1255" && entry.amount >= 40)
    )
  ) {
    throw Error("fish repeated on the next day");
  }
});

Deno.test("a repaired salmon dinner keeps salmon within one weekly pack", async () => {
  const day = [
    meal("breakfast", "Oat kvarg bowl", [
      { id: "slv:702", amount: 84 },
      { id: "label:kvarg", amount: 83 },
      { id: "slv:35", amount: 6 },
    ]),
    lunch,
    meal("dinner", "Salmon rice plate", [
      { id: "slv:1255", amount: 180 },
      { id: "slv:2475", amount: 140 },
      { id: "slv:326", amount: 80 },
      { id: "slv:35", amount: 8 },
    ]),
  ];
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify(day)),
    () => Promise.resolve(),
  );
  if (result.status !== "ready") throw Error("salmon dinner was not repaired");
  validateDay(result.meals, profile, catalog);
  const dinner = result.meals.find((item) => item.meal === "dinner")!;
  const salmon = dinner.ingredients.find((entry) => entry.id === "slv:1255")?.amount ?? 0;
  if (salmon > 140) throw Error("salmon portion exceeded 140g");
});

Deno.test("repair prefers kvarg over salmon for a fish-free chickpea lunch", async () => {
  const day = [
    meal("breakfast", "Oat kvarg bowl", [
      { id: "slv:702", amount: 84 },
      { id: "label:kvarg", amount: 83 },
      { id: "slv:35", amount: 6 },
    ]),
    meal("lunch", "Chickpea pasta", [
      { id: "slv:845", amount: 90 },
      { id: "slv:3815", amount: 140 },
      { id: "slv:364", amount: 80 },
      { id: "slv:344", amount: 40 },
      { id: "slv:35", amount: 8 },
    ]),
    meal("dinner", "Tofu potato plate", [
      { id: "slv:905", amount: 260 },
      { id: "slv:4457", amount: 280 },
      { id: "slv:326", amount: 80 },
      { id: "slv:35", amount: 10 },
    ]),
  ];
  const result = await generateDay(
    profile,
    catalog,
    () => Promise.resolve(JSON.stringify(day)),
    () => Promise.resolve(),
  );
  if (result.status !== "ready") {
    throw Error("chickpea lunch was not repaired");
  }
  validateDay(result.meals, profile, catalog);
  const lunch = result.meals.find((item) => item.meal === "lunch")!;
  if (lunch.ingredients.some((entry) => entry.id === "slv:1255")) {
    throw Error("repair added salmon to a fish-free lunch");
  }
  if (!lunch.ingredients.some((entry) => entry.id === "label:kvarg")) {
    throw Error("repair did not use kvarg for lunch protein");
  }
});

Deno.test("a blocked dairy grain and plant breakfast prefers cheaper fish over salmon", async () => {
  const fishCatalog: Ingredient[] = [
    ...catalog.map((item) =>
      item.id === "slv:1255" ? { ...item, pack: { regularOre: 13100 } } : item
    ),
    {
      ...food("slv:4226", "Pangasiusmal rå", "fish", {
        kcal: 63,
        protein: 13.1,
        fat: 1.1,
        carbs: 0,
      }),
      pack: { regularOre: 4995 },
    },
  ];
  const blocked = [
    meal("breakfast", "Milk porridge", [
      { id: "slv:123", amount: 250 },
      { id: "slv:702", amount: 40 },
      { id: "label:kvarg", amount: 50 },
    ]),
    lunch,
    meal("dinner", "Potato kvarg plate", [
      { id: "slv:4457", amount: 400 },
      { id: "label:kvarg", amount: 320 },
      { id: "slv:2475", amount: 80 },
      { id: "slv:35", amount: 12 },
    ]),
  ];
  const result = await generateDay(
    profile,
    fishCatalog,
    () => Promise.resolve(JSON.stringify(blocked)),
    () => Promise.resolve(),
    { attempt: 0 },
    [],
    ["dairy", "grain", "plant"],
  );
  if (result.status !== "ready") {
    throw Error("blocked plant breakfast was not repaired");
  }
  validateDay(result.meals, profile, fishCatalog);
  const breakfast = result.meals.find((item) => item.meal === "breakfast")!;
  if (breakfast.ingredients.some((entry) => entry.id === "slv:1255")) {
    throw Error("repair used salmon when cheaper pangasius was available");
  }
  if (!breakfast.ingredients.some((entry) => entry.id === "slv:4226")) {
    throw Error("repair did not use cheaper pangasius");
  }
});
