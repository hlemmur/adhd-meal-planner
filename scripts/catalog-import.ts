import { validateMasterCatalog } from "../supabase/functions/_shared/catalog.ts";
import { rpc } from "../supabase/functions/_shared/rpc.ts";
try {
  const catalog = validateMasterCatalog(JSON.parse(await Deno.readTextFile(".catalog.json")));
  const chat = Number(Deno.env.get("PILOT_CHAT_ID"));
  if (!Number.isSafeInteger(chat) || chat <= 0) throw Error("PILOT_CHAT_ID");
  await rpc("save_catalog", { p_chat: chat, p_catalog: catalog });
  console.log("Planning catalog saved:", catalog.length);
} catch {
  console.error("Check .catalog.json and private database configuration.");
  Deno.exit(1);
}
