import { geminiGenerator } from "../supabase/functions/_shared/gemini.ts";
import { generateDay } from "../supabase/functions/_shared/day.ts";
import { fetchNutrition } from "../supabase/functions/_shared/nutrition.ts";
const generate = geminiGenerator(
  Deno.env.get("GEMINI_API_KEY") ?? "",
  Deno.env.get("GEMINI_MODEL") ?? "",
);
const foods = await Promise.all(
  [
    [35, "Olivolja"],
    [2475, "Ris basmati okokt"],
    [124, "Yoghurt naturell fett 3% berikad"],
    [364, "Tomat"],
    [553, "Banan"],
    [905, "Tofu fast"],
    [1255, "Lax odlad Norge fjordlax rå"],
  ].map(async ([id, name]) => ({
    ...await fetchNutrition(Number(id), String(name), "raw"),
    tags: [],
  })),
);
const result = await generateDay(
  {
    store: "BEA",
    exclusions: [],
    preferences: [],
    equipment: ["stove"],
    cookingMinutes: 25,
    budgetSek: 500,
    timezone: "UTC",
    schedule: {
      sunday: "10:00",
      thursday: "11:00",
      morning: "09:00",
      lunch: "13:00",
      dinner: "19:00",
    },
    targets: { kcal: 2000, protein: 100, fat: 67, carbs: 250 },
  },
  foods,
  generate,
  () => Promise.resolve(),
);
console.log("Day smoke:", result.status);
if (result.status !== "ready") Deno.exit(1);
