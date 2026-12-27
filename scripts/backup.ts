export function backupCommand(url: string, ref: string) {
  const db = new URL(url);
  const user = decodeURIComponent(db.username);
  const password = decodeURIComponent(db.password);
  if (
    !["postgres:", "postgresql:"].includes(db.protocol) || !/^[a-z0-9-]+$/.test(ref) ||
    (db.hostname !== `db.${ref}.supabase.co` &&
      !(db.hostname.endsWith(".pooler.supabase.com") && user.endsWith("." + ref))) ||
    !/^[a-zA-Z0-9_.-]+$/.test(user) || !password || /[\r\n]/.test(password) ||
    (db.port && db.port !== "5432") || db.pathname !== "/postgres"
  ) throw Error("Invalid pilot database connection");
  return {
    password,
    args: [
      "--no-owner",
      "--no-acl",
      "--no-password",
      "--schema=public",
      "--schema=pgmq",
      "-h",
      db.hostname,
      "-p",
      "5432",
      "-U",
      user,
      "-d",
      "postgres",
    ],
  };
}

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
  const ref = Deno.env.get("SUPABASE_PROJECT_REF");
  if (!ref || (await Deno.readTextFile("supabase/.temp/project-ref")).trim() !== ref) {
    throw Error("Link the intended pilot project before exporting");
  }
  const { args, password } = backupCommand(url, ref);
  const docker = Deno.args.includes("--docker");
  const dump = new Deno.Command(docker ? "docker" : "pg_dump", {
    args: docker
      ? [
        "run",
        "--rm",
        "--pull=never",
        "-i",
        "--entrypoint",
        "/bin/sh",
        "public.ecr.aws/supabase/postgres:17.11.0.011",
        "-ec",
        'read -r PGPASSWORD; export PGPASSWORD PGSSLMODE=require PGCONNECT_TIMEOUT=15; exec pg_dump "$@"',
        "pg_dump",
        ...args,
      ]
      : args,
    env: docker ? {} : { PGPASSWORD: password, PGSSLMODE: "require", PGCONNECT_TIMEOUT: "15" },
    stdin: docker ? "piped" : "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  if (docker) {
    const writer = dump.stdin.getWriter();
    await writer.write(new TextEncoder().encode(password + "\n"));
    await writer.close();
  }
  const result = await dump.output();
  const text = new TextDecoder().decode(result.stdout);
  if (
    !result.success || !text.includes("PostgreSQL database dump complete") ||
    !text.includes("COPY public.pilot ") || !text.includes("COPY public.week_plans ")
  ) {
    console.error("Backup failed");
    Deno.exit(1);
  }
  await writeBackup("backups", target, result.stdout);
  console.log("Wrote private backup");
}
