import { runSchedule } from "../supabase/functions/_shared/schedule.ts";
const state = {
  version: 3,
  checked: [],
  catalog: [{ id: "rice", name: "Rice", unit: "g" }],
  plan: {
    start: "2026-03-23",
    cart: [],
    cartOre: 0,
    spentOre: 0,
    remainingOre: 10000,
    usesMargin: false,
    meals: [
      ["breakfast", "lunch", "dinner"].map((meal) => ({
        meal,
        title: meal + " bowl",
        minutes: 10,
        nutrition: { kcal: 400, protein: 18 },
        ingredients: [{ id: "rice", amount: 100 }],
        steps: [{ text: "Cook", heat: "low", minutes: 10 }],
      })),
    ],
  },
};
Deno.test("resume a partially delivered morning and link the saved lunch recipe", async () => {
  const sent: string[] = [];
  let cursor = 0;
  let event = "morning";
  const rpc = (name: string, args?: Record<string, unknown>) => {
    if (name === "claim_schedule") {
      return Promise.resolve({ event, slot: event, day: 0, state, lease: "test", cursor });
    }
    if (name === "finish_schedule") cursor = Number(args?.p_cursor ?? 0);
    return Promise.resolve(true);
  };
  const run = () =>
    runSchedule(101, rpc, (body) => {
      if (sent.length === 1 && cursor === 1) throw Error("offline");
      sent.push(JSON.stringify(body));
      return Promise.resolve();
    });
  await run().catch(() => {});
  if (cursor !== 1) throw Error("lost checkpoint");
  sent.push("restart");
  await run();
  if (sent.length !== 4 || !sent[2]!.includes("lunch bowl")) throw Error("duplicate delivery");
  event = "lunch";
  await run();
  if (!sent.at(-1)?.includes("recipe:0:1:3") || !sent.at(-1)?.includes("done:0:1:3")) {
    throw Error("missing recipe link");
  }
});
Deno.test("sunday plans the next week and keeps a deferred proposal retryable", async () => {
  const sent: string[] = [];
  let planned = 0;
  let finished: Record<string, unknown> | undefined;
  const rpc = (name: string, args?: Record<string, unknown>) => {
    if (name === "claim_schedule") {
      return Promise.resolve({
        event: "sunday",
        slot: "sunday",
        day: 0,
        date: "2026-03-29",
        lease: "sun",
        cursor: 0,
        text: "No active plan. Open /week to review your proposal.",
      });
    }
    if (name === "finish_schedule") finished = args;
    return Promise.resolve(true);
  };
  await runSchedule(101, rpc, (body) => {
    sent.push(JSON.stringify(body));
    return Promise.resolve();
  }, () => {
    planned++;
    return Promise.resolve("deferred");
  });
  if (planned !== 1 || finished?.p_more !== true || sent.length) {
    throw Error("deferred sunday");
  }
  await runSchedule(101, rpc, (body) => {
    sent.push(JSON.stringify(body));
    return Promise.resolve();
  }, () => Promise.resolve({ ...state, plan: { ...state.plan, start: "2026-03-30" } }));
  if (!sent.some((row) => row.includes("Use this week") && row.includes("2026-03-30"))) {
    throw Error("missing sunday proposal");
  }
});
Deno.test("thursday inventory keeps approve and adjust on the saved review", async () => {
  const sent: string[] = [];
  const rpc = (name: string) => {
    if (name === "claim_schedule") {
      return Promise.resolve({
        event: "thursday",
        slot: "thursday",
        day: 3,
        date: "2026-03-26",
        lease: "thu",
        cursor: 0,
        text: "Inventory\nfridge\nmilk · 500 ml · check quantity",
        confirm: "approve:4",
        adjust: "adjust",
      });
    }
    return Promise.resolve(true);
  };
  await runSchedule(101, rpc, (body) => {
    sent.push(JSON.stringify(body));
    return Promise.resolve();
  });
  if (
    !sent[0]?.includes("approve:4") || !sent[0]?.includes("adjust") ||
    !sent[0]?.includes("check quantity")
  ) throw Error("inventory review");
});
Deno.test("missing active plans ask for a review instead of a stale reminder", async () => {
  const sent: string[] = [];
  const rpc = (name: string) => {
    if (name === "claim_schedule") {
      return Promise.resolve({
        event: "lunch",
        slot: "lunch",
        day: 0,
        date: "2026-03-23",
        lease: "miss",
        cursor: 0,
        text: "No active plan. Open /week to review your proposal.",
      });
    }
    return Promise.resolve(true);
  };
  await runSchedule(101, rpc, (body) => {
    sent.push(JSON.stringify(body));
    return Promise.resolve();
  });
  if (!sent[0]?.includes("No active plan")) throw Error("stale reminder");
});

Deno.test("a Sunday delay notice never finishes planning and is sent only once", async () => {
  const calls: string[] = [];
  let noticeSent = false;
  const rpc = (name: string, args?: Record<string, unknown>) => {
    if (name === "claim_schedule") {
      return Promise.resolve({
        event: "sunday",
        date: "2026-03-29",
        lease: "sun",
        cursor: 0,
        noticeSent,
      });
    }
    if (name === "finish_schedule") {
      if (args?.p_more !== true || args.p_cursor !== undefined) {
        throw Error("planning marked complete");
      }
      noticeSent = true;
    }
    return Promise.resolve(true);
  };
  const send = (body: { text?: string }) => {
    calls.push(body.text!);
    return Promise.resolve();
  };
  for (let i = 0; i < 2; i++) {
    await runSchedule(101, rpc, send, () => Promise.resolve("Could not plan next week."));
  }
  if (calls.length !== 1 || !calls[0]!.includes("Could not plan")) throw Error("repeated notice");
});

Deno.test("Sunday proposal resumes at a versioned cursor without generating again", async () => {
  let cursor = 0;
  let version = 0;
  let attempts = 0;
  const sent: string[] = [];
  const rpc = (name: string, args?: Record<string, unknown>) => {
    if (name === "claim_schedule") {
      return Promise.resolve({ event: "sunday", date: "2026-03-29", lease: "sun", cursor, state });
    }
    if (name === "finish_schedule" && args?.p_cursor) {
      cursor = Number(args.p_cursor);
      version = Number(args.p_version);
    }
    return Promise.resolve(true);
  };
  const run = () =>
    runSchedule(101, rpc, (body) => {
      if (++attempts === 2) throw Error("offline");
      sent.push(body.text!);
      return Promise.resolve();
    }, () => Promise.reject(Error("replanned")));
  await run().catch(() => {});
  if (cursor !== 1 || version !== 3) throw Error("missing version");
  await run();
  if (sent.length !== 2 || !sent[1]!.includes("Shopping list")) throw Error("replayed proposal");
});
