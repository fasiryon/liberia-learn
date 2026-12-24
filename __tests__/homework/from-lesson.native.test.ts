/**
 * Two people close one lesson at the same time, on a real PostgreSQL with one connection for the app.
 * Runs only with LL_LESSON_HOMEWORK_DB_TEST=1 and an empty throwaway loopback database. It makes just the tables it needs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

const user = vi.hoisted(() => ({ id: "ann", role: "TEACHER", schoolId: "s-1" }));
vi.mock("@/lib/auth", () => ({ requireRole: async () => user }));
let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_LESSON_HOMEWORK_DB_TEST === "1" && url.hostname === "127.0.0.1" && /lesson_homework_test/.test(url.pathname) && url.searchParams.get("connection_limit") === "1";
} catch { /* No throwaway database. */ }
if (process.env.LL_LESSON_HOMEWORK_DB_TEST === "1" && !admitted) throw new Error("A throwaway loopback database with connection_limit=1 is required");

describe.skipIf(!admitted)("one homework from one lesson, real database", () => {
  let db: PrismaClient, other: PrismaClient, POST: typeof import("@/app/api/teacher/schedule/[id]/homework/route").POST;
  const dueOn = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const give = async () => { const res = await POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ dueOn }) }), { params: { id: "sw-1" } }); return { status: res.status, body: await res.json() }; };
  const count = async () => Number((await other.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "Homework"`)[0].n);

  beforeAll(async () => {
    ({ prisma: db } = await import("@/lib/db")); ({ POST } = await import("@/app/api/teacher/schedule/[id]/homework/route"));
    other = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
    for (const sql of [
      `CREATE TABLE "Class" (id text PRIMARY KEY, "schoolId" text NOT NULL, "teacherId" text, name text NOT NULL)`,
      `CREATE TABLE "TeacherAssignment" (id text PRIMARY KEY, "schoolId" text, "teacherId" text, "classId" text, subject text)`,
      `CREATE TABLE "CurriculumContent" (id text PRIMARY KEY, "contentId" text UNIQUE NOT NULL, title text, payload jsonb NOT NULL, "moeAlignments" jsonb)`,
      `CREATE TABLE "ScheduledWork" (id text PRIMARY KEY, "classId" text NOT NULL, "contentId" text NOT NULL, "scheduledDate" timestamp(3) NOT NULL, "isDelivered" boolean NOT NULL, "bundleId" text, "itemId" text, "startTime" text, "endTime" text)`,
      `CREATE TABLE "Assignment" (id text PRIMARY KEY, "scheduledWorkId" text)`,
      `CREATE TABLE "Homework" (id text PRIMARY KEY, "classId" text NOT NULL REFERENCES "Class"(id), title text NOT NULL, "dueAt" timestamp(3), "createdAt" timestamp(3) NOT NULL DEFAULT now(), questions jsonb,
        "createdById" text NOT NULL, "scheduledWorkId" text, "contentId" text, "moeStandardCodes" text[] DEFAULT '{}', "generationMethod" text)`,
      `CREATE TABLE "AuditLog" (id text PRIMARY KEY, "userId" text, action text NOT NULL, details jsonb, "createdAt" timestamp(3) NOT NULL DEFAULT now(), "ipAddress" text, "resourceId" text, "resourceType" text, "schoolId" text, "traceId" text)`,
      `INSERT INTO "Class" VALUES ('c-1', 's-1', 'ann', 'Grade 4 A')`,
      `INSERT INTO "CurriculumContent" VALUES ('l-1', 'lesson-1', 'Halves', '{"homework":[{"prompt":"Shade one half.","answer":"KEY"}]}', NULL)`,
      `INSERT INTO "ScheduledWork" VALUES ('sw-1', 'c-1', 'lesson-1', now() - interval '1 hour', true, NULL, NULL, '09:30', '10:15')`,
    ]) await other.$executeRawUnsafe(sql);
  });
  beforeEach(async () => { await other.$executeRawUnsafe(`TRUNCATE "Homework", "AuditLog"`); });
  afterAll(async () => { await other?.$disconnect(); await db?.$disconnect(); });

  it("waits for somebody who is closing the same lesson, then gives back their homework", async () => {
    let answer!: ReturnType<typeof give>, settled = false;
    await other.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lesson-homework:sw-1'))`;
      await tx.$executeRaw`INSERT INTO "Homework" (id, "classId", title, "createdById", "scheduledWorkId") VALUES ('first', 'c-1', 'Homework: Halves', 'adm', 'sw-1')`;
      answer = give(); void answer.then(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(settled).toBe(false);
    });
    expect(await answer).toMatchObject({ status: 200, body: { already: true, homework: { id: "first" } } });
    expect(await count()).toBe(1);
  });
  it("many presses at once leave one homework and one audit entry, on one connection", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, give));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(all.map((r) => r.body.homework.id)).size).toBe(1);
    expect(await count()).toBe(1);
    expect(await other.$queryRaw`SELECT action FROM "AuditLog"`).toEqual([{ action: "homework.created_from_lesson" }]);
    expect(JSON.stringify(await other.$queryRaw`SELECT questions FROM "Homework"`)).not.toContain("KEY");
  });
  it("keeps no homework when its audit entry cannot be written", async () => {
    await other.$executeRawUnsafe(`ALTER TABLE "AuditLog" RENAME TO "AuditLogAway"`);
    try { expect((await give()).status).toBe(500); } finally { await other.$executeRawUnsafe(`ALTER TABLE "AuditLogAway" RENAME TO "AuditLog"`); }
    expect(await count()).toBe(0);
  });
});
