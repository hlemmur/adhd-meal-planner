import { validateProfile } from "../supabase/functions/_shared/profile.ts";
import { rpc } from "../supabase/functions/_shared/rpc.ts";
try {
  const profile = JSON.parse(await Deno.readTextFile(".pilot.json"));
  const errors = validateProfile(profile);
  const chat = Number(Deno.env.get("PILOT_CHAT_ID"));
  if (!Number.isSafeInteger(chat) || chat <= 0) errors.push("PILOT_CHAT_ID");
  if (errors.length) {
    console.error(errors.join("\n"));
    Deno.exit(1);
  }
  await rpc("provision_pilot", { p_chat: chat, p_profile: profile });
  console.log("Pilot profile saved.");
} catch {
  console.error("Check .pilot.json and private database configuration.");
  Deno.exit(1);
}
