type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
type Job = { id?: number; lease?: string; text: string; confirm?: string };
export async function drain(rpc: Rpc, send: (body: Record<string, unknown>) => Promise<void>) {
  const job = await rpc("claim_update") as Job | null;
  if (!job) return false;
  const body: Record<string, unknown> = { text: job.text };
  if (job.confirm) {
    body.reply_markup = {
      inline_keyboard: [[{ text: "Confirm deletion", callback_data: job.confirm }]],
    };
  }
  await send(body);
  if (job.id !== undefined) await rpc("finish_update", { p_id: job.id, p_lease: job.lease });
  return true;
}
