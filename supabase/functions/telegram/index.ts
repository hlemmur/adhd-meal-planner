import { rpc } from "../_shared/rpc.ts";
import { webhook } from "./handler.ts";
const chat = Number(Deno.env.get("PILOT_CHAT_ID"));
const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
if (!Number.isSafeInteger(chat) || chat <= 0 || !secret) {
  throw Error("Missing PILOT_CHAT_ID or TELEGRAM_WEBHOOK_SECRET");
}
Deno.serve(webhook(secret, chat, async (id, payload) => {
  await rpc("enqueue_update", { p_id: id, p_chat: chat, p_payload: payload });
}));
