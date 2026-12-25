// Which lessons may go on a class's schedule: the list a teacher chooses from, and the check when it is saved.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PUBLISHED_LESSON } from "@/__tests__/helpers/publishedLesson";

const m = vi.hoisted(() => ({ actor: {} as any, rows: [] as any[], create: vi.fn(async (_args: any) => ({ id: "w-1" })), remove: vi.fn(async () => ({})), list: vi.fn(), assignments: [] as any[], cls: {} as any }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => { if (!roles.includes(m.actor.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return m.actor; } }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => true }));
vi.mock("@/lib/serverFlags", () => new Proxy({}, { has: () => true, get: (_t, name) => (name === "then" ? undefined : () => false) }));
vi.mock("@/lib/records/schoolOperations", () => ({ listTeacherScheduleForUser: async () => ({ classes: [{ id: "c-1", name: "Grade 7", subject: "MATH" }], timetable: [{ id: "slot-mine", teacherId: "t-1", classId: "c-1" }, { id: "slot-other", teacherId: "t-2", classId: "c-1" }] }) }));
vi.mock("@/lib/db", () => ({ prisma: {
  class: { findUnique: async ({ where }: any) => (where.id === "c-1" ? { schoolId: "s-1", teacherId: "t-1" } : null), findFirst: async ({ where }: any) => (where.id === "c-1" && where.schoolId === "s-1" ? m.cls : null) },
  teacherAssignment: { findMany: async ({ where }: any) => m.assignments.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value)) },
  curriculumContent: { findUnique: async ({ where }: any) => m.rows.find((row) => row.contentId === where.contentId) ?? null, findMany: m.list },
  enrollment: { groupBy: async () => [] },
  homework: { findMany: async () => [] },
  timetableAssignment: { findMany: async () => [{ timetableId: "slot-mine", assignedDate: new Date("2027-01-11T00:00:00Z"), title: "Set on the timetable", curriculumContentId: null }] },
  scheduledWork: { create: m.create, delete: m.remove, findUnique: async () => ({ id: "w-1", classId: "c-1", content: { subject: "MATH" } }), findMany: async () => [{ id: "w-1", classId: "c-1", contentId: "ready", scheduledDate: new Date("2027-01-11"), startTime: "08:00", endTime: "08:45", periodNumber: 1, content: m.rows[0], progress: [] }] },
} }));
import { DELETE, GET, POST } from "@/app/api/teacher/schedule/route";
import { GET as LESSONS } from "@/app/api/teacher/schedule/lessons/route";

const lesson = (contentId: string, extra: object = {}) => ({ contentId, id: contentId, title: contentId, grade: 7, subject: "MATH", payload: {}, moeAlignments: null, deliveryProfile: null, ...PUBLISHED_LESSON, ...extra });
const add = (contentId: string) => POST(new NextRequest("http://localhost/api/teacher/schedule", { method: "POST", body: JSON.stringify({ contentId, classId: "c-1", scheduledDate: "2027-01-11" }) }));
const choose = (query: string) => LESSONS(new NextRequest(`http://localhost/api/teacher/schedule/lessons?${query}`));
const NOT_READY = [lesson("draft", { status: "draft" }), lesson("teacher-only", { visibility: "teacher_only" }), lesson("taken-back", { provenance: { lifecycleState: "REVOKED" } }), lesson("old-version", { versionId: "v1", curriculumVersion: { status: "RETIRED" } }), lesson("marked-hidden", { payload: { teacherOnly: true } })];
const NOT_OURS = [lesson("other-school", { schoolId: "s-2" }), lesson("ownerless", { teacherCreated: true })];
const READY = [lesson("ready"), lesson("our-school", { schoolId: "s-1", teacherCreated: true, visibility: "class_only" }), lesson("cells", { subject: "SCIENCE" })];

beforeEach(() => {
  vi.clearAllMocks();
  m.actor = { id: "t-1", role: "TEACHER", schoolId: "s-1" }; m.rows = [...READY, ...NOT_READY, ...NOT_OURS]; m.assignments = []; m.cls = { gradeLevel: 7, enrollments: [] };
  m.list.mockImplementation(async () => m.rows); m.remove.mockImplementation(async () => ({}));
});

describe("saving a lesson on the schedule", () => {
  it.each(READY.map((row) => row.contentId))("accepts %s", async (id) => { expect((await add(id)).status).toBe(200); expect(m.create).toHaveBeenCalledOnce(); });
  it.each(NOT_READY.map((row) => row.contentId))("refuses %s, which pupils could not open", async (id) => {
    const res = await add(id);
    expect([res.status, m.create.mock.calls.length]).toEqual([409, 0]);
    expect((await res.json()).error).toMatch(/not ready for pupils/);
  });
  it("gives another school's lesson the same answer as a missing one", async () => {
    const answers = await Promise.all([...NOT_OURS.map((row) => row.contentId), "missing"].map(async (id) => { const res = await add(id); return [res.status, (await res.json()).error]; }));
    expect(new Set(answers.map(String)).size).toBe(1);
    expect([answers[0][0], m.create.mock.calls.length]).toEqual([404, 0]);
  });
});

describe("the lessons to choose from", () => {
  it("are exactly the ones a save would accept, as titles only", async () => {
    const body = await (await choose("classId=c-1")).json();
    expect(body).toEqual({ grade: 7, more: false, lessons: READY.map((row) => ({ contentId: row.contentId, subject: row.subject, title: row.contentId })) });
    const { where } = m.list.mock.calls[0][0];
    expect([where.grade, where.OR]).toEqual([7, [{ schoolId: null, teacherCreated: false }, { schoolId: "s-1" }]]);
  });
  it("are limited to a co-teacher's own subjects", async () => {
    m.actor = { id: "t-2", role: "TEACHER", schoolId: "s-1" }; m.assignments = [{ schoolId: "s-1", teacherId: "t-2", classId: "c-1", subject: "SCIENCE" }];
    expect((await (await choose("classId=c-1")).json()).lessons.map((row: any) => row.contentId)).toEqual(["cells"]);
  });
  it.each([["a colleague without the class", { id: "t-9", role: "TEACHER", schoolId: "s-1" }], ["another school", { id: "t-1", role: "TEACHER", schoolId: "s-2" }], ["an administrator with no school", { id: "a", role: "ADMIN", schoolId: null }]])("are refused to %s", async (_who, actor) => {
    m.actor = actor;
    expect([(await choose("classId=c-1")).status, m.list.mock.calls.length]).toEqual([403, 0]);
  });
  it("use the pupils' grade when the class has none, another grade when asked, and say so when nothing is known", async () => {
    m.cls = { gradeLevel: null, enrollments: [{ Student: { currentGrade: 5 } }] };
    expect((await (await choose("classId=c-1")).json()).grade).toBe(5);
    expect((await (await choose("classId=c-1&grade=4")).json()).grade).toBe(4);
    m.cls = { gradeLevel: null, enrollments: [] };
    expect(await (await choose("classId=c-1")).json()).toEqual({ grade: null, lessons: [], more: false });
    expect((await choose("classId=c-1&grade=13")).status).toBe(400);
  });
});

it("a lesson pupils have started stays, with the reason", async () => {
  m.remove.mockRejectedValue(Object.assign(new Error("foreign key"), { code: "P2003" }));
  const res = await DELETE(new NextRequest("http://localhost/api/teacher/schedule?id=w-1", { method: "DELETE" }));
  expect([res.status, (await res.json()).error]).toEqual([409, expect.stringMatching(/already started/)]);
});
it("the week says when each lesson is, whose period it is, and what My timetable holds", async () => {
  const body = await (await GET(new NextRequest("http://localhost/api/teacher/schedule?weekOf=2027-01-11"), undefined as never)).json();
  expect(body.items[0]).toMatchObject({ startTime: "08:00", endTime: "08:45", periodNumber: 1 });
  expect(body.timetable.map((slot: any) => [slot.id, slot.mine])).toEqual([["slot-mine", true], ["slot-other", false]]);
  expect(body.timetableLessons).toEqual([{ timetableId: "slot-mine", date: "2027-01-11", title: "Set on the timetable", contentId: null }]);
});
