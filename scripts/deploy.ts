import { validateConfiguration } from "../supabase/functions/_shared/config.ts";

if (!Deno.args.includes("--hosted")) {
  console.error("Refusing hosted deploy. Re-run with --hosted after reviewing the target project.");
  Deno.exit(2);
}
const issues = validateConfiguration("deploy", Deno.env.toObject());
if (issues.length) {
  console.error(issues.join("\n"));
  Deno.exit(1);
}
console.log(
  "Hosted deploy is explicit. Apply migrations and functions with the Supabase CLI against the authorised EU free project.",
);
console.log(
  "Do not print secrets. Record only project ref and region after a successful smoke check.",
);
