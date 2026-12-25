import { operationalLog, retentionCutoff } from "../supabase/functions/_shared/ops.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";

Deno.test("hosted deploy refuses missing credentials without echoing values", () => {
  const issues = validateConfiguration("deploy", {});
  if (
    !issues.includes("SUPABASE_PROJECT_REF: required") || issues.some((x) => x.includes("sbp_"))
  ) {
    throw Error("deploy config");
  }
});
Deno.test("operational logs keep task state and drop personal payloads", () => {
  const line = operationalLog({
    task: "delivery",
    state: "retry",
    queueAgeSec: 61,
    chatId: 101,
    text: "lunch done",
  });
  if (
    !line.includes("delivery") || !line.includes("retry") || line.includes("101") ||
    line.includes("lunch")
  ) {
    throw Error("leaked payload");
  }
});
Deno.test("retention keeps a bounded history window", () => {
  if (retentionCutoff("2026-12-25", 30) !== "2026-11-25") throw Error("cutoff");
});
