import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

// The one writer for homework text (online and offline sync) against a real database, with the app's one connection (FD-1).
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_HOMEWORK_WRITER_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/homework_writer_[a-z0-9]+_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1"; } catch { /* Local only. */ }
if (process.env.LL_HOMEWORK_WRITER_DB_TEST === "1" && !admitted) throw Error("Homework writer races require their own loopback database and connection_limit=1");

const HOUR = 3_600_000;
const user = { id: "student-A", schoolId: "school-A" };
const key = { assignmentId: "assignment", studentId: "profile-A" };

describe.skipIf(!admitted)("homework writer races on native PostgreSQL", () => {
  let db: PrismaClient;
  /** Another server: it has its own connection and holds the row while the student's write waits. */
  let other: PrismaClient;
  let record: typeof import("@/lib/assignments/recordSubmission").recordStudentSubmission;

  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db"));
    ({ recordStudentSubmission: record } = await import("@/lib/assignments/recordSubmission"));
    other = new PrismaClient();
    await db.school.create({ data: { id: "school-A", name: "Synthetic A" } });
    await db.user.create({ data: { id: "teacher-A", role: "TEACHER", schoolId: "school-A", email: "teacher-A@example.invalid" } });
    await db.class.create({ data: { id: "class-A", schoolId: "school-A", teacherId: "teacher-A", name: "Synthetic", subject: "MATH" } });
    await db.user.create({ data: { id: "student-A", role: "STUDENT", schoolId: "school-A", email: "student-A@example.invalid" } });
    await db.student.create({ data: { id: "profile-A", userId: "student-A", currentGrade: 4 } });
    await db.enrollment.create({ data: { studentId: "profile-A", classId: "class-A" } });
    await db.assignment.create({ data: { id: "assignment", classId: "class-A", title: "Synthetic" } });
  }, 60_000);
  // The app refuses to delete audit entries, so each test counts from where it started.
  let auditedBefore = 0;
  const allAudited = () => db.auditLog.count({ where: { action: "assignment.submitted" } });
  const audited = async () => (await allAudited()) - auditedBefore;
  beforeEach(async () => { await db.assignmentSubmission.deleteMany(); auditedBefore = await allAudited(); });
  afterAll(async () => { await other?.$disconnect(); await db?.$disconnect(); vi.unstubAllGlobals(); });

  const write = (content: string, writtenAt?: Date) => record({ user, assignmentId: "assignment", studentId: "profile-A", currentGrade: 4, content, writtenAt });
  const stored = () => db.assignmentSubmission.findUniqueOrThrow({ where: { assignmentId_studentId: key } });
  const start = (turnedInAt: Date) => db.assignmentSubmission.create({ data: { ...key, content: "Original work", turnedInAt } });

  /** `change` runs first and holds the row; `late` starts, is seen waiting for the lock, and then goes on. */
  async function whileWaiting<T>(change: (tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]) => Promise<unknown>, late: () => Promise<T>): Promise<T> {
    let pending: Promise<T> | undefined;
    try {
      await other.$transaction(async (tx) => {
        await change(tx);
        pending = late();
        pending.catch(() => undefined);
        await vi.waitFor(async () => {
          await tx.$queryRaw`SELECT pg_stat_clear_snapshot() IS NULL AS cleared`;
          const rows = await tx.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock') AS blocked`;
          expect(rows[0].blocked).toBe(true);
        }, { timeout: 3000, interval: 20 });
      }, { timeout: 8000 });
    } catch (error) { await pending?.catch(() => undefined); throw error; }
    return pending!;
  }

  it.each([["online", undefined], ["offline", new Date(Date.now() - HOUR)]] as const)("a grade saved while %s work waits is kept, with the text the teacher graded", async (_name, writtenAt) => {
    const { id } = await start(new Date(Date.now() - 2 * HOUR));
    const result = await whileWaiting(
      (tx) => tx.assignmentSubmission.update({ where: { id }, data: { score: 75, gradedAt: new Date(), gradedBy: "teacher-A", teacherApproved: true } }),
      () => write("Late work", writtenAt),
    );
    expect(result).toMatchObject({ ok: false, refusal: "graded", current: { content: "Original work", score: 75 } });
    expect(await stored()).toMatchObject({ content: "Original work", score: 75, gradedBy: "teacher-A", teacherApproved: true });
    expect(await audited()).toBe(0);
  });

  it("older offline work that waits for newer online work does not replace it", async () => {
    const { id } = await start(new Date(Date.now() - 3 * HOUR));
    const result = await whileWaiting(
      (tx) => tx.assignmentSubmission.update({ where: { id }, data: { content: "Newer online work", turnedInAt: new Date() } }),
      () => write("Older offline work", new Date(Date.now() - HOUR)),
    );
    expect(result).toMatchObject({ ok: false, refusal: "newer" });
    expect((await stored()).content).toBe("Newer online work");
  });

  it("newer online work that waits for older offline work replaces it", async () => {
    const { id } = await start(new Date(Date.now() - 3 * HOUR));
    const result = await whileWaiting(
      (tx) => tx.assignmentSubmission.update({ where: { id }, data: { content: "Older offline work", turnedInAt: new Date(Date.now() - HOUR) } }),
      () => write("Newer online work"),
    );
    expect(result.ok).toBe(true);
    expect((await stored()).content).toBe("Newer online work");
  });

  it("two first submissions at once leave one row, holding the newer work", async () => {
    const result = await whileWaiting(
      (tx) => tx.assignmentSubmission.create({ data: { ...key, content: "Newer online work", turnedInAt: new Date() } }),
      () => write("Older offline work", new Date(Date.now() - HOUR)),
    );
    expect(result).toMatchObject({ ok: false, refusal: "newer" });
    expect(await db.assignmentSubmission.findMany({ select: { content: true } })).toEqual([{ content: "Newer online work" }]);
  });

  it("a refused first submission leaves no row and no audit entry", async () => {
    const result = await record({ user: { id: "student-A", schoolId: "school-B" }, assignmentId: "assignment", studentId: "profile-A", currentGrade: 4, content: "Work" });
    expect(result).toEqual({ ok: false, refusal: "unavailable", current: expect.anything() });
    expect(await db.assignmentSubmission.count()).toBe(0);
    expect(await audited()).toBe(0);
  });

  it("many writes at once on one connection all finish, and each saved one is audited", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => write(`Work ${i}`)));
    const saved = results.filter((r) => r.ok).length;
    expect(saved).toBeGreaterThan(0);
    expect(await db.assignmentSubmission.count()).toBe(1);
    expect(await audited()).toBe(saved);
  });
});
