import { weeklyProfiles } from "../evals/cases.ts";
import { planWeek } from "../supabase/functions/_shared/week.ts";
import { buildLayout } from "../supabase/functions/_shared/layout.ts";
import { freshCatalog } from "../supabase/functions/_shared/week-store.ts";
import {
  currentPack,
  estimateFromHistory,
  parseBea,
  pricePacks,
  refreshBea,
  verifiedPack,
} from "../supabase/functions/_shared/bea.ts";
const now = "2026-12-25T10:00:00Z";
Deno.test("verified staple imports require a pack, price, channel and dated evidence", () => {
  const record = {
    ean: "1234567890123",
    name: "Test staple",
    brand: "Test",
    category: "pantry",
    packSize: 500,
    unit: "g",
    channel: "store",
    regularOre: 2000,
    observedAt: now,
    source: "https://www.ica.se/produkt/example/",
    evidence: "BEA shelf label",
  };
  const item = verifiedPack(record);
  if (
    pricePacks(item, 2, context)?.ore !== 4000 ||
    pricePacks(item, 2, { ...context, channel: "online" })
  ) throw Error("wrong channel");
  if (!estimateFromHistory([item], "2026-12-29T10:00:00Z", "store")) {
    throw Error("missing historical basis");
  }
  for (
    const invalid of [{ regularOre: 0 }, { source: "" }, { packSize: -1 }, {
      observedAt: "unknown",
    }, { evidence: "" }]
  ) {
    try {
      verifiedPack({ ...record, ...invalid });
    } catch {
      continue;
    }
    throw Error("accepted incomplete evidence");
  }
});
const offer = {
  id: "fixture",
  validTo: "2026-12-27T00:00:00",
  condition: "",
  restriction: "Max 1 köp/hushåll",
  details: {
    name: "Test product",
    brand: "Test",
    packageInformation: "150 g",
    mechanicInfo: "2 för 75 kr",
    isSelfScan: true,
    disclaimer: "",
    customerInformation: "",
  },
  stores: [{
    storeMarketingName: "ICA Kvantum BEA Livsmedel",
    BMSStoreId: 1292,
    regularPrice: "45,85",
    storeInd: true,
    onlineInd: false,
    ecomDisclaimer: "",
  }],
  traits: ["Stammis", "Butiksunikt"],
  parsedMechanics: { type: "Standard" },
  eans: [{ id: "123" }],
};
const html = (item: unknown) =>
  "<script>window.__INITIAL_DATA__ = " + JSON.stringify({ offers: { weeklyOffers: [item] } }) +
  "</script>";
const context = {
  now,
  shoppingDate: "2026-12-27",
  channel: "store" as const,
  member: true,
  selfScan: true,
};
Deno.test("refresh keeps evidence and estimates only from same-channel regular prices", async () => {
  const rows = new Map<string, unknown>();
  const save = (items: ReturnType<typeof parseBea>) => {
    for (const i of items) rows.set(i.id + i.observedAt, i);
    return Promise.resolve();
  };
  const fetchPage = () => Promise.resolve(new Response(html(offer)));
  const items = await refreshBea(save, fetchPage, now);
  await refreshBea(save, fetchPage, now);
  if (rows.size !== 1) throw Error("repeated refresh");
  const later = "2026-12-29T10:00:00Z";
  const estimated = estimateFromHistory(items, later, "store");
  if (
    !estimated || !estimated.estimate || estimated.regularOre! <= 4585 ||
    estimated.stock !== "unknown"
  ) throw Error("missing conservative estimate");
  if (
    estimateFromHistory(items, later, "online") ||
    estimateFromHistory([{ ...items[0]!, regularOre: null }], later, "store")
  ) throw Error("unsupported estimate");
  if (
    pricePacks(estimated, 2, { ...context, now: later, shoppingDate: "2026-12-29" })?.bundles !== 0
  ) throw Error("expired discount");
});
Deno.test("read only the offer array from a page with unrelated JavaScript", () => {
  const page = html(offer).replace('{"offers"', '{"values":new Map([]),"offers"').replace(
    '"condition":""',
    '"usesLeft":undefined,"condition":""',
  );
  if (parseBea(page, now).length !== 1) throw Error("missing offer");
});
Deno.test("Sunday pricing uses the same post-fetch clock for offer matching and the cart", async () => {
  const observedAt = "2026-12-27T09:00:01Z";
  const before = "2026-12-27T09:00:00Z";
  let fetched = false;
  const promo = parseBea(html(offer), observedAt)[0]!;
  const staple = { ...promo, observedAt: now, validTo: "", bundle: 1, bundleOre: 4585 };
  const snapshot = await freshCatalog(101, { ...context, now: before }, {
    database: (name) => Promise.resolve(name === "master_catalog" ? [{ pack: staple }] : null),
    fetchPage: () => {
      fetched = true;
      return Promise.resolve(new Response(html(offer)));
    },
    clock: () => fetched ? observedAt : before,
  });
  const pack = snapshot.catalog[0]?.pack;
  if (
    !pack || pack.observedAt !== observedAt || snapshot.context.now !== observedAt ||
    pricePacks(pack, 2, snapshot.context)?.ore !== 7500
  ) {
    throw Error("Fresh offer was lost before the cart was priced");
  }
});
Deno.test("Sunday pricing uses exact eligible offers and conservative estimates for stale staples", () => {
  const promo = parseBea(html(offer), now)[0]!;
  const staple = {
    ...promo,
    id: "staple",
    validTo: "",
    member: false,
    selfScan: false,
    bundle: 1,
    bundleOre: 4585,
  };
  const matched = currentPack(staple, [promo], context);
  if (!matched || pricePacks(matched, 2, context)?.ore !== 7500) throw Error("offer missing");
  const other = currentPack(staple, [{ ...promo, ean: ["456"] }], context);
  if (!other || pricePacks(other, 2, context)?.ore !== 9170) throw Error("wrong product");
  const later = { ...context, now: "2026-12-29T10:00:00Z", shoppingDate: "2026-12-29" };
  const estimate = currentPack(staple, [], later);
  if (
    !estimate?.estimate || estimate.regularOre !== 5044 || pricePacks(estimate, 2, later)?.bundles
  ) throw Error("stale staple");
  if (currentPack(staple, [], { ...later, now: "2026-02-01T10:00:00Z" })) {
    throw Error("future evidence");
  }
});
Deno.test("eligible bundles respect the purchase cap, membership and checkout method", () => {
  const item = parseBea(html(offer), now)[0]!;
  if (item.stock !== "unknown" || item.packSize !== 150) throw Error("invalid evidence");
  for (
    const [count, conditions, total] of [
      [1, {}, 4585],
      [2, {}, 7500],
      [4, {}, 16670],
      [2, { member: false }, 9170],
      [2, { selfScan: false }, 9170],
      [2, { shoppingDate: "2026-12-28" }, 9170],
      [2, { channel: "online" }, null],
      [2, { now: "2026-12-26T10:00:01Z" }, null],
    ] as const
  ) {
    if ((pricePacks(item, count, { ...context, ...conditions })?.ore ?? null) !== total) {
      throw Error("wrong pack cost");
    }
  }
});

Deno.test("Sunday retries ICA and uses the highest same-pack regular evidence without compounding", async () => {
  const pack = { ...parseBea(html(offer), now)[0]!, validTo: "", regularOre: 3900 };
  const history = [
    { ...pack, observedAt: "2026-12-01T10:00:00Z", regularOre: 4200 },
    { ...pack, observedAt: "2026-11-20T10:00:00Z", regularOre: 9000 },
    { ...pack, channels: ["online"], regularOre: 8000 },
    { ...pack, packSize: 200, regularOre: 7000 },
    { ...pack, estimate: true, regularOre: 6000 },
  ];
  let attempts = 0;
  const snapshot = await freshCatalog(101, context, {
    database: (name) => Promise.resolve(name === "master_catalog" ? [{ pack }] : history),
    fetchPage: () => {
      attempts++;
      return Promise.resolve(new Response("", { status: 503 }));
    },
    clock: () => "2026-12-27T10:00:00Z",
  });
  const result = snapshot.catalog[0]!.pack!;
  if (
    attempts !== 3 || !result.estimate || result.stock !== "unknown" ||
    pricePacks(result, 1, snapshot.context)?.ore !== 4620 || result.basis?.length !== 2
  ) {
    throw Error("fallback evidence");
  }
});

Deno.test("verified receipt and comparable evidence retain source, pack calculation and margin", () => {
  const base = {
    ean: "1234567890123",
    name: "Rice",
    brand: "Test",
    category: "pantry",
    packSize: 200,
    unit: "g",
    channel: "store",
    observedAt: now,
    source: "https://www.ica.se/produkt/example/",
    evidence: "Verified BEA observation",
  };
  const receipt = verifiedPack({
    ...base,
    receipt: { amount: 400, unit: "g", undiscountedOre: 8400 },
  });
  const comparable = verifiedPack({
    ...base,
    comparable: {
      ean: "1234567890124",
      packSize: 500,
      unit: "g",
      regularOre: 10500,
      productType: "rice",
      quality: "long grain",
      sameTypeAndQuality: true,
    },
  });
  for (const item of [receipt, comparable]) {
    const priced = currentPack(item, [], context);
    if (
      !priced?.estimate || priced.regularOre !== 4620 || !priced.basis?.[0]?.source ||
      priced.stock !== "unknown" || pricePacks(priced, 1, context)?.ore !== 4620
    ) {
      throw Error("missing price basis");
    }
  }
  for (
    const invalid of [
      { receipt: { amount: 250, unit: "g", undiscountedOre: 8400 } },
      { receipt: { amount: 400, unit: "ml", undiscountedOre: 8400 } },
      { comparable: { ...comparable, sameTypeAndQuality: false } },
    ]
  ) {
    try {
      verifiedPack({ ...base, ...invalid });
    } catch {
      continue;
    }
    throw Error("ambiguous evidence");
  }
});

Deno.test("an outage leaves a fully stocked week possible and preserves the pack for recovery", async () => {
  const entry = structuredClone(weeklyProfiles[0]!);
  const stock = entry.catalog.map((product) => ({
    id: product.id,
    ingredient: product.id,
    amount: 10000,
    unit: product.unit,
    location: "pantry",
    confidence: "confirmed" as const,
    opened: false,
    priority: 1,
  }));
  const db = (name: string) => Promise.resolve(name === "master_catalog" ? entry.catalog : []);
  const clock = () => "2026-12-27T10:00:00Z";
  const { catalog, context: pricedAt } = await freshCatalog(101, context, {
    database: db,
    clock,
    fetchPage: () => Promise.reject(Error("offline")),
  });
  const plan = planWeek({ ...entry, catalog, context: pricedAt, stock });
  if (plan.cartOre || plan.cart.length || plan.meals.length !== 7) throw Error("stocked week");
  if (
    catalog.some((p, i) =>
      !p.pack || p.pack.ean[0] !== entry.catalog[i]!.pack?.ean[0] ||
      pricePacks(p.pack, 1, pricedAt)
    )
  ) throw Error("lost pack mapping or stale price");
  if (!buildLayout({ ...entry, catalog, context: pricedAt, stock })) throw Error("stocked layout");
});

Deno.test("offer start, local date, membership and exhausted purchase caps constrain pricing", () => {
  const item = parseBea(html({ ...offer, validFrom: "2026-12-27T00:00:00" }), now)[0]!;
  if (
    pricePacks(item, 2, { ...context, shoppingDate: "2026-12-26" })?.bundles !== 0 ||
    pricePacks(item, 2, { ...context, usedBundles: 1 })?.bundles !== 0 ||
    pricePacks(item, 2, context)?.bundles !== 1
  ) throw Error("promotion window");
  if (pricePacks(item, 2, { ...context, shoppingDate: "2026-02-30" })) throw Error("bad date");
});

Deno.test("eligible offer without a regular price uses verified regular evidence for remaining packs", () => {
  const promo = parseBea(html(offer), now)[0]!;
  const staple = { ...promo, validTo: "", regularOre: 4500 };
  const priced = currentPack(staple, [{ ...promo, regularOre: null }], context)!;
  if (
    pricePacks(priced, 1, context)?.ore !== 4500 ||
    pricePacks(priced, 3, context)?.ore !== 12000
  ) throw Error("missing regular fallback");
  const unavailable = { ...staple, stock: "unavailable" as const };
  if (currentPack(unavailable, [promo], context)) throw Error("unavailable pack");
  const old = { ...staple, observedAt: "2026-12-01T10:00:00Z" };
  const estimate = currentPack(old, [], context)!;
  const repeated = currentPack(estimate, [], context, [old, estimate])!;
  if (repeated.regularOre !== 4950 || repeated.basis?.length !== 1) throw Error("compounded");
});
