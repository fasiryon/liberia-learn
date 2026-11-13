import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient, AssignmentSubmission } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A", grading: vi.fn(), aiWritesFinished: [] as number[] }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@/lib/ai/homeworkGrader", () => ({ gradeHomework: h.grading }));
vi.mock("@/lib/assignment-notifications", () => ({ notifyAssignmentSubmitted: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/slo/tracker", () => ({ recordSloEvent: vi.fn() }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_07_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec07_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Local only. */ }
if (process.env.LL_REC_07_DB_TEST === "1" && !admitted) throw Error("REC-07 requires own loopback database/pool2");
describe.skipIf(!admitted)("REC-07 native submission immutability", () => {
  let db: PrismaClient; let original: AssignmentSubmission;
  let submit: typeof import("@/app/api/student/assignments/[id]/submit/route").POST;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ POST: submit } = await import("@/app/api/student/assignments/[id]/submit/route"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: `Synthetic ${suffix}` } });
      await db.user.create({ data: { id: `teacher-${suffix}`, role: "TEACHER", schoolId: `school-${suffix}`, email: `teacher-${suffix}@example.invalid` } });
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `teacher-${suffix}`, name: "Synthetic", subject: "MATH" } });
    }
    for (const [suffix, school] of [["A", "A"], ["B", "B"], ["C", "A"]]) {
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${school}`, email: `student-${suffix}@example.invalid` } });
      await db.student.create({ data: { id: `profile-${suffix}`, userId: `student-${suffix}`, currentGrade: suffix === "A" ? 4 : 9 } });
      if (suffix !== "C") await db.enrollment.create({ data: { studentId: `profile-${suffix}`, classId: `class-${school}` } });
    }
    await db.assignment.create({ data: { id: "assignment", classId: "class-A", title: "Synthetic" } });
    // Instrument completion of real root AI SQL writes, without replacing their
    // arguments/results or any native transaction behavior.
    for (const method of ["update", "updateMany"] as const) {
      const actual = db.assignmentSubmission[method].bind(db.assignmentSubmission);
      vi.spyOn(db.assignmentSubmission, method).mockImplementation((async (args: any) => {
        const result = await actual(args);
        if (typeof args.data.aiGrade === "number") h.aiWritesFinished.push(args.data.aiGrade);
        return result;
      }) as any);
    }
  });
  beforeEach(async () => {
    h.actor = "student-A"; h.aiWritesFinished = []; h.grading.mockReset().mockRejectedValue(Error("Provider disabled in native test"));
    await db.assignmentSubmission.deleteMany();
    original = await db.assignmentSubmission.create({ data: { assignmentId: "assignment", studentId: "profile-A", content: "Original work", turnedInAt: new Date(2001, 0, 1), aiGrade: 85, aiFeedback: "Old proposal", aiRationale: "Old rationale", aiGradedAt: new Date(2001, 0, 1) } });
  });
  afterAll(async () => { vi.restoreAllMocks(); await db?.$disconnect(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const send = (content = "Revised work") => submit(new NextRequest("http://localhost/api/student/assignments/assignment/submit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) }), { params: { id: "assignment" } });
  const saved = () => db.assignmentSubmission.findUniqueOrThrow({ where: { id: original.id } });
  const locks: Partial<Pick<AssignmentSubmission, "score" | "gradedAt" | "gradedBy" | "teacherApproved" | "approvedAt">>[] = [
    { score: 80 }, { score: 0 }, { gradedAt: new Date(2026, 0, 1) }, { gradedBy: "teacher-A" }, { teacherApproved: true }, { approvedAt: new Date(2026, 0, 1) },
  ];
  it.each(locks)("human grade or approval %j prevents content and proposal mutation", async lock => {
    await db.assignmentSubmission.update({ where: { id: original.id }, data: lock }); const before = await saved();
    expect((await send()).status).toBe(409); expect(await saved()).toEqual(before); expect(h.grading).not.toHaveBeenCalled();
    expect(await db.auditLog.count({ where: { action: "assignment.submitted", resourceId: original.id } })).toBe(0);
  });
  it("pending revision clears obsolete AI proposals without creating an official score", async () => {
    expect((await send()).status).toBe(200); expect(await saved()).toMatchObject({ content: "Revised work", score: null, gradedAt: null, teacherApproved: false, aiGrade: null, aiFeedback: null, aiRationale: null, aiGradedAt: null });
    expect(await db.auditLog.count({ where: { action: "assignment.submitted", resourceId: original.id } })).toBe(1);
  });
  it("a first submission remains allowed and durably audited", async () => {
    await db.assignmentSubmission.deleteMany(); const response = await send(); expect(response.status).toBe(200);
    const row = await db.assignmentSubmission.findFirstOrThrow(); expect(row).toMatchObject({ studentId: "profile-A", content: "Revised work", score: null });
    expect(await db.auditLog.count({ where: { action: "assignment.submitted", resourceId: row.id } })).toBe(1);
  });
  it.each(["student-B", "student-C"])("foreign or unenrolled learner %s cannot replace the submission", async actor => {
    h.actor = actor; expect((await send()).status).toBe(403); expect(await saved()).toEqual(original); expect(h.grading).not.toHaveBeenCalled();
  });
  it("required audit failure rolls back the content revision", async () => {
    await db.$executeRawUnsafe('CREATE FUNCTION rec07_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = \'assignment.submitted\' THEN RAISE EXCEPTION \'synthetic audit refusal\'; END IF; RETURN NEW; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec07_audit_failure BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION rec07_refuse_audit()');
    try { expect((await send()).status).toBe(500); expect(await saved()).toEqual(original); expect(h.grading).not.toHaveBeenCalled(); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec07_audit_failure ON "AuditLog"'); await db.$executeRawUnsafe('DROP FUNCTION rec07_refuse_audit()'); }
  });
  it("a human mark committed while the student's SQL waits prevents the revision", async () => {
    let pending: ReturnType<typeof send> | undefined;
    let response: Awaited<ReturnType<typeof send>> | undefined;
    try { await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "AssignmentSubmission" WHERE id = ${original.id} FOR UPDATE`;
      pending = send();
      await vi.waitFor(async () => {
        await tx.$queryRaw`SELECT pg_stat_clear_snapshot() IS NULL AS cleared`;
        const rows = await tx.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock') AS blocked`;
        expect(rows[0].blocked).toBe(true);
      }, { timeout: 3000, interval: 20 });
      await tx.assignmentSubmission.update({ where: { id: original.id }, data: { score: 75, gradedAt: new Date(), gradedBy: "teacher-A", teacherApproved: true } });
    }, { timeout: 8000 }); }
    finally { if (pending) response = await pending; }
    expect(response!.status).toBe(409); expect(await saved()).toMatchObject({ content: "Original work", score: 75, teacherApproved: true });
  });
  it("an older AI response cannot replace the newer content's proposal", async () => {
    let release!: (value: { grade: number; feedback: string; rationale: string }) => void;
    h.grading.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValueOnce({ grade: 20, feedback: "Current", rationale: "Current" });
    expect((await send("First revision")).status).toBe(200); expect((await send("Second revision")).status).toBe(200);
    await vi.waitFor(() => expect(h.aiWritesFinished).toContain(20));
    release({ grade: 100, feedback: "Obsolete", rationale: "Obsolete" }); await vi.waitFor(() => expect(h.aiWritesFinished).toContain(100));
    expect(await saved()).toMatchObject({ content: "Second revision", aiGrade: 20, aiFeedback: "Current", score: null });
  });
  it("an in-flight AI response cannot change the proposal after human approval", async () => {
    let release!: (value: { grade: number; feedback: string; rationale: string }) => void;
    h.grading.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })); expect((await send()).status).toBe(200);
    await db.assignmentSubmission.update({ where: { id: original.id }, data: { score: 77, teacherApproved: true, gradedAt: new Date() } });
    release({ grade: 100, feedback: "Obsolete", rationale: "Obsolete" }); await vi.waitFor(() => expect(h.aiWritesFinished).toContain(100));
    expect(await saved()).toMatchObject({ score: 77, teacherApproved: true, aiGrade: null, aiFeedback: null });
  });
  it("FD-2 governed-school submission still persists without invoking the AI provider", async () => {
    vi.stubEnv("DEMO_SCHOOL_IDS", "school-A"); expect((await send()).status).toBe(200); expect(h.grading).not.toHaveBeenCalled(); expect((await saved()).score).toBeNull();
  });
});
