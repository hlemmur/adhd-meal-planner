import { rpc } from "../_shared/rpc.ts";
import { drain } from "../telegram/worker.ts";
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
    const processed = await drain(rpc, async (body) => {
      const result = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, chat_id: chat }),
        signal: AbortSignal.timeout(10000),
      });
      if (!result.ok || !(await result.json()).ok) throw Error("Delivery failed");
    });
    return Response.json({ processed });
  } catch {
    return new Response(null, { status: 503 });
  }
});
