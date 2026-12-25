import { verifiedPack } from "../supabase/functions/_shared/bea.ts";
import { rpc } from "../supabase/functions/_shared/rpc.ts";
try {
  const rows = JSON.parse(await Deno.readTextFile(".bea.json"));
  if (!Array.isArray(rows) || !rows.length) throw Error();
  const items = rows.map(verifiedPack);
  await rpc("save_bea", { p_items: items });
  console.log("Imported verified packs:", items.length);
} catch {
  console.error("Check BEA records and database configuration.");
  Deno.exit(1);
}
