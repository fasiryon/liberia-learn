import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// One school lesson on 1 river lab: a teacher links the lab, its questions join the lesson's homework, and a pupil's try names the real Student.
const LAB = "mount-coffee-hydropower";
const h = vi.hoisted(() => ({ user: {} as any, open: true, sessions: [] as any[], work: {} as any, enrolled: true, deleted: false, order: [] as string[], saved: [] as any[] }));
vi.mock("@/lib/learner-experience/labExperience", async (original) => ({ ...(await original<object>()), isCertifiedStudentLab: () => h.open }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...(await original<object>()), isVirtualLabsEnabled: () => true }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => { if (!roles.includes(h.user.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return h.user; } }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(), logAuditRequired: vi.fn() }));
vi.mock("@/lib/db", () => {
  const cls = { id: "class-1", name: "Grade 4", subject: "SCIENCE", gradeLevel: 4, schoolId: "school-1", teacherId: "ann", Teacher: null, School: { name: "One" } };
  const db: any = {
    scheduledWork: { findUnique: async ({ where }: any) => (where.id === "work-1" ? { ...h.work, class: cls } : null), update: async ({ data }: any) => Object.assign(h.work, data) },
    class: { findUnique: async () => cls }, teacherAssignment: { findMany: async () => [] },
    enrollment: { findMany: async () => [{ Student: { userId: "user-1" } }, { Student: { userId: "user-2" } }] },
    student: { findUnique: async ({ where }: any) => (where.userId === "user-1" ? { id: "student-1", currentGrade: 4, deletedAt: h.deleted ? new Date() : null, user: { schoolId: "school-1" }, academicEnrollments: [], enrollments: h.enrolled ? [{ Class: cls }] : [] } : null) },
    labSession: {
      findMany: async ({ where }: any) => { h.order.push("look"); return h.sessions.filter((s) => s.labId === where.labId && s.scheduledWorkId === where.scheduledWorkId); },
      createMany: async ({ data }: any) => { h.sessions.push(...data.map((d: any, i: number) => ({ id: `s-${h.sessions.length + i + 1}`, observations: null, aiAnalysis: null, ...d }))); return { count: data.length }; },
      findFirst: async ({ where }: any) => h.sessions.find((s) => s.id === where.id && s.studentId === where.studentId && s.schoolId === where.schoolId) ?? null,
      update: async ({ data }: any) => { h.saved.push(data); return {}; },
    },
    $queryRaw: async () => [], $executeRaw: async () => { h.order.push("lock"); return 1; }, $transaction: async (run: any) => run(db),
  };
  return { prisma: db };
});
import { POST as link } from "@/app/api/teacher/schedule/[id]/lab/route";
import { POST as event } from "@/app/api/student/interactive-labs/[labId]/events/route";
import { prisma } from "@/lib/db";
import { readLessonHomework } from "@/lib/homework/fromLesson";
import { linkedLabQuestions } from "@/lib/interactive-labs/v2/writtenQuestions";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";

const post = (body: unknown) => new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) });
const linkLab = async () => { h.user = { id: "ann", role: "TEACHER", schoolId: "school-1" }; const res = await link(post({ labId: LAB }), { params: { id: "work-1" } }); return { status: res.status, body: await res.json() }; };
const definition = getInteractiveLabDefinition(LAB)!;
const answer = async (sessionId = "s-1", more: object = {}) => { h.user = { id: "user-1", role: "STUDENT", schoolId: "school-1" };
  const res = await event(post({ sessionId, labVersion: definition.version, batchId: "batch-0001", revision: null, actions: [{ type: "check", checkId: definition.checks[0].id, response: {} }], ...more }), { params: { labId: LAB } }); return { status: res.status, body: await res.json() }; };
const db = () => ({ ...(prisma as any), homework: { findFirst: async () => null }, assignment: { findFirst: async () => null } });
beforeEach(() => { Object.assign(h, { open: true, enrolled: true, deleted: false, sessions: [], order: [], saved: [],
  work: { id: "work-1", classId: "class-1", contentId: "lesson-1", isDelivered: true, bundleId: null, itemId: null, suggestedLabs: null, content: { title: "Rivers", payload: { homework: ["Name one river."] }, moeAlignments: null } } }); });

describe("a 3D lab linked to a lesson", () => {
  it("gives each pupil one session, however often it is linked, and looks only after taking the lock", async () => {
    expect((await linkLab()).body).toEqual({ ok: true, sessionCount: 2 });
    expect((await linkLab()).body).toEqual({ ok: true, sessionCount: 0 });
    expect(h.sessions.map((s) => s.studentId)).toEqual(["user-1", "user-2"]); expect(h.order).toEqual(["lock", "look", "lock", "look"]);
    expect(h.work.suggestedLabs).toEqual([expect.objectContaining({ labId: LAB, labVersion: definition.version, runtime: "INTERACTIVE_V2" })]);
  });
  it("is refused, with nothing saved, until pupils may open the lab", async () => {
    h.open = false; expect((await linkLab()).status).toBe(409); expect(h.sessions).toEqual([]); expect(h.work.suggestedLabs).toBeNull();
  });
  it("adds its questions for the class's grade to the lesson's own homework, each naming the lab and version", async () => {
    await linkLab(); const { items, refusal } = await readLessonHomework(db(), "work-1", "school-1");
    expect(refusal).toBeNull(); expect(items[0]).toEqual({ prompt: "Name one river." }); expect(items).toHaveLength(4);
    expect(items[1].lab).toEqual({ labId: LAB, labVersion: definition.version, questionId: "low-river", questionVersion: 1 });
  });
  it("is enough for homework when the lesson has no questions of its own", async () => {
    h.work.content.payload = {}; await linkLab(); expect((await readLessonHomework(db(), "work-1", "school-1")).items).toHaveLength(3);
  });
  it.each([["has an extra field", ["Name one river.", { prompt: "Choose one.", choices: ["a", "b"] }]], ["is empty", [""]], ["is not a list", "Name one river."]])("never stands in for the lesson's own homework when an item %s", async (_why, homework) => {
    h.work.content.payload = { homework }; await linkLab(); const { items, refusal } = await readLessonHomework(db(), "work-1", "school-1");
    expect(items).toEqual([]); expect(refusal).toMatchObject({ status: 422, message: "This lesson has no homework questions that can be given." });
  });
  it("gives no questions for a suggestion, another grade, an old version or a closed lab", () => {
    const entry = { labId: LAB, labVersion: definition.version, title: "x", runtime: "INTERACTIVE_V2" };
    expect(linkedLabQuestions([entry], 9)).toHaveLength(4); expect(linkedLabQuestions([entry], 4)).toHaveLength(3);
    for (const [labs, grade] of [[[{ labId: LAB }], 4], [[entry], 7], [[entry], null], [[{ ...entry, labVersion: "0.0.1" }], 4], [[null], 4], ["x", 4]] as const) expect(linkedLabQuestions(labs, grade)).toEqual([]);
    h.open = false; expect(linkedLabQuestions([entry], 4)).toEqual([]);
  });
});

describe("what a pupil's try records", () => {
  it("names the Student record and the User record separately, and changes no mastery", async () => {
    await linkLab(); const { status, body } = await answer();
    expect(status).toBe(200); expect(body.mastery).toBe("not_mutated");
    const evidence = h.saved.flatMap((row) => row.aiAnalysis?.interactiveLabEvidence ?? []);
    expect(evidence.map((e: any) => e.learner)).toEqual([{ studentId: "student-1", studentUserId: "user-1" }]);
  });
  it("never saves a preview", async () => {
    await linkLab(); expect((await answer("s-1", { mode: "PREVIEW" })).status).toBe(422); expect(h.saved).toEqual([]);
  });
  it.each([["has left the class", () => { h.enrolled = false; }], ["was removed", () => { h.deleted = true; }], ["has a session with no lesson", () => { h.sessions[0].scheduledWorkId = null; }]])("saves nothing when the pupil %s", async (_why, change) => {
    await linkLab(); change(); expect((await answer()).status).toBe(403); expect(h.saved).toEqual([]);
  });
});
