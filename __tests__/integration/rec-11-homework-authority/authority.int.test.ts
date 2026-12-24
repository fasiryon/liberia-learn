import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A", completion: vi.fn() }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: h.completion }));
vi.mock("@/lib/agents/moderation", () => ({ moderateText: async () => ({ verdict: "SAFE" }) }));
vi.mock("@/lib/agents/escalation", () => ({ enqueueEscalation: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => {
  const { prisma } = await import("@/lib/db"); return prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
} }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_11_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec11_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch {}
if (process.env.LL_REC_11_DB_TEST === "1" && !admitted) throw Error("REC-11 requires its own loopback PostgreSQL database/pool2");

describe.skipIf(!admitted)("REC-11 existing homework authority boundary", () => {
  let db: PrismaClient;
  let grade: typeof import("@/lib/ai/homework-grader").HomeworkGrader.gradeSubmission;
  let get: typeof import("@/app/api/homework/[id]/route").GET;
  let serial = 0;
  const feedback = { overallScore: 91, overallFeedback: "Synthetic provisional suggestion", questions: [{ questionIndex: 0, score: 1, maxScore: 1, feedback: "Synthetic feedback" }] };
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    for (const key of ["RECORDS_V2_SYNTHETIC_DEMO_ENABLED", "GAM_SYNTHETIC_DEMO_ENABLED", "DEMO_MODE"]) vi.stubEnv(key, "");
    vi.stubEnv("DEMO_SCHOOL_IDS", "school-demo");
    ({ prisma: db } = await import("@/lib/db"));
    const { HomeworkGrader } = await import("@/lib/ai/homework-grader"); grade = HomeworkGrader.gradeSubmission;
    ({ GET: get } = await import("@/app/api/homework/[id]/route"));
    for (const suffix of ["A", "B", "demo"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: "Synthetic only" } });
      await db.user.create({ data: { id: `teacher-${suffix}`, role: "TEACHER", schoolId: `school-${suffix}`, email: `teacher-${suffix}@example.invalid` } });
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${suffix}`, email: `student-${suffix}@example.invalid` } });
      await db.student.create({ data: { id: `profile-${suffix}`, userId: `student-${suffix}`, currentGrade: suffix === "B" ? 9 : 4 } });
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `teacher-${suffix}`, name: "Synthetic", subject: "MATH", gradeLevel: suffix === "B" ? 9 : 4 } });
    }
  });
  beforeEach(() => { h.actor = "student-A"; h.completion.mockReset().mockResolvedValue({ content: JSON.stringify(feedback) }); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  async function submission(suffix = "A", teacherScore: number | null = null) {
    const homeworkId = `homework-${++serial}`;
    await db.homework.create({ data: { id: homeworkId, classId: `class-${suffix}`, createdById: `teacher-${suffix}`, title: "Synthetic", questions: [{ prompt: "Synthetic item" }] } });
    return db.homeworkSubmission.create({ data: { homeworkId, studentId: `profile-${suffix}`, answers: ["Synthetic response"], teacherScore } });
  }
  const read = (id: string) => get(new Request(`http://localhost/api/homework/${id}`), { params: { id } });
  for (const suffix of ["A", "B"]) it(`Grade ${suffix === "A" ? 4 : 9} AI scoring never creates a human or official result`, async () => {
    const original = await submission(suffix); await grade(original.id);
    expect(await db.homeworkSubmission.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ aiScore: 91, aiReviewed: false, teacherScore: null, teacherNotes: null });
    expect(await db.grade.count()).toBe(0); expect(await db.assessmentAttempt.count()).toBe(0); expect(await db.studentMasteryProfile.count()).toBe(0);
  });
  it("a teacher's zero remains authoritative after AI regeneration", async () => {
    const original = await submission("A", 0); await grade(original.id);
    expect(await db.homeworkSubmission.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ teacherScore: 0, aiScore: 91, aiReviewed: false });
  });
  it("unreviewed AI feedback is withheld by the student API", async () => {
    const original = await submission(); await grade(original.id); const response = await read(original.homeworkId);
    expect(response.status).toBe(200); expect((await response.json()).submission).toMatchObject({ aiScore: null, aiFeedback: null, teacherScore: null, aiReviewed: false });
  });
  it("human review exposes AI feedback without converting it to a teacher score", async () => {
    const original = await submission(); await grade(original.id);
    await db.homeworkSubmission.update({ where: { id: original.id }, data: { aiReviewed: true } });
    const response = await read(original.homeworkId); expect(response.status).toBe(200);
    expect((await response.json()).submission).toMatchObject({ aiScore: 91, aiReviewed: true, teacherScore: null });
    expect(await db.grade.count()).toBe(0);
  });
  it("a foreign-school learner cannot read the result", async () => {
    const original = await submission(); await grade(original.id); h.actor = "student-B";
    expect((await read(original.homeworkId)).status).toBe(404);
  });
  it("FD-2 refuses demo-school AI writes before tasks or provider work and audits refusal", async () => {
    const original = await submission("demo"); const tasks = await db.agentTask.count();
    await expect(grade(original.id)).rejects.toMatchObject({ code: "RECORDS_V2_GOVERNED", status: 409 });
    expect(h.completion).not.toHaveBeenCalled(); expect(await db.agentTask.count()).toBe(tasks);
    expect(await db.homeworkSubmission.findUniqueOrThrow({ where: { id: original.id } })).toEqual(original);
    expect(await db.auditLog.count({ where: { action: "records.legacy_write.refused", schoolId: "school-demo" } })).toBe(1);
  });
  it("FD-2 refusal-audit failure cannot permit grading", async () => {
    const original = await submission("demo");
    await db.$executeRawUnsafe('CREATE FUNCTION rec11_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = \'records.legacy_write.refused\' THEN RAISE EXCEPTION \'synthetic audit refusal\'; END IF; RETURN NEW; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec11_audit_failure BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION rec11_refuse_audit()');
    try { await expect(grade(original.id)).rejects.toMatchObject({ code: "RECORDS_REFUSAL_AUDIT_UNAVAILABLE", status: 503 }); expect(h.completion).not.toHaveBeenCalled(); expect(await db.homeworkSubmission.findUniqueOrThrow({ where: { id: original.id } })).toEqual(original); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec11_audit_failure ON "AuditLog"'); await db.$executeRawUnsafe('DROP FUNCTION rec11_refuse_audit()'); }
  });
  it("misconfigured demo mode fails closed before provider or writes", async () => {
    const original = await submission(); vi.stubEnv("RECORDS_V2_SYNTHETIC_DEMO_ENABLED", "1"); vi.stubEnv("DEMO_SCHOOL_IDS", "");
    try { await expect(grade(original.id)).rejects.toMatchObject({ code: "RECORDS_DEMO_CONFIG_INVALID", status: 503 }); expect(h.completion).not.toHaveBeenCalled(); }
    finally { vi.stubEnv("RECORDS_V2_SYNTHETIC_DEMO_ENABLED", ""); vi.stubEnv("DEMO_SCHOOL_IDS", "school-demo"); }
  });
});
