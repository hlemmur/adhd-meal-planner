import { rpc } from "../_shared/rpc.ts";
import { webhook } from "./handler.ts";
const chat = Number(Deno.env.get("PILOT_CHAT_ID"));
const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const token = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
if (!Number.isSafeInteger(chat) || chat <= 0 || !secret || !token) {
  throw Error("Missing PILOT_CHAT_ID, TELEGRAM_WEBHOOK_SECRET or TELEGRAM_BOT_TOKEN");
}
Deno.serve(webhook(secret, chat, async (id, payload) => {
  await rpc("enqueue_update", { p_id: id, p_chat: chat, p_payload: payload });
}, async (id) => {
  const result = await fetch(
    "https://api.telegram.org/bot" + token + "/answerCallbackQuery",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ callback_query_id: id }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!result.ok || !(await result.json()).ok) throw Error("Callback answer failed");
}));
