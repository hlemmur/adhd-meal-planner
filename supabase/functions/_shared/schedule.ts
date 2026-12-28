import { type Message, render, type State } from "./checklist.ts";
import { reply } from "../telegram/worker.ts";
import { recipeTitle } from "./recipe.ts";
type Job = {
  event: string;
  slot: string;
  day: number;
  date: string;
  lease: string;
  cursor: number;
  noticeSent?: boolean;
  state?: State;
  text: string;
  confirm?: string;
  adjust?: string;
};
type Rpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;
export async function runSchedule(
  chat: number,
  rpc: Rpc,
  send: (message: Message) => Promise<void>,
  plan?: (date: string) => Promise<State | "deferred" | string>,
) {
  const job = await rpc("claim_schedule", { p_chat: chat }) as Job | null;
  if (!job) return false;
  const key = { p_chat: chat, p_lease: job.lease };
  if (job.event === "sunday" && !job.state && plan) {
    const result = await plan(job.date).catch(() => "Planning is delayed. I'll try again.");
    if (typeof result === "string") {
      const notice = result === "deferred" ? "Planning is delayed. I'll try again." : result;
      const shouldNotify = job.noticeSent === false ||
        (job.noticeSent === undefined && result !== "deferred");
      if (shouldNotify && await rpc("schedule_active", key)) await send({ text: notice });
      return await rpc("finish_schedule", { ...key, p_more: true, p_notice: shouldNotify });
    }
    job.state = result;
  }
  const delivery = job.event === "sunday" && job.state
    ? { ...key, p_version: job.state.version }
    : key;
  const messages = scheduledMessages(job);
  for (let i = job.cursor; i < messages.length; i++) {
    if (!await rpc("schedule_active", key)) return false;
    const message = messages[i]!;
    try {
      await send(message);
    } catch (error) {
      if (!message.photo) throw error;
    }
    if (!await rpc("finish_schedule", { ...delivery, p_cursor: i + 1 })) return false;
  }
  return await rpc("finish_schedule", delivery);
}
function scheduledMessages(job: Job): Message[] {
  const { state, event, day, slot } = job;
  if (!state) return [reply(job)];
  if (event === "sunday") return render(state, "proposal");
  if (event === "morning") return render(state, "today", day);
  const index = state.plan.meals[day]?.findIndex((m) => m.meal === slot) ?? -1;
  if (index < 0) return [{ text: "Open /today to check your meals." }];
  const recipe = state.plan.meals[day]![index]!;
  const actions = render(state, "today", day, slot).at(-1)?.reply_markup;
  actions?.inline_keyboard.unshift([{
    text: "Open recipe",
    callback_data: "recipe:" + day + ":" + index + ":" + state.version,
  }]);
  return [{ text: "Time for " + slot + " · " + recipeTitle(recipe), reply_markup: actions }];
}
