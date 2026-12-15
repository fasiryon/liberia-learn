/** P1-A (T1 demo Phase A audit 12-15): a demo seed or repair must never restore a deliberately disabled credential.
 * Actual cha-demo seed against a disposable IPv4-loopback PostgreSQL. Synthetic emails and passwords only; nothing mocked
 * except Upstash (forced off by empty env so no network call is possible).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_P1A_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" &&
    /^\/t1_p1a_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1";
} catch { /* No external database. */ }
if (process.env.LL_P1A_DB_TEST === "1" && !admitted) throw Error("P1-A requires its own IPv4 loopback database");

const DISABLED = "!disabled";
const SEED_PASSWORD = "p1a-synthetic-seed-password";
const EMAIL = {
  ADMIN: "p1a-admin@example.invalid", TEACHER: "p1a-teacher@example.invalid", STUDENT: "p1a-student@example.invalid",
  GUARDIAN: "p1a-guardian@example.invalid", MOE: "p1a-moe@example.invalid", PLATFORM: "platform.admin@liberialearn.org",
} as const;

describe.skipIf(!admitted)("P1-A: demo seeds and repairs never restore a disabled credential", () => {
  let db: PrismaClient;
  let seed: typeof import("../../../prisma/seeds/cha-demo");
  const pwd = async (email: string) => (await db.user.findUniqueOrThrow({ where: { email } })).hashedPwd;
  beforeAll(async () => {
    vi.stubEnv("DEMO_SEED_PASSWORD", SEED_PASSWORD);
    vi.stubEnv("DEMO_MOE_PASSWORD", "p1a-synthetic-moe-password");
    vi.stubEnv("E2E_DEMO_ADMIN_EMAIL", EMAIL.ADMIN); vi.stubEnv("E2E_DEMO_TEACHER_EMAIL", EMAIL.TEACHER);
    vi.stubEnv("E2E_DEMO_STUDENT_EMAIL", EMAIL.STUDENT); vi.stubEnv("E2E_DEMO_GUARDIAN_EMAIL", EMAIL.GUARDIAN);
    vi.stubEnv("E2E_DEMO_MOE_EMAIL", EMAIL.MOE);
    vi.stubEnv("UPSTASH_REDIS_REST_URL", ""); vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    const { PrismaClient } = await import("@prisma/client"); db = new PrismaClient();
    seed = await import("../../../prisma/seeds/cha-demo");
    await seed.seedChaDemo();
    for (const email of Object.values(EMAIL)) expect(await pwd(email)).toMatch(/^\$2[aby]\$/);
    // Revoke every demo account, as the auth layer does; the platform admin's authority is also withdrawn.
    await db.user.updateMany({ where: { email: { in: Object.values(EMAIL) } }, data: { hashedPwd: DISABLED } });
    await db.user.update({ where: { email: EMAIL.PLATFORM }, data: { isPlatformAdmin: false } });
    await seed.seedChaDemo();
  }, 120_000);
  afterAll(async () => { vi.unstubAllEnvs(); await db?.$disconnect(); });

  for (const role of ["ADMIN", "TEACHER", "STUDENT", "GUARDIAN", "MOE", "PLATFORM"] as const) {
    it(`full reseed leaves the disabled ${role} credential disabled`, async () => {
      expect(await pwd(EMAIL[role])).toBe(DISABLED);
    });
  }

  it("full reseed does not re-grant platform-admin authority to a disabled account", async () => {
    expect((await db.user.findUniqueOrThrow({ where: { email: EMAIL.PLATFORM } })).isPlatformAdmin).toBe(false);
  });

  it("--student-identity-only repair refuses a disabled student and leaves it disabled", async () => {
    await expect(seed.seedChaDemo({ studentIdentityOnly: true })).rejects.toThrow(/disabled/i);
    expect(await pwd(EMAIL.STUDENT)).toBe(DISABLED);
  });

  it("--student-user-identity-only repair refuses a disabled student and leaves it disabled", async () => {
    await expect(seed.seedChaDemo({ studentUserIdentityOnly: true })).rejects.toThrow(/disabled/i);
    expect(await pwd(EMAIL.STUDENT)).toBe(DISABLED);
  });

  it("control: an ACTIVE (not disabled) demo account still gets the configured password on reseed", async () => {
    await db.user.update({ where: { email: EMAIL.TEACHER }, data: { hashedPwd: await bcrypt.hash("stale", 4) } });
    await seed.seedChaDemo();
    expect(await bcrypt.compare(SEED_PASSWORD, (await pwd(EMAIL.TEACHER)) ?? "")).toBe(true);
    expect(await pwd(EMAIL.ADMIN)).toBe(DISABLED);
  }, 60_000);
});
