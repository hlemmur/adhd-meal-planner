Deno.test("claim_update scopes pause, resume and deletion to the pilot chat", async () => {
  const files: string[] = [];
  for await (const entry of Deno.readDir("supabase/migrations")) {
    if (entry.name.endsWith(".sql")) files.push(entry.name);
  }
  files.sort();
  let source = "";
  for (const name of files) {
    const text = await Deno.readTextFile("supabase/migrations/" + name);
    if (text.includes("function public.claim_update")) source = text;
  }
  const claim = source.slice(source.lastIndexOf("function public.claim_update"));
  if (!claim.includes("update public.pilot set paused=true where chat_id=p.chat_id")) {
    throw Error("pause update is not scoped to the pilot chat");
  }
  if (
    !claim.includes(
      "update public.pilot set paused=false,resume_after=clock_timestamp() where chat_id=p.chat_id and paused",
    )
  ) {
    throw Error("resume update is not scoped to the pilot chat");
  }
  if (!claim.includes("update public.pilot set deletion_token=token where chat_id=p.chat_id")) {
    throw Error("deletion token update is not scoped to the pilot chat");
  }
  if (/update public\.pilot set paused=true;/.test(claim)) {
    throw Error("unscoped pause update");
  }
  if (/update public\.pilot set deletion_token=token;/.test(claim)) {
    throw Error("unscoped deletion token update");
  }
  if (!claim.includes("'callback',callback_id") && !claim.includes("'callback', callback_id")) {
    throw Error("claim_update does not return the Telegram callback id");
  }
});
