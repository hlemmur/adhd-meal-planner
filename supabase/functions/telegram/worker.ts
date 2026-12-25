import { deliver, type Message, render, type State } from "../_shared/checklist.ts";
type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
type Job = {
  id?: number;
  lease?: string;
  text: string;
  confirm?: string;
  view?: "today" | "week" | "shopping" | "change" | "proposal" | "replace";
  state?: State;
  day?: number;
  action?: string;
};
export async function drain(
  rpc: Rpc,
  send: (body: Record<string, unknown>) => Promise<void>,
  replace?: (state: State, action: string) => Promise<Message[]>,
) {
  const job = await rpc("claim_update") as Job | null;
  if (!job) return false;
  const body: Record<string, unknown> = { text: job.text };
  if (job.confirm) {
    body.reply_markup = {
      inline_keyboard: [[{ text: "Confirm deletion", callback_data: job.confirm }]],
    };
  }
  if (job.view === "replace" && job.state && job.action && replace) {
    await deliver(await replace(job.state, job.action), (message) => send(message));
  } else if (job.view && job.state) {
    await deliver(render(job.state, job.view, job.day), (message: Message) => send(message));
  } else await send(body);
  if (job.id !== undefined) await rpc("finish_update", { p_id: job.id, p_lease: job.lease });
  return true;
}
