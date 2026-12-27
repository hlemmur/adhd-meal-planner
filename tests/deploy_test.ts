import { operationalLog, retentionCutoff } from "../supabase/functions/_shared/ops.ts";
import { validateConfiguration } from "../supabase/functions/_shared/config.ts";
import { backupCommand, writeBackup } from "../scripts/backup.ts";

const allowedImport = /^(?:\.|\/|npm:|jsr:|node:|https?:)/;

Deno.test("scheduled exports target the linked database and keep credentials out of arguments", () => {
  const url =
    "postgresql://postgres.test-ref:synthetic%21@region.pooler.supabase.com:5432/postgres";
  const command = backupCommand(url, "test-ref");
  if (command.args.join(" ").includes("synthetic") || command.password !== "synthetic!") {
    throw Error("unsafe credential handling");
  }
  if (
    !command.args.includes("region.pooler.supabase.com") ||
    !command.args.includes("postgres.test-ref")
  ) {
    throw Error("wrong database");
  }
  for (const invalid of [url.replace("test-ref", "other"), url.replace("5432", "6543")]) {
    let failed = false;
    try {
      backupCommand(invalid, "test-ref");
    } catch {
      failed = true;
    }
    if (!failed) throw Error("accepted unexpected database");
  }
});

Deno.test("private exports restrict access and never overwrite an existing dump", async () => {
  const root = "tests/.backup-test";
  await Deno.mkdir(root);
  try {
    const directory = root + "/private";
    const target = directory + "/pilot.sql";
    await writeBackup(directory, target, new Uint8Array([1]));
    if (Deno.build.os !== "windows") {
      for (const [path, expected] of [[directory, 0o700], [target, 0o600]] as const) {
        if (((await Deno.stat(path)).mode! & 0o777) !== expected) throw Error("unsafe permissions");
      }
    }
    const collision = await writeBackup(directory, target, new Uint8Array([2])).catch((e) => e);
    if (!(collision instanceof Deno.errors.AlreadyExists)) throw Error("overwritten backup");
    if ((await Deno.readFile(target))[0] !== 1) throw Error("changed backup");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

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
