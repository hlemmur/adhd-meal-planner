import { validateCatalog } from "../supabase/functions/_shared/catalog.ts";

const item = {
  id: "slv:2475",
  name: "Ris basmati okokt",
  source: "Livsmedelsverket",
  version: "2026-01-01",
  basis: "raw",
  unit: "g",
  url: "https://dataportal.livsmedelsverket.se/livsmedel/api/v1/livsmedel/2475/naringsvarden",
  per100: { kcal: 350, protein: 8, fat: 1, carbs: 78 },
  tags: [],
  pack: {
    ean: "1234567890123",
    name: "Basmati rice",
    brand: "Test",
    category: "pantry",
    packSize: 1000,
    unit: "g",
    channel: "store",
    regularOre: 2990,
    observedAt: "2026-12-25T10:00:00Z",
    source: "https://www.ica.se/produkt/example/",
    evidence: "BEA shelf label",
  },
};

Deno.test("planning catalog requires priced packs and resolved nutrition", () => {
  const catalog = validateCatalog([item]);
  if (catalog[0]?.id !== "slv:2475" || catalog[0]?.pack?.regularOre !== 2990) {
    throw Error("accepted catalog");
  }
  for (
    const invalid of [
      [],
      [{ ...item, per100: undefined }],
      [{ ...item, pack: undefined }],
      [item, item],
    ]
  ) {
    try {
      validateCatalog(invalid);
    } catch {
      continue;
    }
    throw Error("accepted incomplete catalog");
  }
});
