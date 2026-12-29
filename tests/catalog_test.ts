import {
  resolveIngredient,
  validateCatalog,
  validateMasterCatalog,
} from "../supabase/functions/_shared/catalog.ts";
import { verifiedPack } from "../supabase/functions/_shared/bea.ts";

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
      [{ ...item, per100: { ...item.per100, fat: -1 } }],
      [{ ...item, allergens: [""] }],
      [{ ...item, ean: "1234567890124" }],
      [{ ...item, pack: { ...item.pack, unit: "ml" } }],
      [item, { ...item, id: "another" }],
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

Deno.test("verified nutrition stays separate from a missing pack and resolves with exact BEA evidence", () => {
  const tahini = {
    ...item,
    id: "tahini",
    name: "Tahini",
    source: "label",
    ean: item.pack.ean,
    tags: [],
    allergens: ["sesame"],
    per100: { kcal: 600, protein: 18, carbs: 6, fat: 56 },
    pack: undefined,
  };
  const catalog = validateMasterCatalog([tahini]);
  const need = { id: "tahini", basis: "raw", unit: "g", amount: 30, usable: 10 } as const;
  const context = {
    now: item.pack.observedAt,
    shoppingDate: "2026-12-25",
    channel: "store",
    member: false,
    selfScan: false,
  } as const;
  const unresolved = resolveIngredient(need, catalog, [], context);
  if (unresolved.status !== "unpriced" || unresolved.missing !== 20 || unresolved.ore !== null) {
    throw Error("unpriced");
  }
  const pack = verifiedPack({ ...item.pack, name: "Tahini", packSize: 200, regularOre: 4200 });
  const resolved = resolveIngredient(need, catalog, [pack], context);
  if (resolved.status !== "priced" || resolved.ore !== 4200 || resolved.packs !== 1) {
    throw Error("full pack");
  }
  if (resolveIngredient({ ...need, usable: 30 }, catalog, [], context).ore !== 0) {
    throw Error("stock");
  }
  if (
    resolveIngredient({ ...need, basis: "cooked" }, catalog, [pack], context).status !==
      "unresolved"
  ) throw Error("basis");
  if (resolveIngredient(need, catalog, [pack], context, ["sesame"]).status !== "excluded") {
    throw Error("allergy");
  }
  if (
    resolveIngredient(need, catalog, [{ ...pack, ean: ["456"] }], context).status !== "unpriced"
  ) throw Error("wrong pack");
  if (
    resolveIngredient(need, catalog, [pack, { ...pack, packSize: 400 }], context).status !==
      "unpriced"
  ) throw Error("ambiguous pack");
  if (resolveIngredient(need, [], [pack], context).status !== "unresolved") {
    throw Error("missing nutrition");
  }
});

import { pricePacks } from "../supabase/functions/_shared/bea.ts";
import { render } from "../supabase/functions/_shared/checklist.ts";
Deno.test("BEA third-party observations retain their source, charge the buffer once and expire", () => {
  const source = "https://matkollen.nu/produkt/101";
  const evidence = {
    ...item.pack,
    source,
    store: "https://matkollen.nu/butik/ica/ica-kvantum-bea-livsmedel-1003686",
    label: "https://www.ica.se/produkt/example-123/",
    evidence: "BEA price observed through Matkollen",
  };
  const product = validateCatalog([{ ...item, pack: evidence }])[0]!;
  const context = {
    shoppingDate: "2026-12-25",
    now: "2026-12-25T10:00:00Z",
    channel: "store" as const,
    member: false,
    selfScan: false,
  };
  for (const days of [0, 14, 31]) {
    const ctx = {
      ...context,
      now: new Date(Date.parse(context.now) + days * 86400000).toISOString(),
    };
    const result = resolveIngredient(
      { id: item.id, unit: "g", basis: "raw", amount: 1100, usable: 0 },
      [product],
      [],
      ctx,
    );
    if (days > 30) {
      if (result.status !== "unpriced") throw Error("expired price");
      continue;
    }
    if (
      result.status !== "priced" || result.ore !== 6578 || !result.estimated ||
      result.source !== source ||
      pricePacks(result.pack, 2, ctx)?.ore !== 6578
    ) throw Error("wrong estimate");
    const plan = {
      cart: [{ ...result, id: item.id }],
      start: ctx.shoppingDate,
      cartOre: result.ore,
      remainingOre: 5000,
      spentOre: 0,
      usesMargin: false,
      meals: [],
    };
    const message =
      render({ plan, catalog: [product], checked: [], version: 1 }, "shopping")[0]!.text;
    if (!message?.includes('<a href="' + source + '">Matkollen</a>')) {
      throw Error("missing price attribution");
    }
  }
  for (
    const invalid of [
      { store: "https://matkollen.nu/butik/ica/different-123" },
      { source: "https://matkollen.nu/sok?q=rice" },
      { channel: "online" },
      { label: "https://example.invalid" },
      { store: undefined },
    ]
  ) {
    let rejected = false;
    try {
      verifiedPack({ ...evidence, ...invalid });
    } catch {
      rejected = true;
    }
    if (!rejected) throw Error("accepted unverifiable price");
  }
});
