import { rpc } from "../_shared/rpc.ts";
import { drain } from "../telegram/worker.ts";
import { replaceMeal, replaceShopping } from "../_shared/replace.ts";
import { purchaseReview } from "../_shared/receipt.ts";
import { extractReceipt } from "../_shared/gemini.ts";
import { runSchedule } from "../_shared/schedule.ts";
import { proposeSunday } from "../_shared/week-store.ts";
import type { State } from "../_shared/checklist.ts";
async function download(id: string) {
  const base = "https://api.telegram.org/";
  const signal = AbortSignal.timeout(10000);
  const response = await fetch(base + "bot" + token + "/getFile", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ file_id: id }),
    signal,
  });
  const file = (await response.json()).result;
  if (
    !response.ok || !/^[-\w/]+(?:\.\w+)?$/.test(file?.file_path) ||
    file.file_size > 20 * 1024 * 1024
  ) throw Error("Unavailable file");
  const raw = await fetch(base + "file/bot" + token + "/" + file.file_path, {
    signal,
    redirect: "error",
  });
  if (!raw.ok || Number(raw.headers.get("content-length")) > 20 * 1024 * 1024) {
    throw Error("Unavailable file");
  }
  if (!raw.body) throw Error("Unavailable file");
  const reader = raw.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 20 * 1024 * 1024) {
      await reader.cancel();
      throw Error("Oversized upload");
    }
    chunks.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
const secret = Deno.env.get("INTERNAL_JOB_SECRET");
const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
const chat = Number(Deno.env.get("PILOT_CHAT_ID"));
if (!secret || !token || !Number.isSafeInteger(chat) || chat <= 0) {
  throw Error("Missing worker configuration");
}
Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (request.headers.get("x-job-secret") !== secret) return new Response(null, { status: 401 });
  try {
    const send = async (body: Record<string, unknown>) => {
      const result = await fetch(
        "https://api.telegram.org/bot" + token + (body.photo ? "/sendPhoto" : "/sendMessage"),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...body, chat_id: chat }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!result.ok || !(await result.json()).ok) throw Error("Delivery failed");
    };
    const processed = await drain(
      rpc,
      send,
      (state, action) => replaceMeal(chat, state, action),
      async (upload, date, state) => {
        const catalog = await rpc("master_catalog", { p_chat: chat }) as State["catalog"] | null;
        return purchaseReview(upload, date, state, download, (bytes, mime) =>
          extractReceipt(
            Deno.env.get("GEMINI_API_KEY") ?? "",
            Deno.env.get("GEMINI_MODEL") ?? "",
            bytes,
            mime,
            catalog?.map(({ id, name, unit }) => ({ id, name, unit })),
            state?.plan.cart.map((c) => c.id) ?? [],
          ), (d) =>
          rpc("stage_receipt", {
            p_chat: chat,
            p_key: d.key,
            p_date: d.date,
            p_lots: d.lots,
            p_ore: d.foodOre,
          }), catalog ?? undefined);
      },
      async (id) => {
        const result = await fetch(
          "https://api.telegram.org/bot" + token + "/answerCallbackQuery",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ callback_query_id: id }),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!result.ok || !(await result.json()).ok) return;
      },
      (job) => replaceShopping(chat, job),
    );
    const scheduled = await runSchedule(chat, rpc, send, (date) => proposeSunday(chat, date));
    return Response.json({ processed, scheduled });
  } catch {
    return new Response(null, { status: 503 });
  }
});
