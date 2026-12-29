export const beaUrl = "https://www.ica.se/erbjudanden/ica-kvantum-bea-livsmedel-1003686/";
export type Channel = "store" | "online";
type PriceEvidence = {
  kind: "receipt" | "comparable";
  amount: number;
  ore: number;
  ean: string;
  productType?: string;
  quality?: string;
};
function indirectEvidence(input: Record<string, unknown>, size: number): PriceEvidence | undefined {
  const { receipt, comparable } = input;
  if (receipt === undefined && comparable === undefined) return;
  const row = (receipt ?? comparable) as Record<string, unknown>;
  const amount = receipt ? row?.amount : row?.packSize;
  const ore = receipt ? row?.undiscountedOre : row?.regularOre;
  if (
    input.regularOre !== undefined || input.channel !== "store" ||
    (receipt !== undefined && comparable !== undefined) || row?.unit !== input.unit ||
    typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 ||
    typeof ore !== "number" || !Number.isSafeInteger(ore) || ore <= 0
  ) throw Error("Invalid price evidence");
  if (receipt) {
    if (amount % size !== 0 || row.discounted === true) throw Error("Unclear receipt price");
    return { kind: "receipt", amount, ore, ean: input.ean as string };
  }
  if (
    row.sameTypeAndQuality !== true || typeof row.ean !== "string" ||
    !/^\d{8,14}$/.test(row.ean) || row.ean === input.ean ||
    typeof row.productType !== "string" || !row.productType.trim() ||
    typeof row.quality !== "string" || !row.quality.trim()
  ) throw Error("Unverified comparable pack");
  return {
    kind: "comparable",
    amount,
    ore,
    ean: row.ean,
    productType: row.productType,
    quality: row.quality,
  };
}
export const matkollenBea = "https://matkollen.nu/butik/ica/ica-kvantum-bea-livsmedel-1003686";
export function isMatkollen(source: unknown): source is string {
  return typeof source === "string" && /^https:\/\/matkollen\.nu\/produkt\/\d+$/.test(source);
}
export function verifiedPack(input: Record<string, unknown>): Observation {
  const {
    ean,
    name,
    brand,
    category,
    packSize,
    unit,
    channel,
    observedAt,
    source,
    evidence,
  } = input;
  const indirect = indirectEvidence(input, Number(packSize));
  const external = isMatkollen(source) && input.store === matkollenBea && channel === "store" &&
    typeof input.label === "string" &&
    /^https:\/\/www\.ica\.se\/produkt\/[a-z0-9-]+-\d+\/$/.test(input.label) && !indirect;
  const regularOre = indirect
    ? Math.ceil(indirect.ore * Number(packSize) / indirect.amount)
    : input.regularOre;
  if (
    typeof ean !== "string" || !/^\d{8,14}$/.test(ean) || typeof name !== "string" ||
    !name.trim() ||
    typeof brand !== "string" || typeof category !== "string" || typeof packSize !== "number" ||
    !Number.isFinite(packSize) || packSize <= 0 ||
    (unit !== "g" && unit !== "ml") || (channel !== "store" && channel !== "online") ||
    typeof regularOre !== "number" || !Number.isSafeInteger(regularOre) || regularOre <= 0 ||
    typeof observedAt !== "string" || !Number.isFinite(Date.parse(observedAt)) ||
    Date.parse(observedAt) > Date.now() ||
    typeof source !== "string" || (!source.startsWith("https://www.ica.se/") && !external) ||
    typeof evidence !== "string" || !evidence.trim()
  ) {
    throw Error("Invalid BEA pack evidence");
  }
  return {
    id: "pack:" + ean + ":" + channel,
    ean: [ean],
    name,
    brand,
    category,
    packSize,
    unit,
    channels: [channel],
    regularOre,
    indirect,
    observedAt,
    source,
    ...(external ? { store: matkollenBea, label: input.label as string } : {}),
    stock: "unknown",
    validTo: "",
    member: false,
    selfScan: false,
    bundle: 1,
    bundleOre: regularOre,
    limit: null,
    conditions: [evidence],
  };
}
export type Observation = {
  store?: string;
  label?: string;
  id: string;
  name: string;
  brand: string;
  category: string;
  ean: string[];
  source: string;
  observedAt: string;
  packSize: number;
  unit: "g" | "ml";
  channels: Channel[];
  stock: "unknown" | "available" | "unavailable";
  regularOre: number | null;
  estimate?: boolean;
  fallback?: { observedAt: string; source: string; regularOre: number; estimate: boolean };
  indirect?: PriceEvidence;
  basis?: { observedAt: string; regularOre: number; source?: string; indirect?: PriceEvidence }[];
  validFrom?: string;
  validTo: string;
  member: boolean;
  selfScan: boolean;
  bundle: number;
  bundleOre: number;
  limit: number | null;
  conditions: string[];
};
type Offer = {
  id: string;
  validFrom?: string;
  validTo: string;
  condition: string;
  restriction: string;
  traits: string[];
  category?: { articleGroupName: string };
  eans?: { id: string }[];
  details: {
    name: string;
    brand: string;
    packageInformation: string;
    mechanicInfo: string;
    isSelfScan: boolean;
    disclaimer: string;
    customerInformation: string;
  };
  stores: {
    storeMarketingName: string;
    BMSStoreId: number;
    regularPrice: string;
    storeInd: boolean;
    onlineInd: boolean;
    ecomDisclaimer: string;
  }[];
  parsedMechanics: { type: string };
};
function ore(value: string) {
  return /^\d+(,\d{1,2})?$/.test(value) ? Math.round(Number(value.replace(",", ".")) * 100) : 0;
}
export function parseBea(html: string, observedAt: string): Observation[] {
  const raw = html.match(/<script>\s*window\.__INITIAL_DATA__\s*=\s*([\s\S]*?)<\/script>/)?.[1];
  if (!raw || !Number.isFinite(Date.parse(observedAt))) throw Error("Invalid BEA response");
  // ICA serializes undefined values. Replace only outside quoted strings, never evaluate scripts.
  const start = raw.match(/"weeklyOffers"\s*:\s*\[/);
  if (!start) throw Error("Missing BEA offers");
  const array = raw.slice(start.index! + start[0].length - 1);
  let depth = 0, end = 0;
  for (const token of array.matchAll(/"(?:[^"\\]|\\.)*"|[\[\]]/g)) {
    if (token[0] === "[") depth++;
    if (token[0] === "]" && --depth === 0) {
      end = token.index + 1;
      break;
    }
  }
  const offers: Offer[] = JSON.parse(
    array.slice(0, end).replace(
      /"(?:[^"\\]|\\.)*"|\bundefined\b/g,
      (s) => s === "undefined" ? "null" : s,
    ),
  );
  if (!Array.isArray(offers)) throw Error("Missing BEA offers");
  const result: Observation[] = [];
  for (const item of offers) {
    const shop = item.stores?.find((s) =>
      s.BMSStoreId === 1292 && s.storeMarketingName === "ICA Kvantum BEA Livsmedel"
    );
    const d = item.details;
    if (["Hem & fritid", "Hälsa & skönhet"].includes(item.category?.articleGroupName ?? "")) {
      continue;
    }
    if (
      !shop || !d?.name || !item.id || !Array.isArray(item.traits) ||
      typeof d.isSelfScan !== "boolean"
    ) continue;
    const pack = d.packageInformation?.match(/^(\d+(?:,\d+)?)\s*(g|kg|ml|cl|dl|l)$/i);
    const price = d.mechanicInfo?.match(
      /^(?:(\d+) för (\d+(?:,\d{1,2})?) kr|(\d+(?:,\d{1,2})?) kr\/st)$/,
    );
    const limit = item.restriction?.match(/^Max (\d+) köp\/hushåll$/);
    const date = item.validTo?.match(/^(\d{4}-\d\d-\d\d)T00:00:00$/)?.[1];
    const startDate = item.validFrom?.match(/^(\d{4}-\d\d-\d\d)T00:00:00$/)?.[1];
    if (
      item.validFrom && (!startDate || !validDate(startDate) || startDate > (date ?? "")) ||
      date && !validDate(date) ||
      !pack || !price || !date || item.parsedMechanics?.type !== "Standard" || item.condition ||
      item.restriction && !limit || d.disclaimer || d.customerInformation || shop.ecomDisclaimer
    ) continue;
    if (
      item.traits.some((t) =>
        !["Stammis", "Butiksunikt", "Klipp", "LokaltMasserbjudande"].includes(t)
      )
    ) continue;
    const size = Number(pack[1]!.replace(",", ".")) *
      ({ g: 1, kg: 1000, ml: 1, cl: 10, dl: 100, l: 1000 } as Record<string, number>)[
        pack[2]!.toLowerCase()
      ]!;
    const bundleOre = ore(price[2] ?? price[3]!);
    const bundle = Number(price[1] ?? 1);
    if (
      !size || !bundleOre || !bundle || !Number.isSafeInteger(bundleOre) ||
      !Number.isSafeInteger(bundle) || limit && Number(limit[1]) < 1
    ) continue;
    const channels: Channel[] = [];
    if (shop.storeInd === true) channels.push("store");
    if (shop.onlineInd === true && !d.isSelfScan) channels.push("online");
    if (!channels.length) continue;
    result.push({
      id: item.id,
      name: d.name,
      brand: d.brand,
      category: item.category?.articleGroupName ?? "",
      ean: item.eans?.map((e) => e.id) ?? [],
      source: beaUrl,
      observedAt,
      packSize: size,
      unit: pack[2]!.toLowerCase().endsWith("g") ? "g" : "ml",
      channels,
      stock: "unknown",
      regularOre: ore(shop.regularPrice) || null,
      validTo: date,
      validFrom: startDate,
      member: item.traits.includes("Stammis"),
      selfScan: d.isSelfScan,
      bundle,
      bundleOre,
      limit: limit ? Number(limit[1]) : null,
      conditions: [...item.traits, item.restriction, d.mechanicInfo].filter(Boolean),
    });
  }
  if (!result.length) throw Error("No usable BEA offers");
  return result;
}
export type ShoppingContext = {
  now: string;
  shoppingDate: string;
  channel: Channel;
  member: boolean;
  selfScan: boolean;
  usedBundles?: number;
};
export async function refreshBea(
  save: (items: Observation[]) => Promise<void>,
  fetchPage: typeof fetch = fetch,
  now?: string | (() => string),
) {
  const items = await fetchOffers(fetchPage, now);
  await save(items);
  return items;
}

async function fetchOffers(fetchPage: typeof fetch, now?: string | (() => string)) {
  const response = await fetchPage(beaUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Error("BEA source unavailable");
  const html = await response.text();
  const observedAt = typeof now === "function" ? now() : now ?? new Date().toISOString();
  return parseBea(html, observedAt);
}

export async function sundayOffers(fetchPage: typeof fetch, clock: () => string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fetchOffers(fetchPage, clock);
    } catch {
      // Only the retailer request is retryable. Database errors must propagate.
    }
  }
  return [];
}

// Use a single pack identity, never a promotional price or an estimate of an estimate.
export function estimateFromHistory(
  history: Observation[],
  now: string,
  channel: Channel,
): Observation | null {
  const rows = history.filter((i) => !i.estimate && i.channels.includes(channel))
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  const latest = rows[0];
  if (!latest || latest.stock === "unavailable" || !latest.ean.length) return null;
  const basis = rows.filter((i) => {
    const age = Date.parse(now) - Date.parse(i.observedAt);
    return age >= 0 && age <= 30 * 86400000 && i.regularOre && i.stock !== "unavailable" &&
      i.packSize === latest.packSize && i.unit === latest.unit &&
      i.ean.join() === latest.ean.join();
  }).map((i) => ({
    observedAt: i.observedAt,
    regularOre: i.regularOre!,
    source: i.source,
    indirect: i.indirect,
  }));
  if (!basis.length) return null;
  return {
    ...latest,
    observedAt: now,
    channels: [channel],
    stock: "unknown",
    estimate: true,
    basis,
    regularOre: Math.ceil(Math.max(...basis.map((b) => b.regularOre)) * 11 / 10),
    conditions: ["Highest verified pack price + 10%"],
  };
}
export function currentPack(
  staple: Observation,
  offers: Observation[],
  ctx: ShoppingContext,
  history: Observation[] = [],
) {
  if (staple.stock === "unavailable") return null;
  const matched = offers.filter((o) =>
    o.ean.length === 1 && staple.ean.length === 1 && o.ean[0] === staple.ean[0] &&
    o.unit === staple.unit && o.packSize === staple.packSize && o.channels.includes(ctx.channel) &&
    o.validTo >= ctx.shoppingDate && (!o.member || ctx.member) && (!o.selfScan || ctx.selfScan) &&
    pricePacks(o, o.bundle, ctx)?.bundles === 1
  );
  const promo = matched.length === 1 ? matched[0] : undefined;
  if (promo?.regularOre) return promo;
  const regular = [staple, ...history].filter((row) =>
    row.ean.length === 1 && row.ean[0] === staple.ean[0] && row.unit === staple.unit &&
    row.packSize === staple.packSize && !row.estimate && !row.fallback &&
    row.channels.includes(ctx.channel) &&
    Date.parse(row.observedAt) <= Date.parse(ctx.now)
  ).sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  const latest = regular[0];
  if (latest?.stock === "unavailable") return null;
  const direct = regular.filter((row) => !row.indirect && !isMatkollen(row.source));
  const fresh = direct.find((row) => pricePacks({ ...row, validTo: "" }, 1, ctx));
  const price = fresh
    ? { ...fresh, validTo: "", validFrom: undefined }
    : estimateFromHistory(direct, ctx.now, ctx.channel) ??
      estimateFromHistory(regular, ctx.now, ctx.channel);
  if (!promo) return price;
  if (!price?.regularOre) return promo;
  return {
    ...promo,
    regularOre: price.regularOre,
    basis: price.basis,
    fallback: {
      observedAt: price.observedAt,
      source: price.source,
      regularOre: price.regularOre,
      estimate: !!price.estimate,
    },
  };
}
function validDate(date: string) {
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
export function pricePacks(item: Observation, count: number, ctx: ShoppingContext) {
  const age = Date.parse(ctx.now) - Date.parse(item.observedAt);
  if (
    !Number.isSafeInteger(count) || count <= 0 || !(age >= 0 && age <= 86400000) ||
    (item.indirect || isMatkollen(item.source)) && !item.estimate ||
    !item.channels.includes(ctx.channel) || item.stock === "unavailable"
  ) return null;
  if (
    !validDate(ctx.shoppingDate) || !Number.isSafeInteger(ctx.usedBundles ?? 0) ||
    (ctx.usedBundles ?? 0) < 0
  ) return null;
  const eligible = !item.estimate && ctx.shoppingDate <= item.validTo &&
    (!item.validFrom || ctx.shoppingDate >= item.validFrom) &&
    (!item.member || ctx.member) && (!item.selfScan || ctx.selfScan);
  const max = item.limit === null ? Infinity : Math.max(0, item.limit - (ctx.usedBundles ?? 0));
  const bundles = eligible ? Math.min(max, Math.floor(count / item.bundle)) : 0;
  const remaining = count - bundles * item.bundle;
  if (remaining && !item.regularOre) return null;
  const total = bundles * item.bundleOre + remaining * (item.regularOre ?? 0);
  if (!Number.isSafeInteger(total) || total <= 0) return null;
  return {
    ore: total,
    bundles,
    estimated: !!item.estimate || !!(remaining && item.fallback?.estimate),
    source: remaining && item.fallback?.estimate ? item.fallback.source : item.source,
    stock: item.stock,
  };
}
