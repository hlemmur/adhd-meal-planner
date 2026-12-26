import { verifiedPack } from "./bea.ts";
import type { Product } from "./week.ts";

const macros = ["kcal", "protein", "fat", "carbs"] as const;

export function validateCatalog(input: unknown): Product[] {
  if (!Array.isArray(input) || !input.length) throw Error("Catalog required");
  const seen = new Set<string>();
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
      macros.some((key) => typeof per100[key] !== "number" || !Number.isFinite(per100[key])) ||
      !Array.isArray(item.tags) || item.tags.some((tag) => typeof tag !== "string") ||
      item.rotateProtein !== undefined && typeof item.rotateProtein !== "boolean"
    ) {
      throw Error("Unresolved nutrition");
    }
    if (seen.has(item.id)) throw Error("Duplicate catalog item");
    seen.add(item.id);
    if (!item.pack || typeof item.pack !== "object") throw Error("Missing pack price");
    return {
      id: item.id,
      name: item.name,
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
      tags: item.tags as string[],
      pack: verifiedPack(item.pack as Record<string, unknown>),
      proteinGroup: typeof item.proteinGroup === "string" ? item.proteinGroup : undefined,
      rotateProtein: item.rotateProtein as boolean | undefined,
    };
  });
}
