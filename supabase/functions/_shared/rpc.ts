export async function rpc(name: string, args: Record<string, unknown> = {}) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw Error("Missing SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Database operation failed");
  const data = await response.text();
  return data ? JSON.parse(data) : null;
}
