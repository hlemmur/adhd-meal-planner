import { deliver, type Message, render, type State } from "../_shared/checklist.ts";
import type { Upload } from "../_shared/receipt.ts";
type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
export type ShoppingJob = {
  id: number;
  lease: string;
  date: string;
  action: string;
  state: State;
  reference?: string;
  unavailable?: string[];
};
type Job = {
  id?: number;
  lease?: string;
  text: string;
  confirm?: string;
  adjust?: string;
  slot?: string;
  view?:
    | "today"
    | "week"
    | "shopping"
    | "change"
    | "proposal"
    | "replace"
    | "receipt"
    | "substitution";
  reference?: string;
  unavailable?: string[];
  upload?: Upload;
  date?: string;
  state?: State;
  day?: number;
  action?: string;
  callback?: string;
};
export async function drain(
  rpc: Rpc,
  send: (body: Record<string, unknown>) => Promise<void>,
  replace?: (state: State, action: string) => Promise<Message[]>,
  review?: (
    upload: Upload,
    date: string,
    state?: State,
  ) => Promise<{ text: string; confirm?: string }>,
  answer?: (id: string) => Promise<void>,
  shopping?: (job: ShoppingJob) => Promise<{ text: string }>,
) {
  let job = await rpc("claim_update") as Job | null;
  if (!job) return false;
  if (job.view === "substitution") {
    if (!shopping || !job.state || !job.action || !job.date || !job.lease || job.id === undefined) {
      throw Error("Missing shopping handler");
    }
    const result = await shopping({
      id: job.id,
      lease: job.lease,
      state: job.state,
      date: job.date,
      action: job.action,
      reference: job.reference,
      unavailable: job.unavailable,
    });
    job = { id: job.id, lease: job.lease, ...result };
  }
  if (job.view === "receipt") {
    if (!review || !job.upload || !job.date) throw Error("Missing receipt handler");
    const result = await review(job.upload, job.date, job.state);
    if (!await rpc("save_review", { p_id: job.id, p_lease: job.lease, p_review: result })) {
      return false;
    }
    job = { id: job.id, lease: job.lease, ...result };
  }
  const body = reply(job);
  if (job.callback && answer) await answer(job.callback).catch(() => {});
  if (job.view === "replace" && job.state && job.action && replace) {
    await deliver(await replace(job.state, job.action), (message) => send(message));
  } else if (job.view && job.view !== "receipt" && job.view !== "substitution" && job.state) {
    await deliver(
      render(job.state, job.view, job.day, job.slot),
      (message: Message) => send(message),
    );
  } else await send(body);
  if (job.id !== undefined) await rpc("finish_update", { p_id: job.id, p_lease: job.lease });
  return true;
}
export function reply(job: Pick<Job, "confirm" | "adjust" | "text">): Message {
  const body: Message = { text: job.text };
  if (job.confirm) {
    body.reply_markup = {
      inline_keyboard: [[{
        text: job.confirm.startsWith("purchase:")
          ? "Confirm purchases"
          : job.confirm.startsWith("distinct:")
          ? "Separate purchase"
          : job.confirm.startsWith("reconcile:")
          ? "Add remaining items"
          : job.confirm.startsWith("correct:")
          ? "Correct"
          : job.confirm.startsWith("approve:")
          ? "Approve"
          : "Confirm deletion",
        callback_data: job.confirm,
      }]],
    };
  }
  if (job.adjust) {
    body.reply_markup?.inline_keyboard[0]?.push({ text: "Adjust", callback_data: job.adjust });
  }
  return body;
}
