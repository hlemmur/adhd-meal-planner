import { refreshBea } from "../_shared/bea.ts";
import { rpc } from "../_shared/rpc.ts";
const secret = Deno.env.get("INTERNAL_JOB_SECRET");
Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!secret || request.headers.get("x-job-secret") !== secret) {
    return new Response(null, { status: 401 });
  }
  try {
    const items = await refreshBea(async (items) => {
      await rpc("save_bea", { p_items: items });
    });
    return Response.json({ count: items.length });
  } catch {
    return new Response(null, { status: 503 });
  }
});
