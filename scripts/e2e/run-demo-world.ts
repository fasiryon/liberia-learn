/** Two-school demo world browser suite (owner 2026-12-15 deliverable H). Same contract as run-ab-day.ts: the
 * disposable synthetic database guard, credentials generated per run and passed only through the environment,
 * child output redacted, no credential files. Seeds twice (idempotence is asserted in the browser suite). */
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DEMO_WORLD_USERS, requireSyntheticSchoolDayDatabase } from "./demo-world-contract";
import { redactSyntheticSecrets } from "./secret-output";
requireSyntheticSchoolDayDatabase(process.env);
const passwords = Object.fromEntries(Object.keys(DEMO_WORLD_USERS).map((key) => [key, randomBytes(24).toString("base64url")]));
const redact = (text: string) => redactSyntheticSecrets(text, Object.values(passwords));
const env = { ...process.env, DEBUG: "", PWDEBUG: "", SYNTHETIC_PREVIEW_SEED: "0", DEMO_WORLD_SYNTHETIC_PASSWORDS: JSON.stringify(passwords) };
function run(argv: string[]) {
  const result = spawnSync(process.execPath, ["--max-old-space-size=768", ...argv], { env, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (result.stdout) process.stdout.write(redact(result.stdout));
  if (result.stderr) process.stderr.write(redact(result.stderr));
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
run(["--import", "tsx", "scripts/e2e/seed-demo-world.ts"]);
run(["--import", "tsx", "scripts/e2e/seed-demo-world.ts"]);
run(["node_modules/@playwright/test/cli.js", "test", "e2e/demo-world.spec.ts", "--project=chromium", ...process.argv.slice(2)]);
