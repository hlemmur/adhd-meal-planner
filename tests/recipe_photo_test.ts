import { render } from "../supabase/functions/_shared/checklist.ts";
import { sendTelegram } from "../supabase/functions/telegram-worker/send.ts";
import { weeklyProfiles } from "../evals/cases.ts";
import { chooseWeek } from "../supabase/functions/_shared/week.ts";
import { generateConceptWeek } from "../supabase/functions/_shared/layout.ts";
import { shoppingSubstitution } from "../supabase/functions/_shared/shopping.ts";

const entry = weeklyProfiles[0]!;
const plan = chooseWeek(entry, [entry.days]);
const state = { version: 3, checked: [], catalog: entry.catalog, plan };

Deno.test("a concept without a serving photo is repaired before prose or refused", async () => {
  const input = structuredClone(entry);
  const rice = input.catalog.find((p) => p.id === "rice")!;
  input.catalog.push({ ...rice, id: "sorghum", name: "Sorghum" });
  const concepts = plan.meals.flat().map((meal, index) => ({
    ...meal,
    index,
    method: "stir fry",
    style: "bowl",
    flavour: "citrus",
    texture: "crisp",
    ingredients: meal.ingredients.map((item, i) => ({
      ...item,
      role: ["base", "main", "vegetable", "pantry"][i],
    })),
  }));
  const drafts = structuredClone(concepts);
  drafts[0]!.ingredients[0]!.id = "sorghum";
  for (const fix of [false, true]) {
    let repairs = 0;
    let prose = 0;
    const result = await generateConceptWeek(input, (prompt) => {
      const request = JSON.parse(prompt);
      if (request.repair) {
        repairs++;
        if (
          request.concepts.length !== 1 || request.concepts[0].index !== 0 ||
          !request.repair.conflicts[0].missingPhoto || !request.photoIngredients.includes("rice")
        ) throw Error("missing photo constraints");
        return Promise.resolve(JSON.stringify([fix ? concepts[0] : drafts[0]]));
      }
      if (request.concepts) return Promise.resolve(JSON.stringify(drafts));
      prose++;
      return Promise.resolve(JSON.stringify(request.weeklyRecipes.map(
        (meal: { index: number; ingredients: { name: string }[] }) => ({
          index: meal.index,
          title: "Meal " + meal.index,
          cuisine: "home",
          equipment: [],
          steps: [{ text: "Prep", heat: "off", minutes: 1 }, {
            text: "Cook " + meal.ingredients.map((i) => i.name).join(" "),
            heat: "low",
            minutes: 5,
          }, { text: "Serve", heat: "off", minutes: 1 }],
        }),
      )));
    });
    if (
      fix
        ? result.status !== "ready" || repairs !== 1 || prose !== 1
        : result.status !== "failed" || repairs !== 2 || prose !== 0
    ) throw Error("uncovered meal reached recipe writing");
  }
});

Deno.test("shopping swaps cannot remove the only photo match", () => {
  const input = structuredClone(entry);
  const rice = input.catalog.find((p) => p.id === "rice")!;
  input.catalog.push({
    ...rice,
    id: "sorghum",
    name: "Sorghum",
    pack: { ...rice.pack!, regularOre: 100 },
  });
  const result = shoppingSubstitution(
    { input, state, date: input.context.shoppingDate },
    "Replace rice with sorghum",
  );
  if (result.change) throw Error("uncovered swap");
});

Deno.test("daily and on-demand recipe cards include local photographs and source credits", async () => {
  const all = plan.meals.flatMap((_, day) => render(state, "today", day));
  if (all.length !== 21) throw Error("recipe count");
  for (const card of all) {
    if (!card.reference || !card.reply_markup || !card.reference.source.startsWith("https://")) {
      throw Error("missing photo");
    }
    const data = await Deno.readFile(
      new URL(
        "../supabase/functions/telegram-worker/photos/" + card.reference.file,
        import.meta.url,
      ),
    );
    if (data[0] !== 255 || data[1] !== 216 || data.length > 500000) throw Error("invalid photo");
  }
  const lunch = render(state, "today", 0, "lunch")[0]!;
  if (lunch.reference?.file !== all[1]!.reference?.file) throw Error("different photo");
  if (render(state, "shopping").some((m) => m.reference)) throw Error("unrelated photo");
});

Deno.test("Telegram receives a real photo, recipe caption and actions in a single request", async () => {
  const card = render(state, "today", 0, "lunch")[0]!;
  let sent = 0;
  await sendTelegram("test", 101, card, (url, init) => {
    sent++;
    const body = init?.body as FormData;
    if (
      !String(url).endsWith("/sendPhoto") || !(body.get("photo") instanceof Blob) ||
      !String(body.get("caption")).includes(card.text!) ||
      !String(body.get("caption")).endsWith(
        "#" + card.reference!.file.replace(".jpg", "") + '">source</a>',
      ) ||
      body.get("parse_mode") !== "HTML" ||
      String(body.get("caption")).includes("Serving reference") ||
      !String(body.get("reply_markup")).includes("done:0:1:3")
    ) throw Error("incomplete Telegram photo");
    return Promise.resolve(Response.json({ ok: true }));
  });
  if (sent !== 1) throw Error("duplicate delivery");
});

Deno.test("saved recipes and substitutions select a new reference using the actual ingredient names", () => {
  const saved = structuredClone(state);
  const recipe = saved.plan.meals[0]![0]!;
  const set = (names: string[]) => {
    saved.catalog = names.map((name, i) => ({ ...entry.catalog[0]!, id: "food-" + i, name }));
    recipe.ingredients = saved.catalog.map(({ id }) => ({ id, amount: 100 }));
    return render(saved, "today", 0, recipe.meal)[0]!.reference?.file;
  };
  if (
    set(["Ris basmati okokt", "Tofu fast", "Broccoli"]) !== "rice-tofu.jpg" ||
    set(["Ris basmati okokt", "Pangasiusmal rå"]) !== "rice-fish.jpg" ||
    set(["Havregryn", "Lättkvarg", "Gurka"]) !== "oats.jpg" ||
    set(["Grain", "Milk"]) !== "oats.jpg"
  ) throw Error("wrong serving reference");
});

Deno.test("a long recipe keeps the photo credit separate and all controls on the text", async () => {
  const card = render(state, "today", 0, "lunch")[0]!;
  card.text = "A".repeat(1100);
  const calls: string[] = [];
  await sendTelegram("test", 101, card, (url, init) => {
    const path = String(url).split("/").at(-1)!;
    calls.push(path);
    if (path === "sendPhoto") {
      const body = init?.body as FormData;
      if (
        body.get("reply_markup") || !String(body.get("caption")).endsWith('">source</a>')
      ) {
        throw Error("incorrect photo caption");
      }
    } else {
      const message = JSON.parse(String(init?.body));
      if (message.text !== card.text || !message.reply_markup) throw Error("lost actions");
    }
    return Promise.resolve(Response.json({ ok: true }));
  });
  if (calls.join() !== "sendPhoto,sendMessage") throw Error("missing recipe");
});

Deno.test("a failed image upload still delivers the complete text and actions", async () => {
  const card = render(state, "today", 0, "lunch")[0]!;
  const calls: string[] = [];
  await sendTelegram("test", 101, card, (url, init) => {
    const path = String(url).split("/").at(-1)!;
    calls.push(path);
    if (path === "sendPhoto") return Promise.resolve(Response.json({ ok: false }, { status: 400 }));
    const body = JSON.parse(String(init?.body));
    if (body.text !== card.text || !body.reply_markup || body.reference) throw Error("lost recipe");
    return Promise.resolve(Response.json({ ok: true }));
  });
  if (calls.join() !== "sendPhoto,sendMessage") throw Error("fallback");
});

Deno.test("photo captions escape recipe text and use one source link", async () => {
  const card = render(state, "today", 0, "lunch")[0]!;
  card.text = "Rice & beans <5 minutes";
  await sendTelegram("test", 101, card, (_url, init) => {
    const form = init?.body as FormData;
    const caption = String(form.get("caption"));
    if (
      !caption.startsWith("Rice &amp; beans &lt;5 minutes") ||
      caption.match(/<a href=/g)?.length !== 1 || !caption.includes(">source</a>")
    ) throw Error("unsafe or verbose caption");
    return Promise.resolve(Response.json({ ok: true }));
  });
});
