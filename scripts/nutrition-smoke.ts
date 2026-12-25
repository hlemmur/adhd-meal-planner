import { fetchNutrition } from "../supabase/functions/_shared/nutrition.ts";
for (
  const [id, name, basis] of [[35, "Olivolja", "raw"], [2475, "Ris basmati okokt", "raw"], [
    804,
    "Ris råris kokt m. salt",
    "cooked",
  ]] as const
) {
  const record = await fetchNutrition(id, name, basis);
  console.log(record.id, record.version, record.per100);
}
