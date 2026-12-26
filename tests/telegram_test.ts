import { webhook } from "../supabase/functions/telegram/handler.ts";
import { drain } from "../supabase/functions/telegram/worker.ts";

const secret = "synthetic-webhook";

Deno.test("worker acknowledges only successful delivery and sends a confirmation button", async () => {
  const job = { id: 1, lease: "test", text: "Confirm?", confirm: "delete:test" };
  let finished = 0;
  const rpc = (name: string) => {
    if (name === "claim_update") return Promise.resolve(job);
    finished++;
    return Promise.resolve(null);
  };
  await drain(rpc, () => Promise.reject(Error("offline"))).catch(() => {});
  if (finished) throw Error("lost job");
  await drain(rpc, (body) => {
    if (!JSON.stringify(body).includes("delete:test")) throw Error("missing confirmation");
    return Promise.resolve();
  });
  if (Number(finished) !== 1) throw Error("expected delivery acknowledgement");
});
Deno.test("worker answers an inline button press before finishing the job", async () => {
  const job = {
    id: 2,
    lease: "callback",
    text: "Week accepted. Open /shopping for your checklist.",
    callback: "cb-1",
  };
  const answered: string[] = [];
  const rpc = (name: string) => {
    if (name === "claim_update") return Promise.resolve(job);
    return Promise.resolve(null);
  };
  await drain(
    rpc,
    () => Promise.resolve(),
    undefined,
    undefined,
    (id: string) => {
      answered.push(id);
      return Promise.resolve();
    },
  );
  if (answered.join() !== "cb-1") throw Error("callback query was not answered");
});
Deno.test("worker finishes a button job even if Telegram already expired the callback", async () => {
  const job = {
    id: 3,
    lease: "expired",
    text: "Inventory approved.",
    callback: "cb-old",
  };
  let finished = 0;
  const rpc = (name: string) => {
    if (name === "claim_update") return Promise.resolve(job);
    finished++;
    return Promise.resolve(null);
  };
  await drain(
    rpc,
    () => Promise.resolve(),
    undefined,
    undefined,
    () => Promise.reject(Error("query is too old")),
  );
  if (finished !== 1) throw Error("expired callback blocked job completion");
});
const message = { chat: { id: 101, type: "private" }, from: { id: 101 }, text: "/start" };
function request(body: unknown, key = secret) {
  return new Request("http://localhost/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": key },
    body: JSON.stringify(body),
  });
}

Deno.test("webhook answers an authorised button press before queueing it", async () => {
  const answered: string[] = [];
  const queued: unknown[] = [];
  const receive = webhook(
    secret,
    101,
    (_id, payload) => {
      queued.push(payload);
      return Promise.resolve();
    },
    (id) => {
      answered.push(id);
      return Promise.resolve();
    },
  );
  const response = await receive(request({
    update_id: 4,
    callback_query: {
      id: "cb-approve",
      data: "approve:0",
      from: { id: 101 },
      message: { chat: { id: 101, type: "private" } },
    },
  }));
  if (response.status !== 200) throw Error("callback was not accepted");
  if (answered.join() !== "cb-approve") throw Error("callback query was not answered immediately");
  if (queued.length !== 1) throw Error("callback was not queued");
});
Deno.test("only the authorised sender can enqueue work and persistence failures are retryable", async () => {
  const receive = webhook(secret, 101, () => Promise.reject(new Error("offline")));
  const update = { update_id: 1, message };
  if ((await receive(request(update, "wrong"))).status !== 401) throw Error("wrong secret");
  if (
    (await receive(request({ ...update, message: { ...message, from: { id: 2 }, document: {} } })))
      .status !== 403
  ) throw Error("foreign upload");
  if ((await receive(request({ message }))).status !== 400) throw Error("missing update ID");
  if (
    (await receive(
      request({ update_id: 2, message: { ...message, text: undefined, photo: "bad" } }),
    )).status !== 400
  ) throw Error("invalid photo");
  if ((await receive(request(update))).status !== 503) throw Error("acknowledged failed write");
});
