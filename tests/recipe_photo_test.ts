import { render } from "../supabase/functions/_shared/checklist.ts";
import { sendTelegram } from "../supabase/functions/telegram-worker/send.ts";
import { weeklyProfiles } from "../evals/cases.ts";
import { chooseWeek } from "../supabase/functions/_shared/week.ts";

const entry = weeklyProfiles[0]!;
const plan = chooseWeek(entry, [entry.days]);
const state = { version: 3, checked: [], catalog: entry.catalog, plan };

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
      !String(body.get("caption")).includes(card.reference!.source) ||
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
        body.get("reply_markup") || !String(body.get("caption")).includes(card.reference!.source)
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
