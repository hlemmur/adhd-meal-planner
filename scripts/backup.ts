const url = Deno.env.get("DATABASE_URL");
if (!url) {
  console.error("DATABASE_URL: required");
  Deno.exit(1);
}
await Deno.mkdir("backups", { recursive: true });
const stamp = new Date().toISOString().replaceAll(":", "").slice(0, 15);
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
await Deno.writeFile(target, result.stdout);
console.log("Wrote private backup");
