export async function writeBackup(directory: string, target: string, data: Uint8Array) {
  await Deno.mkdir(directory, { recursive: true, mode: 0o700 });
  if (Deno.build.os !== "windows") await Deno.chmod(directory, 0o700);
  await Deno.writeFile(target, data, { mode: 0o600, createNew: true });
}

if (import.meta.main) {
  const url = Deno.env.get("DATABASE_URL");
  if (!url) {
    console.error("DATABASE_URL: required");
    Deno.exit(1);
  }
  const stamp = new Date().toISOString().replaceAll(":", "").slice(0, 17);
  const target = "backups/pilot-" + stamp + ".sql";
  const dump = new Deno.Command("pg_dump", {
    args: ["--no-owner", "--no-acl", url],
    stdout: "piped",
    stderr: "piped",
  });
  const result = await dump.output();
  if (!result.success) {
    console.error("Backup failed");
    Deno.exit(1);
  }
  await writeBackup("backups", target, result.stdout);
  console.log("Wrote private backup");
}
