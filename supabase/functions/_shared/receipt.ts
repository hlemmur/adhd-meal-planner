import type { State } from "./checklist.ts";
import { type CatalogIdentity, matchIngredient } from "./catalog.ts";
export type ReceiptLine = {
  name: string;
  amount?: number;
  unit?: string;
  ore: number;
  kind: string;
  ingredient?: string;
};
export type Receipt = {
  store: string;
  date: string;
  totalOre: number;
  discountOre: number;
  rewardOre: number;
  lines: ReceiptLine[];
};
type FileInfo = { file_id: string; file_size?: number; mime_type?: string };
const limit = 20 * 1024 * 1024;
export async function readReceipt(
  file: FileInfo,
  download: (id: string) => Promise<Uint8Array>,
  extract: (bytes: Uint8Array, mime: string) => Promise<string>,
) {
  const mime = file.mime_type ?? "image/jpeg";
  if (
    !file.file_id || !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(mime) ||
    (file.file_size ?? 0) > limit
  ) throw Error("Unsupported receipt");
  const bytes = await download(file.file_id);
  const head = new TextDecoder().decode(bytes.slice(0, 12));
  const valid = mime === "application/pdf"
    ? head.startsWith("%PDF-")
    : mime === "image/jpeg"
    ? bytes[0] === 255 && bytes[1] === 216
    : mime === "image/png"
    ? bytes[0] === 137 && head.slice(1, 4) === "PNG"
    : head.startsWith("RIFF") && head.endsWith("WEBP");
  if (!valid || bytes.length > limit) throw Error("Invalid receipt file");
  return JSON.parse(await extract(bytes, mime)) as Receipt;
}
export function typedReceipt(text: string, date: string): Receipt {
  const m = text.match(
    /^(?:I )?bought (\d+(?:[.,]\d+)?) (g|ml) (?:of )?([\p{L}\d -]+?) (?:for )?(\d+(?:[.,]\d{1,2})?) SEK$/iu,
  );
  if (!m) throw Error("Use bought 500 g rice 25 SEK");
  const ore = Math.round(Number(m[4]!.replace(",", ".")) * 100);
  return {
    store: "ICA BEA",
    date,
    totalOre: ore,
    discountOre: 0,
    rewardOre: 0,
    lines: [{
      name: m[3]!,
      ingredient: m[3]!.toLowerCase(),
      amount: Number(m[1]!.replace(",", ".")),
      unit: m[2]!.toLowerCase(),
      ore,
      kind: "extra",
    }],
  };
}
export function reviewReceipt(receipt: Receipt, cart: { id: string; name: string; ore: number }[]) {
  const issues: string[] = [];
  if (
    !/^ICA (?:Kvantum )?BEA(?: Livsmedel)?$/i.test(receipt.store) ||
    !/^\d{4}-\d\d-\d\d$/.test(receipt.date)
  ) issues.push("Check store and date");
  if (!Array.isArray(receipt.lines) || !receipt.lines.length || receipt.lines.length > 100) {
    throw Error("Invalid receipt");
  }
  const amounts = [
    receipt.totalOre,
    receipt.discountOre,
    receipt.rewardOre,
    ...receipt.lines.map((l) => l.ore),
  ];
  if (!amounts.every((v) => Number.isSafeInteger(v) && v >= 0)) throw Error("Bad prices");
  const gross = receipt.lines.reduce((n, l) => n + l.ore, 0);
  const discounts = receipt.discountOre + receipt.rewardOre;
  if (gross - discounts !== receipt.totalOre) issues.push("Check total and discounts");
  const lots = [];
  let foodOre = 0;
  for (const [index, line] of receipt.lines.entries()) {
    if (typeof line.name !== "string" || !line.name.trim()) throw Error("Missing name");
    if (line.kind === "nonfood") continue;
    foodOre += line.ore;
    const matches = cart.filter((c) =>
      c.id === line.ingredient || c.name.toLowerCase() === line.name.toLowerCase()
    );
    const ingredient = line.ingredient;
    if (
      !ingredient || matches.length > 1 || !Number.isFinite(line.amount) || line.amount! <= 0 ||
      !["g", "ml"].includes(line.unit ?? "") ||
      !["planned", "substitution", "extra", "treat", "pantry"].includes(line.kind)
    ) issues.push("Check " + line.name);
    lots.push({
      id: String(index),
      ingredient,
      amount: line.amount,
      unit: line.unit,
      location: "unassigned",
      confidence: "confirmed",
      opened: false,
      priority: 0,
    });
  }
  foodOre -= discounts;
  if (foodOre < 0) issues.push("Check discount allocation");
  const key = JSON.stringify([
    receipt.date,
    foodOre,
    lots.map((l) => [l.ingredient, l.amount, l.unit]).sort(),
  ]);
  return { key, foodOre, issues, lots, plannedOre: cart.reduce((n, c) => n + c.ore, 0) };
}
export type Upload = { photo?: FileInfo[]; document?: FileInfo; text?: string };
export async function purchaseReview(
  upload: Upload,
  date: string,
  state: State | undefined,
  download: Parameters<typeof readReceipt>[1],
  extract: Parameters<typeof readReceipt>[2],
  stage: (
    details: { key: string; date: string; lots: unknown[]; foodOre: number },
  ) => Promise<string>,
  catalog: CatalogIdentity[] | undefined = state?.catalog,
): Promise<{ text: string; confirm?: string }> {
  const cart = state?.plan.cart.map((c) => ({ id: c.id, name: c.pack.name, ore: c.ore })) ?? [];
  let receipt: Receipt, review: ReturnType<typeof reviewReceipt>;
  try {
    const file = upload.document ?? upload.photo?.at(-1);
    if (file && (file.file_size ?? 0) > limit) {
      return { text: "Please send a smaller copy, up to 20 MB." };
    }
    if (upload.document && !upload.document.mime_type) throw Error("Missing file type");
    receipt = file
      ? await readReceipt(file, download, extract)
      : typedReceipt(upload.text ?? "", date);
    if (
      !Number.isFinite(Date.parse(receipt.date)) ||
      new Date(receipt.date).toISOString().slice(0, 10) !== receipt.date || receipt.date > date
    ) throw Error("Invalid date");
    for (const line of receipt.lines) {
      if (line.kind === "nonfood") continue;
      const candidates = matchIngredient(catalog ?? [], line.name, line.ingredient);
      if (candidates.length === 1 && candidates[0]!.unit === line.unit) {
        line.ingredient = candidates[0]!.id;
      } else if (candidates.length) {
        line.ingredient = undefined;
      } else {
        // A confirmed purchase may precede verification. Never adopt an unknown model ID.
        line.ingredient = line.name.trim().toLowerCase();
      }
      if (
        line.kind === "planned" && !cart.some((c) => c.id === line.ingredient)
      ) {
        line.kind = "extra";
      }
    }
    review = reviewReceipt(receipt, cart);
  } catch {
    return { text: "Please send a clearer photo, image or PDF, or type bought 500 g rice 25 SEK." };
  }
  if (review.issues.length) {
    return {
      text: review.issues.join("\n").slice(0, 3000) +
        "\nSend a corrected receipt or type the purchase.",
    };
  }
  if (!review.lots.length) return { text: "No food purchases to record." };
  const money = (ore: number) => (ore / 100).toFixed(2) + " SEK";
  const lines = receipt.lines.map((l) =>
    l.name + " · " + l.kind +
    (l.ingredient && l.ingredient !== l.name ? " → " + l.ingredient : "") + " · " +
    (l.amount ? l.amount + " " + l.unit + " · " : "") +
    money(l.ore)
  );
  const text = [
    receipt.store + " · " + receipt.date,
    ...lines,
    "Discounts and rewards: " + money(receipt.discountOre + receipt.rewardOre),
    "Food: " + money(review.foodOre) + (state ? " · Planned: " + money(review.plannedOre) : ""),
    "Receipt total: " + money(receipt.totalOre),
  ].join("\n");
  if (text.length > 4000) return { text: "Please send smaller purchase summaries." };
  const token = await stage({
    key: review.key,
    date: receipt.date,
    lots: review.lots,
    foodOre: review.foodOre,
  });
  return { text, confirm: "purchase:" + token };
}
