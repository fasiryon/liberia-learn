/** P1-A (owner directive 2026-12-15): a demo seed or repair never reactivates a disabled credential, never restores a
 * revoked session, never grants or restores elevated authority, and refuses conflicting or non-demo identities.
 * The actual cha-demo seed against a disposable IPv4-loopback PostgreSQL. Synthetic emails/passwords only; Upstash is
 * forced off by empty env so no network call is possible. Cases run in order on one database.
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
const MOE_PASSWORD = "p1a-synthetic-moe-password";
const EMAIL = {
  ADMIN: "p1a-admin@example.invalid", TEACHER: "p1a-teacher@example.invalid", STUDENT: "p1a-student@example.invalid",
  GUARDIAN: "p1a-guardian@example.invalid", MOE: "p1a-moe@example.invalid", PLATFORM: "platform.admin@liberialearn.org",
} as const;
const ALL = Object.values(EMAIL);
const REVOKED_AT = new Date("2026-12-15T12:00:00.000Z");

describe.skipIf(!admitted)("P1-A: demo seeds and repairs respect every account state", () => {
  let db: PrismaClient;
  let seed: typeof import("../../../prisma/seeds/cha-demo");
  let revocation: typeof import("@/lib/auth/sessionRevocation");
  const row = (email: string) => db.user.findUniqueOrThrow({ where: { email } });
  const snapshot = async () => Object.fromEntries(await Promise.all(ALL.map(async (e) => {
    const u = await row(e); return [e, { hashedPwd: u.hashedPwd, passwordChangedAt: u.passwordChangedAt?.getTime() ?? null,
      role: u.role, schoolId: u.schoolId, isPlatformAdmin: u.isPlatformAdmin }];
  })));
  const activate = async (email: string, password = "stale-not-the-seed-password") =>
    db.user.update({ where: { email }, data: { hashedPwd: await bcrypt.hash(password, 4), passwordChangedAt: new Date() } });

  beforeAll(async () => {
    vi.stubEnv("DEMO_SEED_PASSWORD", SEED_PASSWORD); vi.stubEnv("DEMO_MOE_PASSWORD", MOE_PASSWORD);
    vi.stubEnv("E2E_DEMO_ADMIN_EMAIL", EMAIL.ADMIN); vi.stubEnv("E2E_DEMO_TEACHER_EMAIL", EMAIL.TEACHER);
    vi.stubEnv("E2E_DEMO_STUDENT_EMAIL", EMAIL.STUDENT); vi.stubEnv("E2E_DEMO_GUARDIAN_EMAIL", EMAIL.GUARDIAN);
    vi.stubEnv("E2E_DEMO_MOE_EMAIL", EMAIL.MOE);
    vi.stubEnv("UPSTASH_REDIS_REST_URL", ""); vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    const { PrismaClient } = await import("@prisma/client"); db = new PrismaClient();
    seed = await import("../../../prisma/seeds/cha-demo");
    revocation = await import("@/lib/auth/sessionRevocation");
    await seed.seedChaDemo();
  }, 120_000);
  afterAll(async () => { vi.unstubAllEnvs(); await db?.$disconnect(); });

  it("new accounts are created inside the demo scope with working credentials", async () => {
    for (const e of ALL) expect(await bcrypt.compare(e === EMAIL.MOE ? MOE_PASSWORD : SEED_PASSWORD, (await row(e)).hashedPwd ?? "")).toBe(true);
    expect((await row(EMAIL.PLATFORM)).isPlatformAdmin).toBe(true);
  });

  it("repeated reseed is idempotent: no credential, credential version or authority changes", async () => {
    const before = await snapshot();
    await seed.seedChaDemo();
    expect(await snapshot()).toEqual(before);
  }, 60_000);

  describe("disabled accounts", () => {
    beforeAll(async () => {
      // Revoke every demo account as the auth layer does: disabled marker, credential version moved, authority withdrawn.
      await db.user.updateMany({ where: { email: { in: ALL } }, data: { hashedPwd: DISABLED, passwordChangedAt: REVOKED_AT } });
      await db.user.update({ where: { email: EMAIL.PLATFORM }, data: { isPlatformAdmin: false } });
    });

    it("disable -> full reseed: every role stays disabled with its revocation version, and no authority returns", async () => {
      await seed.seedChaDemo();
      for (const e of ALL) {
        const u = await row(e);
        expect(u.hashedPwd, e).toBe(DISABLED);
        expect(u.passwordChangedAt?.toISOString(), e).toBe(REVOKED_AT.toISOString());
      }
      expect((await row(EMAIL.PLATFORM)).isPlatformAdmin).toBe(false);
    }, 60_000);

    it("revoked session stays revoked: a pre-revocation session fails freshness and the auth lookup finds no live row", async () => {
      const u = await row(EMAIL.TEACHER);
      const preRevocationStamp = REVOKED_AT.getTime() - 60_000;
      expect(revocation.credentialStampOf(u)).not.toBe(preRevocationStamp);
      expect(await db.user.count({ where: { id: u.id, NOT: { hashedPwd: { startsWith: DISABLED } } } })).toBe(0);
    });

    it("disable -> --student-identity-only repair is refused and leaves the student disabled", async () => {
      await expect(seed.seedChaDemo({ studentIdentityOnly: true })).rejects.toThrow(/disabled/i);
      expect((await row(EMAIL.STUDENT)).hashedPwd).toBe(DISABLED);
    });

    it("disable -> --student-user-identity-only repair is refused and leaves the student disabled", async () => {
      await expect(seed.seedChaDemo({ studentUserIdentityOnly: true })).rejects.toThrow(/disabled/i);
      expect((await row(EMAIL.STUDENT)).hashedPwd).toBe(DISABLED);
    });

    it("concurrent seed and both repairs never reactivate any disabled account", async () => {
      await Promise.allSettled([seed.seedChaDemo(), seed.seedChaDemo({ studentIdentityOnly: true }),
        seed.seedChaDemo({ studentUserIdentityOnly: true }), seed.seedChaDemo()]);
      for (const e of ALL) expect((await row(e)).hashedPwd, e).toBe(DISABLED);
      expect((await row(EMAIL.PLATFORM)).isPlatformAdmin).toBe(false);
    }, 120_000);
  });

  describe("active accounts after an explicit administrative reactivation", () => {
    beforeAll(async () => {
      for (const e of ALL) await activate(e);
      await db.user.update({ where: { email: EMAIL.PLATFORM }, data: { isPlatformAdmin: true } });
    });

    it("an active non-privileged demo account is reconciled to the configured password and its old sessions end", async () => {
      const before = (await row(EMAIL.TEACHER)).passwordChangedAt!.getTime();
      await seed.seedChaDemo();
      const after = await row(EMAIL.TEACHER);
      expect(await bcrypt.compare(SEED_PASSWORD, after.hashedPwd ?? "")).toBe(true);
      expect(after.passwordChangedAt!.getTime()).toBeGreaterThan(before);
    }, 60_000);

    it("an active privileged account (school admin, MOE, platform admin) is never rewritten by a seed", async () => {
      for (const e of [EMAIL.ADMIN, EMAIL.MOE, EMAIL.PLATFORM]) await activate(e);
      const before = await snapshot();
      await seed.seedChaDemo();
      const after = await snapshot();
      for (const e of [EMAIL.ADMIN, EMAIL.MOE, EMAIL.PLATFORM]) expect(after[e], e).toEqual(before[e]);
    }, 60_000);

    it("a disable racing a reseed always wins", async () => {
      await activate(EMAIL.GUARDIAN);
      await Promise.all([seed.seedChaDemo(),
        db.user.update({ where: { email: EMAIL.GUARDIAN }, data: { hashedPwd: DISABLED, passwordChangedAt: REVOKED_AT } })]);
      expect((await row(EMAIL.GUARDIAN)).hashedPwd).toBe(DISABLED);
      await activate(EMAIL.GUARDIAN);
    }, 60_000);

    it("platform admin whose authority was withdrawn (still active) is refused, never silently re-granted", async () => {
      await db.user.update({ where: { email: EMAIL.PLATFORM }, data: { isPlatformAdmin: false } });
      await expect(seed.seedChaDemo()).rejects.toThrow(/conflict/i);
      expect((await row(EMAIL.PLATFORM)).isPlatformAdmin).toBe(false);
      await db.user.update({ where: { email: EMAIL.PLATFORM }, data: { isPlatformAdmin: true } });
    }, 60_000);

    it("a non-demo identity at a demo email (other school) is refused before any write", async () => {
      await db.school.create({ data: { id: "p1a-other-school", name: "Synthetic Other School" } });
      await db.user.update({ where: { email: EMAIL.TEACHER }, data: { schoolId: "p1a-other-school" } });
      await activate(EMAIL.GUARDIAN);
      const before = await snapshot();
      await expect(seed.seedChaDemo()).rejects.toThrow(/conflict/i);
      expect(await snapshot()).toEqual(before);
    }, 60_000);

    it("a student repair only removes stray authority from the repaired student, never grants it", async () => {
      await db.user.update({ where: { email: EMAIL.TEACHER }, data: { schoolId: "school-cha" } });
      await db.user.update({ where: { email: EMAIL.STUDENT }, data: { isPlatformAdmin: true } });
      await seed.seedChaDemo({ studentUserIdentityOnly: true });
      expect((await row(EMAIL.STUDENT)).isPlatformAdmin).toBe(false);
      expect((await row(EMAIL.STUDENT)).role).toBe("STUDENT");
    });
  });
});
