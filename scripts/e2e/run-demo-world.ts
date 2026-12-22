/** Two-school demo world browser suite (owner 2026-12-15, deliverable H). Same contract as run-ab-day.ts: the
 * disposable synthetic database guard, credentials generated per run and passed only through the environment,
 * child output redacted, no credential files. Seeds twice (idempotence is asserted in the browser suite).
 *
 * TWO PHASES (owner decision 2026-12-16, two-step authentication):
 *   1. e2e/demo-world.spec.ts with privileged MFA enforcement OFF and no managed identity provider. Its privileged
 *      password sign-ins are LIMITED EVIDENCE: never readiness under enforced two-step.
 *   2. e2e/demo-world-two-step.spec.ts with PRIVILEGED_MFA_ENFORCEMENT_ENABLED=true and AUTH0_ISSUER pointing at the
 *      loopback OIDC test IdP (e2e/support/test-oidc-idp.ts). This proves the APP's enforcement end to end; it does not
 *      prove Auth0's own factor behaviour (needs a real tenant; hosted provisioning is not authorized).
 * Every client secret, control token and password is generated here per run and redacted from all child output.
 */
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createConnection } from "node:net";
import { DEMO_WORLD_PEOPLE, DEMO_WORLD_USERS, requireSyntheticSchoolDayDatabase } from "./demo-world-contract";
import { redactSyntheticSecrets } from "./secret-output";
import { isPrivilegedAccount } from "../../lib/auth/privilegedIdentity";
requireSyntheticSchoolDayDatabase(process.env);
const secret = () => randomBytes(24).toString("base64url");
const passwords = Object.fromEntries(Object.keys(DEMO_WORLD_USERS).map((key) => [key, secret()]));

// Phase 2: the managed-identity test tenant. A per-run disposable privileged account is the revocation target, so the
// fixed demo accounts are never permanently disabled (P1-A: a disabled account is never restored by reseeding).
const IDP_PORT = 3199, suffix = randomBytes(6).toString("hex");
const disposable = { key: "disposable", id: `demo-world-mfa-disposable-${suffix}`, email: `demo-mfa-disposable-${suffix}@example.invalid` };
const extraPasswords = { disposable: secret() };
const idpUsers = [...DEMO_WORLD_PEOPLE.filter((p) => isPrivilegedAccount({ role: p.role, isPlatformAdmin: p.isPlatformAdmin }))
  .map((p) => ({ key: p.key, ...DEMO_WORLD_USERS[p.key] })), disposable];
const phase2Secrets = { AUTH0_CLIENT_ID: secret(), AUTH0_CLIENT_SECRET: secret(), AUTH0_M2M_CLIENT_ID: secret(), AUTH0_M2M_CLIENT_SECRET: secret(),
  TEST_IDP_CONTROL_TOKEN: secret() };
const redact = (text: string) => redactSyntheticSecrets(text, [...Object.values(passwords), ...Object.values(extraPasswords), ...Object.values(phase2Secrets)]);

// CoS 12-22 option A: the demo run's ORIGIN is http://localhost:3100 (the server still binds 127.0.0.1). Next 14.2.35's
// middleware adapter rewrites a loopback IP in a redirect Location to "localhost" (next-url.js parseURL), so on a
// 127.0.0.1 origin every middleware redirect left the configured origin. A hosted origin is not rewritten; that, and
// the rewrite itself, are pinned by __tests__/security/next-loopback-redirect-rewrite.test.ts. The IdP moves with the
// app so both stay same-site. Only this run changes: the school-day suite keeps http://127.0.0.1:3100.
const APP_ORIGIN = "http://localhost:3100";
const base = { ...process.env, DEBUG: "", PWDEBUG: "", SYNTHETIC_PREVIEW_SEED: "0", DEMO_WORLD_SYNTHETIC_PASSWORDS: JSON.stringify(passwords),
  PLAYWRIGHT_BASE_URL: APP_ORIGIN, NEXTAUTH_URL: APP_ORIGIN };
for (const k of ["AUTH0_ISSUER", "AUTH0_CLIENT_ID", "AUTH0_CLIENT_SECRET", "AUTH0_M2M_CLIENT_ID", "AUTH0_M2M_CLIENT_SECRET", "PRIVILEGED_MFA_ENFORCEMENT_ENABLED"])
  delete (base as Record<string, unknown>)[k]; // phase 1 must not inherit a managed provider or enforcement from the caller
const phase2 = { ...base, ...phase2Secrets, AUTH0_ISSUER: `http://localhost:${IDP_PORT}`, PRIVILEGED_MFA_ENFORCEMENT_ENABLED: "true",
  PRIVILEGED_STEP_UP_MAX_AGE_SECONDS: "60", TEST_IDP_USERS: JSON.stringify(idpUsers), TEST_IDP_EXTRA_PASSWORDS: JSON.stringify(extraPasswords),
  TEST_IDP_DISPOSABLE: JSON.stringify(disposable) };

function run(argv: string[], env: NodeJS.ProcessEnv): number {
  const result = spawnSync(process.execPath, ["--max-old-space-size=768", ...argv], { env, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (result.stdout) process.stdout.write(redact(result.stdout));
  if (result.stderr) process.stderr.write(redact(result.stderr));
  return result.error ? 1 : result.status ?? 1;
}
const portFree = (port: number) => new Promise<boolean>((resolve) => {
  const s = createConnection({ host: "127.0.0.1", port }); s.once("connect", () => { s.destroy(); resolve(false); }); s.once("error", () => resolve(true));
});

async function main() {
  for (let i = 0; i < 2; i++) if (run(["--import", "tsx", "scripts/e2e/seed-demo-world.ts"], base) !== 0) process.exit(1);
  process.stdout.write("\n=== PHASE 1: privileged MFA enforcement OFF (LIMITED EVIDENCE for privileged sign-in) ===\n");
  const phase1 = run(["node_modules/@playwright/test/cli.js", "test", "e2e/demo-world.spec.ts", "--project=chromium", ...process.argv.slice(2)], base);

  process.stdout.write("\n=== PHASE 2: privileged MFA ENFORCED against the loopback OIDC test IdP (proves the app's enforcement, not Auth0's) ===\n");
  if (!(await portFree(IDP_PORT))) { process.stderr.write(`REFUSED: test IdP port ${IDP_PORT} in use\n`); process.exit(phase1 || 1); }
  const idp = spawn(process.execPath, ["--max-old-space-size=256", "--import", "tsx", "e2e/support/test-oidc-idp.ts"], { env: phase2, stdio: ["ignore", "pipe", "pipe"] });
  idp.stderr.on("data", (d) => process.stderr.write(redact(String(d))));
  const ready = await new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), 30_000);
    idp.stdout.on("data", (d) => { if (String(d).includes("test-idp ready")) { clearTimeout(t); resolve(true); } });
    idp.once("exit", () => { clearTimeout(t); resolve(false); });
  });
  let phase2Status = 1;
  try {
    if (!ready) process.stderr.write("test IdP did not start\n");
    else phase2Status = run(["node_modules/@playwright/test/cli.js", "test", "e2e/demo-world-two-step.spec.ts", "--project=chromium", ...process.argv.slice(2)], phase2);
  } finally { idp.kill(); }
  process.stdout.write(`\nRESULT phase1=${phase1 === 0 ? "PASS" : "FAIL"} (privileged sign-in LIMITED EVIDENCE) phase2=${phase2Status === 0 ? "PASS" : "FAIL"} (app enforcement vs loopback test IdP)\n`);
  process.stdout.write(`SCOPE origin: ${APP_ORIGIN} (loopback). Redirect-origin results are LOOPBACK ONLY; hosted redirect behaviour is NOT RUN.\n`);
  process.stdout.write("SCOPE phase2: proves the app's enforcement only. NOT PROVEN: brute-force throttling, lockout and the real factor's behaviour (the test IdP has none; they need a real Auth0 tenant).\n");
  process.exit(phase1 || phase2Status);
}
void main();
