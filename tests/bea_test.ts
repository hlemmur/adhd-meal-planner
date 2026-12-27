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
    database: (name) => Promise.resolve(name === "latest_catalog" ? [{ pack: staple }] : null),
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
