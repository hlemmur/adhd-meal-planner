import type { Message } from "../_shared/checklist.ts";

const photos = new Map<string, Blob>();
async function loadPhoto(file: string) {
  const cached = photos.get(file);
  if (cached) return cached;
  const bytes = await Deno.readFile(new URL("./photos/" + file, import.meta.url));
  const photo = new Blob([bytes], { type: "image/jpeg" });
  photos.set(file, photo);
  return photo;
}

export async function sendTelegram(
  token: string,
  chat: number,
  { reference, source, ...body }: Message,
  request: typeof fetch = fetch,
) {
  const send = async (method: string, data: FormData | Record<string, unknown>) => {
    const form = data instanceof FormData;
    const result = await request("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST",
      headers: form ? undefined : { "content-type": "application/json" },
      body: form ? data : JSON.stringify({ ...data, chat_id: chat }),
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok || !(await result.json()).ok) throw Error("Delivery failed");
  };
  if (source || reference) {
    const url = source?.url ??
      "https://github.com/hlemmur/adhd-meal-planner/blob/main/docs/photo-credits.md#" +
        reference!.file.replace(/\.jpg$/, "");
    const credit = '<a href="' + url + '">source</a>';
    const text = body.text ?? "";
    const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const fits = text.length + "\n\nsource".length <= 1024;
    try {
      const caption = fits ? escaped + "\n\n" + credit : credit;
      const actions = fits ? body.reply_markup : undefined;
      if (source) {
        await send("sendPhoto", {
          photo: source.image,
          caption,
          parse_mode: "HTML",
          reply_markup: actions,
        });
      } else {
        const form = new FormData();
        form.set("chat_id", String(chat));
        form.set("photo", await loadPhoto(reference!.file), reference!.file);
        form.set("parse_mode", "HTML");
        form.set("caption", caption);
        if (actions) form.set("reply_markup", JSON.stringify(actions));
        await send("sendPhoto", form);
      }
      if (fits) return;
    } catch {
      if (source) throw Error("Published recipe photo delivery failed");
      // Preserve the text and meal actions even if Telegram rejects the image.
    }
  }
  await send(body.photo ? "sendPhoto" : "sendMessage", body);
}
