import {
  currentPack,
  type Observation,
  pricePacks,
  type ShoppingContext,
  verifiedPack,
} from "./bea.ts";
import { allowed } from "./day.ts";
import type { Basis } from "./nutrition.ts";
import type { Product } from "./week.ts";

const macros = ["kcal", "protein", "fat", "carbs"] as const;

export type CatalogIdentity = {
  id: string;
  name: string;
  unit: string;
  pack?: { name: string };
};
export function matchIngredient<T extends CatalogIdentity>(
  catalog: T[],
  name: string,
  id?: string,
) {
  const key = name.trim().toLowerCase();
  return catalog.filter((item) =>
    [item.id, item.name, item.pack?.name].some((value) => value?.trim().toLowerCase() === key) ||
    item.id === id
  );
}

export function validateCatalog(input: unknown): Product[] {
  const catalog = validateMasterCatalog(input);
  if (catalog.some((item) => !item.pack)) throw Error("Missing pack price");
  return catalog;
}

export function validateMasterCatalog(input: unknown): Product[] {
  if (!Array.isArray(input) || !input.length) throw Error("Catalog required");
  const seen = new Set<string>();
  const products = new Set<string>();
  return input.map((row) => {
    const item = row as Record<string, unknown>;
    const per100 = item.per100 as Record<string, unknown> | undefined;
    if (
      typeof item.id !== "string" || !item.id.trim() || typeof item.name !== "string" ||
      !item.name.trim() || (item.source !== "label" && item.source !== "Livsmedelsverket") ||
      typeof item.version !== "string" || !item.version.trim() ||
      (item.basis !== "raw" && item.basis !== "cooked") ||
      (item.unit !== "g" && item.unit !== "ml") || typeof item.url !== "string" ||
      !item.url.startsWith("https://") || !per100 ||
      macros.some((key) =>
        typeof per100[key] !== "number" || !Number.isFinite(per100[key]) || Number(per100[key]) < 0
      ) ||
      !Array.isArray(item.tags) || item.tags.some((tag) =>
        typeof tag !== "string" || !tag.trim()
      ) ||
      item.allergens !== undefined && (!Array.isArray(item.allergens) ||
          item.allergens.some((tag) => typeof tag !== "string" || !tag.trim())) ||
      item.rotateProtein !== undefined && typeof item.rotateProtein !== "boolean"
    ) {
      throw Error("Unresolved nutrition");
    }
    if (seen.has(item.id)) throw Error("Duplicate catalog item");
    seen.add(item.id);
    const pack = item.pack === undefined
      ? undefined
      : verifiedPack(item.pack as Record<string, unknown>);
    const ean = item.ean ?? pack?.ean[0];
    if (
      ean !== undefined && (typeof ean !== "string" || !/^\d{8,14}$/.test(ean) || products.has(ean))
    ) {
      throw Error("Ambiguous product mapping");
    }
    if (pack && (pack.unit !== item.unit || ean !== pack.ean[0])) throw Error("Conflicting pack");
    if (typeof ean === "string") products.add(ean);
    return {
      id: item.id,
      name: item.name,
      ean,
      source: item.source,
      version: item.version,
      basis: item.basis,
      unit: item.unit,
      url: item.url,
      per100: {
        kcal: per100.kcal as number,
        protein: per100.protein as number,
        fat: per100.fat as number,
        carbs: per100.carbs as number,
      },
      tags: [...new Set([...(item.tags as string[]), ...(item.allergens as string[] ?? [])])],
      pack,
      proteinGroup: typeof item.proteinGroup === "string" ? item.proteinGroup : undefined,
      rotateProtein: item.rotateProtein as boolean | undefined,
    };
  });
}

export function resolvePack(
  item: Product,
  offers: Observation[],
  context: ShoppingContext,
  history: Observation[] = [],
) {
  const ean = item.ean ?? item.pack?.ean[0];
  if (!ean) return;
  const candidates = [...offers, ...history].filter((pack) =>
    pack.ean.length === 1 && pack.ean[0] === ean && pack.unit === item.unit &&
    pack.channels.includes(context.channel)
  );
  const sizes = new Set(candidates.map((pack) => pack.packSize));
  if (!item.pack && sizes.size !== 1) return;
  const mapping = item.pack ?? candidates[0];
  if (mapping) return currentPack(mapping, offers, context, history) ?? undefined;
}

export function resolveIngredient(
  need: { id: string; basis: Basis; unit: string; amount: number; usable: number },
  catalog: Product[],
  offers: Observation[] | undefined,
  context: ShoppingContext,
  exclusions: string[] = [],
) {
  if (
    !Number.isFinite(need.amount) || need.amount <= 0 || !Number.isFinite(need.usable) ||
    need.usable < 0
  ) {
    throw Error("Invalid ingredient quantity");
  }
  const matches = catalog.filter((row) =>
    row.id === need.id && row.unit === need.unit && row.basis === need.basis
  );
  const item = matches[0];
  if (!item || matches.length !== 1) return { status: "unresolved", ore: null } as const;
  if (!allowed({ exclusions }, item)) return { status: "excluded", ore: null } as const;
  const missing = Math.max(0, need.amount - need.usable);
  if (!missing) return { status: "stocked", missing, ore: 0, packs: 0 } as const;
  const pack = offers ? resolvePack(item, offers, context) : item.pack;
  const packs = pack ? Math.ceil(missing / pack.packSize) : 0;
  const price = pack && pricePacks(pack, packs, context);
  if (!pack || !price) return { status: "unpriced", missing, ore: null } as const;
  return { status: "priced", missing, packs, pack, ...price } as const;
}
