import { operationalLog, retentionCutoff } from "../supabase/functions/_shared/ops.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";

const allowedImport = /^(?:\.|\/|npm:|jsr:|node:|https?:)/;

async function functionSources(dir: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory) files.push(...await functionSources(path));
    else if (entry.name.endsWith(".ts")) files.push(path);
  }
  return files;
}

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
Deno.test("hosted function imports use Deno npm or jsr specifiers", async () => {
  const mapped: Record<string, string> = {};
  for (const file of ["deno.json", "supabase/functions/deno.json"]) {
    const config = JSON.parse(await Deno.readTextFile(file)) as {
      imports?: Record<string, string>;
    };
    Object.assign(mapped, config.imports ?? {});
  }
  const bad: string[] = [];
  for (const path of await functionSources("supabase/functions")) {
    const source = await Deno.readTextFile(path);
    for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
      const spec = match[1];
      if (!spec) continue;
      const resolved = mapped[spec] ?? spec;
      if (!allowedImport.test(resolved)) bad.push(`${path}: ${spec}`);
    }
  }
  if (bad.length) throw Error(bad.join("\n"));
});
