import {
  purchaseReview,
  readReceipt,
  reviewReceipt,
  typedReceipt,
  type Upload,
} from "../supabase/functions/_shared/receipt.ts";
import { drain } from "../supabase/functions/telegram/worker.ts";
Deno.test("two-page BEA PDF and matching Telegram JPEG pass the upload boundary", async () => {
  const parsed = {
    store: "ICA Kvantum BEA Livsmedel",
    date: "2026-01-04",
    totalOre: 6100,
    discountOre: 500,
    rewardOre: 200,
    lines: [
      { name: "Rice", amount: 1000, unit: "g", ore: 4000, kind: "planned", ingredient: "rice" },
      {
        name: "Tomatoes",
        amount: 500,
        unit: "g",
        ore: 2000,
        kind: "substitution",
        ingredient: "tomato",
      },
      { name: "Lime", ore: 500, kind: "extra", ingredient: "lime" },
      { name: "Bag", ore: 300, kind: "nonfood" },
    ],
  };
  for (
    const [suffix, mime] of [["pdf", "application/pdf"], [
      "jpg",
      "image/jpeg",
    ]] as const
  ) {
    const bytes = await Deno.readFile(
      new URL("./fixtures/receipts/bea." + suffix, import.meta.url),
    );
    const file = { file_id: "sample", mime_type: mime, file_size: bytes.length };
    const result = await readReceipt(file, () => Promise.resolve(bytes), (data, type) => {
      if (data !== bytes || type !== mime) throw Error("upload changed");
      return Promise.resolve(JSON.stringify(parsed));
    });
    const review = reviewReceipt(result, []);
    if (review.foodOre !== 5800 || review.issues.join() !== "Check Lime") {
      throw Error("missing quantity review");
    }
    const corrected = reviewReceipt({
      ...result,
      lines: result.lines.map((l) => l.name === "Lime" ? { ...l, amount: 60, unit: "g" } : l),
    }, []);
    if (corrected.issues.length || corrected.lots.length !== 3) throw Error("incorrect purchase");
  }
});
Deno.test("before a first plan, a receipt uses the imported catalogue and still requires confirmation", async () => {
  const catalog = [{ id: "rice", name: "Rice", unit: "g" }];
  const result = await purchaseReview(
    { photo: [{ file_id: "sample" }] },
    "2026-01-04",
    undefined,
    () => Promise.resolve(new Uint8Array([255, 216])),
    () => Promise.resolve(JSON.stringify(receipt)),
    () => Promise.resolve("pending"),
    catalog,
  );
  if (result.confirm !== "purchase:pending" || result.text.includes("Planned:")) {
    throw Error("first receipt");
  }
});
Deno.test("manual entry and photo require confirmation, unreadable content never stages", async () => {
  const pending = [];
  const stage = () => {
    pending.push(true);
    return Promise.resolve("token");
  };
  const review = (upload: Upload, raw: string) =>
    purchaseReview(
      upload,
      "2026-01-04",
      {
        version: 1,
        checked: [],
        catalog: [{ id: "rice", name: "Rice", unit: "g" }],
        plan: {
          cart: [],
          cartOre: 0,
          remainingOre: 5000,
          spentOre: 0,
          usesMargin: false,
          start: "2026-01-05",
          meals: [],
        },
      },
      () => Promise.resolve(new Uint8Array([255, 216])),
      () => Promise.resolve(raw),
      stage,
    );
  const typed = await review({ text: "bought 500 g rice 25 SEK" }, "");
  const photo = await review({ photo: [{ file_id: "sample" }] }, JSON.stringify(receipt));
  const unclear = await review({ photo: [{ file_id: "sample" }] }, "?");
  const unsupported = await review(
    { photo: [{ file_id: "sample" }] },
    JSON.stringify({ ...receipt, lines: [{ ...receipt.lines[0], unit: "ml" }, receipt.lines[1]] }),
  );
  if (unsupported.confirm) throw Error("wrong unit");
  const oversized = await review(
    { photo: [{ file_id: "sample", file_size: 21000000 }] },
    "",
  );
  if (!oversized.text.includes("20 MB")) throw Error("size guidance");
  if (
    typed.confirm !== "purchase:token" || photo.confirm !== typed.confirm || unclear.confirm ||
    pending.length !== 2
  ) throw Error("review");
  const seen: string[] = [];
  await drain(
    (name) => {
      seen.push(name);
      return Promise.resolve(
        name === "claim_update"
          ? { id: 1, lease: "test", view: "receipt", upload: {}, date: "2026-01-04" }
          : true,
      );
    },
    (body) => {
      if (!JSON.stringify(body).includes("Confirm purchases")) throw Error("button");
      return Promise.resolve();
    },
    undefined,
    () => Promise.resolve(typed),
  );
  if (seen.join() !== "claim_update,save_review,finish_update") throw Error("retry handling");
});
const receipt = {
  store: "ICA BEA",
  date: "2026-01-04",
  totalOre: 3500,
  discountOre: 500,
  rewardOre: 0,
  lines: [
    { name: "Rice", amount: 500, unit: "g", ore: 3000, kind: "planned", ingredient: "rice" },
    { name: "Bag", ore: 1000, kind: "nonfood" },
  ],
};
Deno.test("receipt reconciles discounts and excludes non-food from spending", () => {
  const result = reviewReceipt(receipt, [{ id: "rice", name: "Rice", ore: 2800 }]);
  if (result.foodOre !== 2500 || result.issues.length || result.lots.length !== 1) {
    throw Error("wrong food total");
  }
  if (!reviewReceipt({ ...receipt, totalOre: 1 }, []).issues.length) {
    throw Error("unbalanced receipt");
  }
  if (
    !reviewReceipt({
      ...receipt,
      lines: [{ ...receipt.lines[0]!, amount: undefined }, receipt.lines[1]!],
    }, []).issues.length
  ) throw Error("unclear quantity");
});
Deno.test("typed purchases and equivalent file extractions have a stable identity", async () => {
  const a = typedReceipt("bought 500 g rice 25 SEK", "2026-01-04");
  const b = reviewReceipt({ ...a, store: "ICA Kvantum BEA Livsmedel" }, []);
  if (b.foodOre !== 2500 || !b.key) throw Error("manual purchase");
  const file = { file_id: "sample", mime_type: "application/pdf", file_size: 100 };
  const parsed = await readReceipt(
    file,
    () => Promise.resolve(new TextEncoder().encode("%PDF-1.7")),
    () => Promise.resolve(JSON.stringify(a)),
  );
  if (reviewReceipt(parsed, []).key !== b.key) throw Error("resend");
  for (const change of [{ file_size: 21000000 }, { mime_type: "text/plain" }]) {
    try {
      await readReceipt(
        { ...file, ...change },
        () => Promise.resolve(new Uint8Array()),
        () => Promise.resolve("{}"),
      );
    } catch {
      continue;
    }
    throw Error("unsafe input");
  }
});

Deno.test("verified pack names resolve typed and receipt purchases to one identity", async () => {
  const catalog = [{
    id: "slv:2475",
    name: "Ris basmati okokt",
    unit: "g",
    pack: { name: "Basmati rice", ean: ["1234567890123"] },
  }];
  const keys: string[] = [];
  const review = (upload: Upload, products = catalog) =>
    purchaseReview(
      upload,
      "2026-01-04",
      undefined,
      () => Promise.resolve(new Uint8Array([255, 216])),
      () =>
        Promise.resolve(
          JSON.stringify({
            ...receipt,
            lines: [
              { ...receipt.lines[0], name: "Basmati rice", ingredient: "slv:2475" },
              receipt.lines[1],
            ],
          }),
        ),
      (details) => {
        keys.push(details.key);
        return Promise.resolve("pending");
      },
      products,
    );
  await review({ text: "I bought 500 g of Basmati rice for 25 SEK" });
  await review({ photo: [{ file_id: "sample" }] });
  if (keys.length !== 2 || keys[0] !== keys[1] || !keys[0]!.includes("slv:2475")) {
    throw Error("duplicate purchase");
  }
  const ambiguous = await review({ text: "bought 500 g Basmati rice 25 SEK" }, [...catalog, {
    ...catalog[0]!,
    id: "other",
  }]);
  if (ambiguous.confirm) throw Error("ambiguous identity");
});

Deno.test("unknown receipt items remain pending under the same name as a typed purchase", async () => {
  const keys: string[] = [];
  const review = (upload: Upload) =>
    purchaseReview(
      upload,
      "2026-01-04",
      undefined,
      () => Promise.resolve(new Uint8Array([255, 216])),
      () =>
        Promise.resolve(
          JSON.stringify({
            ...receipt,
            totalOre: 6900,
            discountOre: 0,
            lines: [{
              name: "Cod",
              unit: "g",
              amount: 400,
              ore: 6900,
              kind: "extra",
              ingredient: "",
            }],
          }),
        ),
      (details) => {
        keys.push(details.key);
        return Promise.resolve("pending");
      },
      [],
    );
  const typed = await review({ text: "I bought 400 g of cod for 69 SEK" });
  const file = await review({ photo: [{ file_id: "sample" }] });
  if (!typed.confirm || !file.confirm || keys.length !== 2 || keys[0] !== keys[1]) {
    throw Error("unverified purchase");
  }
});
